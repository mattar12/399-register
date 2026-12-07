// Author: Matt Riordan, Troop 399, Evansville, IN. Dec 6, 2026.
// Copyright (c) 2026 Matt Riordan, Troop 399, Evansville, IN. All rights reserved.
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
import com.stripe.stripeterminal.external.callable.TerminalListener
import com.stripe.stripeterminal.external.models.BatteryStatus
import com.stripe.stripeterminal.external.models.ConnectionConfiguration
import com.stripe.stripeterminal.external.models.ConnectionStatus
import com.stripe.stripeterminal.external.models.ConnectionTokenException
import com.stripe.stripeterminal.external.models.DisconnectReason
import com.stripe.stripeterminal.external.models.DiscoveryConfiguration
import com.stripe.stripeterminal.external.models.LocaleConfig
import com.stripe.stripeterminal.external.models.PaymentStatus
import com.stripe.stripeterminal.external.models.Reader
import com.stripe.stripeterminal.external.models.ReaderDisplayMessage
import com.stripe.stripeterminal.external.models.ReaderInputOptions
import com.stripe.stripeterminal.external.models.ReaderSoftwareUpdate
import com.stripe.stripeterminal.external.models.TerminalException
import com.stripe.stripeterminal.ktx.connectReader
import com.stripe.stripeterminal.ktx.disconnectReader
import com.stripe.stripeterminal.ktx.discoverReaders
import com.stripe.stripeterminal.ktx.processPaymentIntent
import com.stripe.stripeterminal.ktx.retrievePaymentIntent
import com.stripe.stripeterminal.log.LogLevel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.TimeoutCancellationException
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
//   check(pi)                     what Stripe says about an earlier payment (an interrupted sale)
// App -> page: window.__regEvent(json): {type: "reader" | "prompt" | "intent" | "payment" | "check"}.
//
// "succeeded" is reported only after Stripe itself says the PaymentIntent is paid for the
// sale's amount, with the card's brand and last 4 from Stripe.
class ReaderBridge(private val activity: MainActivity, private val web: WebView) :
    ConnectionTokenProvider, TerminalListener, MobileReaderListener {

    private val main = Handler(Looper.getMainLooper())
    private val prefs = activity.getSharedPreferences("register", Context.MODE_PRIVATE)
    private val stripe = StripeApi(activity)
    val updater = Updater(activity)
    private var connectJob: Job? = null
    private var payJob: Job? = null
    @Volatile private var currentPi: String? = null
    @Volatile private var ready = false

    // ---------- starting up ----------
    fun permissionsReady() {
        if (ready) return
        try {
            if (!Terminal.isInitialized()) {
                Terminal.init(activity.applicationContext, LogLevel.INFO, this, this, null,
                    LocaleConfig.HardcodedLocale.Builder("en-US").build())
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
        }
        message?.let { o.put("message", it) }
        progress?.let { o.put("progress", it.toDouble()) }
        emit(o)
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
        val r = stripe.saveTestKey(pin, key)
        if (r.optBoolean("ok") && stripe.sandbox) resetReader("Key changed. Connect the reader again.")
        return r.toString()
    }
    @JavascriptInterface fun setSandbox(pin: String, on: Boolean): String {
        if (on == stripe.sandbox) return JSONObject().put("ok", true).put("message", if (on) "Sandbox is already on." else "Sandbox is already off.").toString()
        val r = stripe.setSandbox(pin, on)
        if (r.optBoolean("ok")) resetReader(if (on) "Sandbox on: the reader uses the test key now. Connect it again." else "Sandbox off: connect the reader again for real cards.")
        return r.toString()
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

    // ---------- taking a card ----------
    @JavascriptInterface
    fun charge(sid: String, cents: Int, summary: String) {
        if (!ready || connected() == null) { failed("The card reader isn't connected. Connect it, then try again."); return }
        payJob?.cancel()
        payJob = activity.lifecycleScope.launch {
            try {
                val pi = withContext(Dispatchers.IO) { stripe.createIntent(sid, cents.toLong(), summary) }
                val id = pi.getString("id")
                currentPi = id
                emit(JSONObject().put("type", "intent").put("pi", id))
                val t = Terminal.getInstance()
                val intent = t.retrievePaymentIntent(pi.getString("client_secret"))
                prompt("Tap, insert or swipe the card on the reader")
                t.processPaymentIntent(intent)
                // Paid only when Stripe says so, for this sale's amount.
                val v = withContext(Dispatchers.IO) { stripe.intent(id) }
                if (v.optBoolean("paid") && v.optLong("amount") == cents.toLong()) { currentPi = null; payment("succeeded", v) }
                else failed("Stripe shows this payment as ${v.optString("status")}. Check the Stripe Dashboard before trying again.")
            } catch (e: CancellationException) {
                cancelIntentQuietly()
                payment("canceled")
            } catch (e: TerminalException) {
                if (e.errorCode.toString().startsWith("CANCELED")) { cancelIntentQuietly(); payment("canceled") }
                else failed(e.errorMessage)
            } catch (e: StripeApi.StripeError) {
                failed(if (e.status == 401) "Stripe refused the key. A leader checks it in Settings." else e.message ?: "Stripe said no.")
            } catch (e: java.io.IOException) {
                failed("No internet. Card payments need the lot's Wi-Fi. Take cash, or try again.")
            } catch (e: Exception) {
                failed(e.message ?: "The card didn't go through.")
            }
        }
    }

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

    @JavascriptInterface
    fun check(pi: String) {
        activity.lifecycleScope.launch {
            val o = try { withContext(Dispatchers.IO) { stripe.intent(pi) } }
            catch (e: Exception) { JSONObject().put("pi", pi).put("error", e.message ?: "no answer") }
            if (!o.has("error") && !o.optBoolean("paid") && o.optString("status") != "canceled") withContext(Dispatchers.IO) { stripe.cancelIntent(pi) }
            emit(o.put("type", "check"))
        }
    }

    // ---------- Stripe asks for a connection token: made here with the app's key ----------
    override fun fetchConnectionToken(callback: ConnectionTokenCallback) {
        activity.lifecycleScope.launch(Dispatchers.IO) {
            try { callback.onSuccess(stripe.connectionToken()) }
            catch (e: Exception) { callback.onFailure(ConnectionTokenException(e.message ?: "Couldn't get a reader token.")) }
        }
    }

    // ---------- the Terminal and the reader tell us things ----------
    override fun onConnectionStatusChange(status: ConnectionStatus) {}
    override fun onPaymentStatusChange(status: PaymentStatus) {}
    override fun onRequestReaderInput(options: ReaderInputOptions) { prompt("Tap, insert or swipe the card on the reader") }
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
    override fun onFinishInstallingUpdate(update: ReaderSoftwareUpdate?, e: TerminalException?) {
        if (e != null) sendReader("disconnected", null, "Reader update failed: ${e.errorMessage}. Charge the reader and Connect again.")
        else sendReader("connecting", null)
    }
    override fun onReportAvailableUpdate(update: ReaderSoftwareUpdate) {} // installed when it becomes required
    override fun onBatteryLevelUpdate(batteryLevel: Float, batteryStatus: BatteryStatus, isCharging: Boolean) { if (connected() != null) sendReader("connected") }
    override fun onReportLowBatteryWarning() { sendReader("connected", message = "The reader's battery is low. Plug it in soon.") }
    override fun onDisconnect(reason: DisconnectReason) { sendReader("disconnected", null, "The reader disconnected. Turn it on and Connect again.") }
    override fun onReaderReconnectStarted(reader: Reader, cancelReconnect: Cancelable, reason: DisconnectReason) { sendReader("connecting", null, "Reconnecting to the reader…") }
    override fun onReaderReconnectSucceeded(reader: Reader) { sendReader("connected", reader) }
    override fun onReaderReconnectFailed(reader: Reader) { sendReader("disconnected", null, "Lost the reader. Turn it on and Connect again.") }

    companion object {
        private const val NOT_FOUND = "No reader found. Turn it on (press its button until the lights move), keep it near the tablet, then Connect."
    }
}
