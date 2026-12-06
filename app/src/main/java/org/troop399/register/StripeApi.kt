// Author: Matt Riordan, Troop 399, Evansville, IN. Dec 6, 2026.
// Copyright (c) 2026 Matt Riordan, Troop 399, Evansville, IN. All rights reserved.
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
// Everything here blocks: call it off the main thread.
class StripeApi(context: Context) {
    private val prefs = context.getSharedPreferences("stripe", Context.MODE_PRIVATE)

    // ---------- settings: the key and the settings PIN ----------
    val key: String get() = prefs.getString("key", "") ?: ""
    val mode: String get() = when { key.contains("_live_") -> "live"; key.contains("_test_") -> "test"; else -> "" }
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
            val oldMode = mode
            prefs.edit().putString("key", newKey).apply()
            if (mode != oldMode) prefs.edit().remove("location").apply()
        }
        if (newPin.isNotBlank()) {
            val salt = ByteArray(16).also { SecureRandom().nextBytes(it) }.joinToString("") { "%02x".format(it) }
            prefs.edit().putString("pinSalt", salt).putString("pinHash", hash(newPin, salt)).apply()
        }
        return JSONObject().put("ok", true).put("message", if (newKey.isNotBlank()) "Saved. ${if (mode == "live") "Live: real cards." else "Test mode: no real money."}" else "Saved.")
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
    // LOCATION_NAME, else the first), else one made here. Kept per mode.
    fun locationId(): String {
        prefs.getString("location", null)?.let { return it }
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
        prefs.edit().putString("location", id).apply()
        return id!!
    }
    fun forgetLocation() = prefs.edit().remove("location").apply()

    fun connectionToken(): String = call("POST", "/terminal/connection_tokens", mapOf("location" to locationId())).getString("secret")

    // One PaymentIntent per sale and amount: a retry gets the same one back, never a second charge.
    fun createIntent(sid: String, amount: Long, summary: String): JSONObject = call("POST", "/payment_intents", mapOf(
        "amount" to amount.toString(), "currency" to "usd", "payment_method_types[]" to "card_present",
        "capture_method" to "automatic", "description" to summary.take(200).ifBlank { "Tree lot sale" },
        "statement_descriptor_suffix" to "TREES", "metadata[sid]" to sid, "metadata[app]" to "399 Trees",
    ), idem = "pi-$sid-$amount")

    fun cancelIntent(id: String) = try { call("POST", "/payment_intents/$id/cancel") } catch (e: Exception) { JSONObject() }

    // What was really paid: status, amount, and the card's brand and last 4.
    fun intent(id: String): JSONObject {
        val pi = call("GET", "/payment_intents/$id", mapOf("expand[]" to "latest_charge"))
        val cp = pi.optJSONObject("latest_charge")?.optJSONObject("payment_method_details")?.optJSONObject("card_present")
        val st = pi.optString("status")
        return JSONObject().put("pi", id).put("paid", st == "succeeded" || st == "requires_capture").put("status", st)
            .put("amount", pi.optLong("amount")).put("brand", cp?.optString("brand") ?: "").put("last4", cp?.optString("last4") ?: "")
    }

    companion object { const val LOCATION_NAME = "Troop 399 Tree Lot" }
}
