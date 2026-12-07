// Author: Matt Riordan, Troop 399, Evansville, IN. Dec 6, 2026.
// Copyright (c) 2026 Matt Riordan, Troop 399, Evansville, IN. All rights reserved.
package org.troop399.register

import android.Manifest
import android.app.ActivityManager
import android.app.PendingIntent
import android.app.admin.DeviceAdminReceiver
import android.app.admin.DevicePolicyManager
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInstaller
import android.os.Build
import android.provider.Settings
import android.util.Log
import java.io.File

// The kiosk build, 399 Trees Kiosk (Matt, Dec 6, 2026: "How would I setup kiosk mode and only run
// this app? Could it still do updates in kiosk mode?", then "Can we have an app version and a
// kiosk version?"). Only the "kiosk" flavor (BuildConfig.KIOSK) does anything here, and only once
// it is the tablet's device owner, set once over USB on a freshly reset tablet (README.md):
//   adb shell dpm set-device-owner org.troop399.register.kiosk/org.troop399.register.KioskAdmin
// Then the app:
//   - locks the tablet to itself (lock task: no home, recents, notifications or other apps; the
//     power menu still works so the tablet can be turned off),
//   - is the home screen, so a restart comes straight back to the register,
//   - grants its own Bluetooth and location permissions and keeps Location on (the reader needs it),
//   - installs its own updates with no taps (PackageInstaller as device owner) and reopens itself.
// A leader leaves kiosk mode (to reach Wi-Fi settings, say) or removes it entirely from Settings,
// behind the settings PIN. The regular app ("app" flavor) never touches any of this.
class Kiosk(private val a: MainActivity) {
    private val dpm = a.getSystemService(DevicePolicyManager::class.java)
    private val admin = ComponentName(a, KioskAdmin::class.java)
    private val prefs = a.getSharedPreferences("kiosk", Context.MODE_PRIVATE)

    val build: Boolean get() = BuildConfig.KIOSK
    val owner: Boolean get() = build && dpm?.isDeviceOwnerApp(a.packageName) == true
    // Left by a leader until they turn it back on (or remove the kiosk). Starts on.
    var wanted: Boolean
        get() = prefs.getBoolean("on", true)
        set(v) { prefs.edit().putBoolean("on", v).apply() }
    val locked: Boolean get() = a.getSystemService(ActivityManager::class.java)?.lockTaskModeState != ActivityManager.LOCK_TASK_MODE_NONE

    // The device owner's settings, each on its own so one refusal never stops the rest.
    fun setUp() {
        if (!owner || !wanted) return
        val pkgs = arrayOf(a.packageName) + INSTALLERS
        tryIt("lock task packages") { dpm.setLockTaskPackages(admin, pkgs) }
        if (Build.VERSION.SDK_INT >= 28) tryIt("lock task features") { dpm.setLockTaskFeatures(admin, DevicePolicyManager.LOCK_TASK_FEATURE_GLOBAL_ACTIONS) }
        for (p in PERMS) tryIt("grant $p") { dpm.setPermissionGrantState(admin, a.packageName, p, DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED) }
        if (Build.VERSION.SDK_INT >= 30) tryIt("location on") { dpm.setLocationEnabled(admin, true) }
        tryIt("home") {
            val home = IntentFilter(Intent.ACTION_MAIN).apply { addCategory(Intent.CATEGORY_HOME); addCategory(Intent.CATEGORY_DEFAULT) }
            dpm.addPersistentPreferredActivity(admin, home, ComponentName(a, MainActivity::class.java))
        }
        tryIt("status bar") { dpm.setStatusBarDisabled(admin, true) }
        tryIt("keyguard") { dpm.setKeyguardDisabled(admin, true) }
        // Screen stays on while it's plugged in (AC, USB or wireless), the way a register should.
        tryIt("stay on") { dpm.setGlobalSetting(admin, Settings.Global.STAY_ON_WHILE_PLUGGED_IN, "7") }
    }

    fun enter() {
        if (!owner || !wanted || locked) return
        setUp()
        tryIt("start lock task") { a.startLockTask() }
    }

    // A leader steps out (the tablet works normally until they turn it back on).
    fun leave() {
        wanted = false
        tryIt("stop lock task") { a.stopLockTask() }
        if (!owner) return
        tryIt("status bar") { dpm.setStatusBarDisabled(admin, false) }
        tryIt("keyguard") { dpm.setKeyguardDisabled(admin, false) }
        tryIt("home") { dpm.clearPackagePersistentPreferredActivities(admin, a.packageName) }
    }

    fun resume() { wanted = true; enter() }

    // Undo the kiosk completely: no longer the device owner (another factory reset not needed).
    @Suppress("DEPRECATION")
    fun remove() {
        leave()
        if (owner) tryIt("clear owner") { dpm.clearDeviceOwnerApp(a.packageName) }
        prefs.edit().clear().apply()
    }

    // As device owner, an update installs with no taps; Reopen brings the new version back up.
    // Returns false when it can't (not the owner), and the usual Install screen is used instead.
    fun installSilently(apk: File): Boolean {
        if (!owner) return false
        return try {
            val pi = a.packageManager.packageInstaller
            val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply { setAppPackageName(a.packageName) }
            val id = pi.createSession(params)
            pi.openSession(id).use { s ->
                apk.inputStream().use { input -> s.openWrite("base.apk", 0, apk.length()).use { out -> input.copyTo(out); s.fsync(out) } }
                val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
                val done = PendingIntent.getBroadcast(a, id, Intent(a, UpdateResult::class.java), flags)
                s.commit(done.intentSender)
            }
            true
        } catch (e: Exception) { Log.w(TAG, "silent install", e); false }
    }

    private fun tryIt(what: String, f: () -> Unit) { try { f() } catch (e: Exception) { Log.w(TAG, what, e) } }

    companion object {
        private const val TAG = "399Kiosk"
        // The reader's permissions on Android 11 (location) and 12+ (Bluetooth).
        private val PERMS = arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION, "android.permission.BLUETOOTH_SCAN", "android.permission.BLUETOOTH_CONNECT")
        // Android's installer, allowed in lock task only for the rare update that still asks.
        private val INSTALLERS = arrayOf("com.android.packageinstaller", "com.google.android.packageinstaller")
    }
}

// Needed for the app to be a device owner. It does nothing itself.
class KioskAdmin : DeviceAdminReceiver()

// The result of a silent install. If Android still wants a tap, its screen is shown.
class UpdateResult : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                @Suppress("DEPRECATION")
                val confirm = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT) ?: return
                context.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }
            PackageInstaller.STATUS_SUCCESS -> {}
            else -> Log.w("399Kiosk", "update failed ($status): ${intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)}")
        }
    }
}

// The app was just updated: open the register again (a device owner may start it from here).
class Reopen : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        context.startActivity(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
}
