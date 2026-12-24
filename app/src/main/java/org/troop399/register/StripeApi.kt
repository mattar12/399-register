// Author: Matt Riordan, Troop 399, Evansville, IN. Dec 6, 2026.
// Copyright (c) 2026 Matt Riordan, Troop 399, Evansville, IN. All rights reserved.
// Updates:
//   Dec 24, 2026: emailed receipts, Stripe's offline switch, settle(); the reader's SDK now makes
//                 the payment (ReaderBridge.kt), so createIntent is gone.
package org.troop399.register

import android.content.Context
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.security.MessageDigest
import java.security.SecureRandom

// The Stripe calls the register needs, made from the tablet with the key kept in this app
// (Matt chose this over a server, Dec 6, 2026: the register is a separate app with nothing on
// Netlify). Best is a restricted key with Terminal and PaymentIntents set to Write and nothing
// else, so a lost tablet can't move money anywhere: roll the key in Stripe if it goes missing.
//
// Sandbox (Matt, Dec 6, 2026: "add the ability to put only the android app in sandbox mode. I'm
// developing this for next year's season and I don't want anything I do on the app and testing
// to actually reflect in this year's sales"): a second key slot that only takes a TEST key. While
// sandbox is on, every Stripe call uses it, so no real card can be charged; the main key stays
// saved and comes back when sandbox goes off. The page keeps sandbox sales off the site.
//
// Everything here blocks: call it off the main thread.
class StripeApi(context: Context) {
    private val prefs = context.getSharedPreferences("stripe", Context.MODE_PRIVATE)

    // ---------- settings: the keys, sandbox and the settings PIN ----------
    val mainKey: String get() = prefs.getString("key", "") ?: ""
    // The sandbox key: one a leader saved on this tablet, else the one built into the app from
    // the GitHub secret (BuildConfig.SANDBOX_KEY, test keys only), so testers never type one.
    val savedTestKey: String get() = prefs.getString("testKey", "") ?: ""
    val testKey: String get() = savedTestKey.ifBlank { BuildConfig.SANDBOX_KEY }
    // A tablet with no key of its own and a built-in sandbox key starts in the sandbox, so a
    // tester's copy never records to the real season (Matt, Dec 6, 2026, about sending the APK to
    // testers). Once switched, the saved choice wins.
    val sandbox: Boolean get() = prefs.getBoolean("sandbox", mainKey.isBlank() && BuildConfig.SANDBOX_KEY.isNotBlank())
    // The key in use: the test key in sandbox, else the main one.
    val key: String get() = if (sandbox) testKey else mainKey
    val mode: String get() = modeOf(key)
    private fun modeOf(k: String) = when { k.contains("_live_") -> "live"; k.contains("_test_") -> "test"; else -> "" }
    val pinSet: Boolean get() = prefs.contains("pinHash")

    fun checkPin(pin: String): Boolean {
        if (!pinSet) return true
        return hash(pin, prefs.getString("pinSalt", "")!!) == prefs.getString("pinHash", "")
    }

    // From the Settings sheet: a new key (blank keeps the saved one) and a new PIN (blank keeps
    // it). The PIN is required once there is a key, so only leaders can change it later.
    fun save(oldPin: String, newKey: String, newPin: String): JSONObject {
        if (pinSet && !checkPin(oldPin)) return err("Wrong settings PIN.")
        if (newKey.isNotBlank()) {
            if (newKey.startsWith("pk_")) return err("That's the publishable key (pk_). Use a restricted key (rk_) or the secret key (sk_).")
            if (!Regex("^(sk|rk)_(test|live)_[A-Za-z0-9]{16,250}$").matches(newKey)) return err("That doesn't look like a Stripe key. It starts rk_live_, rk_test_, sk_live_ or sk_test_.")
        }
        if (newPin.isNotBlank() && !Regex("^\\d{4}$").matches(newPin)) return err("The settings PIN is 4 digits.")
        if (!pinSet && newPin.isBlank()) return err("Pick a 4 digit settings PIN, so only leaders can change this.")
        // A new key is tried before it's kept, so a typo never replaces a working key.
        if (newKey.isNotBlank()) {
            try { call("GET", "/terminal/locations", mapOf("limit" to "1"), keyOverride = newKey) }
            catch (e: StripeError) { return err(if (e.status == 401) "Stripe refused that key. Copy it again from the Stripe Dashboard." else if (e.status == 403) "That key isn't allowed to use Terminal. In Stripe, give the restricted key Terminal: Write and PaymentIntents: Write." else "Couldn't check the key: ${e.message}") }
            catch (e: IOException) { return err("No internet. The key can't be checked without the Wi-Fi.") }
            prefs.edit().putString("key", newKey).apply()
        }
        if (newPin.isNotBlank()) {
            val salt = ByteArray(16).also { SecureRandom().nextBytes(it) }.joinToString("") { "%02x".format(it) }
            prefs.edit().putString("pinSalt", salt).putString("pinHash", hash(newPin, salt)).apply()
        }
        return JSONObject().put("ok", true).put("message", if (newKey.isNotBlank()) "Saved. ${if (modeOf(newKey) == "live") "Live: real cards." else "Test mode: no real money."}" else "Saved.")
    }

    // The sandbox's own key: test keys only (rk_test_ or sk_test_), checked with Stripe first.
    fun saveTestKey(oldPin: String, newKey: String): JSONObject {
        if (!checkPin(oldPin)) return err("Wrong settings PIN.")
        if (!Regex("^(sk|rk)_test_[A-Za-z0-9]{16,250}$").matches(newKey)) return err(if (newKey.contains("_live_")) "The sandbox only takes a test key (rk_test_ or sk_test_), so no real card can be charged." else "That doesn't look like a Stripe test key. It starts rk_test_ or sk_test_.")
        try { call("GET", "/terminal/locations", mapOf("limit" to "1"), keyOverride = newKey) }
        catch (e: StripeError) { return err(if (e.status == 401) "Stripe refused that key. Copy it again from the Stripe Dashboard (Test mode)." else "Couldn't check the key: ${e.message}") }
        catch (e: IOException) { return err("No internet. The key can't be checked without the Wi-Fi.") }
        prefs.edit().putString("testKey", newKey).apply()
        return JSONObject().put("ok", true).put("message", "Sandbox test key saved.")
    }

    // On or off, behind the settings PIN.
    fun setSandbox(pin: String, on: Boolean): JSONObject {
        if (!checkPin(pin)) return err("Wrong settings PIN.")
        // Leaving the sandbox means real sales: only on a tablet with its own Stripe key saved.
        if (!on && mainKey.isBlank()) return err("This tablet stays in the sandbox until a leader saves its own Stripe key above.")
        prefs.edit().putBoolean("sandbox", on).apply()
        return JSONObject().put("ok", true).put("message", if (on) "Sandbox on. Nothing goes to the tree lot's records." else "Sandbox off. Sales are recorded again.")
    }

    // ---------- the app PIN ----------
    // Matt, Dec 6, 2026: "We also need to pin protect the app." Everyone at the
    // lot types it to open the app; the settings PIN stays the leaders' own. It's set on the tablet
    // (Settings) and kept here as a salted hash, never in the code: the GitHub repo is public.
    val appPinSet: Boolean get() = prefs.contains("appPinHash")
    fun checkAppPin(pin: String): Boolean = !appPinSet || hash(pin, prefs.getString("appPinSalt", "")!!) == prefs.getString("appPinHash", "")
    // A new app PIN (4 digits), or blank to turn the lock off. Behind the settings PIN.
    fun saveAppPin(settingsPin: String, newPin: String): JSONObject {
        if (!pinSet) return err("Save a settings PIN first.")
        if (!checkPin(settingsPin)) return err("Wrong settings PIN.")
        if (newPin.isBlank()) { prefs.edit().remove("appPinHash").remove("appPinSalt").apply(); return JSONObject().put("ok", true).put("message", "App PIN off. The app opens without one.") }
        if (!Regex("^\\d{4}$").matches(newPin)) return err("The app PIN is 4 digits.")
        val salt = ByteArray(16).also { SecureRandom().nextBytes(it) }.joinToString("") { "%02x".format(it) }
        prefs.edit().putString("appPinSalt", salt).putString("appPinHash", hash(newPin, salt)).apply()
        return JSONObject().put("ok", true).put("message", "App PIN saved. Everyone types it to open the app.")
    }

    private fun err(m: String) = JSONObject().put("ok", false).put("error", m)
    private fun hash(pin: String, salt: String) = MessageDigest.getInstance("SHA-256").digest("$salt:$pin".toByteArray()).joinToString("") { "%02x".format(it) }

    // ---------- talking to Stripe ----------
    class StripeError(val status: Int, val code: String, message: String) : Exception(message)

    fun call(method: String, path: String, params: Map<String, String> = emptyMap(), idem: String? = null, keyOverride: String? = null): JSONObject {
        val k = keyOverride ?: key
        if (k.isBlank()) throw StripeError(0, "no-key", "No Stripe key yet. Add it in Settings.")
        val form = params.entries.joinToString("&") { "${URLEncoder.encode(it.key, "UTF-8")}=${URLEncoder.encode(it.value, "UTF-8")}" }
        val url = URL("https://api.stripe.com/v1$path" + if (method == "GET" && form.isNotEmpty()) "?$form" else "")
        val c = url.openConnection() as HttpURLConnection
        try {
            c.requestMethod = method
            c.connectTimeout = 12000; c.readTimeout = 20000
            c.setRequestProperty("Authorization", "Bearer $k")
            c.setRequestProperty("Stripe-Version", "2024-06-20")
            if (idem != null) c.setRequestProperty("Idempotency-Key", idem)
            if (method != "GET") {
                c.doOutput = true
                c.setRequestProperty("Content-Type", "application/x-www-form-urlencoded")
                c.outputStream.use { it.write(form.toByteArray()) }
            }
            val code = c.responseCode
            val text = (if (code in 200..299) c.inputStream else c.errorStream)?.bufferedReader()?.use { it.readText() } ?: "{}"
            val json = try { JSONObject(text) } catch (e: Exception) { JSONObject() }
            if (code !in 200..299) {
                val e = json.optJSONObject("error")
                throw StripeError(code, e?.optString("code") ?: "", e?.optString("message")?.ifBlank { null } ?: "Stripe answered $code")
            }
            return json
        } finally { c.disconnect() }
    }

    // The Terminal location readers register to: saved, else the account's own (the one named
    // LOCATION_NAME, else the first), else one made here. Kept per mode (test and live are
    // separate in Stripe), so switching sandbox never sends a reader to the wrong one.
    fun locationId(): String {
        val pref = "location_$mode"
        prefs.getString(pref, null)?.let { return it }
        val list = call("GET", "/terminal/locations", mapOf("limit" to "10")).optJSONArray("data")
        var id: String? = null
        if (list != null) {
            for (i in 0 until list.length()) if (list.getJSONObject(i).optString("display_name") == LOCATION_NAME) id = list.getJSONObject(i).getString("id")
            if (id == null && list.length() > 0) id = list.getJSONObject(0).getString("id")
        }
        if (id == null) id = call("POST", "/terminal/locations", mapOf(
            "display_name" to LOCATION_NAME, "address[line1]" to "Troop 399 Christmas Tree Lot",
            "address[city]" to "Evansville", "address[state]" to "IN", "address[postal_code]" to "47712", "address[country]" to "US",
        ), idem = "loc-$mode-v1").getString("id")
        prefs.edit().putString(pref, id).apply()
        return id!!
    }
    fun forgetLocation() = prefs.edit().remove("location_$mode").apply()

    fun connectionToken(): String = call("POST", "/terminal/connection_tokens", mapOf("location" to locationId())).getString("secret")

    fun cancelIntent(id: String) = try { call("POST", "/payment_intents/$id/cancel") } catch (e: Exception) { JSONObject() }

    // What was really paid: status, amount, and the card's brand and last 4.
    fun intent(id: String): JSONObject {
        val pi = call("GET", "/payment_intents/$id", mapOf("expand[]" to "latest_charge"))
        val cp = pi.optJSONObject("latest_charge")?.optJSONObject("payment_method_details")?.optJSONObject("card_present")
        val st = pi.optString("status")
        return JSONObject().put("pi", id).put("paid", st == "succeeded" || st == "requires_capture").put("status", st)
            .put("amount", pi.optLong("amount")).put("brand", cp?.optString("brand") ?: "").put("last4", cp?.optString("last4") ?: "")
    }

    // The final word on a payment whose answer never arrived (the Wi-Fi dropped partway). If it
    // isn't paid it's canceled and asked about again, so afterward it can never be charged late.
    // Anything still undecided is an error: the caller must not take the money a second time.
    fun settle(id: String): JSONObject {
        var v = intent(id)
        if (!v.optBoolean("paid") && v.optString("status") != "canceled") { cancelIntent(id); v = intent(id) }
        if (!v.optBoolean("paid") && v.optString("status") != "canceled") throw StripeError(0, "unsettled", "Stripe hasn't decided this payment yet (${v.optString("status")}).")
        return v
    }

    // Stripe emails its own receipt when a paid PaymentIntent is given an address. It already
    // holds every line the card networks require. Test payments never send an email.
    fun emailReceipt(pi: String, email: String) { call("POST", "/payment_intents/$pi", mapOf("receipt_email" to email)) }

    // Stripe refuses cards without internet until "offline mode" is on for the reader's location.
    // It's a Terminal configuration: the location's own one is changed, or one is made for it, so
    // nothing else in the troop's Stripe account changes.
    fun enableOffline() {
        val loc = locationId()
        val own = call("GET", "/terminal/locations/$loc").let { if (it.isNull("configuration_overrides")) "" else it.optString("configuration_overrides") }
        if (own.isNotBlank()) { call("POST", "/terminal/configurations/$own", mapOf("offline[enabled]" to "true")); return }
        val made = call("POST", "/terminal/configurations", mapOf("name" to LOCATION_NAME, "offline[enabled]" to "true")).getString("id")
        call("POST", "/terminal/locations/$loc", mapOf("configuration_overrides" to made))
    }

    companion object { const val LOCATION_NAME = "Troop 399 Tree Lot" }
}
