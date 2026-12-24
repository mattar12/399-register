// Author: Matt Riordan, Troop 399, Evansville, IN. Started December 2026.
// Copyright (c) 2026 Matt Riordan, Troop 399, Evansville, IN. All rights reserved.
// Updates:
//   Dec 24, 2026: first version (cards taken while the Wi-Fi is down).
package org.troop399.register

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

// The tablet's own list of cards taken with no Wi-Fi, plus the leader's dollar limits for them.
//
// Stripe's SDK keeps the actual card data (encrypted) and charges it when the internet is back.
// This list never holds card data. It only remembers which SALE each one belongs to (the sale
// id, "sid"), so that when Stripe answers hours later the tablet can say "the $120 Fraser at
// 3:12 was declined" and not just "a card was declined".
//
// A row: { sid, cents, at, brand, last4, status, pi, error }
//   status "stored"    on the tablet, not charged yet
//          "paid"      sent, and Stripe charged it
//          "declined"  sent, and the bank said no: the troop is out this money
//
//   late true          Stripe charged it, but the tablet had told the cashier it didn't go through
//
// commit() and not apply(): a row must be on disk before the cashier is told "approved", in
// case the battery dies the next second.
class OfflineLog(context: Context) {
    private val prefs = context.getSharedPreferences("offline", Context.MODE_PRIVATE)

    // ---------- the leader's limits (Settings) ----------
    // Off until a leader turns it on: a card taken with no Wi-Fi can be declined later, and then
    // the troop loses the sale, so how much to risk is a leader's choice, never a default.
    val on: Boolean get() = prefs.getBoolean("on", false)
    val capCents: Long get() = prefs.getLong("cap", 0)     // the most for one sale
    val totalCents: Long get() = prefs.getLong("total", 0) // the most waiting on the tablet at once
    fun saveLimits(on: Boolean, cap: Long, total: Long) { prefs.edit().putBoolean("on", on).putLong("cap", cap).putLong("total", total).commit() }

    // ---------- the list ----------
    @Synchronized fun rows(): JSONArray = try { JSONArray(prefs.getString("rows", "[]")) } catch (e: Exception) { JSONArray() }
    @Synchronized fun find(sid: String): JSONObject? { val a = rows(); for (i in 0 until a.length()) if (a.getJSONObject(i).optString("sid") == sid) return a.getJSONObject(i); return null }
    @Synchronized fun storedCount(): Int { val a = rows(); return (0 until a.length()).count { a.getJSONObject(it).optString("status") == "stored" } }

    // Adds a row, or changes the fields given on the row that sale already has.
    @Synchronized fun put(sid: String, fields: JSONObject) {
        val a = rows()
        val row = (find(sid) ?: JSONObject().put("sid", sid).put("at", System.currentTimeMillis()))
        fields.keys().forEach { row.put(it, fields.get(it)) }
        val next = (0 until a.length()).map { a.getJSONObject(it) }.filter { it.optString("sid") != sid } + row
        // Settled rows are dropped once there are more than 200; a card still waiting never is.
        var extra = next.size - 200
        val kept = next.filter { if (extra > 0 && it.optString("status") != "stored") { extra--; false } else true }
        prefs.edit().putString("rows", JSONArray(kept).toString()).commit()
    }

    // ---------- the payment being taken right now ----------
    // How many cards the SDK was holding before this one. If the app dies mid payment, a higher
    // count on the next open means the card was saved after all.
    fun begin(sid: String, cents: Long, before: Int) { prefs.edit().putString("busy", JSONObject().put("sid", sid).put("cents", cents).put("before", before).toString()).commit() }
    fun busy(): JSONObject? = prefs.getString("busy", null)?.let { try { JSONObject(it) } catch (e: Exception) { null } }
    fun end() { prefs.edit().remove("busy").commit() }
}
