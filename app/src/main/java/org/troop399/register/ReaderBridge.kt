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
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

// The page's window.RegisterApp (register.js) and the Stripe Terminal SDK between them.
//
// Page -> app (these methods, called on a background thread):
//   info()                      {"version"} for the page's menu
//   connect(simulated, loc)     find the reader over Bluetooth (the last one used first) and
//                               connect it to the Stripe location `loc` from /api/register
//   disconnect()
//   collect(clientSecret)       take a card for that PaymentIntent (made by /api/register)
//   cancel()                    stop taking the card
//   tokenResult(id, secret, error)   the answer to a token the app asked for
// App -> page: window.__regEvent(json) with {type: "reader" | "prompt" | "payment", ...}, and
// window.__regToken(id) when the SDK needs a connection token (the page asks /api/register
// with its leader session, so the app never holds a key or a cookie of its own).
//
// The app never decides a sale is paid on its own word alone: it reports the PaymentIntent
// id, and the server asks Stripe (functions/sales.mjs).
class ReaderBridge(private val activity: MainActivity, private val web: WebView) :
    ConnectionTokenProvider, TerminalListener, MobileReaderListener {

    private val main = Handler(Looper.getMainLooper())
    private val prefs = activity.getSharedPreferences("register", Context.MODE_PRIVATE)
    private val tokenWaits = ConcurrentHashMap<String, ConnectionTokenCallback>()
    private val tokenIds = AtomicInteger(0)
    private var connectJob: Job? = null
    private var payJob: Job? = null
    @Volatile private var ready = false
    @Volatile private var lastState = JSONObject().put("type", "reader").put("status", "disconnected")

    // ---------- starting up ----------
    fun permissionsReady() {
        if (ready) return
        try {
            if (!Terminal.isInitialized()) {
                Terminal.init(
                    activity.applicationContext, LogLevel.INFO, this, this, null,
                    LocaleConfig.HardcodedLocale.Builder("en-US").build(),
                )
            }
            ready = true
        } catch (e: TerminalException) {
            sendReader("disconnected", message = "Card reader couldn't start: ${e.errorMessage}")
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
        lastState = o
        emit(o)
    }
    private fun prompt(text: String) = emit(JSONObject().put("type", "prompt").put("text", text))
    private fun payment(status: String, pi: String? = null, error: String? = null) {
        val o = JSONObject().put("type", "payment").put("status", status)
        pi?.let { o.put("pi", it) }
        error?.let { o.put("error", it) }
        emit(o)
    }

    // Only the tree lot site's own page may drive the reader.
    private fun ours(): Boolean {
        var ok = false
        val latch = java.util.concurrent.CountDownLatch(1)
        main.post { ok = android.net.Uri.parse(web.url ?: "").host == BuildConfig.SITE_HOST; latch.countDown() }
        latch.await(2, java.util.concurrent.TimeUnit.SECONDS)
        return ok
    }

    // ---------- from the page ----------
    @JavascriptInterface
    fun info(): String = JSONObject().put("version", BuildConfig.VERSION_NAME).put("state", lastState).toString()

    @JavascriptInterface
    fun connect(simulated: Boolean, locationId: String) {
        if (!ours()) return
        if (!activity.hasPermissions()) { sendReader("disconnected", null, "Allow Bluetooth and location for the 399 Register app first."); activity.requestPermissionsAgain(); return }
        if (!activity.locationOn()) { sendReader("disconnected", null, "Turn on the tablet's Location (Android needs it to find Bluetooth readers), then Connect."); activity.openLocationSettings(); return }
        permissionsReady()
        if (!ready) return
        if (locationId.isBlank()) { sendReader("disconnected", null, "No Stripe location yet. Check the Stripe key on the Settings tab."); return }
        connectJob?.cancel()
        sendReader("discovering", null)
        connectJob = activity.lifecycleScope.launch {
            try {
                val t = Terminal.getInstance()
                t.connectedReader?.let { runCatching { t.disconnectReader() } }
                val last = prefs.getString("serial", null)
                // The first scan result with a reader in it; the one used last time if it's there.
                val found = withTimeout(30_000) {
                    t.discoverReaders(DiscoveryConfiguration.BluetoothDiscoveryConfiguration(25, simulated))
                        .first { it.isNotEmpty() }
                }
                val pick = found.firstOrNull { it.serialNumber == last } ?: found.first()
                sendReader("connecting", null)
                val r = t.connectReader(pick, ConnectionConfiguration.BluetoothConnectionConfiguration(locationId, true, this@ReaderBridge))
                prefs.edit().putString("serial", r.serialNumber).apply()
                sendReader("connected", r)
            } catch (e: kotlinx.coroutines.TimeoutCancellationException) {
                sendReader("disconnected", null, NOT_FOUND)
            } catch (e: CancellationException) {
                sendReader("disconnected", null) // Stop looking, or a new Connect
            } catch (e: TerminalException) {
                sendReader("disconnected", null, "Couldn't connect: ${e.errorMessage}")
            } catch (e: NoSuchElementException) {
                sendReader("disconnected", null, NOT_FOUND)
            } catch (e: Exception) {
                sendReader("disconnected", null, "Couldn't connect: ${e.message}")
            }
        }
    }

    @JavascriptInterface
    fun disconnect() {
        if (!ours()) return
        connectJob?.cancel()
        activity.lifecycleScope.launch {
            runCatching { if (Terminal.isInitialized() && Terminal.getInstance().connectedReader != null) Terminal.getInstance().disconnectReader() }
            sendReader("disconnected", null)
        }
    }

    @JavascriptInterface
    fun collect(clientSecret: String) {
        if (!ours()) return
        if (!ready || !Terminal.isInitialized() || Terminal.getInstance().connectedReader == null) { payment("failed", error = "The card reader isn't connected. Connect it, then try again."); return }
        payJob?.cancel()
        payJob = activity.lifecycleScope.launch {
            try {
                val t = Terminal.getInstance()
                val pi = t.retrievePaymentIntent(clientSecret)
                prompt("Tap, insert or swipe the card on the reader")
                val done = t.processPaymentIntent(pi)
                payment("succeeded", pi = done.id)
            } catch (e: CancellationException) {
                payment("canceled")
            } catch (e: TerminalException) {
                if (e.errorCode.toString().startsWith("CANCELED")) payment("canceled")
                else payment("failed", error = e.errorMessage)
            } catch (e: Exception) {
                payment("failed", error = e.message ?: "The card didn't go through.")
            }
        }
    }

    @JavascriptInterface
    fun cancel() {
        val j = payJob
        if (j == null || !j.isActive) payment("canceled") else j.cancel()
    }

    @JavascriptInterface
    fun tokenResult(id: String, secret: String, error: String) {
        val cb = tokenWaits.remove(id) ?: return
        if (secret.isNotBlank()) cb.onSuccess(secret)
        else cb.onFailure(ConnectionTokenException(error.ifBlank { "Couldn't get a reader token." }))
    }

    // ---------- Stripe asks for a connection token: the page gets one from /api/register ----------
    override fun fetchConnectionToken(callback: ConnectionTokenCallback) {
        val id = tokenIds.incrementAndGet().toString()
        tokenWaits[id] = callback
        main.post { web.evaluateJavascript("window.__regToken && window.__regToken('$id')", null) }
        // A page that never answers (reloading, no internet) fails the ask after 20 s.
        main.postDelayed({ tokenWaits.remove(id)?.onFailure(ConnectionTokenException("No answer from the register page. Check the Wi-Fi.")) }, 20_000)
    }

    // ---------- the Terminal and the reader tell us things ----------
    override fun onConnectionStatusChange(status: ConnectionStatus) {}
    override fun onPaymentStatusChange(status: PaymentStatus) {}

    override fun onRequestReaderInput(options: ReaderInputOptions) {
        prompt("Tap, insert or swipe the card on the reader")
    }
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
    override fun onStartInstallingUpdate(update: ReaderSoftwareUpdate, cancelable: Cancelable?) {
        sendReader("updating", null, "Updating the reader", 0f)
    }
    override fun onReportReaderSoftwareUpdateProgress(progress: Float) {
        sendReader("updating", null, "Updating the reader", progress)
    }
    override fun onFinishInstallingUpdate(update: ReaderSoftwareUpdate?, e: TerminalException?) {
        if (e != null) sendReader("disconnected", null, "Reader update failed: ${e.errorMessage}. Charge the reader and Connect again.")
        else sendReader("connecting", null)
    }
    override fun onReportAvailableUpdate(update: ReaderSoftwareUpdate) {
        // An optional update: installed the next time it's required at connect. Nothing to do.
    }
    override fun onBatteryLevelUpdate(batteryLevel: Float, batteryStatus: BatteryStatus, isCharging: Boolean) {
        if (connected() != null) sendReader("connected")
    }
    override fun onReportLowBatteryWarning() {
        sendReader("connected", message = "The reader's battery is low. Plug it in soon.")
    }
    override fun onDisconnect(reason: DisconnectReason) {
        sendReader("disconnected", null, "The reader disconnected. Turn it on and Connect again.")
    }
    override fun onReaderReconnectStarted(reader: Reader, cancelReconnect: Cancelable, reason: DisconnectReason) {
        sendReader("connecting", null, "Reconnecting to the reader…")
    }
    override fun onReaderReconnectSucceeded(reader: Reader) { sendReader("connected", reader) }
    override fun onReaderReconnectFailed(reader: Reader) {
        sendReader("disconnected", null, "Lost the reader. Turn it on and Connect again.")
    }

    companion object {
        private const val NOT_FOUND = "No reader found. Turn it on (press its button until the lights move), keep it near the tablet, then Connect."
    }
}
