// Author: Matt Riordan, Troop 399, Evansville, IN. Dec 6, 2026.
// Copyright (c) 2026 Matt Riordan, Troop 399, Evansville, IN. All rights reserved.
// Updates:
//   Dec 24, 2026: cards with no Wi-Fi (up to a leader's limits), emailed receipts, reader updates.
package org.troop399.register

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.lifecycle.lifecycleScope
import com.stripe.stripeterminal.Terminal
import com.stripe.stripeterminal.external.callable.Cancelable
import com.stripe.stripeterminal.external.callable.ConnectionTokenCallback
import com.stripe.stripeterminal.external.callable.ConnectionTokenProvider
import com.stripe.stripeterminal.external.callable.MobileReaderListener
import com.stripe.stripeterminal.external.callable.OfflineListener
import com.stripe.stripeterminal.external.callable.TerminalListener
import com.stripe.stripeterminal.external.models.BatteryStatus
import com.stripe.stripeterminal.external.models.CaptureMethod
import com.stripe.stripeterminal.external.models.ConnectionConfiguration
import com.stripe.stripeterminal.external.models.ConnectionStatus
import com.stripe.stripeterminal.external.models.ConnectionTokenException
import com.stripe.stripeterminal.external.models.CreateConfiguration
import com.stripe.stripeterminal.external.models.DisconnectReason
import com.stripe.stripeterminal.external.models.DiscoveryConfiguration
import com.stripe.stripeterminal.external.models.LocaleConfig
import com.stripe.stripeterminal.external.models.NetworkStatus
import com.stripe.stripeterminal.external.models.OfflineBehavior
import com.stripe.stripeterminal.external.models.OfflineStatus
import com.stripe.stripeterminal.external.models.PaymentIntent
import com.stripe.stripeterminal.external.models.PaymentIntentParameters
import com.stripe.stripeterminal.external.models.PaymentIntentStatus
import com.stripe.stripeterminal.external.models.PaymentStatus
import com.stripe.stripeterminal.external.models.Reader
import com.stripe.stripeterminal.external.models.ReaderDisplayMessage
import com.stripe.stripeterminal.external.models.ReaderInputOptions
import com.stripe.stripeterminal.external.models.ReaderSoftwareUpdate
import com.stripe.stripeterminal.external.models.TerminalException
import com.stripe.stripeterminal.ktx.collectPaymentMethod
import com.stripe.stripeterminal.ktx.confirmPaymentIntent
import com.stripe.stripeterminal.ktx.connectReader
import com.stripe.stripeterminal.ktx.createPaymentIntent
import com.stripe.stripeterminal.ktx.disconnectReader
import com.stripe.stripeterminal.ktx.discoverReaders
import com.stripe.stripeterminal.log.LogLevel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.json.JSONObject

// The page's window.RegisterApp (assets/register.js) and the Stripe Terminal SDK between them.
//
// Page -> app (called on a background thread; the ones that answer return JSON text):
//   status()                      {keySet, mode, pinSet, sandbox, testKeySet, mainMode}. Never a key.
//   info()                        {version}
//   checkPin(pin)                 true or false
//   saveSettings(oldPin, key, newPin)   {ok, error | message}
//   saveTestKey(pin, key)         the sandbox's test key {ok, error | message}
//   setSandbox(pin, on)           sandbox on or off {ok, error | message}; the reader reconnects
//   checkAppPin(pin)              the app lock's PIN: true or false
//   saveAppPin(settingsPin, pin)  a new app PIN, or blank to turn the lock off {ok, error | message}
//   connect(simulated)            find the reader over Bluetooth (the last one used first), connect
//   disconnect()
//   charge(sid, cents, summary)   make the PaymentIntent, take the card, report the result
//   cancel()                      stop taking the card and cancel the PaymentIntent
//   checkSale(sid, pi)            what became of an earlier payment (an interrupted sale)
//   offline()                     {on, cap, total, count, cents, online, rows}: cards with no Wi-Fi
//   saveOffline(pin, on, cap, total)  the leader's limits, in dollars {ok, error | message, warn}
//   emailReceipt(sid, pi, email)  Stripe emails its receipt; answers with a "receipt" event
//   updateReader()                install the reader's waiting software update
// App -> page: window.__regEvent(json):
//   {type: "reader" | "prompt" | "intent" | "payment" | "check" | "offline" | "receipt" | "update"}.
//
// "succeeded" is reported when Stripe says the PaymentIntent is paid for the sale's amount, or,
// with offline: true, when the SDK has saved the card on the tablet to charge later (only within
// the leader's limits, OfflineLog.kt).
class ReaderBridge(private val activity: MainActivity, private val web: WebView) :
    ConnectionTokenProvider, TerminalListener, MobileReaderListener, OfflineListener {

    private val main = Handler(Looper.getMainLooper())
    private val prefs = activity.getSharedPreferences("register", Context.MODE_PRIVATE)
    private val stripe = StripeApi(activity)
    val updater = Updater(activity)
    private val offlineLog = OfflineLog(activity)
    private var connectJob: Job? = null
    private var payJob: Job? = null
    @Volatile private var currentPi: String? = null
    // A payment whose answer never came (sale id to PaymentIntent). It's settled with Stripe
    // before that sale is ever charged again.
    @Volatile private var unsure: Pair<String, String>? = null
    @Volatile private var ready = false

    // ---------- starting up ----------
    fun permissionsReady() {
        if (ready) return
        try {
            if (!Terminal.isInitialized()) {
                Terminal.init(activity.applicationContext, LogLevel.INFO, this, this, this,
                    LocaleConfig.HardcodedLocale.Builder("en-US").build())
            } else {
                // Android rebuilt the screen but kept the SDK: point it at this bridge, not the old one.
                Terminal.getInstance().setTerminalListener(this)
                Terminal.getInstance().setOfflineListener(this)
            }
            ready = true
        } catch (e: TerminalException) {
            sendReader("disconnected", null, "Card reader couldn't start: ${e.errorMessage}")
        }
    }

    // ---------- to the page ----------
    private fun emit(o: JSONObject) {
        val js = "window.__regEvent && window.__regEvent(${JSONObject.quote(o.toString())})"
        main.post { web.evaluateJavascript(js, null) }
    }
    private fun connected(): Reader? = if (Terminal.isInitialized()) Terminal.getInstance().connectedReader else null
    private fun sendReader(status: String, r: Reader? = connected(), message: String? = null, progress: Float? = null) {
        val o = JSONObject().put("type", "reader").put("status", status)
        r?.let {
            o.put("serial", it.serialNumber ?: "")
            o.put("simulated", it.isSimulated)
            it.batteryLevel?.let { b -> o.put("battery", b.toDouble()) }
            it.availableUpdate?.let { u -> o.put("update", JSONObject().put("version", u.version).put("time", howLong(u))) }
        }
        o.put("message", message ?: "")
        progress?.let { o.put("progress", it.toDouble()) }
        emit(o)
    }
    private fun howLong(u: ReaderSoftwareUpdate) = when (u.durationEstimate.toString()) {
        "LESS_THAN_ONE_MINUTE" -> "less than a minute"
        "ONE_TO_TWO_MINUTES" -> "1 to 2 minutes"
        "TWO_TO_FIVE_MINUTES" -> "2 to 5 minutes"
        else -> "5 to 15 minutes"
    }
    private fun prompt(text: String) = emit(JSONObject().put("type", "prompt").put("text", text))
    private fun payment(status: String, extra: JSONObject = JSONObject()) = emit(extra.put("type", "payment").put("status", status))
    private fun failed(error: String) = payment("failed", JSONObject().put("error", error))

    // ---------- settings ----------
    @JavascriptInterface fun status(): String = JSONObject().put("keySet", stripe.key.isNotBlank()).put("mode", stripe.mode).put("pinSet", stripe.pinSet)
        .put("sandbox", stripe.sandbox).put("testKeySet", stripe.testKey.isNotBlank()).put("testKeyBuiltIn", stripe.savedTestKey.isBlank() && BuildConfig.SANDBOX_KEY.isNotBlank()).put("appPinSet", stripe.appPinSet)
        .put("kiosk", JSONObject().put("build", activity.kiosk.build).put("owner", activity.kiosk.owner).put("locked", activity.kiosk.locked).put("wanted", activity.kiosk.wanted).put("pkg", activity.packageName)).put("mainMode", if (stripe.mainKey.contains("_live_")) "live" else if (stripe.mainKey.isNotBlank()) "test" else "").toString()
    @JavascriptInterface fun info(): String = JSONObject().put("version", BuildConfig.VERSION_NAME).put("code", BuildConfig.VERSION_CODE).toString()
    @JavascriptInterface fun checkPin(pin: String): Boolean = stripe.checkPin(pin)
    @JavascriptInterface fun saveSettings(oldPin: String, key: String, newPin: String): String {
        if (key.isNotBlank() && !stripe.sandbox) waitingBlock()?.let { return it }
        val r = stripe.save(oldPin, key, newPin)
        if (r.optBoolean("ok") && key.isNotBlank() && !stripe.sandbox) resetReader("Key changed. Connect the reader again.")
        return r.toString()
    }
    // The kiosk build (Kiosk.kt), behind the settings PIN: step out, step back in, or remove it.
    @JavascriptInterface fun kiosk(pin: String, what: String): String {
        if (!stripe.checkPin(pin)) return JSONObject().put("ok", false).put("error", "Wrong settings PIN.").toString()
        if (!activity.kiosk.owner) return JSONObject().put("ok", false).put("error", "This tablet isn't set up as the kiosk yet.").toString()
        activity.runOnUiThread { when (what) { "leave" -> activity.kiosk.leave(); "resume" -> activity.kiosk.resume(); "remove" -> activity.kiosk.remove() } }
        return JSONObject().put("ok", true).toString()
    }
    @JavascriptInterface fun checkAppPin(pin: String): Boolean = stripe.checkAppPin(pin)
    @JavascriptInterface fun saveAppPin(settingsPin: String, pin: String): String = stripe.saveAppPin(settingsPin, pin).toString()
    @JavascriptInterface fun saveTestKey(pin: String, key: String): String {
        if (stripe.sandbox) waitingBlock()?.let { return it }
        val r = stripe.saveTestKey(pin, key)
        if (r.optBoolean("ok") && stripe.sandbox) resetReader("Key changed. Connect the reader again.")
        return r.toString()
    }
    @JavascriptInterface fun setSandbox(pin: String, on: Boolean): String {
        if (on == stripe.sandbox) return JSONObject().put("ok", true).put("message", if (on) "Sandbox is already on." else "Sandbox is already off.").toString()
        waitingBlock()?.let { return it }
        val r = stripe.setSandbox(pin, on)
        if (r.optBoolean("ok")) resetReader(if (on) "Sandbox on: the reader uses the test key now. Connect it again." else "Sandbox off: connect the reader again for real cards.")
        return r.toString()
    }
    // Cards saved on the tablet can only be charged with the key they were taken under, so the key
    // and the sandbox switch stay put until they've been sent.
    private fun waitingBlock(): String? {
        val n = storedCount()
        return if (n == 0) null else JSONObject().put("ok", false).put("error", "$n card payment${if (n == 1) " is" else "s are"} saved on this tablet, waiting for Wi-Fi. Connect to the internet and let ${if (n == 1) "it" else "them"} send first.").toString()
    }
    // A different key is in use: the reader's session and the SDK's saved token belong to the old
    // one, so both go and the reader is connected again with the new key.
    private fun resetReader(message: String) {
        connectJob?.cancel()
        activity.lifecycleScope.launch {
            runCatching { if (connected() != null) Terminal.getInstance().disconnectReader() }
            runCatching { if (Terminal.isInitialized()) Terminal.getInstance().clearCachedCredentials() }
            sendReader("disconnected", null, message)
        }
    }

    // ---------- updating the app from GitHub (Updater.kt) ----------
    // Events: {type: "update", status: "checked", available, version, current, ready} |
    // {status: "downloading", progress} | {status: "installing"} | {status: "error", error}.
    // A newer build is downloaded in the background as soon as it's seen (Matt, Dec 6, 2026:
    // "make updates smoother"), and "checked" comes again with ready: true when it's in hand.
    @Volatile private var prefetching = false
    @JavascriptInterface
    fun checkUpdate() {
        activity.lifecycleScope.launch {
            val r = try { withContext(Dispatchers.IO) { updater.check() } } catch (e: Exception) { JSONObject().put("error", "No internet") }
            emit(JSONObject(r.toString()).put("type", "update").put("status", if (r.has("error")) "error" else "checked"))
            if (r.optBoolean("available") && !r.optBoolean("ready") && !prefetching) {
                prefetching = true
                val f = try { withContext(Dispatchers.IO) { updater.prefetch(r.getString("url"), r.getInt("code")) } } catch (e: Exception) { null } finally { prefetching = false }
                if (f != null) emit(r.put("ready", true).put("type", "update").put("status", "checked"))
            }
        }
    }

    @JavascriptInterface
    fun installUpdate(url: String, code: Int) {
        activity.lifecycleScope.launch {
            emit(JSONObject().put("type", "update").put("status", "downloading").put("progress", 0.0))
            val r = try {
                withContext(Dispatchers.IO) { updater.downloadAndInstall(url, code) { p -> emit(JSONObject().put("type", "update").put("status", "downloading").put("progress", p.toDouble())) } }
            } catch (e: Exception) { JSONObject().put("error", "The download stopped. Check the Wi-Fi and try again.") }
            emit(JSONObject().put("type", "update").put("status", if (r.has("error")) "error" else "installing").put("silent", r.optBoolean("silent")).apply { if (r.has("error")) put("error", r.getString("error")) })
        }
    }

    // ---------- the reader ----------
    @JavascriptInterface
    fun connect(simulated: Boolean) {
        if (!activity.hasPermissions()) { sendReader("disconnected", null, "Allow Bluetooth and location for 399 Trees first."); activity.requestPermissionsAgain(); return }
        if (!activity.locationOn()) { sendReader("disconnected", null, "Turn on the tablet's Location (Android needs it to find Bluetooth readers), then Connect."); activity.openLocationSettings(); return }
        permissionsReady()
        if (!ready) return
        connectJob?.cancel()
        sendReader("discovering", null)
        connectJob = activity.lifecycleScope.launch {
            try {
                val location = withContext(Dispatchers.IO) { stripe.locationId() }
                val t = Terminal.getInstance()
                if (t.connectedReader != null) runCatching { t.disconnectReader() }
                val last = prefs.getString("serial", null)
                val found = withTimeout(30_000) {
                    t.discoverReaders(DiscoveryConfiguration.BluetoothDiscoveryConfiguration(25, simulated)).first { it.isNotEmpty() }
                }
                val pick = found.firstOrNull { it.serialNumber == last } ?: found.first()
                sendReader("connecting", null)
                val r = t.connectReader(pick, ConnectionConfiguration.BluetoothConnectionConfiguration(location, true, this@ReaderBridge))
                prefs.edit().putString("serial", r.serialNumber).apply()
                sendReader("connected", r)
            } catch (e: TimeoutCancellationException) {
                sendReader("disconnected", null, NOT_FOUND)
            } catch (e: CancellationException) {
                sendReader("disconnected", null)
            } catch (e: StripeApi.StripeError) {
                if (e.code == "resource_missing") stripe.forgetLocation()
                sendReader("disconnected", null, "Stripe: ${e.message}")
            } catch (e: TerminalException) {
                sendReader("disconnected", null, "Couldn't connect: ${e.errorMessage}")
            } catch (e: NoSuchElementException) {
                sendReader("disconnected", null, NOT_FOUND)
            } catch (e: java.io.IOException) {
                sendReader("disconnected", null, "No internet. The reader needs the lot's Wi-Fi to connect.")
            } catch (e: Exception) {
                sendReader("disconnected", null, "Couldn't connect: ${e.message}")
            }
        }
    }

    @JavascriptInterface
    fun disconnect() {
        connectJob?.cancel()
        activity.lifecycleScope.launch {
            runCatching { if (connected() != null) Terminal.getInstance().disconnectReader() }
            sendReader("disconnected", null)
        }
    }

    // ---------- cards with no Wi-Fi: what's waiting, and the limits ----------
    // Matt, Dec 24, 2026: take cards when the Wi-Fi drops, with dollar limits a leader sets. The
    // SDK saves the card on the tablet and charges it by itself once the internet is back. If the
    // bank says no then, the troop loses that sale, which is what the limits are for.
    private fun sdk() = if (Terminal.isInitialized()) Terminal.getInstance().offlineStatus.sdk else null
    private fun storedCount(): Int = sdk()?.offlinePaymentsCount ?: offlineLog.storedCount()
    private fun storedCents(): Long = sdk()?.offlinePaymentAmountsByCurrency?.values?.sum() ?: 0L
    private fun offlineState(): JSONObject = JSONObject().put("on", offlineLog.on).put("cap", offlineLog.capCents).put("total", offlineLog.totalCents)
        .put("count", storedCount()).put("cents", storedCents()).put("online", sdk()?.networkStatus != NetworkStatus.OFFLINE).put("rows", offlineLog.rows())
    private fun sendOffline(error: String = "") = emit(offlineState().put("type", "offline").put("error", error))
    @JavascriptInterface fun offline(): String = offlineState().toString()

    @JavascriptInterface
    fun saveOffline(pin: String, on: Boolean, cap: Int, total: Int): String {
        val no = { m: String -> JSONObject().put("ok", false).put("error", m).toString() }
        if (!stripe.checkPin(pin)) return no("Wrong settings PIN.")
        if (!on) { offlineLog.saveLimits(false, offlineLog.capCents, offlineLog.totalCents); sendOffline(); return JSONObject().put("ok", true).put("message", "Off. Cards need the Wi-Fi.").toString() }
        if (stripe.key.isBlank()) return no("Save the Stripe key first.")
        if (cap < 1 || total < 1) return no("Type both dollar limits.")
        if (total < cap) return no("The limit for all of them together can't be less than the limit for one sale.")
        if (total > 10_000) return no("Keep the total at \$10,000 or less.") // Stripe's own most for one card is $10,000
        // Stripe has its own switch for this. The app turns it on; if the key isn't allowed to,
        // the limits are still saved and the leader is told where the switch is.
        var warn = ""
        try { stripe.enableOffline() }
        catch (e: java.io.IOException) { return no("No internet. Turn this on while the tablet has Wi-Fi.") }
        catch (e: StripeApi.StripeError) { warn = "The limits are saved, but Stripe wouldn't let the app turn on its offline switch (${e.message}). Turn it on yourself: Stripe Dashboard > Terminal > Locations > ${StripeApi.LOCATION_NAME} > Offline mode." }
        offlineLog.saveLimits(true, cap * 100L, total * 100L)
        sendOffline()
        return JSONObject().put("ok", true).put("message", "On. Disconnect the reader and connect it again in 10 minutes, while there's Wi-Fi, so it gets the change.").put("warn", warn).toString()
    }

    // Why this sale can't be taken with no Wi-Fi, or null when it can.
    private fun offlineNo(cents: Long): String? {
        fun d(c: Long) = if (c % 100 == 0L) "\$${c / 100}" else "\$%.2f".format(java.util.Locale.US, c / 100.0)
        return when {
            !offlineLog.on -> "No internet. Card payments need the lot's Wi-Fi. Take cash, or try again."
            cents > offlineLog.capCents -> "No Wi-Fi, and ${d(cents)} is over the ${d(offlineLog.capCents)} limit for one card without it. Take cash, or try again when it's back."
            storedCents() + cents > offlineLog.totalCents -> "No Wi-Fi, and the cards already waiting (${d(storedCents())}) are near the ${d(offlineLog.totalCents)} limit. Take cash, or try again when it's back."
            else -> null
        }
    }

    // ---------- taking a card ----------
    // Create, collect, confirm. Until confirm starts, no money can have moved, so any trouble
    // before that is a plain "no". From confirm on, a lost answer could mean either, so the tablet
    // finds out (afterConfirmTrouble) instead of guessing.
    @JavascriptInterface
    fun charge(sid: String, cents: Int, summary: String) {
        if (!ready || connected() == null) { failed("The card reader isn't connected. Connect it, then try again."); return }
        payJob?.cancel()
        payJob = activity.lifecycleScope.launch {
            val amount = cents.toLong()
            val before = storedCount()
            var confirming = false
            var settled = false // the page has its answer
            var id: String? = null
            try {
                // This sale was tried before and never got an answer: settle that one first.
                unsure?.takeIf { it.first == sid }?.let { u ->
                    val v = withContext(Dispatchers.IO) { runCatching { stripe.settle(u.second) }.getOrNull() }
                    if (v == null) { notSure(sid, u.second); return@launch }
                    unsure = null
                    if (v.optBoolean("paid")) { payment("succeeded", v); return@launch }
                }
                offlineLog.begin(sid, amount, before)
                val t = Terminal.getInstance()
                // Over the limits (or turned off), Stripe is told this one must be online, so a
                // Wi-Fi drop partway can't slip it past the limits.
                val no = offlineNo(amount)
                val params = PaymentIntentParameters.Builder(amount, "usd", CaptureMethod.Automatic)
                    .setDescription(summary.take(200).ifBlank { "Tree lot sale" })
                    .setStatementDescriptorSuffix("TREES")
                    .setMetadata(mapOf("sid" to sid, "app" to "399 Trees")) // sid finds the sale again when an offline card is charged
                    .build()
                val intent = t.createPaymentIntent(params, CreateConfiguration(if (no == null) OfflineBehavior.PREFER_ONLINE else OfflineBehavior.REQUIRE_ONLINE))
                id = intent.id // null when it was made with no internet
                currentPi = id
                emit(JSONObject().put("type", "intent").put("pi", id ?: "").put("offline", id == null))
                askCard = if (id == null) "No Wi-Fi: tap or insert the card. Swiping won't work" else "Tap, insert or swipe the card on the reader"
                prompt(askCard)
                val collected = t.collectPaymentMethod(intent)
                // Past here Cancel is too late: stopping the SDK while it charges or saves the card
                // would leave nobody knowing which. It runs to its own answer, and that's what counts.
                withContext(NonCancellable) {
                    confirming = true
                    val done = t.confirmPaymentIntent(collected)
                    finish(sid, amount, done)
                    settled = true
                }
            } catch (e: CancellationException) {
                if (!settled) withContext(NonCancellable) { if (confirming) afterConfirmTrouble(sid, amount, id, before, null) else { drop(); payment("canceled") } }
            } catch (e: TerminalException) {
                val code = e.errorCode.toString()
                when {
                    confirming && code !in REFUSED -> withContext(NonCancellable) { afterConfirmTrouble(sid, amount, id, before, e.errorMessage) }
                    code.startsWith("CANCELED") -> { drop(); payment("canceled") }
                    code == "ONLINE_PIN_NOT_SUPPORTED_OFFLINE" -> { drop(); failed("This card needs its PIN checked online, so it can't be used without Wi-Fi. Try another card, or take cash.") }
                    code in NO_NET -> { drop(); failed(offlineNo(amount) ?: "No internet, and this card couldn't be saved for later (${e.errorMessage}). Take cash, or try again.") }
                    else -> { drop(); failed(e.errorMessage) }
                }
            } catch (e: Exception) {
                if (confirming) withContext(NonCancellable) { afterConfirmTrouble(sid, amount, id, before, e.message) }
                else { drop(); failed(e.message ?: "The card didn't go through.") }
            }
        }
    }
    @Volatile private var askCard = "Tap, insert or swipe the card on the reader"

    // Confirmed: saved on the tablet, or charged now.
    private suspend fun finish(sid: String, amount: Long, done: PaymentIntent) {
        if (done.offlineDetails?.requiresUpload == true) { saved(sid, amount, done); return }
        val id = done.id
        // The card's details, and a second look at the amount, straight from Stripe. If the Wi-Fi
        // drops right here, the SDK's own answer (which came from Stripe) stands.
        val v = if (id == null) null else withContext(Dispatchers.IO) { runCatching { stripe.intent(id) }.getOrNull() }
        val card = done.latestCharge?.paymentMethodDetails?.cardPresentDetails
        val r = v ?: JSONObject().put("pi", id ?: "").put("amount", done.amount).put("status", done.status.toString().lowercase())
            .put("paid", done.status == PaymentIntentStatus.SUCCEEDED).put("brand", card?.brand ?: "").put("last4", card?.last4 ?: "")
        if (id != null && !r.optBoolean("paid")) { notSure(sid, id); return } // still being decided: ask again, never charge again
        offlineLog.end(); currentPi = null
        if (r.optBoolean("paid") && r.optLong("amount") == amount) payment("succeeded", r)
        else failed("Stripe shows a different amount for this payment. Check the Stripe Dashboard before trying again.")
    }
    private fun saved(sid: String, amount: Long, done: PaymentIntent?) {
        val c = done?.offlineDetails?.cardPresentDetails
        val row = JSONObject().put("cents", amount).put("status", "stored").put("pi", done?.id ?: "").put("brand", c?.brand ?: "").put("last4", c?.last4 ?: "")
        // The Wi-Fi can come back and the card be sent before this line runs: never undo that answer.
        if (offlineLog.find(sid)?.optString("status").let { it == null || it == "stored" }) offlineLog.put(sid, row)
        else offlineLog.put(sid, JSONObject().put("cents", amount).put("brand", c?.brand ?: "").put("last4", c?.last4 ?: "").put("late", false))
        offlineLog.end(); currentPi = null
        payment("succeeded", JSONObject(row.toString()).put("offline", true))
        sendOffline()
    }
    // Something went wrong after the card was handed over. In order: did the SDK save it? Did
    // Stripe charge it? If nobody can say yet, the page is told so, never "it failed".
    private suspend fun afterConfirmTrouble(sid: String, amount: Long, id: String?, before: Int, why: String?) {
        if (savedAfterAll(sid, before)) { saved(sid, amount, null); return }
        if (id == null) { drop(); if (why == null) payment("canceled") else failed(why); return }
        val v = withContext(Dispatchers.IO) { runCatching { stripe.settle(id) }.getOrNull() }
        if (v == null) { notSure(sid, id); return }
        offlineLog.end(); currentPi = null
        if (v.optBoolean("paid")) payment("succeeded", v) else if (why == null) payment("canceled") else failed(why)
    }
    // Did the SDK save this card? Its count can lag the save by a moment, so a "no" is only
    // believed after a few looks: a wrong "no" would let the customer pay twice.
    private suspend fun savedAfterAll(sid: String, before: Int): Boolean {
        repeat(6) { if (storedCount() > before || offlineLog.find(sid) != null) return true; delay(500) }
        return storedCount() > before || offlineLog.find(sid) != null
    }
    private fun notSure(sid: String, id: String) {
        unsure = sid to id; currentPi = null
        payment("failed", JSONObject().put("unsure", true).put("pi", id).put("error", "The answer from Stripe never arrived, so it's not known yet if the card was charged."))
    }
    private fun drop() { offlineLog.end(); cancelIntentQuietly() }

    private fun cancelIntentQuietly() {
        val id = currentPi ?: return
        currentPi = null
        activity.lifecycleScope.launch(Dispatchers.IO) { stripe.cancelIntent(id) }
    }

    @JavascriptInterface
    fun cancel() {
        val j = payJob
        if (j != null && j.isActive) j.cancel() else { cancelIntentQuietly(); payment("canceled") }
    }

    // What became of a sale's card: after the app closed mid payment, or after "not sure". The
    // answer carries paid (and offline when it's saved here), or error when it can't be told yet.
    @JavascriptInterface
    fun checkSale(sid: String, pi: String) {
        activity.lifecycleScope.launch {
            val o = try {
                val row = offlineLog.find(sid)
                val b = offlineLog.busy()?.takeIf { it.optString("sid") == sid }
                when {
                    row != null -> JSONObject(row.toString()).put("paid", true).put("offline", true)
                    // Without the SDK running, nobody can say whether it saved the card.
                    !Terminal.isInitialized() -> JSONObject().put("error", "The card reader hasn't started yet.")
                    b != null && savedAfterAll(sid, b.optInt("before")) -> {
                        offlineLog.put(sid, JSONObject().put("cents", b.optLong("cents")).put("status", "stored").put("pi", pi))
                        JSONObject().put("paid", true).put("offline", true).put("pi", pi)
                    }
                    pi.isBlank() -> JSONObject().put("paid", false)
                    else -> withContext(Dispatchers.IO) { stripe.settle(pi) }
                }
            } catch (e: Exception) { JSONObject().put("error", e.message ?: "no answer") }
            if (!o.has("error") || o.optString("error").isBlank()) { offlineLog.busy()?.takeIf { it.optString("sid") == sid }?.let { offlineLog.end() }; if (unsure?.first == sid) unsure = null }
            emit(o.put("type", "check").put("sid", sid))
        }
    }

    // ---------- the SDK sends the saved cards ----------
    override fun onOfflineStatusChange(offlineStatus: OfflineStatus) { sendOffline() }
    override fun onPaymentIntentForwarded(paymentIntent: PaymentIntent, e: TerminalException?) {
        val sid = paymentIntent.metadata?.get("sid") ?: return
        val card = paymentIntent.offlineDetails?.cardPresentDetails
        val row = JSONObject().put("cents", paymentIntent.amount).put("pi", paymentIntent.id ?: "")
        // No row means the cashier was never told this card was saved. saved() clears it if it's
        // only a moment behind; otherwise a leader has to look, since they may have paid twice.
        if (offlineLog.find(sid) == null) row.put("late", true)
        if (card != null && !card.last4.isNullOrBlank()) row.put("brand", card.brand ?: "").put("last4", card.last4 ?: "")
        when {
            // Still on the tablet: this try failed (the Wi-Fi again), and the SDK will try again.
            e != null && paymentIntent.offlineDetails?.requiresUpload == true -> row.put("status", "stored").put("error", e.errorMessage)
            e == null && (paymentIntent.status == PaymentIntentStatus.SUCCEEDED || paymentIntent.status == PaymentIntentStatus.REQUIRES_CAPTURE) -> row.put("status", "paid").put("error", "")
            else -> row.put("status", "declined").put("error", e?.errorMessage ?: "The bank said no.")
        }
        offlineLog.put(sid, row)
        sendOffline()
    }
    override fun onForwardingFailure(e: TerminalException) { sendOffline(e.errorMessage) }

    // ---------- emailed receipts ----------
    // The page keeps the address until this answers ok, or bad (the address or payment is wrong,
    // so trying again won't help). Anything else is tried again later.
    @JavascriptInterface
    fun emailReceipt(sid: String, pi: String, email: String) {
        activity.lifecycleScope.launch {
            val o = JSONObject().put("type", "receipt").put("sid", sid)
            val row = offlineLog.find(sid)
            val id = row?.optString("pi")?.ifBlank { null } ?: pi
            when {
                row?.optString("status") == "declined" -> o.put("bad", true).put("error", "The card was declined, so there's no receipt.")
                row?.optString("status") == "stored" || id.isBlank() -> o.put("wait", true) // charged later, sent then
                else -> try { withContext(Dispatchers.IO) { stripe.emailReceipt(id, email) }; o.put("ok", true) }
                    catch (e: StripeApi.StripeError) { o.put("bad", e.status in 400..499 && e.status != 429).put("error", e.message ?: "") }
                    catch (e: Exception) { o.put("wait", true) }
            }
            emit(o)
        }
    }

    // ---------- the reader's own software ----------
    // Required updates install while it connects. This is for the ones Stripe only recommends, so
    // a leader can do it on a quiet morning. The same "updating" events show the progress.
    @JavascriptInterface
    fun updateReader() {
        activity.lifecycleScope.launch {
            val r = connected()
            when {
                r == null -> sendReader("disconnected", null, "Connect the reader first.")
                payJob?.isActive == true -> sendReader("connected", r, "Finish the card payment first.")
                r.availableUpdate == null -> sendReader("connected", r, "The reader is up to date.")
                else -> try { Terminal.getInstance().installAvailableUpdate() } catch (e: Exception) { sendReader("connected", connected(), "Couldn't start the update: ${e.message}") }
            }
        }
    }

    // ---------- Stripe asks for a connection token: made here with the app's key ----------
    override fun fetchConnectionToken(callback: ConnectionTokenCallback) {
        activity.lifecycleScope.launch(Dispatchers.IO) {
            try { callback.onSuccess(stripe.connectionToken()) }
            catch (e: java.io.IOException) { callback.onFailure(ConnectionTokenException("No internet.")) }
            catch (e: StripeApi.StripeError) { callback.onFailure(ConnectionTokenException(if (e.status == 401) "Stripe refused the key. A leader checks it in Settings." else e.message ?: "Stripe said no.")) }
            catch (e: Exception) { callback.onFailure(ConnectionTokenException(e.message ?: "Couldn't get a reader token.")) }
        }
    }

    // ---------- the Terminal and the reader tell us things ----------
    override fun onConnectionStatusChange(status: ConnectionStatus) {}
    override fun onPaymentStatusChange(status: PaymentStatus) {}
    override fun onRequestReaderInput(options: ReaderInputOptions) { prompt(askCard) }
    override fun onRequestReaderDisplayMessage(message: ReaderDisplayMessage) {
        prompt(when (message.toString()) {
            "REMOVE_CARD" -> "Remove the card"
            "RETRY_CARD" -> "Try the card again"
            "INSERT_CARD" -> "Insert the card (chip)"
            "INSERT_OR_SWIPE_CARD" -> "Insert or swipe the card"
            "SWIPE_CARD" -> "Swipe the card"
            "MULTIPLE_CONTACTLESS_CARDS_DETECTED" -> "More than one card: tap just one"
            "TRY_ANOTHER_READ_METHOD" -> "Try inserting or swiping instead"
            "TRY_ANOTHER_CARD" -> "Try another card"
            "CARD_REMOVED_TOO_EARLY" -> "The card came out too soon. Insert it again"
            "CHECK_MOBILE_DEVICE" -> "The customer should check their phone"
            else -> message.toString().replace('_', ' ').lowercase().replaceFirstChar { it.uppercase() }
        })
    }
    override fun onStartInstallingUpdate(update: ReaderSoftwareUpdate, cancelable: Cancelable?) { sendReader("updating", null, "Updating the reader", 0f) }
    override fun onReportReaderSoftwareUpdateProgress(progress: Float) { sendReader("updating", null, "Updating the reader", progress) }
    // Still connected: it was the Update reader button. Not connected yet: a required update that
    // ran while connecting, and connect() reports the end.
    override fun onFinishInstallingUpdate(update: ReaderSoftwareUpdate?, e: TerminalException?) {
        val r = connected()
        if (e != null) sendReader(if (r != null) "connected" else "disconnected", r, "Reader update failed: ${e.errorMessage}. Charge the reader and try again.")
        else if (r != null) sendReader("connected", r, "The reader is updated.")
        else sendReader("connecting", null)
    }
    override fun onReportAvailableUpdate(update: ReaderSoftwareUpdate) { if (connected() != null) sendReader("connected") } // shows Update reader
    override fun onBatteryLevelUpdate(batteryLevel: Float, batteryStatus: BatteryStatus, isCharging: Boolean) { if (connected() != null) sendReader("connected") }
    override fun onReportLowBatteryWarning() { sendReader("connected", message = "The reader's battery is low. Plug it in soon.") }
    override fun onDisconnect(reason: DisconnectReason) { sendReader("disconnected", null, "The reader disconnected. Turn it on and Connect again.") }
    override fun onReaderReconnectStarted(reader: Reader, cancelReconnect: Cancelable, reason: DisconnectReason) { sendReader("connecting", null, "Reconnecting to the reader…") }
    override fun onReaderReconnectSucceeded(reader: Reader) { sendReader("connected", reader) }
    override fun onReaderReconnectFailed(reader: Reader) { sendReader("disconnected", null, "Lost the reader. Turn it on and Connect again.") }

    companion object {
        // Answers that mean the card was refused for certain, so another try can't charge twice.
        private val REFUSED = setOf("DECLINED_BY_STRIPE_API", "DECLINED_BY_READER", "OFFLINE_TRANSACTION_DECLINED", "OFFLINE_AND_CARD_EXPIRED",
            "ONLINE_PIN_NOT_SUPPORTED_OFFLINE", "INTERAC_NOT_SUPPORTED_OFFLINE", "AMOUNT_EXCEEDS_MAX_OFFLINE_AMOUNT")
        private val NO_NET = setOf("NOT_CONNECTED_TO_INTERNET_AND_REQUIRE_ONLINE_SET", "STRIPE_API_CONNECTION_ERROR", "REQUEST_TIMED_OUT",
            "FORCE_OFFLINE_WITH_FEATURE_DISABLED", "OFFLINE_PAYMENTS_DATABASE_TOO_LARGE")
        private const val NOT_FOUND = "No reader found. Turn it on (press its button until the lights move), keep it near the tablet, then Connect."
    }
}
