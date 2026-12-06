// Author: Matt Riordan, Troop 399, Evansville, IN. Dec 6, 2026.
// Copyright (c) 2026 Matt Riordan, Troop 399, Evansville, IN. All rights reserved.
package org.troop399.register

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

// The register updates itself from GitHub (Matt, Dec 6, 2026: "can the app update itself from
// github?"; he chose to make the 399-register repo public so no token is needed). Every push
// builds an APK and attaches it to a release tagged v1.0.<build>, and <build> is the app's
// versionCode, so a higher tag is a newer app.
//
// Android never lets a sideloaded app replace itself silently: this downloads the APK and opens
// Android's own install screen, and a person taps Install. Android also refuses an APK signed
// with any other key, so only the troop's own builds can install over this app.
//
// Everything here blocks: call it off the main thread.
class Updater(private val activity: MainActivity) {

    // The newest release: { available, version, code, url, notes } or { error }.
    fun check(): JSONObject {
        val c = URL(LATEST).openConnection() as HttpURLConnection
        try {
            c.connectTimeout = 10000; c.readTimeout = 15000
            c.setRequestProperty("Accept", "application/vnd.github+json")
            c.setRequestProperty("User-Agent", "399Trees/${BuildConfig.VERSION_NAME}")
            if (c.responseCode == 404) return JSONObject().put("available", false).put("why", "no releases yet")
            if (c.responseCode !in 200..299) return JSONObject().put("error", "GitHub answered ${c.responseCode}")
            val r = JSONObject(c.inputStream.bufferedReader().use { it.readText() })
            val tag = r.optString("tag_name") // v1.0.<build>
            val code = tag.substringAfterLast('.').toIntOrNull() ?: 0
            val assets = r.optJSONArray("assets")
            var url = ""
            if (assets != null) for (i in 0 until assets.length()) {
                val a = assets.getJSONObject(i)
                if (a.optString("name").endsWith(".apk")) { url = a.optString("browser_download_url"); break }
            }
            return JSONObject().put("available", code > BuildConfig.VERSION_CODE && url.isNotBlank())
                .put("version", tag.removePrefix("v")).put("code", code).put("url", url)
                .put("current", BuildConfig.VERSION_NAME).put("notes", r.optString("body").take(300))
        } finally { c.disconnect() }
    }

    // Downloads the APK (reporting progress 0..1) into the app's cache, then opens Android's
    // install screen. The first time, Android asks to allow installs from this app.
    fun downloadAndInstall(url: String, progress: (Float) -> Unit): JSONObject {
        if (!url.startsWith("https://github.com/$REPO/releases/download/")) return JSONObject().put("error", "Not a 399 Trees release")
        val dir = File(activity.cacheDir, "updates").apply { mkdirs() }
        dir.listFiles()?.forEach { it.delete() }
        val out = File(dir, "399-Trees-update.apk")
        val c = URL(url).openConnection() as HttpURLConnection
        try {
            c.instanceFollowRedirects = true
            c.connectTimeout = 15000; c.readTimeout = 30000
            c.setRequestProperty("User-Agent", "399Trees/${BuildConfig.VERSION_NAME}")
            if (c.responseCode !in 200..299) return JSONObject().put("error", "Download failed (${c.responseCode})")
            val total = c.contentLengthLong.takeIf { it > 0 } ?: -1L
            var done = 0L
            var last = 0f
            c.inputStream.use { input -> out.outputStream().use { o ->
                val buf = ByteArray(64 * 1024)
                while (true) {
                    val n = input.read(buf); if (n < 0) break
                    o.write(buf, 0, n); done += n
                    if (total > 0) { val p = done.toFloat() / total; if (p - last >= 0.05f) { last = p; progress(p) } }
                }
            } }
        } finally { c.disconnect() }
        activity.runOnUiThread { install(out) }
        return JSONObject().put("ok", true)
    }

    private fun install(apk: File) {
        // Android 8+: this app needs "Install unknown apps" once. Without it, open that switch.
        if (Build.VERSION.SDK_INT >= 26 && !activity.packageManager.canRequestPackageInstalls()) {
            activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}")))
            pendingApk = apk
            return
        }
        val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.updates", apk)
        activity.startActivity(Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        })
    }

    // Back from the "Install unknown apps" switch: carry on with the install if it's now on.
    fun resume() {
        val apk = pendingApk ?: return
        if (Build.VERSION.SDK_INT >= 26 && activity.packageManager.canRequestPackageInstalls()) { pendingApk = null; install(apk) }
    }

    private var pendingApk: File? = null

    companion object {
        const val REPO = "mattar12/399-register"
        const val LATEST = "https://api.github.com/repos/$REPO/releases/latest"
    }
}
