package org.troop399.register

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.location.LocationManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.WindowManager
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat

// The 399 Register app (Dec 6, 2026): a full screen page from the tree lot site
// (BuildConfig.REGISTER_URL, /register) plus the Stripe card reader (ReaderBridge). Everything
// the cashier sees is the web page, so screen changes ship with a Netlify deploy and never
// need a new APK. The app only adds what a web page can't do: Bluetooth to the reader.
class MainActivity : AppCompatActivity() {
    private lateinit var web: WebView
    private lateinit var bridge: ReaderBridge

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // A register that never sleeps in the middle of a sale.
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        web = WebView(this)
        setContentView(web)
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true // the sale, the queue of sales and the cashier live here
            databaseEnabled = true
            setSupportZoom(false)
            builtInZoomControls = false
            mediaPlaybackRequiresUserGesture = true
            userAgentString = "$userAgentString 399Register/${BuildConfig.VERSION_NAME}"
        }
        bridge = ReaderBridge(this, web)
        // Only the tree lot site's own pages get the bridge (checked in ReaderBridge too).
        web.addJavascriptInterface(bridge, "RegisterApp")
        web.webViewClient = object : WebViewClient() {
            // The register stays on the tree lot site; any other link opens in the browser.
            override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest): Boolean {
                val u = req.url
                if (u.host == BuildConfig.SITE_HOST && u.scheme == "https") return false
                try { startActivity(Intent(Intent.ACTION_VIEW, u)) } catch (_: Exception) {}
                return true
            }
            override fun onReceivedError(view: WebView, req: WebResourceRequest, err: WebResourceError) {
                // The page itself didn't load (no Wi-Fi, and no saved copy yet): a plain retry page.
                if (req.isForMainFrame) view.loadDataWithBaseURL(null, OFFLINE_PAGE, "text/html", "utf-8", null)
            }
        }
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            // Back never closes the register by accident: it closes a sheet (the page's own
            // dialogs handle Escape) or goes back a page, and otherwise does nothing.
            override fun handleOnBackPressed() {
                web.evaluateJavascript("(window.__regBack && window.__regBack()) ? 1 : 0") { r ->
                    if (r != "1" && web.canGoBack()) web.goBack()
                }
            }
        })
        askPermissions()
        web.loadUrl(BuildConfig.REGISTER_URL)
    }

    // ---------- permissions: Bluetooth (and location, which Android 11 needs to scan) ----------
    private val needed: Array<String>
        get() = if (Build.VERSION.SDK_INT >= 31)
            arrayOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.ACCESS_FINE_LOCATION)
        else arrayOf(Manifest.permission.ACCESS_FINE_LOCATION)

    fun hasPermissions() = needed.all { ContextCompat.checkSelfPermission(this, it) == PackageManager.PERMISSION_GRANTED }

    private fun askPermissions() {
        if (hasPermissions()) { bridge.permissionsReady(); return }
        ActivityCompat.requestPermissions(this, needed, 42)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (hasPermissions()) bridge.permissionsReady()
        else AlertDialog.Builder(this)
            .setTitle("Allow Bluetooth and location")
            .setMessage("The card reader connects over Bluetooth, and Android needs location turned on to find it. Allow both, or card payments won't work. Cash still works.")
            .setPositiveButton("Open settings") { _, _ ->
                startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
            }
            .setNegativeButton("Not now", null)
            .show()
    }

    // Android 11 finds Bluetooth readers only while the tablet's Location is on.
    fun locationOn(): Boolean {
        if (Build.VERSION.SDK_INT >= 31) return true
        val lm = getSystemService(LOCATION_SERVICE) as LocationManager
        return lm.isProviderEnabled(LocationManager.GPS_PROVIDER) || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)
    }

    fun openLocationSettings() {
        runOnUiThread {
            Toast.makeText(this, "Turn on Location so the tablet can find the card reader", Toast.LENGTH_LONG).show()
            startActivity(Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS))
        }
    }

    fun requestPermissionsAgain() = runOnUiThread { askPermissions() }

    override fun onResume() {
        super.onResume()
        web.onResume()
    }

    override fun onPause() {
        web.onPause()
        super.onPause()
    }

    companion object {
        private const val OFFLINE_PAGE = """<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{margin:0;height:100vh;display:grid;place-items:center;background:#0f3d2b;color:#f4f3ec;font:18px system-ui,sans-serif;text-align:center}
button{margin-top:20px;min-height:64px;padding:0 32px;border:0;border-radius:16px;background:#17804a;color:#fff;font-size:20px;font-weight:700}</style></head>
<body><div><h1>No internet</h1><p>The register needs the lot's Wi-Fi to open the first time.<br>Check the tablet is on the Wi-Fi, then try again.</p>
<button onclick="location.href='https://399trees.netlify.app/register'">Try again</button></div></body></html>"""
    }
}
