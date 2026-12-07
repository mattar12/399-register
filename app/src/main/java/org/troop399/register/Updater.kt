// Author: Matt Riordan, Troop 399, Evansville, IN. Dec 6, 2026.
// Copyright (c) 2026 Matt Riordan, Troop 399, Evansville, IN. All rights reserved.
package org.troop399.register

import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

// The app updates itself from GitHub (Matt, Dec 6, 2026: "can the app update itself from
// github?"; he chose to make the 399-register repo public so no token is needed). Every push
// builds an APK and attaches it to a release tagged v1.0.<build>, and <build> is the app's
// versionCode, so a higher tag is a newer app.
//
// Android 11 never lets a sideloaded app replace itself silently: a person taps Install on
// Android's own screen. To make that the only wait (Matt, Dec 6, 2026: "make updates smoother
// and easier for the end user"; he chose a background download), a newer build is downloaded
// as soon as it's seen (prefetch), so tapping Update goes straight to Install. The download is
// written to a .part file and renamed only when complete, and it must be this app, the version
// GitHub named, signed with the same key, so a cut off or foreign file never reaches Android.
//
// Everything here blocks: call it off the main thread.
class Updater(private val activity: MainActivity) {

    // The newest release: { available, version, code, url, notes, ready } or { error }.
    // ready = already downloaded and checked, so Install can show at once.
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
                // Each build takes its own APK: the kiosk build the -Kiosk one, the app the other.
                val n = a.optString("name")
                if (n.endsWith(".apk") && n.contains("Kiosk") == BuildConfig.KIOSK) { url = a.optString("browser_download_url"); break }
            }
            val available = code > BuildConfig.VERSION_CODE && url.isNotBlank()
            if (!available) clearOld()
            return JSONObject().put("available", available)
                .put("version", tag.removePrefix("v")).put("code", code).put("url", url)
                .put("current", BuildConfig.VERSION_NAME).put("notes", r.optString("body").take(300))
                .put("ready", available && readyFile(code) != null)
        } finally { c.disconnect() }
    }

    // The background download: fetches the build once and keeps it until it's installed.
    // Returns the checked file, or null when it couldn't be fetched (tried again next check).
    fun prefetch(url: String, code: Int, progress: (Float) -> Unit = {}): File? {
        readyFile(code)?.let { return it }
        if (!url.startsWith("https://github.com/$REPO/releases/download/")) return null
        val dir = dir()
        dir.listFiles()?.filter { it.name != fileName(code) }?.forEach { it.delete() } // older builds and broken tries
        val part = File(dir, fileName(code) + ".part")
        val c = URL(url).openConnection() as HttpURLConnection
        try {
            c.instanceFollowRedirects = true
            c.connectTimeout = 15000; c.readTimeout = 30000
            c.setRequestProperty("User-Agent", "399Trees/${BuildConfig.VERSION_NAME}")
            if (c.responseCode !in 200..299) return null
            val total = c.contentLengthLong.takeIf { it > 0 } ?: -1L
            var done = 0L
            var last = 0f
            c.inputStream.use { input -> part.outputStream().use { o ->
                val buf = ByteArray(64 * 1024)
                while (true) {
                    val n = input.read(buf); if (n < 0) break
                    o.write(buf, 0, n); done += n
                    if (total > 0) { val p = done.toFloat() / total; if (p - last >= 0.05f) { last = p; progress(p) } }
                }
            } }
            if (total > 0 && done != total) { part.delete(); return null }
        } catch (e: Exception) { part.delete(); return null } finally { c.disconnect() }
        // Only this app, the version GitHub named, signed with this app's key, is kept: Android
        // would refuse anything else at Install, after the cashier had already waited for it.
        if (!sameApp(part, code)) { part.delete(); return null }
        val done = File(dir, fileName(code))
        return if (part.renameTo(done)) done else null
    }

    // Update now: the downloaded build if it's here (Install shows at once), else download it
    // first with progress, then Android's install screen.
    fun downloadAndInstall(url: String, code: Int, progress: (Float) -> Unit): JSONObject {
        val f = prefetch(url, code, progress) ?: return JSONObject().put("error", "The download stopped. Check the Wi-Fi and try again.")
        // The kiosk as device owner installs with no taps and reopens itself (Kiosk.kt).
        if (activity.kiosk.installSilently(f)) return JSONObject().put("ok", true).put("silent", true)
        activity.runOnUiThread { install(f) }
        return JSONObject().put("ok", true)
    }

    private fun install(apk: File) {
        // Android 8+: this app needs "Install unknown apps" once. Without it, open that switch.
        if (Build.VERSION.SDK_INT >= 26 && !activity.packageManager.canRequestPackageInstalls()) {
            activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}")))
            pendingApk = apk
            return
        }
        // Android's installer offers Open when it's done, which brings the new version straight up.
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
    private fun dir() = File(activity.cacheDir, "updates").apply { mkdirs() }
    private fun fileName(code: Int) = "399-Trees-$code.apk"
    private fun readyFile(code: Int): File? = File(dir(), fileName(code)).takeIf { it.isFile && it.length() > 0 }
    // Nothing newer on GitHub: anything left in the folder is the installed build or older.
    private fun clearOld() { dir().listFiles()?.forEach { it.delete() } }

    // The file is this app (same package), the version GitHub named, and signed with the same key.
    @Suppress("DEPRECATION")
    private fun sameApp(apk: File, code: Int): Boolean {
        val pm = activity.packageManager
        val flags = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
        val theirs = pm.getPackageArchiveInfo(apk.path, flags) ?: return false
        if (theirs.packageName != activity.packageName) return false
        val theirCode = if (Build.VERSION.SDK_INT >= 28) theirs.longVersionCode else theirs.versionCode.toLong()
        if (theirCode != code.toLong()) return false
        val mine = certs(pm.getPackageInfo(activity.packageName, flags))
        return mine.isNotEmpty() && certs(theirs) == mine
    }
    @Suppress("DEPRECATION")
    private fun certs(p: PackageInfo): Set<String> {
        val sigs = if (Build.VERSION.SDK_INT >= 28) p.signingInfo?.apkContentsSigners else p.signatures
        return sigs?.map { s -> MessageDigest.getInstance("SHA-256").digest(s.toByteArray()).joinToString("") { "%02x".format(it) } }?.toSet() ?: emptySet()
    }

    companion object {
        const val REPO = "mattar12/399-register"
        const val LATEST = "https://api.github.com/repos/$REPO/releases/latest"
    }
}
