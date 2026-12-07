// Author: Matt Riordan, Troop 399, Evansville, IN. Dec 6, 2026.
// Copyright (c) 2026 Matt Riordan, Troop 399, Evansville, IN. All rights reserved.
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
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.webkit.WebViewAssetLoader

// 399 Trees (Dec 6, 2026; first named 399 Register): a separate Android app, nothing deployed to Netlify (Matt: "This
// should be a totally separate android app"). The register screen (assets/index.html,
// register.js, register.css) ships in this APK. It is served from the APK under the tree lot
// site's own address, https://399trees.netlify.app/_register/, so the page's /api/... calls go
// straight to the site's public API (prices, who's clocked in, recording sales), exactly as the
// phone's Sale Calculator makes them, with no change to the site. Everything else at that
// address is the real site, untouched.
// The card reader and the Stripe key are this app's (ReaderBridge, StripeApi).
class MainActivity : AppCompatActivity() {
    private lateinit var web: WebView
    private lateinit var bridge: ReaderBridge
    // The kiosk build's controls (Kiosk.kt); does nothing in the regular app.
    lateinit var kiosk: Kiosk

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) // never sleeps mid sale
        kiosk = Kiosk(this)
        kiosk.setUp() // as device owner: grants the reader's permissions before they'd be asked

        val assets = WebViewAssetLoader.Builder()
            .setDomain(SITE_HOST)
            .addPathHandler(PREFIX, WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        web = WebView(this)
        setContentView(web)
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true // the sale, the queue of sales, the cashier and the log
            setSupportZoom(false)
            builtInZoomControls = false
            userAgentString = "$userAgentString 399Trees/${BuildConfig.VERSION_NAME}"
        }
        bridge = ReaderBridge(this, web)
        web.addJavascriptInterface(bridge, "RegisterApp")
        web.webViewClient = object : WebViewClient() {
            // The register's own files come from the APK; the API goes to the site.
            override fun shouldInterceptRequest(view: WebView, req: WebResourceRequest): WebResourceResponse? =
                if (req.url.host == SITE_HOST && req.url.path?.startsWith(PREFIX) == true) assets.shouldInterceptRequest(req.url) else null
            // The register never navigates away; any link opens in the browser.
            override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest): Boolean {
                if (req.url.host == SITE_HOST && req.url.path?.startsWith(PREFIX) == true) return false
                try { startActivity(Intent(Intent.ACTION_VIEW, req.url)) } catch (_: Exception) {}
                return true
            }
        }
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            // Back closes an open sheet (not a card payment in progress) and never the register.
            override fun handleOnBackPressed() { web.evaluateJavascript("(window.__regBack && window.__regBack()) ? 1 : 0", null) }
        })
        askPermissions()
        web.loadUrl("https://$SITE_HOST${PREFIX}index.html")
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
            .setMessage("The card reader connects over Bluetooth, and Android needs location to find it. Allow both, or card payments won't work. Cash still works.")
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

    fun openLocationSettings() = runOnUiThread {
        Toast.makeText(this, "Turn on Location so the tablet can find the card reader", Toast.LENGTH_LONG).show()
        startActivity(Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS))
    }

    fun requestPermissionsAgain() = runOnUiThread { askPermissions() }

    override fun onResume() { super.onResume(); web.onResume(); bridge.updater.resume(); kiosk.enter() }
    override fun onPause() { web.onPause(); super.onPause() }

    companion object {
        const val SITE_HOST = "399trees.netlify.app"
        const val PREFIX = "/_register/"
    }
}
