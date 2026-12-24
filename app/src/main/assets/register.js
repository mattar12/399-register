// Author: Matt Riordan, Troop 399, Evansville, IN. Dec 6, 2026.
// Copyright (c) 2026 Matt Riordan, Troop 399, Evansville, IN. All rights reserved.
// Updates:
//   Dec 24, 2026: cards with no Wi-Fi up to a leader's dollar limits, emailed card receipts, an
//                 Update reader button, and "not sure" payments settled by themselves.
//
// 399 Trees (Dec 6, 2026; first named 399 Register, renamed the same day, Matt: "i dont like
// 'register'....make it something like 399 Trees"): the tree lot's tablet register, a separate
// Android app. Matt: "i
// have a 8' galaxy tablet sm-t290 that i want to make into a POS terminal for the tree lot. I
// want to be able to actually charge customers cards with the tablet ... Model the PoS system
// after the sales calculator that is already designed, but format improve it and make it fit
// this tablet." Then: "I do not want this POS app to be deployed to netlify at all. This should
// be a totally separate android app." He chose: Stripe and a Bluetooth Stripe Reader M2; the
// Stripe key kept on the tablet; the register reads the tree lot site and records sales there,
// with no change to the site; the cashier is picked from who's clocked in.
//
// This page ships inside the APK (app/src/main/assets). MainActivity serves it at
// https://399trees.netlify.app/_register/ from the APK, so its fetches to /api/... are the live
// site's own public API, the same calls the phone's Sale Calculator makes:
//   GET  /api/pos          the items and prices (the timesheet's Pricing tab), and every tree
//                          SKU: size, price range, tag color (added to the site Dec 6, 2026)
//   GET  /api/clocked-in   who's clocked in, for the cashier picker
//   POST /api/sales        record a finished sale (needs the cashier clocked in), and Undo
// The site changed once for this app (Dec 6, 2026, Matt chose it): /api/pos lists the tree SKUs,
// and a tree line in a sale may name its size and tag, which the site then counts it by.
//
// Same rules as the phone's Sale Calculator (pos.js on the site): trees are Fraser or Balsam
// plus the tag price; everything else is one tap; long press takes one off; Misc is typed; no
// tax; adding up records nothing; Clear is two taps; a sale is recorded only when it's paid.
// Two more here (Matt, Dec 6, 2026):
//   Tag check: "After entering the price for a tree, it should ask to confirm if it is the tag
//   color that is expected based on that price range. If it is not, the user can select a new
//   tag color." The SKU whose range holds the price (else the nearest, the site's own rule) is
//   asked about; any other SKU of that kind can be picked instead. The line carries its size
//   and tag, and the site takes the tree off that size's inventory. Not sure? The suggested tag
//   is used (same day: "if the user is unsure, then they should just assume the suggested tag is
//   correct").
//   Tip (Matt, Dec 6, 2026: "we need to add a 'Tip' item also for when customers give us a tip"):
//   a typed amount like Misc, recorded as the item "Tip".
//   Cashier (same day: "the cashier can only be an adult. Choose from adults that are currently
//   clocked in"): the picker lists adults only; a scout saved as cashier before is dropped.
//   Sandbox ("add the ability to put only the android app in sandbox mode. I'm developing this
//   for next year's season and I don't want anything I do on the app and testing to actually
//   reflect in this year's sales"): a switch in Settings (PIN). While on, sales and VIP sign-ups
//   stay on the tablet (reg.sbx.log, reg.sbx.vip) and never reach the site; cards use the
//   sandbox's own Stripe TEST key (StripeApi.kt), so no real card is charged. The site is still
//   read (prices, SKUs, who's clocked in): reading changes nothing there. A striped bar says so.
//   App PIN ("We also need to pin protect the app. ..."): the app opens locked
//   when a leader has set an app PIN in Settings, and locks again after 30 minutes with no taps
//   or when it comes back after 2 minutes in the background. Never during a card payment. The
//   PIN is set on the tablet, not written in this code: the GitHub repo is public. Five wrong
//   tries wait 30 seconds. The sale on the register is kept while locked.
//   Swag (Matt, Dec 6, 2026: "there are multiple price points for 'swag'. 20,25,30,35 & 40. After
//   choosing swag, then choose the type of swag"; "Jingle bell swag is $35"): every item with
//   "swag" in its name (from the site's price list) is one Swag button; tapping it asks which.
//   New types are added on the site's price list (Sale Calculator > edit, or the Pricing tab)
//   with "swag" in the name; nothing here changes.
//   Tree disposal (same day: "If someone purchases tree disposal, bring this form up to get their
//   details"): a paid sale with an item named like "Tree Disposal" asks for the pickup sign-up,
//   the troop's Google Form (DISPOSAL_FORM): show its QR code for the customer's phone, or open
//   it on the tablet. The answers go to that form's own sheet, not this app.
//   Misc note (same day: "When adding a misc item, add a place for a note to say what the sale was
//   for"): optional; the line is named "Misc: <note>" so the note shows on the site's Sales.
//   Add-ons (same day: "When a tree is entered, pop up a box with the tree accessories and ask if
//   they need to add any of those on their order. When a wreath is added, ask if they need a
//   wreath hanger"): after each tree, the site's Tree Accessory items (and Tree Disposal) to tap;
//   after a wreath, Add a wreath hanger? unless the sale already has one per wreath.
//   Kiosk build (same day: "Can we have an app version and a kiosk version?"): 399 Trees Kiosk is
//   a separate app made from this code (Kiosk.kt). Settings shows its state and lets a leader step
//   out of kiosk mode, back in, or remove it. As the tablet's device owner it updates with no
//   taps: once an update is downloaded, it installs when the register has sat idle with no sale
//   for 3 minutes, and the app reopens by itself.
//   VIP list: "If a sale includes a tree 10ft+ (based on the sku), display a question asking if
//   the customer would like to be added to our VIP tree list. If yes, offer the qr code, or the
//   form to enter customer details." Asked once the sale is paid. The QR is the site's /join
//   code (a copy ships in the APK so it shows with no Wi-Fi); the form posts the site's public
//   /api/vip "add", the same as the VIP tab's Add a VIP, with the cashier as who added them.
//
// Card, through window.RegisterApp (ReaderBridge.kt): charge(sid, cents, summary) makes the
// Stripe PaymentIntent on the tablet (an earlier try at the same sale is settled first, so a
// retry never charges twice), takes the card on the reader, then asks Stripe what was paid
// and reports the card's brand and last 4. The sale is recorded only on "succeeded". A payment
// in flight is kept in reg.paying, so if the app closes mid-payment the next open asks Stripe
// and records it if it went through.
//
// Dec 24, 2026 (Matt approved the plan that day):
//   No Wi-Fi: the app may save a card on the tablet and charge it when the internet is back
//   (OfflineLog.kt), only within the limits a leader typed in Settings. The sale is recorded like
//   any card sale. If the bank declines it later, a gold notice stays up until a leader deals with it.
//   Not sure: when the answer from Stripe never arrives, the page never says "failed" (the card may
//   have been charged). Check again asks Stripe; Set it aside keeps it in reg.unsure and asks every
//   minute, then records the sale or says it wasn't charged.
//   Receipt: Approved offers Email a receipt. Stripe writes and sends it; the address waits in
//   reg.rcptq only until Stripe has it.
// Without the app (a plain browser, for testing) Card is run on a reader by hand, like the phone.
//
// Recorded sales go through reg.salesq (no internet never holds up the line) and are also kept
// on the tablet in reg.log (Today on this tablet: totals, and each card's brand and last 4).
// Built with textContent only.
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const getJ = (k) => { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch { return null; } };
  const setJ = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  function el(tag, props = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === "class") n.className = v; else if (k === "text") n.textContent = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? "" : v);
    }
    for (const c of kids.flat(Infinity)) if (c != null && c !== false) n.append(c);
    return n;
  }
  const icon = (name, cls = "") => el("span", { class: `ms${cls ? ` ${cls}` : ""}`, "aria-hidden": "true", text: name });
  const money = (c) => `$${(c / 100).toFixed(c % 100 ? 2 : 0).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
  const cents = (d) => Math.round(Number(d) * 100);
  const buzz = (p) => { if (navigator.vibrate) try { navigator.vibrate(p); } catch {} };
  const newSid = () => { const a = new Uint8Array(12); crypto.getRandomValues(a); return btoa(String.fromCharCode(...a)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : "xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx".replace(/x/g, () => ((Math.random() * 16) | 0).toString(16)));
  // This tablet's id, sent as x-device-id like a phone's: the site limits and undoes sales per device.
  const device = () => { let d = getJ("lt.device"); if (!d) { d = uuid(); setJ("lt.device", d); } return String(d); };
  const devHdr = () => ({ "x-device-id": device() });
  const lotDay = (iso) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
  const native = window.RegisterApp || null;
  const fromApp = (f, fallback = null) => { try { return JSON.parse(f()); } catch { return fallback; } };
  const TREES = ["Fraser", "Balsam"];

  async function api(path, body, { timeout = 15000 } = {}) {
    const r = await fetch(path, { method: body ? "POST" : "GET", cache: "no-store", credentials: "same-origin", headers: { ...(body ? { "content-type": "application/json" } : {}), ...devHdr() }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout ? AbortSignal.timeout(timeout) : undefined });
    const d = await r.json().catch(() => ({}));
    return { ...d, ok: r.ok && d.ok !== false, status: r.status };
  }

  // ---------- state ----------
  let items = getJ("reg.items") || [];
  // Every tree SKU from /api/pos: [{ kind, size, price, tag, low, high }] (kept for no Wi-Fi).
  let skus = Array.isArray(getJ("reg.skus")) ? getJ("reg.skus") : [];
  let cart = Array.isArray(getJ("reg.cart")) ? getJ("reg.cart") : []; // { k: tree|item, name, each, qty, size?, tag? }
  const saveCart = () => setJ("reg.cart", cart);
  const total = () => cart.reduce((a, x) => a + x.each * x.qty, 0);
  const count = () => cart.reduce((a, x) => a + x.qty, 0);
  let cashier = getJ("reg.cashier"); // { name, role: "adult" }
  if (cashier && cashier.role !== "adult") { cashier = null; setJ("reg.cashier", null); } // adults only (Dec 6, 2026)
  let onLot = getJ("reg.onlot") || null; // { adults: [{name}], scouts: [{name}], at }
  // The app's Stripe settings: { keySet, mode: test | live, pinSet }. Never the key.
  const appStatus = () => (native ? fromApp(() => native.status(), {}) : {});
  let stripe = appStatus();
  // In the app the switch lives with the keys (StripeApi.kt); in a browser, on this page only.
  const sandboxOn = () => (native ? !!stripe.sandbox : !!getJ("reg.sandbox"));
  // Where this mode's own tablet log is kept: sandbox sales never mix with real ones.
  const LOGK = () => (sandboxOn() ? "reg.sbx.log" : "reg.log");
  let listState = items.length ? "ok" : "loading";
  let reader = { status: native ? "disconnected" : "none" };
  let clearArmed = false, clearTimer = null;
  let last = getJ(sandboxOn() ? "reg.sbx.last" : "reg.last");
  const LASTK = () => (sandboxOn() ? "reg.sbx.last" : "reg.last");
  // A newer app on GitHub (Updater.kt): { available, version, current, url } from checkUpdate().
  let update = null, updateProgress = null, updateSheetOpen = false;

  // ---------- toast ----------
  let toastTimer = null;
  function toast(text, ms = 3200, act = null) {
    const t = $("#reg-toast");
    t.replaceChildren(...[el("span", { text }), act ? el("button", { type: "button", class: "reg-toast-act", onclick: () => { t.hidden = true; act.run(); } }, act.label) : null].filter(Boolean));
    t.hidden = false; clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, ms);
  }

  // ---------- sheets ----------
  const dlg = $("#reg-sheet"), body = $("#reg-sheet-body");
  let sheetLock = false; // a card payment in progress can't be closed by tapping outside or Back
  let readerSheetOpen = false;
  function openSheet(kids, cls = "") {
    readerSheetOpen = false; updateSheetOpen = false; linesSheetOpen = false;
    body.replaceChildren(...kids.flat().filter(Boolean));
    dlg.className = `reg-sheet${cls ? ` ${cls}` : ""}`;
    if (!dlg.open) (dlg.showModal ? dlg.showModal() : dlg.setAttribute("open", ""));
  }
  const closeSheet = () => { after = null; sheetLock = false; readerSheetOpen = false; updateSheetOpen = false; linesSheetOpen = false; if (dlg.open) dlg.close(); };
  dlg.addEventListener("click", (e) => { if (e.target === dlg && !sheetLock) closeSheet(); });
  dlg.addEventListener("cancel", (e) => { if (sheetLock) e.preventDefault(); });
  const sheetH = (ic, text) => el("h2", { id: "reg-sheet-h", class: "reg-sheet-h", tabindex: "-1" }, ic ? icon(ic) : null, text);
  const ghost = (text, fn) => el("button", { type: "button", class: "btn btn-ghost reg-wide", onclick: fn }, text);

  function keypad(onChange, max = 9999) {
    let v = "";
    const press = (k) => {
      if (k === "C") v = ""; else if (k === "⌫") v = v.slice(0, -1);
      else if ((v + k).replace(/^0+/, "").length <= String(max).length && Number(v + k) <= max) v = (v + k).replace(/^0+(?=\d)/, "");
      onChange(v ? Number(v) : 0);
    };
    return el("div", { class: "reg-keys" }, ["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "⌫"].map((k) => el("button", { type: "button", class: `reg-key${/[C⌫]/.test(k) ? " fn" : ""}`, "aria-label": k === "C" ? "Clear" : k === "⌫" ? "Delete" : k, onclick: () => press(k) }, k === "⌫" ? icon("backspace") : k)));
  }

  // ---------- the sale ----------
  function add(line) {
    const same = cart.find((x) => x.k === line.k && x.name === line.name && x.each === line.each && (x.size || "") === (line.size || ""));
    if (same) same.qty += 1; else cart.push({ ...line, qty: 1 });
    saveCart(); paint(); buzz(12);
  }
  function setQty(i, q) { if (q <= 0) cart.splice(i, 1); else cart[i].qty = q; saveCart(); paint(); }
  function takeOne(name, label = name) {
    // "Misc" covers every Misc line, noted or not (the last one added comes off first).
    const is = (x) => x.k === "item" && (name === "Misc" ? /^Misc(:|$)/.test(x.name) : x.name === name);
    let i = -1;
    cart.forEach((x, j) => { if (is(x)) i = j; });
    if (i < 0) return;
    const left = cart.filter(is).reduce((a, x) => a + x.qty, 0) - 1;
    setQty(i, cart[i].qty - 1); buzz([20, 40, 20]);
    toast(left ? `${label}: one off, ${left} left` : `${label} taken off`);
  }
  const LP_MS = 500;
  let lpAt = 0;
  function longPress(btn, fn) {
    let t = null, x0 = 0, y0 = 0;
    const stop = () => { clearTimeout(t); t = null; };
    btn.addEventListener("pointerdown", (e) => { x0 = e.clientX; y0 = e.clientY; stop(); t = setTimeout(() => { t = null; lpAt = Date.now(); fn(); }, LP_MS); });
    btn.addEventListener("pointermove", (e) => { if (t && Math.hypot(e.clientX - x0, e.clientY - y0) > 12) stop(); });
    for (const ev of ["pointerup", "pointerleave", "pointercancel"]) btn.addEventListener(ev, stop);
    btn.addEventListener("contextmenu", (e) => e.preventDefault());
    return btn;
  }
  const justPressed = () => Date.now() - lpAt < 700;
  function clearSale() {
    if (!clearArmed) {
      clearArmed = true; paint();
      clearTimeout(clearTimer); clearTimer = setTimeout(() => { clearArmed = false; paint(); }, 4000);
      return;
    }
    clearArmed = false; clearTimeout(clearTimer);
    cart = []; saveCart(); paint(); toast("Cleared. Nothing was recorded.");
  }
  // "Fraser 10–11 ft tree" when the size is known, else "Fraser tree".
  const lineName = (x) => (x.k === "tree" ? `${x.name}${x.size ? ` ${x.size}` : ""} tree` : x.name);
  const summaryOf = (lines) => lines.map((x) => `${x.qty > 1 ? `${x.qty} x ` : ""}${lineName(x)}`).join(", ");
  // What goes to the site for each line: the size and tag only on trees that have them.
  const wire = ({ k, name, each, qty, size, tag }) => ({ k, name, each, qty, ...(k === "tree" && size ? { size } : {}), ...(k === "tree" && tag ? { tag } : {}) });
  const treeish = (c) => /accessor|^tree/i.test(c);
  function groups(list) {
    const by = new Map();
    for (const x of list) {
      const c = String(x.category || "").trim(), k = c.toLowerCase();
      if (!by.has(k)) by.set(k, { name: c, items: [] });
      by.get(k).items.push(x);
    }
    const named = [...by.entries()].filter(([k]) => k);
    const loose = by.get("");
    const out = [...named.filter(([, g]) => treeish(g.name)), ...named.filter(([, g]) => !treeish(g.name))].map(([, g]) => g);
    if (loose) out.push({ name: out.length ? "Other" : "Everything else", items: loose.items });
    return out;
  }

  // ---------- recording ----------
  const queue = () => (Array.isArray(getJ("reg.salesq")) ? getJ("reg.salesq") : []);
  const UNDO_MS = 5000;
  // The tablet's own log (Today on this tablet), last 400 sales; the site's Sales is the record.
  function logSale(sale, card = null) {
    const log = (Array.isArray(getJ(LOGK())) ? getJ(LOGK()) : []).filter((x) => x.sid !== sale.sid);
    log.push({ sid: sale.sid, at: sale.at, total: sale.total, pay: sale.pay, by: sale.by, what: summaryOf(sale.lines), trees: sale.lines.filter((x) => x.k === "tree").reduce((a, x) => a + x.qty, 0), ...(card ? { card } : {}) });
    setJ(LOGK(), log.slice(-400));
  }
  function record(pay, extra = {}, lines = cart, sid = newSid()) {
    const t = lines.reduce((a, x) => a + x.each * x.qty, 0);
    const sale = { sid, at: extra.at || new Date().toISOString(), lines: lines.map(wire), total: t, pay, given: extra.given ?? null,
      by: cashier?.name || "", role: cashier?.role || "" };
    // Sandbox: kept in the tablet's sandbox log only. Never queued, so never sent to the site.
    if (!sandboxOn() && !queue().some((x) => x.sid === sale.sid)) setJ("reg.salesq", [...queue(), sale]);
    logSale(sale, extra.card || null);
    last = { sid: sale.sid, total: t, pay, at: sale.at, undone: false, ...(sandboxOn() ? { sandbox: true } : {}) }; setJ(LASTK(), last);
    if (lines === cart) { cart = []; saveCart(); }
    paint(); flush();
    return sale;
  }
  // Undo (cash, and a card run by hand): waiting to send, it leaves the queue; already sent, the
  // site voids it (same device, within a minute). A card the reader charged is never undone
  // here: the money moved, so a leader voids it in Sales and refunds it in Stripe.
  async function undo(sale) {
    if (flushP) await flushP.catch(() => {});
    const done = (text) => {
      last = { ...(last || {}), sid: sale.sid, undone: true }; setJ(LASTK(), last);
      setJ(LOGK(), (getJ(LOGK()) || []).map((x) => (x.sid === sale.sid ? { ...x, undone: true } : x)));
      paint(); toast(text);
    };
    if (sandboxOn()) return done("Sandbox sale undone.");
    if (queue().some((x) => x.sid === sale.sid)) { setJ("reg.salesq", queue().filter((x) => x.sid !== sale.sid)); return done("Sale undone. Nothing was recorded."); }
    try {
      const d = await api("/api/sales", { action: "undo", sid: sale.sid, day: lotDay(sale.at) });
      if (d.ok) return done("Sale undone. It's not counted.");
      toast(d.error || "Couldn't undo it. Ask a leader to void it in Sales.");
    } catch { toast("No internet. Ask a leader to void it in Sales."); }
  }
  let flushP = null, sendFailed = false;
  function flush() {
    if (flushP) return flushP;
    flushP = (async () => {
      sendFailed = false;
      for (const s of queue()) {
        if (!queue().some((x) => x.sid === s.sid)) continue;
        let r;
        try { r = await fetch("/api/sales", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json", ...devHdr() }, body: JSON.stringify(s), signal: AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined }); }
        catch { sendFailed = true; break; }
        // 409: the cashier wasn't clocked in at that moment (the clock-in may still be on its
        // way). Kept and tried again; after five the site records it, flagged for a leader.
        if (r.status === 409) { setJ("reg.salesq", queue().map((x) => (x.sid === s.sid ? { ...x, refused: true } : x))); continue; }
        if (!(r.ok || r.status === 400)) { sendFailed = true; break; }
        setJ("reg.salesq", queue().filter((x) => x.sid !== s.sid));
      }
    })().finally(() => { flushP = null; paintWaiting(); });
    return flushP;
  }
  addEventListener("online", () => { flush(); sendVips(); settleUnsure(); sendReceipts(); });
  setInterval(() => { flush(); sendVips(); settleUnsure(); sendReceipts(); }, 60e3);
  function waitingText() {
    const q = queue(), n = q.length;
    const slow = sendFailed || q.some((x) => Date.now() - Date.parse(x.at || "") >= 5000);
    const refused = q.filter((x) => x.refused).length;
    const c = offline.count || 0, u = unsure().length;
    return [u ? `${u} card payment${u === 1 ? "" : "s"} set aside. Checking with Stripe when there's internet.` : "",
      c ? `${c} card${c === 1 ? "" : "s"} (${money(offline.cents || 0)}) saved on this tablet, charging when there's Wi-Fi. Keep the tablet on.${offlineErr ? ` Last try: ${offlineErr}` : ""}` : "",
      n && slow ? `${n} sale${n === 1 ? "" : "s"} saved on this tablet, sending when there's internet.` : "", refused ? `${refused} waiting on a clock-in: the cashier wasn't clocked in.` : ""].filter(Boolean).join(" ");
  }
  function paintWaiting() { const w = $("#reg-waiting"); if (w) { const t = waitingText(); w.textContent = t; w.hidden = !t; } }

  // ---------- loading from the site ----------
  async function loadItems() {
    try {
      const r = await fetch("/api/pos", { cache: "no-cache", credentials: "same-origin" });
      const d = await r.json();
      if (r.ok && Array.isArray(d.items)) { items = d.items; setJ("reg.items", items); listState = "ok"; } else if (!items.length) listState = "failed";
      if (r.ok && Array.isArray(d.trees) && d.trees.length) { skus = d.trees; setJ("reg.skus", skus); }
    } catch { if (!items.length) listState = "failed"; }
    paint();
  }
  async function loadOnLot() {
    try {
      const r = await fetch(`/api/clocked-in?f=${Date.now()}`, { credentials: "same-origin", headers: devHdr(), signal: AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined });
      if (r.ok) { const d = await r.json(); onLot = { adults: (d.adults || []).map((p) => ({ name: p.name })), scouts: (d.scouts || []).map((p) => ({ name: p.name })), at: Date.now() }; setJ("reg.onlot", onLot); }
    } catch {}
    paint();
  }
  const cashierOn = () => !onLot || !cashier ? null : onLot.adults.some((p) => p.name === cashier.name);

  // ---------- the card reader ----------
  // From the app: { type: "reader", status, battery, serial, simulated, progress, message }
  // | { type: "prompt", text } | { type: "intent", pi } | { type: "payment", status, pi, brand, last4, error }
  // | { type: "check", sid, pi, paid, offline, amount, brand, last4, error }
  // | { type: "offline", on, cap, total, count, cents, online, rows, error } | { type: "receipt", sid, ok, bad, wait, error }.
  let payHandler = null, reconnectAfter = false;
  const checks = new Map(); // sale id -> what to do with checkSale's answer
  window.__regEvent = (raw) => {
    let e; try { e = typeof raw === "string" ? JSON.parse(raw) : raw; } catch { return; }
    if (e.type === "reader") {
      reader = { ...reader, update: null, ...e }; paintReader(); if (readerSheetOpen) readerSheet();
      // After a key switch (sandbox on or off) the app drops the reader; connect again with the new key.
      if (e.status === "disconnected" && reconnectAfter) { reconnectAfter = false; if (stripe.keySet) { connectReader(!!getJ("reg.simulated")); return; } }
      if (e.message && (e.status === "disconnected" || e.status === "connected")) toast(e.message, 5000);
    }
    else if (e.type === "check") { const f = checks.get(e.sid); checks.delete(e.sid); if (f) f(e); }
    else if (e.type === "offline") onOffline(e);
    else if (e.type === "receipt") onReceipt(e);
    else if (e.type === "update") onUpdate(e);
    else if (payHandler) payHandler(e);
  };
  // ---------- cards taken with no Wi-Fi, and payments that need a person ----------
  let offline = native?.offline ? fromApp(() => native.offline(), {}) : {};
  let offlineErr = "";
  const fixSeen = () => (Array.isArray(getJ("reg.fixseen")) ? getJ("reg.fixseen") : []);
  const notCharged = () => (Array.isArray(getJ("reg.notcharged")) ? getJ("reg.notcharged") : []);
  const unsure = () => (Array.isArray(getJ("reg.unsure")) ? getJ("reg.unsure") : []);
  const offRow = (sid) => (offline.rows || []).find((x) => x.sid === sid) || null;
  // Everything that needs a leader: cards declined after the customer left, and cards that turned
  // out not to be charged after they were set aside. Each stays until someone says it's handled.
  function troubles() {
    const seen = fixSeen(), log = [...(getJ("reg.log") || []), ...(getJ("reg.sbx.log") || [])];
    return [
      ...(offline.rows || []).filter((x) => x.status === "declined" && !seen.includes(x.sid)).map((x) => {
        const s = log.find((y) => y.sid === x.sid) || {};
        return { sid: x.sid, total: x.cents, at: s.at || new Date(x.at).toISOString(), by: s.by || "", what: s.what || "", card: cardText(x), why: `Declined after the Wi-Fi came back: ${(x.error || "the bank said no").replace(/\.+$/, "")}. The sale is still in Sales as paid.` };
      }),
      ...(offline.rows || []).filter((x) => x.late && x.status === "paid" && !seen.includes(x.sid)).map((x) => ({ sid: x.sid, total: x.cents, at: new Date(x.at).toISOString(), by: "", what: "", card: cardText(x),
        why: "The tablet said this card didn't go through, but it was charged later. Look in Sales for the same amount: if they paid another way, refund this one in the Stripe Dashboard. If not, ring it up." })),
      ...notCharged().map((x) => ({ ...x, why: "This card was never charged, and the sale isn't recorded. If they took the items, ring it up again when you've been paid." })),
    ];
  }
  function onOffline(e) {
    const { type, error, ...st } = e;
    offline = st; offlineErr = error || "";
    paintWaiting(); paintTroubles(); sendReceipts();
  }
  function paintTroubles() {
    const b = $("#reg-trouble"); if (!b) return;
    const n = troubles().length;
    b.hidden = !n;
    b.lastChild.textContent = n === 1 ? "1 card payment needs a leader. Tap to see it." : `${n} card payments need a leader. Tap to see them.`;
  }
  function troubleSheet() {
    const list = troubles();
    if (!list.length) return closeSheet();
    openSheet([sheetH("error", "Card payments that need a leader"),
      el("ul", { class: "reg-slist" }, list.map((x) => el("li", { class: "reg-srow" },
        el("div", { class: "reg-srow-t" }, el("strong", { text: money(x.total) }), el("span", { text: [new Date(x.at).toLocaleDateString("en-US", { month: "short", day: "numeric" }), timeOf(x.at), x.by, x.card].filter(Boolean).join(" · ") })),
        el("p", { class: "reg-srow-w", text: x.what }), el("p", { class: "reg-warn", text: x.why }),
        el("button", { type: "button", class: "btn btn-ghost reg-wide", onclick: () => {
          setJ("reg.fixseen", [...fixSeen(), x.sid].slice(-300)); setJ("reg.notcharged", notCharged().filter((y) => y.sid !== x.sid));
          paintTroubles(); troubleSheet();
        } }, icon("check"), "A leader took care of it")))),
      el("p", { class: "reg-hint", text: "A leader voids a sale in the tree lot app's Sales if the trees came back." }),
      ghost("Close", closeSheet)], "wide");
  }
  // Set aside as "not sure": asked again every minute until Stripe can say.
  function settleUnsure() {
    if (!native) return;
    for (const p of unsure()) {
      if (checks.has(p.sid)) continue;
      checks.set(p.sid, (e) => {
        if (e.error) return;
        setJ("reg.unsure", unsure().filter((x) => x.sid !== p.sid));
        if (e.paid) { recordLate(p, e); toast(`The ${money(p.total)} card did go through. It's recorded.`, 6000); }
        else { setJ("reg.notcharged", [...notCharged(), { sid: p.sid, total: p.total, at: p.at, by: p.by || "", what: summaryOf(p.lines), card: "Card" }]); toast(`The ${money(p.total)} card was NOT charged.`, 6000); }
        paintWaiting(); paintTroubles();
      });
      native.checkSale(p.sid, p.pi || "");
    }
  }
  // Records a card sale found paid after the fact: once, under the cashier who rang it up.
  function recordLate(p, e) {
    if (queue().some((x) => x.sid === p.sid) || (getJ(LOGK()) || []).some((x) => x.sid === p.sid)) return;
    const now = cashier; if (p.by) cashier = { name: p.by, role: "adult" };
    record("card", { card: cardOf(p, e), at: p.at }, p.lines, p.sid);
    cashier = now; paint();
  }

  function connectReader(simulated = false) {
    if (!native) return;
    setJ("reg.simulated", !!simulated);
    reader = { ...reader, status: "discovering", message: "" }; paintReader(); if (readerSheetOpen) readerSheet();
    native.connect(!!simulated);
  }
  const readerReady = () => reader.status === "connected";
  const busyReader = () => /discovering|connecting|updating/.test(reader.status);
  const readerLabel = () => {
    if (!native) return "No card reader app";
    const b = reader.battery != null ? ` · ${Math.round(reader.battery * 100)}%` : "";
    return reader.status === "connected" ? `Reader ready${b}` : reader.status === "updating" ? `Updating reader ${Math.round((reader.progress || 0) * 100)}%` : reader.status === "discovering" ? "Finding reader…" : reader.status === "connecting" ? "Connecting…" : "Reader off";
  };
  function paintReader() {
    const b = $("#reg-reader");
    if (!b) return;
    b.className = `reg-chip reg-reader ${readerReady() ? "ok" : busyReader() ? "busy" : "off"}`;
    b.replaceChildren(icon(busyReader() ? "progress_activity" : "nfc", busyReader() ? "spin" : ""), el("span", { text: readerLabel() }));
  }
  function readerSheet() {
    const busy = busyReader();
    const rows = [];
    if (!native) rows.push(el("p", { class: "reg-hint", text: "This page is open in a browser, not the 399 Trees app, so it can't run the card reader. Card sales are run on the reader by hand, then recorded here." }));
    else {
      rows.push(el("div", { class: `reg-rstate ${readerReady() ? "ok" : busy ? "busy" : "off"}` },
        icon(busy ? "progress_activity" : "nfc", busy ? "spin" : ""),
        el("div", {}, el("strong", { text: readerLabel() }),
          el("span", { text: readerReady() ? `${reader.simulated ? "Simulated reader" : "Stripe Reader M2"}${reader.serial ? ` · ${reader.serial}` : ""}` : reader.status === "updating" ? "Keep the reader close and on. It can take a few minutes the first time." : busy ? "Turn the reader on (press its button until the lights move) and keep it near the tablet." : reader.message || "Turn the reader on, then Connect." }))));
      if (reader.status === "updating") rows.push(el("div", { class: "reg-progress", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(Math.round((reader.progress || 0) * 100)) }, el("i", { style: `width:${Math.round((reader.progress || 0) * 100)}%` })));
      if (!stripe.keySet) rows.push(el("p", { class: "reg-warn", text: "No Stripe key yet. Add it in Settings (menu, top right)." }));
      if (readerReady() && reader.message) rows.push(el("p", { class: "reg-warn", text: reader.message }));
      // Stripe's recommended updates (required ones install by themselves while connecting).
      if (readerReady() && reader.update && native.updateReader) rows.push(
        el("button", { type: "button", id: "reg-reader-update", class: "btn btn-go reg-wide", onclick: () => native.updateReader() }, icon("sync"), "Update reader"),
        el("p", { class: "reg-hint", text: `Takes ${reader.update.time}. No cards until it's done, so pick a quiet time. Keep the reader on and near the tablet.` }));
      if (readerReady()) rows.push(el("button", { type: "button", class: "btn btn-ghost reg-wide", onclick: () => native.disconnect() }, icon("close"), "Disconnect reader"));
      else if (!busy) {
        rows.push(el("button", { type: "button", class: "btn btn-go reg-wide", disabled: !stripe.keySet, onclick: () => connectReader(false) }, icon("nfc"), "Connect reader"));
        if (stripe.mode === "test") rows.push(el("button", { type: "button", class: "btn btn-ghost reg-wide", onclick: () => connectReader(true) }, icon("bolt"), "Use the simulated reader (test)"));
      } else if (reader.status !== "updating") rows.push(el("button", { type: "button", class: "btn btn-ghost reg-wide", onclick: () => native.disconnect() }, "Stop looking"));
    }
    openSheet([sheetH("nfc", "Card reader"), ...rows, ghost("Close", closeSheet)]);
    readerSheetOpen = true;
  }

  // ---------- updating the app (Updater.kt; Matt chose updates from GitHub, Dec 6, 2026) ----------
  // Checked when the register opens and every 6 hours. A newer version shows an Update chip;
  // updating waits until no sale is open, and Android's own Install screen does the rest.
  function onUpdate(e) {
    if (e.status === "checked") { update = e; paint(); if (updateSheetOpen) updateSheet(); return; }
    // (The kiosk's quiet-time install is in autoUpdate below.)
    if (e.status === "downloading") { updateProgress = e.progress || 0; if (updateSheetOpen) updateSheet(); return; }
    if (e.status === "installing") {
      updateProgress = null;
      if (e.silent) { closeSheet(); toast("Updating. 399 Trees reopens by itself in a moment.", 8000); return; }
      if (updateSheetOpen) updateSheet("Tap Install on the next screen, then Open."); return;
    }
    if (e.status === "error") { updateProgress = null; if (updateSheetOpen) updateSheet(e.error || "Couldn't check for updates."); }
  }
  const checkUpdate = () => { if (native?.checkUpdate) native.checkUpdate(); };
  // The kiosk (device owner) installs a downloaded update by itself at a quiet moment: no sale on
  // the register, no card in flight, no sheet open, and 3 minutes since anyone touched it.
  const kioskOwner = () => !!(native && stripe.kiosk?.owner);
  let autoBusy = false;
  function autoUpdate() {
    if (!kioskOwner() || autoBusy || !update?.available || !update.ready) return;
    if (cart.length || getJ("reg.paying") || dlg.open || locked || Date.now() - lastTap < 3 * 60e3) return;
    autoBusy = true;
    native.installUpdate(update.url, update.code || 0);
  }
  setInterval(autoUpdate, 60e3);
  function updateSheet(note = "") {
    const busy = cart.length || getJ("reg.paying");
    const rows = [];
    if (!update) rows.push(el("p", { class: "reg-hint", text: "Checking GitHub for a newer version…" }));
    else if (!update.available) rows.push(el("p", { class: "reg-hint", text: `This is the newest version (${update.current || ""}).` }));
    else {
      rows.push(el("p", { class: "reg-hint", text: `Version ${update.version} is ${update.ready ? "downloaded and ready" : "out"}. This tablet has ${update.current}. The Stripe key, PIN, cashier and today's log stay.` }));
      if (updateProgress != null) rows.push(el("div", { class: "reg-progress", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(Math.round(updateProgress * 100)) }, el("i", { style: `width:${Math.round(updateProgress * 100)}%` })));
      else if (busy) rows.push(el("p", { class: "reg-warn", text: "Finish or clear the sale on the register first." }));
      // Downloaded already (in the background): Android's Install screen comes up at once.
      else rows.push(el("button", { type: "button", id: "reg-update-go", class: "btn btn-go reg-wide", onclick: () => { updateProgress = update.ready ? null : 0; updateSheet(update.ready ? "Opening Android's Install screen…" : ""); native.installUpdate(update.url, update.code || 0); } }, icon("sync"), update.ready ? "Install now" : "Update now"));
      if (!busy && updateProgress == null) rows.push(el("p", { class: "reg-hint", text: "Android then asks: tap Install, then Open." }));
    }
    if (note) rows.push(el("p", { class: "reg-warn", text: note }));
    openSheet([sheetH("sync", "Update 399 Trees"), ...rows,
      update && !update.available ? el("button", { type: "button", class: "btn btn-ghost reg-wide", onclick: () => { update = null; updateSheet(); checkUpdate(); } }, icon("refresh"), "Check again") : null,
      ghost("Close", closeSheet)]);
    updateSheetOpen = true;
  }

  // ---------- kiosk (the 399 Trees Kiosk build only) ----------
  function kioskCard(pin, err) {
    const k = stripe.kiosk;
    if (!native || !k?.build) return null;
    const act = (what, then) => {
      const r = fromApp(() => native.kiosk(pin, what), { ok: false, error: "The app didn't answer." });
      if (!r.ok) { err.textContent = r.error; err.hidden = false; return; }
      setTimeout(() => { stripe = appStatus(); closeSheet(); paint(); toast(then, 5000); }, 300);
    };
    const cmd = `adb shell dpm set-device-owner ${k.pkg || "org.troop399.register.kiosk"}/org.troop399.register.KioskAdmin`;
    let armed = false;
    const removeBtn = el("button", { type: "button", id: "reg-kiosk-remove", class: "btn btn-ghost reg-wide", onclick: () => {
      if (!armed) { armed = true; removeBtn.classList.add("armed"); removeBtn.lastChild.textContent = "Tap again: the tablet becomes a normal tablet"; setTimeout(() => { armed = false; removeBtn.classList.remove("armed"); removeBtn.lastChild.textContent = "Remove kiosk mode from this tablet"; }, 4000); return; }
      act("remove", "Kiosk removed. This is a normal tablet again.");
    } }, icon("delete"), el("span", { text: "Remove kiosk mode from this tablet" }));
    return el("div", { id: "reg-kiosk", class: `reg-sbx-card${k.owner && k.wanted ? " on" : ""}` },
      el("div", { class: "reg-sbx-h" }, icon("lock"), el("div", {},
        el("strong", { text: !k.owner ? "Kiosk: not set up yet" : k.wanted ? "Kiosk mode is on" : "Kiosk mode is off for now" }),
        el("span", { text: !k.owner ? "On a freshly reset tablet with no accounts, plug it into the PC and run this once (README has the steps):" : k.wanted ? "The tablet only runs 399 Trees, starts it when it turns on, and installs updates by itself. Step out to change Wi-Fi or other tablet settings." : "The tablet works like a normal tablet until you turn kiosk mode back on." }))),
      !k.owner ? el("code", { class: "reg-cmd", text: cmd }) : null,
      k.owner && k.wanted ? el("button", { type: "button", id: "reg-kiosk-leave", class: "btn btn-ghost reg-wide", onclick: () => act("leave", "Kiosk mode off. Turn it back on in Settings.") }, icon("lock_open"), "Leave kiosk mode") : null,
      k.owner && !k.wanted ? el("button", { type: "button", id: "reg-kiosk-resume", class: "btn btn-go reg-wide", onclick: () => act("resume", "Kiosk mode on.") }, icon("lock"), "Turn kiosk mode back on") : null,
      k.owner ? removeBtn : null);
  }

  // ---------- cashier ----------
  function cashierSheet(then = null) {
    const pick = (p, role) => { cashier = { name: p.name, role }; setJ("reg.cashier", cashier); closeSheet(); paint(); toast(`Cashier: ${p.name}`); if (then) then(); };
    const list = (title, people, role) => people.length ? [el("h3", { class: "reg-h", text: title }), el("div", { class: "reg-people" }, people.map((p) => el("button", { type: "button", class: `reg-person${cashier?.name === p.name ? " on" : ""}`, onclick: () => pick(p, role) }, icon("person"), el("span", { text: p.name }))))] : [];
    // Adults only (Matt, Dec 6, 2026). Scouts can still ring up items; an adult is the cashier.
    const a = onLot?.adults || [];
    openSheet([
      sheetH("person", "Who's the cashier?"),
      a.length ? el("p", { class: "reg-hint", text: "Tap your name. The cashier is an adult who's clocked in." }) : el("p", { class: "reg-warn", text: onLot ? "No adult is clocked in. Clock in on your phone, then Refresh." : "Couldn't load who's clocked in. Check the Wi-Fi, then Refresh." }),
      ...list("Adults clocked in", a, "adult"),
      // Off season nobody is clocked in: the sandbox can ring sales as a test cashier.
      sandboxOn() ? el("button", { type: "button", class: "reg-person", onclick: () => pick({ name: "Sandbox tester" }, "adult") }, icon("bolt"), el("span", { text: "Sandbox tester" })) : null,
      el("button", { type: "button", class: "btn btn-ghost reg-wide", onclick: async (e) => { e.currentTarget.disabled = true; await loadOnLot(); cashierSheet(then); } }, icon("refresh"), "Refresh"),
      ghost("Cancel", closeSheet),
    ], "wide");
  }
  const needCashier = (go) => { if (!cashier) { cashierSheet(go); return true; } return false; };

  // ---------- tags and SKUs ----------
  // Tag colors as the site draws them (app.js tagSwatch): the --tag-* tokens from base.css;
  // two colors split corner to corner; "chk" (checked) is a checkerboard.
  const TAG_HEX = Object.fromEntries(["yellow", "green", "white", "orange", "pink", "purple", "blue", "red", "black", "brown", "gray"].map((c) => [c, `var(--tag-${c})`]).concat([["grey", "var(--tag-gray)"]]));
  function tagSwatch(tag) {
    const t = String(tag || "").toLowerCase();
    const cols = (t.match(/[a-z]+/g) || []).map((w) => TAG_HEX[w]).filter(Boolean);
    if (!cols.length) return "transparent";
    return /chk|check/.test(t) ? `repeating-conic-gradient(${cols[0]} 0 25%, ${cols[1] || "var(--tag-white)"} 0 50%) 50% / 12px 12px`
      : cols.length > 1 ? `linear-gradient(135deg, ${cols[0]} 50%, ${cols[1]} 50%)` : cols[0];
  }
  const tagWords = (tag) => String(tag || "").replace(/\bchk\b/i, "checked").replace(/\//g, " and ");
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  const swatch = (tag, cls = "") => el("i", { class: `reg-sw${cls ? ` ${cls}` : ""}`, "aria-hidden": "true", style: `background:${tagSwatch(tag)}` });
  const skusOf = (kind) => skus.filter((x) => x.kind === kind);
  // The SKU a tag price points to: the range that holds it, else the nearest (the site's own
  // rule, inventory.mjs treeSize), so the tablet asks about the size the site would pick.
  function skuFor(kind, dollars) {
    let best = null;
    for (const x of skusOf(kind)) {
      const off = dollars < x.low ? x.low - dollars : dollars > x.high ? dollars - x.high : 0;
      if (!best || off < best.off) best = { sku: x, off };
    }
    return best;
  }
  // 10 ft and up, read from the SKU's size ("10–11 ft", "10–12 ft"): these buyers get the VIP question.
  const bigSize = (size) => Number(String(size || "").match(/\d+/)?.[0] || 0) >= 10;
  const rangeText = (x) => (x.low === x.high ? money(x.low * 100) : `${money(x.low * 100)}–${x.high}`);

  // ---------- tree, misc ----------
  function priceSheet(kind, isTree) {
    let dollars = 0;
    const shown = el("p", { class: "reg-amt", "aria-live": "polite", text: "$0" });
    // Typed items: Misc ("Misc item") and Tip.
    const label = isTree ? `${kind} tree` : kind === "Tip" ? "Tip" : "Misc item";
    // Misc: an optional note saying what it was for, kept in the item's name (the site keeps 40 characters).
    const note = kind === "Misc" ? el("input", { type: "text", id: "reg-misc-note", maxlength: "34", autocomplete: "off", autocapitalize: "sentences", placeholder: "Example: hand-tied bow" }) : null;
    const nameOf = () => (note && note.value.trim() ? `Misc: ${note.value.trim().replace(/\s+/g, " ").slice(0, 34)}` : kind);
    const addPlain = () => { const name = isTree ? kind : nameOf(); add({ k: isTree ? "tree" : "item", name, each: dollars * 100 }); closeSheet(); toast(`${isTree ? label : name}, ${money(dollars * 100)}, added`); if (isTree) addOnsSheet(); };
    // A tree goes on to the tag check when the SKUs are here; without them (never loaded) it's
    // added by price alone and the site sorts it, as before.
    const next = isTree && skusOf(kind).length;
    const nextText = (d) => (next ? (d ? `Next: check the tag · ${money(d * 100)}` : "Next: check the tag") : d ? `Add ${label}, ${money(d * 100)}` : `Add ${label}`);
    const go = el("button", { type: "button", class: "btn btn-go reg-wide reg-add", disabled: true, onclick: () => (next ? tagSheet(kind, dollars) : addPlain()) }, nextText(0));
    const pad = keypad((d) => { dollars = d; shown.textContent = money(d * 100); go.disabled = !d; go.textContent = nextText(d); }, 2000);
    openSheet([sheetH(isTree ? "park" : kind === "Tip" ? "payments" : "edit", isTree ? `${kind} tree: price on the tag` : kind === "Tip" ? "Tip: type the amount" : "Misc item: type its price"), shown, pad,
      note ? el("label", { class: "field" }, el("span", { text: "What's it for? (optional)" }), note) : null, go, ghost("Cancel", closeSheet)], "pad");
  }
  // Is it the tag the price says? Yes adds it; any other tag of this kind can be picked instead.
  function tagSheet(kind, dollars) {
    const hit = skuFor(kind, dollars);
    const want = hit.sku;
    const addSku = (x) => {
      add({ k: "tree", name: kind, each: dollars * 100, size: x.size, tag: x.tag });
      closeSheet();
      toast(`${kind} ${x.size}, ${tagWords(x.tag)} tag, ${money(dollars * 100)}, added`);
      addOnsSheet();
    };
    const others = skusOf(kind).filter((x) => x !== want);
    openSheet([
      sheetH("sell", `${kind} tree · ${money(dollars * 100)}`),
      el("p", { class: "reg-hint", text: hit.off ? `${money(dollars * 100)} is outside every ${kind} price range. The nearest is this one:` : "Check the tag on the tree. Is it this color? Not sure? Go with this one." }),
      el("button", { type: "button", id: "reg-tag-yes", class: "reg-tagyes", onclick: () => addSku(want) },
        swatch(want.tag, "big"),
        el("span", { class: "reg-tagyes-t" }, el("strong", { text: `Yes, ${tagWords(want.tag)} tag` }), el("small", { text: `${kind} ${want.size} · ${rangeText(want)}` }))),
      others.length ? el("h3", { class: "reg-h", text: "No, the tag is" }) : null,
      others.length ? el("div", { class: "reg-tags" }, others.map((x) => el("button", { type: "button", class: "reg-tag", onclick: () => addSku(x), "aria-label": `${tagWords(x.tag)} tag, ${kind} ${x.size}` },
        swatch(x.tag), el("span", {}, el("strong", { text: cap(tagWords(x.tag)) }), el("small", { text: `${x.size} · ${rangeText(x)}` }))))) : null,
      // Matt, Dec 6, 2026: "if the user is unsure, then they should just assume the suggested tag is correct".
      el("button", { type: "button", id: "reg-tag-unsure", class: "btn btn-ghost reg-wide", onclick: () => addSku(want) }, icon("help"), `Not sure: use ${tagWords(want.tag)}`),
      el("button", { type: "button", class: "btn btn-ghost reg-wide", onclick: () => priceSheet(kind, true) }, icon("arrow_back"), "Change the price"),
    ], "wide");
  }

  // ---------- add-ons: tree accessories, wreath hangers ----------
  // The site's own items, so a new accessory or price on its price list shows here by itself.
  const isAccessory = (x) => /accessor/i.test(x.category || "") || /dispos/i.test(x.name);
  const itemCount = (name) => cart.filter((x) => x.k === "item" && x.name === name).reduce((a, x) => a + x.qty, 0);
  function addOnsSheet() {
    const list = items.filter(isAccessory);
    if (!list.length) return;
    openSheet([sheetH("park", "Anything for the tree?"),
      el("p", { class: "reg-hint", text: "Ask if they need any of these. Tap to add; tap again for another." }),
      el("div", { id: "reg-acc", class: "reg-items reg-swags" }, list.map((x) => {
        const n = itemCount(x.name);
        return el("button", { type: "button", class: `reg-item${n ? " in" : ""}`, onclick: () => { add({ k: "item", name: x.name, each: cents(x.price) }); addOnsSheet(); }, "aria-label": `Add ${x.name}, ${money(cents(x.price))}${n ? `, ${n} in this sale` : ""}` },
          el("span", { class: "reg-item-n", text: x.name }), el("span", { class: "reg-item-p", text: money(cents(x.price)) }),
          n ? el("span", { class: "reg-item-q", "aria-hidden": "true", text: `×${n}` }) : null);
      })),
      el("button", { type: "button", id: "reg-acc-done", class: "btn btn-go reg-wide", onclick: closeSheet }, icon("check"), "Done")], "wide");
  }
  // A wreath was just added: a hanger, unless the sale already has one for every wreath.
  function hangerAsk(x) {
    const hanger = items.find((y) => /hanger/i.test(y.name));
    if (!hanger || !/wreath/i.test(x.name) || /hanger/i.test(x.name)) return;
    const wreaths = cart.filter((y) => y.k === "item" && /wreath/i.test(y.name) && !/hanger/i.test(y.name)).reduce((a, y) => a + y.qty, 0);
    if (itemCount(hanger.name) < wreaths) {
      openSheet([sheetH("sell", "Wreath hanger?"),
        el("p", { class: "reg-hint", text: `Do they need a wreath hanger? ${money(cents(hanger.price))}.` }),
        el("div", { class: "reg-vip-b" },
          el("button", { type: "button", id: "reg-hanger-yes", class: "btn btn-go", onclick: () => { add({ k: "item", name: hanger.name, each: cents(hanger.price) }); closeSheet(); toast(`${hanger.name}, ${money(cents(hanger.price))}, added`); } }, icon("add"), `Add a hanger, ${money(cents(hanger.price))}`),
          el("button", { type: "button", class: "btn btn-ghost", onclick: closeSheet }, "No thanks"))], "wide");
    }
  }

  // ---------- swag: which one ----------
  function swagSheet(list) {
    openSheet([sheetH("sell", "Which swag?"),
      el("div", { class: "reg-items reg-swags" }, list.map((x) => el("button", { type: "button", class: "reg-item", onclick: () => { add({ k: "item", name: x.name, each: cents(x.price) }); closeSheet(); toast(`${x.name}, ${money(cents(x.price))}, added`); } },
        el("span", { class: "reg-item-n", text: x.name }), el("span", { class: "reg-item-p", text: money(cents(x.price)) })))),
      ghost("Cancel", closeSheet)], "wide");
  }

  // ---------- after a paid sale: tree pickup sign-up and the VIP list ----------
  // The troop's Google Form for January pickups (Matt, Dec 6, 2026). Its answers go to the form's
  // own sheet. disposal-qr.svg is made from this address by scripts/make-qr.mjs.
  const DISPOSAL_FORM = "https://forms.gle/kdxAYYjXjUQghUgS7";
  const disposalIn = (lines) => lines.some((x) => x.k === "item" && /dispos|pick ?up/i.test(x.name));
  // What's still to ask after this sale: { sale, vip: tree | null, disposal: bool, card? }.
  let after = null;
  function startAfter(sale, card = null) {
    const vip = bigTreeIn(sale.lines), disposal = disposalIn(sale.lines);
    if (!vip && !disposal) return false;
    after = { sale, vip, disposal, card };
    return true;
  }
  // One question done (asked, shown, or skipped): show what's left, or close.
  function afterDone(what) {
    if (!after) return closeSheet();
    after[what] = what === "vip" ? null : false;
    if (!after.vip && !after.disposal) { after = null; closeSheet(); } else afterSheet();
  }
  const afterBlocks = () => [after?.disposal ? disposalBlock() : null, after?.vip ? vipBlock(after.vip) : null];
  // After a cash sale the sheet covers the Undo toast, so the sheet carries its own Undo for
  // the same five seconds. After a card it says Approved.
  function afterSheet(firstTime = false) {
    const { sale, card } = after;
    let head;
    if (card) head = el("p", { class: "reg-vip-done" }, el("span", {}, icon("check_circle", "fill"), ` ${card.offline ? "Card saved" : "Approved"} · ${money(sale.total)} · ${cardText(card)}`));
    else {
      const undoBtn = firstTime ? el("button", { type: "button", class: "btn btn-ghost", onclick: () => { after = null; closeSheet(); undo(sale); } }, icon("undo"), "Undo") : null;
      if (undoBtn) setTimeout(() => undoBtn.remove(), UNDO_MS);
      head = el("p", { class: "reg-vip-done" }, el("span", { text: `${sandboxOn() ? "Sandbox cash sale (not recorded)" : "Cash sale recorded"} · ${money(sale.total)}` }), undoBtn);
    }
    openSheet([sheetH(after.disposal ? "event" : "star", after.disposal && after.vip ? "Two quick things" : after.disposal ? "Tree pickup sign-up" : "VIP tree list"), head, ...afterBlocks(), card && !rcptQueue().some((x) => x.sid === sale.sid) ? receiptBtn(sale, card) : null], "wide");
  }
  const disposalBlock = () => el("div", { class: "reg-vip reg-disp", id: "reg-disp" },
    el("div", { class: "reg-vip-h" }, icon("event", "fill"), el("div", {}, el("strong", { text: "Sign them up for tree pickup" }),
      el("span", { text: "They paid for pickup and disposal. The form asks their address and pickup day (Jan 2 or 3)." }))),
    el("div", { class: "reg-vip-b" },
      el("button", { type: "button", class: "btn btn-go", onclick: disposalQr }, icon("qr_code_2"), "Show the QR code"),
      el("a", { class: "btn btn-ghost", href: DISPOSAL_FORM, target: "_blank", rel: "noopener", onclick: () => setTimeout(() => afterDone("disposal"), 300) }, icon("edit"), "Open the form here")),
    el("button", { type: "button", class: "reg-vip-no", onclick: () => afterDone("disposal") }, "Not now"));
  function disposalQr() {
    openSheet([
      sheetH("qr_code_2", "Scan to sign up for tree pickup"),
      el("div", { class: "reg-qr" }, el("img", { src: "disposal-qr.svg", alt: "QR code for the tree pickup sign-up form" })),
      el("p", { class: "reg-hint reg-c", text: "Point the phone's camera at the code. It opens the pickup form on their phone." }),
      el("button", { type: "button", class: "btn btn-go reg-wide", onclick: () => afterDone("disposal") }, icon("check"), "Done"),
    ], "qr");
  }

  // ---------- VIP list (10 ft and up) ----------
  // Asked after a paid sale with a 10 ft+ tree. Nothing here holds up the next sale: No thanks
  // closes it, and a form with no Wi-Fi waits in reg.vipq and sends with the sales.
  const bigTreeIn = (lines) => lines.find((x) => x.k === "tree" && bigSize(x.size)) || null;
  const vipBlock = (tree) => el("div", { class: "reg-vip", id: "reg-vip" },
    el("div", { class: "reg-vip-h" }, icon("star", "fill"), el("div", {}, el("strong", { text: "Join our VIP tree list?" }),
      el("span", { text: `They bought a ${tree.name} ${tree.size}. Ask if they'd like to be on it.` }))),
    el("div", { class: "reg-vip-b" },
      el("button", { type: "button", class: "btn btn-go", onclick: () => vipQr(tree) }, icon("qr_code_2"), "Show the QR code"),
      el("button", { type: "button", class: "btn btn-ghost", onclick: () => vipForm(tree) }, icon("edit"), "Type their details")),
    el("button", { type: "button", class: "reg-vip-no", onclick: () => afterDone("vip") }, "No thanks"));
  function vipQr(tree) {
    openSheet([
      sheetH("qr_code_2", "Scan to join the VIP list"),
      el("div", { class: "reg-qr" }, el("img", { src: "join-qr.svg", alt: "QR code for the VIP list sign-up page" })),
      el("p", { class: "reg-hint reg-c", text: "Point the phone's camera at the code. It opens a short form on their phone." }),
      el("button", { type: "button", class: "btn btn-ghost reg-wide", onclick: () => vipForm(tree) }, icon("edit"), "Type their details instead"),
      el("button", { type: "button", class: "btn btn-go reg-wide", onclick: () => afterDone("vip") }, icon("check"), "Done"),
    ], "qr");
  }
  const vipQueue = () => (Array.isArray(getJ("reg.vipq")) ? getJ("reg.vipq") : []);
  const okCell = (v) => String(v || "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "").length === 10;
  // The site's form choices (vip.mjs TREE_SIZES); a size it doesn't list goes in the note.
  const VIP_SIZES = ["8–9 ft", "9–10 ft", "10–11 ft", "11–12 ft"];
  function vipForm(tree) {
    const draft = getJ("reg.vipdraft") || {};
    const f = (id, label, attrs) => {
      const input = el("input", { id: `reg-vip-${id}`, autocomplete: "off", ...attrs, value: draft[id] || "" });
      input.addEventListener("input", () => { draft[id] = input.value; setJ("reg.vipdraft", draft); });
      return [el("label", { class: "field", for: `reg-vip-${id}` }, el("span", { text: label }), input), input];
    };
    const [nameL, name] = f("name", "Name", { type: "text", autocapitalize: "words" });
    const [cellL, cell] = f("phone", "Cell phone", { type: "tel", inputmode: "tel" });
    const [mailL, mail] = f("email", "Email (optional)", { type: "email", inputmode: "email", autocapitalize: "off" });
    const err = el("p", { class: "reg-warn", role: "alert", hidden: true });
    const save = el("button", { type: "button", class: "btn btn-go reg-wide", onclick: () => {
      const bad = (text, input) => { err.textContent = text; err.hidden = false; input?.focus(); };
      if (name.value.trim().length < 2) return bad("Type their name.", name);
      if (!okCell(cell.value)) return bad("Type a 10 digit cell number.", cell);
      if (mail.value.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail.value.trim())) return bad("That email doesn't look right.", mail);
      const sized = VIP_SIZES.includes(tree.size);
      setJ("reg.vipq", [...vipQueue(), { action: "add", sid: newSid(), name: name.value.trim(), phone: cell.value.trim(), email: mail.value.trim(), type: tree.name, size: sized ? tree.size : "", count: "1",
        notes: `Bought a ${tree.name} ${tree.size} on ${new Date().toLocaleDateString("en-US", { month: "numeric", day: "numeric", year: "numeric" })} at the tablet.`, by: cashier?.name || "399 Trees tablet" }]);
      setJ("reg.vipdraft", null);
      // Sandbox: kept on the tablet (reg.sbx.vip), never sent to the site's VIP list.
      if (sandboxOn()) { const q = vipQueue(); const v = q.pop(); setJ("reg.vipq", q); setJ("reg.sbx.vip", [...(getJ("reg.sbx.vip") || []), v].slice(-100)); afterDone("vip"); toast("Sandbox: not added to the real VIP list."); return; }
      afterDone("vip"); toast(`${name.value.trim().split(" ")[0]} is on the VIP list.`); sendVips();
    } }, icon("check"), "Add to the VIP list");
    openSheet([sheetH("star", "Add to the VIP list"),
      el("p", { class: "reg-hint", text: `Usual tree: ${tree.name} ${tree.size}. Adding as ${cashier?.name || "this tablet"}.` }),
      nameL, cellL, mailL, err, save,
      el("button", { type: "button", class: "btn btn-ghost reg-wide", onclick: () => vipQr(tree) }, icon("qr_code_2"), "Show the QR code instead"),
      ghost("Back", () => (after ? afterSheet() : closeSheet()))], "pad");
    setTimeout(() => name.focus(), 50);
  }
  let vipP = null;
  function sendVips() {
    if (vipP) return vipP;
    vipP = (async () => {
      for (const v of vipQueue()) {
        let r;
        try { r = await api("/api/vip", v); } catch { break; }
        // No internet or the site busy (429, 5xx): kept for the next try. A 400 can't get better.
        if (!r.ok && r.status !== 400) break;
        setJ("reg.vipq", vipQueue().filter((x) => x.sid !== v.sid));
      }
    })().finally(() => { vipP = null; });
    return vipP;
  }

  // ---------- cash ----------
  function cashSheet() {
    if (needCashier(cashSheet)) return;
    const t = total();
    const ups = [...new Set([t, ...[5, 10, 20, 50, 100].map((s) => Math.ceil(t / (s * 100)) * s * 100)])].filter((x) => x >= t).sort((a, b) => a - b).slice(0, 5);
    let typed = 0;
    const shown = el("p", { class: "reg-amt small", text: "$0" });
    const goTyped = el("button", { type: "button", class: "btn btn-go reg-wide", disabled: true, onclick: () => changeSheet(t, typed * 100) }, "Use this amount");
    const pad = keypad((d) => { typed = d; shown.textContent = money(d * 100); goTyped.disabled = d * 100 < t; goTyped.textContent = !d ? "Use this amount" : d * 100 < t ? `Not enough for ${money(t)}` : `They gave ${money(d * 100)}`; }, 5000);
    openSheet([
      sheetH("payments", `Cash · ${money(t)}`),
      el("p", { class: "reg-hint", text: "How much did they hand you?" }),
      el("div", { class: "reg-given" }, ups.map((g) => el("button", { type: "button", class: "reg-give", onclick: () => changeSheet(t, g) }, g === t ? `Exact ${money(g)}` : money(g)))),
      el("details", { class: "reg-other" }, el("summary", { text: "Another amount" }), shown, pad, goTyped),
      ghost("Back", closeSheet),
    ], "pad");
  }
  function changeSheet(t, given) {
    const due = given - t;
    openSheet([
      sheetH("payments", "Change"),
      el("p", { class: "reg-given-line", text: `Total ${money(t)} · They gave ${money(given)}` }),
      el("div", { class: `reg-change${due ? "" : " none"}` }, el("small", { text: due ? "Change due" : "No change" }), el("strong", { id: "reg-change", text: money(due) })),
      el("button", { type: "button", class: "btn btn-go reg-wide reg-done", onclick: () => {
        const sale = record("cash", { given }); closeSheet(); buzz([15, 60, 15]);
        if (startAfter(sale)) afterSheet(true); else toast(`${sandboxOn() ? "Sandbox cash sale (not recorded)" : "Cash sale recorded"} · ${money(t)}`, UNDO_MS, { label: "Undo", run: () => undo(sale) });
      } }, icon("check"), "Done, record the sale"),
      ghost("Back", cashSheet),
    ], "pad");
  }

  // ---------- card ----------
  function cardStart() {
    if (needCashier(cardStart)) return;
    if (!native) return manualCardSheet();
    stripe = appStatus();
    if (!stripe.keySet) return openSheet([sheetH("credit_card", "Card"), el("p", { class: "reg-warn", text: sandboxOn() ? "Sandbox cards use a Stripe test key. A leader adds it in Settings (menu, top right)." : "No Stripe key yet. A leader adds it in Settings (menu, top right)." }), ghost("Close", closeSheet)]);
    if (total() < 50) return openSheet([sheetH("credit_card", "Card"), el("p", { class: "reg-warn", text: "Cards need at least $0.50." }), ghost("Close", closeSheet)]);
    if (!readerReady()) return readerSheet();
    charge();
  }
  // reg.paying: { sid, total, lines, pi? } from the tap on Card until it's recorded or canceled.
  function charge(again = null) {
    // An earlier card is still unsettled (the app closed partway): that one first. Its record must
    // not be replaced, and this could be the same customer, who'd pay twice.
    const old = getJ("reg.paying");
    if (old?.sid && old.sid !== again?.sid) return cardUnsure(`An earlier card payment (${money(old.total)}) is still being checked.`, old);
    const lines = again?.lines || cart.map(wire);
    const t = lines.reduce((a, x) => a + x.each * x.qty, 0);
    const pay = again || { sid: newSid(), total: t, lines, at: new Date().toISOString(), by: cashier?.name || "" };
    setJ("reg.paying", pay);
    sheetLock = true;
    const msg = el("p", { class: "reg-pay-msg", role: "status", "aria-live": "polite", text: "Getting the reader ready…" });
    const art = el("div", { class: "reg-pay-art busy" }, icon("progress_activity", "spin"));
    const cancelBtn = el("button", { type: "button", class: "btn btn-ghost reg-wide", onclick: () => { cancelBtn.disabled = true; msg.textContent = "Canceling…"; native.cancel(); } }, "Cancel");
    openSheet([sheetH("credit_card", "Card"), el("div", { class: "reg-pay" }, art, el("strong", { class: "reg-pay-amt", text: money(t) }), msg), cancelBtn], "pay");
    payHandler = (e) => {
      if (e.type === "intent") { pay.pi = e.pi; setJ("reg.paying", pay); return; }
      if (e.type === "prompt") { msg.textContent = e.text; art.className = "reg-pay-art"; art.replaceChildren(icon("credit_card")); return; }
      if (e.type !== "payment") return;
      payHandler = null;
      if (e.status === "succeeded") return cardDone(pay, e);
      if (e.status === "canceled") { setJ("reg.paying", null); closeSheet(); toast("Card canceled. Nothing was charged."); return; }
      if (e.unsure) { pay.pi = e.pi || pay.pi; setJ("reg.paying", pay); return cardUnsure(e.error, pay); }
      cardTrouble(e.error || "The card didn't go through.", pay);
    };
    native.charge(pay.sid, t, summaryOf(lines));
  }
  function cardTrouble(text, pay) {
    payHandler = null; sheetLock = false;
    const giveUp = () => { native.cancel(); setJ("reg.paying", null); };
    openSheet([
      sheetH("error", "Card didn't go through"),
      el("p", { class: "reg-warn big", text }),
      el("button", { type: "button", class: "btn btn-go reg-wide", onclick: () => charge(pay) }, icon("credit_card"), "Try the card again"),
      el("button", { type: "button", class: "btn btn-ghost reg-wide", onclick: () => { giveUp(); closeSheet(); cashSheet(); } }, icon("payments"), "Take cash instead"),
      ghost("Cancel the card payment", () => { giveUp(); closeSheet(); }),
    ], "pay");
  }
  // Nobody knows yet if the card was charged. Never offers another try or cash: that could take
  // the money twice.
  function cardUnsure(text, pay) {
    sheetLock = true;
    const again = el("button", { type: "button", id: "reg-unsure-check", class: "btn btn-go reg-wide", onclick: () => {
      again.disabled = true; again.lastChild.textContent = "Asking Stripe…";
      checks.set(pay.sid, (e) => {
        if (e.error) return cardUnsure("Still no answer from Stripe. Check the Wi-Fi.", pay);
        if (e.paid) return cardDone(pay, e);
        cardTrouble("Stripe says the card was not charged.", pay);
      });
      native.checkSale(pay.sid, pay.pi || "");
    } }, icon("refresh"), el("span", { text: "Check again" }));
    openSheet([
      sheetH("help", "Not sure yet"),
      el("p", { class: "reg-warn big", text }),
      el("p", { class: "reg-hint", text: "Don't run the card again or take cash for it yet: they could pay twice." }),
      again,
      el("button", { type: "button", id: "reg-unsure-aside", class: "btn btn-ghost reg-wide", onclick: () => {
        setJ("reg.unsure", [...unsure().filter((x) => x.sid !== pay.sid), pay]); setJ("reg.paying", null);
        clearPaid(pay); closeSheet(); paint(); toast("Set aside. The tablet keeps checking and records the sale if the card was charged.", 7000);
      } }, icon("schedule"), "Set it aside, help the next customer"),
    ], "pay");
  }
  // The sale on the register is the one this card was for: take it off.
  const clearPaid = (pay) => { if (cart.length && JSON.stringify(cart.map(wire)) === JSON.stringify(pay.lines)) { cart = []; saveCart(); } };
  const cardText = (c) => `${c.brand ? c.brand[0].toUpperCase() + c.brand.slice(1) : "Card"}${c.last4 ? ` ending ${c.last4}` : ""}`;
  const cardOf = (pay, e) => ({ pi: e.pi || pay.pi || "", brand: e.brand || "", last4: e.last4 || "", ...(e.offline ? { offline: true } : {}), ...(stripe.mode === "test" ? { test: true } : {}) });
  function cardDone(pay, e) {
    const card = cardOf(pay, e);
    const sale = record("card", { card }, pay.lines, pay.sid);
    clearPaid(pay);
    setJ("reg.paying", null);
    buzz([15, 60, 15]);
    const more = startAfter(sale, card);
    openSheet([sheetH("check_circle", card.offline ? "Card saved" : "Approved"), el("div", { class: "reg-pay" }, el("div", { class: "reg-pay-art ok" }, icon("check_circle", "fill")), el("strong", { class: "reg-pay-amt", text: money(sale.total) }), el("p", { class: "reg-pay-msg", text: `${cardText(card)}. ${card.offline ? "No Wi-Fi: saved here and charged when it's back. " : ""}${sandboxOn() ? "Sandbox: not recorded." : "Sale recorded."} Hand back the card.` })),
      ...(more ? afterBlocks() : []), receiptBtn(sale, card),
      ...(more ? [] : [el("button", { type: "button", class: "btn btn-go reg-wide", onclick: closeSheet }, icon("add"), "Next sale")])], more ? "pay wide" : "pay");
    paint();
    // Closes by itself for the next customer, except while a question is up.
    // Long enough to ask about a receipt.
    const shown = $("#reg-sheet-h");
    if (!more) setTimeout(() => { if (dlg.open && $("#reg-sheet-h") === shown) closeSheet(); }, 10000);
  }

  // ---------- emailed receipts (cards only: Stripe writes and sends them) ----------
  const rcptQueue = () => (Array.isArray(getJ("reg.rcptq")) ? getJ("reg.rcptq") : []);
  const receiptBtn = (sale, card) => (native?.emailReceipt ? el("button", { type: "button", class: "btn btn-ghost reg-wide reg-receipt", onclick: () => receiptSheet(sale, card) }, icon("mail"), "Email a receipt") : null);
  function receiptSheet(sale, card) {
    const mail = el("input", { type: "email", id: "reg-receipt-mail", inputmode: "email", autocomplete: "off", autocapitalize: "off", spellcheck: "false", placeholder: "name@example.com" });
    const err = el("p", { class: "reg-warn", role: "alert", hidden: true });
    const back = () => (after ? afterSheet() : closeSheet());
    openSheet([sheetH("mail", "Email a receipt"),
      el("p", { class: "reg-hint", text: `${money(sale.total)} · ${cardText(card)}. The address is only used for this receipt.` }),
      el("label", { class: "field" }, el("span", { text: "Customer's email" }), mail), err,
      el("button", { type: "button", id: "reg-receipt-send", class: "btn btn-go reg-wide", onclick: () => {
        const to = mail.value.trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) { err.textContent = "That email doesn't look right."; err.hidden = false; mail.focus(); return; }
        setJ("reg.rcptq", [...rcptQueue().filter((x) => x.sid !== sale.sid), { sid: sale.sid, pi: card.pi || "", email: to, mode: rcptMode() }]);
        back();
        toast(sandboxOn() || stripe.mode === "test" ? "Test mode: Stripe doesn't email test receipts." : card.offline ? "The receipt goes out once the card is charged." : "Sending the receipt.");
        sendReceipts();
      } }, icon("send"), "Send the receipt"),
      ghost("No receipt", back)], "pad");
    setTimeout(() => mail.focus(), 50);
  }
  // One at a time per sale. The address is deleted as soon as Stripe has it, or can't use it.
  // Only under the Stripe key the card was taken with: another account doesn't know the payment.
  const rcptMode = () => `${sandboxOn() ? "sandbox" : "main"} ${stripe.mode || ""}`;
  const rcptSending = new Map(); // sale id -> the address Stripe is being given right now
  function sendReceipts() {
    if (!native?.emailReceipt) return;
    for (const x of rcptQueue()) {
      if (rcptSending.has(x.sid) || x.mode !== rcptMode()) continue;
      rcptSending.set(x.sid, x.email);
      native.emailReceipt(x.sid, x.pi, x.email);
    }
  }
  function onReceipt(e) {
    const to = rcptSending.get(e.sid); rcptSending.delete(e.sid);
    if (!e.ok && !e.bad) return; // no internet, or the card isn't charged yet: tried again later
    // A second address typed while the first was being sent stays, and goes next.
    setJ("reg.rcptq", rcptQueue().filter((x) => x.sid !== e.sid || x.email !== to));
    if (rcptQueue().some((x) => x.sid === e.sid)) setTimeout(sendReceipts, 0);
    if (e.bad) toast(`The receipt couldn't be sent: ${e.error || "Stripe refused the address."}`, 6000);
  }
  // The app closed during a card payment: Stripe (or the tablet, for a saved card) says what happened.
  function resumePaying() {
    const p = getJ("reg.paying");
    if (!p?.sid || !native || payHandler || sheetLock || checks.has(p.sid)) return;
    checks.set(p.sid, (e) => {
      if (e.error || payHandler || getJ("reg.paying")?.sid !== p.sid) return; // no answer yet: asked again in a minute
      setJ("reg.paying", null);
      if (!e.paid) return;
      recordLate(p, e); clearPaid(p); paint();
      toast(`A card payment from before went through (${money(p.total)}). It's recorded.`, 6000);
    });
    native.checkSale(p.sid, p.pi || "");
  }
  function manualCardSheet() {
    const t = total();
    openSheet([
      sheetH("credit_card", "Card"),
      el("div", { class: "reg-change none" }, el("small", { text: "Run this on the card reader" }), el("strong", { text: money(t) })),
      el("p", { class: "reg-hint", text: "Once the card goes through, record the sale." }),
      el("button", { type: "button", class: "btn btn-go reg-wide reg-done", onclick: () => { const sale = record("card"); closeSheet(); toast(`${sandboxOn() ? "Sandbox card sale (not recorded)" : "Card sale recorded"} · ${money(t)}`, UNDO_MS, { label: "Undo", run: () => undo(sale) }); if (startAfter(sale)) afterSheet(); } }, icon("check"), "Paid, record the sale"),
      ghost("Back", closeSheet),
    ], "pad");
  }

  // ---------- today on this tablet ----------
  const timeOf = (iso) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  function todaySheet() {
    const day = lotDay(new Date().toISOString());
    const rows = (getJ(LOGK()) || []).filter((x) => lotDay(x.at) === day && !x.undone).reverse();
    const sum = (f) => rows.filter(f).reduce((a, x) => a + x.total, 0);
    const stat = (label, value, sub) => el("div", { class: "reg-stat" }, el("small", { text: label }), el("strong", { text: value }), sub ? el("span", { text: sub }) : null);
    openSheet([
      sheetH("receipt_long", sandboxOn() ? "Today in the sandbox" : "Today on this tablet"),
      el("div", { class: "reg-stats" }, stat("Total", money(sum(() => true)), `${rows.length} sale${rows.length === 1 ? "" : "s"}`), stat("Trees", String(rows.reduce((a, x) => a + (x.trees || 0), 0))), stat("Cash", money(sum((x) => x.pay === "cash"))), stat("Card", money(sum((x) => x.pay === "card")))),
      rows.length ? el("ul", { class: "reg-slist" }, rows.map((s) => el("li", { class: "reg-srow" },
        el("div", { class: "reg-srow-t" }, el("strong", { text: `${money(s.total)} ${s.pay}` }), el("span", { text: [timeOf(s.at), s.by, s.card ? `${cardText(s.card)}${s.card.test ? " (test)" : ""}` : "", ({ stored: "waiting for Wi-Fi", declined: "DECLINED later" })[offRow(s.sid)?.status] || ""].filter(Boolean).join(" · ") })),
        el("p", { class: "reg-srow-w", text: s.what }),
        // Asked for after the sheet closed. Not for a card run by hand: this app has no payment to name.
        s.card?.pi || s.card?.offline ? receiptBtn(s, s.card) : null))) : el("p", { class: "reg-hint", text: "No sales on this tablet today." }),
      sandboxOn() ? el("p", { class: "reg-hint", text: "Sandbox sales stay on this tablet. None of them are in the tree lot app's Sales." })
        : el("p", { class: "reg-hint", text: "The full record is the tree lot app's Sales (leaders). A mistake is voided there; a card is refunded in the Stripe Dashboard > Payments." }),
      sandboxOn() && rows.length ? el("button", { type: "button", class: "btn btn-ghost reg-wide", onclick: () => { setJ("reg.sbx.log", null); setJ("reg.sbx.vip", null); setJ("reg.sbx.last", null); last = null; closeSheet(); paint(); toast("Sandbox sales cleared."); } }, icon("delete"), "Clear the sandbox sales") : null,
      ghost("Close", closeSheet),
    ], "wide");
  }

  // ---------- settings (the Stripe key and the settings PIN, kept in the app, never on this page) ----------
  function pinPad(title, sub, onDone) {
    let pin = "";
    const dots = el("div", { class: "reg-dots", "aria-hidden": "true" });
    const err = el("p", { class: "reg-warn", role: "alert", hidden: true });
    const paintDots = () => dots.replaceChildren(...[0, 1, 2, 3].map((i) => el("i", { class: i < pin.length ? "on" : "" })));
    const press = (k) => {
      if (k === "⌫") pin = pin.slice(0, -1); else if (k === "C") pin = ""; else if (pin.length < 4) pin += k;
      paintDots();
      if (pin.length === 4) { const p = pin; pin = ""; setTimeout(paintDots, 150); const bad = onDone(p); if (bad) { err.textContent = bad; err.hidden = false; } }
    };
    paintDots();
    openSheet([sheetH("lock", title), el("p", { class: "reg-hint", text: sub }), dots, err,
      el("div", { class: "reg-keys" }, ["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "⌫"].map((k) => el("button", { type: "button", class: `reg-key${/[C⌫]/.test(k) ? " fn" : ""}`, "aria-label": k === "C" ? "Clear" : k === "⌫" ? "Delete" : k, onclick: () => press(k) }, k === "⌫" ? icon("backspace") : k))),
      ghost("Cancel", closeSheet)], "pad");
  }
  function settingsGate() {
    if (!native) return toast("Settings are in the 399 Trees app.");
    stripe = appStatus();
    if (!stripe.pinSet) return settingsSheet("");
    pinPad("Settings PIN", "Type the tablet's settings PIN.", (p) => { if (!native.checkPin(p)) return "Wrong PIN."; settingsSheet(p); return ""; });
  }
  // Cards with no Wi-Fi: off, or on with two dollar limits. Its own Save, so it can say what Stripe said.
  function offlineCard(pin) {
    if (!native?.saveOffline || !stripe.pinSet) return null;
    const amt = (id, cents, eg) => el("input", { type: "text", id, inputmode: "numeric", maxlength: "5", autocomplete: "off", placeholder: `Example: ${eg}`, value: cents ? String(cents / 100) : "" });
    const cap = amt("reg-off-cap", offline.cap, 200), tot = amt("reg-off-total", offline.total, 1000);
    const note = el("p", { role: "status", hidden: true });
    const say = (t) => { note.className = "reg-warn"; note.textContent = t; note.hidden = false; note.scrollIntoView({ block: "nearest" }); };
    const save = (on) => {
      const n = (i) => Number(i.value.replace(/[$,\s]/g, "")) || 0;
      if (on && ![cap, tot].every((i) => Number.isInteger(n(i)) && n(i) > 0)) { say("Type both limits in whole dollars."); return; }
      const r = fromApp(() => native.saveOffline(pin, on, n(cap), n(tot)), { ok: false, error: "The app didn't answer." });
      if (r.ok) offline = fromApp(() => native.offline(), {});
      if (r.ok && !r.warn) { closeSheet(); toast(r.message, 7000); return; }
      say(r.warn || r.error);
    };
    return el("div", { id: "reg-off", class: `reg-sbx-card${offline.on ? " on" : ""}` },
      el("div", { class: "reg-sbx-h" }, icon("signal_cellular_off"), el("div", {}, el("strong", { text: `Cards without Wi-Fi: ${offline.on ? "on" : "off"}` }),
        el("span", { text: "The tablet saves the card and charges it when the Wi-Fi is back. If the bank declines it then, the troop loses that sale. The limits cap how much that could be." }))),
      el("label", { class: "field" }, el("span", { text: "Most for one sale ($)" }), cap),
      el("label", { class: "field" }, el("span", { text: "Most waiting on the tablet at once ($)" }), tot), note,
      el("button", { type: "button", id: "reg-off-save", class: "btn btn-ghost reg-wide", onclick: () => save(true) }, icon("check"), offline.on ? "Save the limits" : "Turn on with these limits"),
      offline.on ? el("button", { type: "button", id: "reg-off-off", class: "btn btn-ghost reg-wide", onclick: () => save(false) }, icon("block"), "Turn off") : null);
  }
  function settingsSheet(pin) {
    stripe = appStatus();
    const key = el("input", { type: "password", id: "reg-key", autocomplete: "off", autocapitalize: "off", spellcheck: "false", placeholder: stripe.keySet ? "Saved. Paste a new key to replace it" : "rk_live_… or sk_test_…" });
    const newPin = el("input", { type: "password", id: "reg-newpin", inputmode: "numeric", maxlength: "4", autocomplete: "off", placeholder: stripe.pinSet ? "Leave blank to keep it" : "4 digits" });
    const appPin = el("input", { type: "password", id: "reg-apppin", inputmode: "numeric", maxlength: "4", autocomplete: "off", placeholder: stripe.appPinSet ? "Set. Type a new one to change it" : "4 digits" });
    const testKey = el("input", { type: "password", id: "reg-testkey", autocomplete: "off", autocapitalize: "off", spellcheck: "false", placeholder: stripe.testKeyBuiltIn ? "Built into the app. Nothing to type" : stripe.testKeySet ? "Saved. Paste a new one to replace it" : "rk_test_… or sk_test_…" });
    const sbx = sandboxOn();
    // Sandbox can't change mid sale: a sale or a card in flight belongs to the mode it started in.
    const busy = cart.length || getJ("reg.paying") || unsure().length;
    const flip = () => {
      if (busy) { err.textContent = unsure().length ? "A card payment set aside is still being checked with Stripe. Connect to the Wi-Fi and give it a minute." : "Finish or clear the sale on the register first."; err.hidden = false; return; }
      if (sbx && native && !stripe.mainMode) { err.textContent = "This tablet stays in the sandbox until a leader saves its own Stripe key above."; err.hidden = false; return; }
      if (native) {
        reconnectAfter = true;
        const r = fromApp(() => native.setSandbox(pin, !sbx), { ok: false, error: "The app didn't answer." });
        if (!r.ok) reconnectAfter = false;
        if (!r.ok) { err.textContent = r.error; err.hidden = false; return; }
        stripe = appStatus();
      } else setJ("reg.sandbox", !sbx);
      cashier = null; setJ("reg.cashier", null);
      last = getJ(LASTK());
      closeSheet(); paint(); toast(sandboxOn() ? "Sandbox on. Nothing goes to the tree lot's records." : "Sandbox off. Sales are recorded again.", 4500);
    };
    const err = el("p", { class: "reg-warn", role: "alert", hidden: true });
    openSheet([
      sheetH("settings", "Settings"),
      el("p", { class: "reg-hint", text: `${stripe.keySet ? `Stripe key saved (${stripe.mode === "live" ? "live: real cards" : "test mode"}).` : "No Stripe key yet."} The key stays in this app on this tablet; it isn't shown again.` }),
      el("label", { class: "field" }, el("span", { text: "Stripe key" }), key),
      el("p", { class: "reg-hint", text: "Best: a restricted key (Stripe Dashboard > Developers > API keys > Create restricted key) with Terminal and PaymentIntents set to Write, nothing else. sk_test_ or rk_test_ is test mode." }),
      el("label", { class: "field" }, el("span", { text: stripe.pinSet ? "New settings PIN" : "Settings PIN (so only leaders change this)" }), newPin),
      el("label", { class: "field" }, el("span", { text: stripe.appPinSet ? "App PIN (everyone types it to open the app)" : "App PIN: locks the app (optional)" }), appPin),
      stripe.appPinSet ? el("button", { type: "button", id: "reg-apppin-off", class: "btn btn-ghost reg-wide", onclick: () => {
        const r = fromApp(() => native.saveAppPin(pin, ""), { ok: false, error: "The app didn't answer." });
        if (!r.ok) { err.textContent = r.error; err.hidden = false; return; }
        stripe = appStatus(); closeSheet(); toast(r.message);
      } }, icon("lock_open"), "Turn the app PIN off") : null,
      offlineCard(pin),
      kioskCard(pin, err),
      el("div", { class: `reg-sbx-card${sbx ? " on" : ""}` },
        el("div", { class: "reg-sbx-h" }, icon("bolt"), el("div", {}, el("strong", { text: `Sandbox ${sbx ? "is on" : "is off"}` }),
          el("span", { text: "For testing and next season's changes. While it's on, sales and VIP sign-ups stay on this tablet and never reach the tree lot's records, and cards use the test key below (no real money)." }))),
        // Built in (GitHub secret STRIPE_SANDBOX_KEY): the field only replaces it on this tablet.
        el("label", { class: "field" }, el("span", { text: stripe.testKeyBuiltIn ? "Stripe test key (built in)" : "Stripe test key for the sandbox" }), testKey),
        stripe.pinSet || !native ? el("button", { type: "button", id: "reg-sbx-flip", class: `btn ${sbx ? "btn-go" : "btn-ghost"} reg-wide`, onclick: flip }, icon("bolt"), sbx ? "Turn sandbox off" : "Turn sandbox on") : el("p", { class: "reg-hint", text: "Save a settings PIN first." })),
      err,
      el("button", { type: "button", class: "btn btn-go reg-wide", onclick: () => {
        // An unsettled card can only be looked up with the key it was taken under.
        if ((key.value.trim() || testKey.value.trim()) && (getJ("reg.paying") || unsure().length)) { err.textContent = "A card payment is still being checked with Stripe. Connect to the Wi-Fi, give it a minute, then change the key."; err.hidden = false; return; }
        const r = fromApp(() => native.saveSettings(pin, key.value.trim(), newPin.value.trim()), { ok: false, error: "The app didn't answer." });
        if (!r.ok) { err.textContent = r.error; err.hidden = false; return; }
        if (appPin.value.trim()) {
          const a = fromApp(() => native.saveAppPin(newPin.value.trim() || pin, appPin.value.trim()), { ok: false, error: "The app didn't answer." });
          if (!a.ok) { err.textContent = a.error; err.hidden = false; return; }
        }
        if (testKey.value.trim()) {
          const t = fromApp(() => native.saveTestKey(newPin.value.trim() || pin, testKey.value.trim()), { ok: false, error: "The app didn't answer." });
          if (!t.ok) { err.textContent = t.error; err.hidden = false; return; }
        }
        stripe = appStatus(); closeSheet(); paint(); toast(r.message || "Saved");
        if (stripe.keySet && !readerReady() && !busyReader()) connectReader(!!getJ("reg.simulated"));
      } }, icon("check"), "Save"),
      ghost("Cancel", closeSheet),
    ], "pad");
  }

  function menuSheet() {
    const info = native ? fromApp(() => native.info(), {}) : {};
    openSheet([
      sheetH("more_vert", "399 Trees"),
      el("button", { type: "button", class: "reg-mrow", onclick: todaySheet }, icon("receipt_long"), el("span", { text: "Today on this tablet" })),
      el("button", { type: "button", class: "reg-mrow", onclick: readerSheet }, icon("nfc"), el("span", { text: reader.update ? "Card reader: update ready" : "Card reader" })),
      el("button", { type: "button", class: "reg-mrow", onclick: () => cashierSheet() }, icon("person"), el("span", { text: "Change cashier" })),
      el("button", { type: "button", class: "reg-mrow", onclick: () => { closeSheet(); loadItems(); loadOnLot(); flush(); toast("Prices and names refreshed"); } }, icon("refresh"), el("span", { text: "Refresh prices and names" })),
      native?.checkUpdate ? el("button", { type: "button", class: "reg-mrow", onclick: () => { if (!update?.available) { update = null; checkUpdate(); } updateSheet(); } }, icon("sync"), el("span", { text: update?.available ? `Update to ${update.version}` : "Check for updates" })) : null,
      el("button", { type: "button", class: "reg-mrow", onclick: howSheet }, icon("info"), el("span", { text: "How it works" })),
      el("button", { type: "button", class: "reg-mrow", onclick: settingsGate }, icon("settings"), el("span", { text: "Settings (leaders)" })),
      el("p", { class: "reg-hint reg-ver", text: `${native ? `399 Trees ${info.version || ""}` : "In a browser"} · ${sandboxOn() ? "Sandbox: nothing is recorded" : stripe.mode === "live" ? "Live payments" : stripe.mode === "test" ? "Test mode" : "No Stripe key"}` }),
      ghost("Close", closeSheet),
    ]);
  }
  function howSheet() {
    const row = (ic, title, text) => el("li", { class: "reg-how-row" }, el("span", { class: "reg-how-ic", "aria-hidden": "true" }, icon(ic)), el("div", {}, el("strong", { text: title }), el("span", { text })));
    openSheet([sheetH("info", "How it works"),
      el("ul", { class: "reg-how" },
        row("person", "Cashier", "Tap the name at the top and pick yourself. The cashier is an adult who's clocked in."),
        row("park", "Trees", "Tap Fraser or Balsam and type the price on the tag. Then check the tag color: tap Yes, or the color the tag really is."),
        row("star", "VIP list", "A tree 10 ft or taller asks if they want to join the VIP list. Show the QR code or type their details."),
        row("touch_app", "Everything else", "Tap to add one. Press and hold to take one off."),
        row("credit_card", "Card", "Tap Card. The customer taps, inserts or swipes on the reader. The sale records itself when the card is approved."),
        row("mail", "Receipt", "After a card sale, tap Email a receipt. For an earlier sale, it's in menu > Today on this tablet."),
        row("payments", "Cash", "Pick what they handed you. It shows the change. Then Done."),
        row("nfc", "Reader", "The chip at the top says if the reader is ready. Charge it every night."),
        row("signal_cellular_off", "No internet", offline.on ? `Cash works as always. A card up to ${money(offline.cap)} works too: tap or insert, no swiping. It's charged when the Wi-Fi is back, so keep the tablet on.` : "Cash sales wait on the tablet and send on their own. Cards need the Wi-Fi.")),
      el("button", { type: "button", class: "btn btn-go reg-wide", onclick: closeSheet }, "Got it")]);
  }

  // ---------- the app lock ----------
  const LOCK_IDLE_MS = 30 * 60e3, LOCK_AWAY_MS = 2 * 60e3;
  let locked = false, lastTap = Date.now(), hiddenAt = 0, wrong = 0, waitUntil = 0;
  const lockOn = () => !!(native && stripe.appPinSet);
  function lock() {
    // A card in progress is never covered: the cashier has to see the reader's prompts.
    if (!lockOn() || locked || sheetLock || getJ("reg.paying")) return;
    locked = true;
    let pin = "";
    const dots = el("div", { class: "reg-dots", "aria-hidden": "true" });
    const msg = el("p", { class: "reg-warn", role: "alert", hidden: true });
    const paintDots = () => dots.replaceChildren(...[0, 1, 2, 3].map((i) => el("i", { class: i < pin.length ? "on" : "" })));
    const press = (k) => {
      if (Date.now() < waitUntil) return;
      if (k === "⌫") pin = pin.slice(0, -1); else if (k === "C") pin = ""; else if (pin.length < 4) pin += k;
      paintDots();
      if (pin.length < 4) return;
      const p = pin; pin = ""; setTimeout(paintDots, 150);
      if (native.checkAppPin(p)) { wrong = 0; locked = false; lastTap = Date.now(); scr.remove(); return; }
      wrong += 1; buzz([40, 60, 40]);
      if (wrong >= 5) { wrong = 0; waitUntil = Date.now() + 30e3; msg.textContent = "Too many tries. Wait 30 seconds."; setTimeout(() => { msg.textContent = "Type the PIN."; }, 30e3); }
      else msg.textContent = "Wrong PIN.";
      msg.hidden = false;
    };
    paintDots();
    const scr = el("div", { id: "reg-lock", class: "reg-lock", role: "dialog", "aria-modal": "true", "aria-labelledby": "reg-lock-h" },
      el("div", { class: "reg-lock-box" },
        el("img", { src: "icons/favicon-64.png", alt: "", width: "56", height: "56" }),
        el("h2", { id: "reg-lock-h", text: "399 Trees is locked" }),
        el("p", { class: "reg-hint", text: "Type the app PIN to open it." }), dots, msg,
        el("div", { class: "reg-keys" }, ["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "⌫"].map((k) => el("button", { type: "button", class: `reg-key${/[C⌫]/.test(k) ? " fn" : ""}`, "aria-label": k === "C" ? "Clear" : k === "⌫" ? "Delete" : k, onclick: () => press(k) }, k === "⌫" ? icon("backspace") : k)))));
    if (dlg.open && !sheetLock) closeSheet();
    document.body.append(scr);
  }
  addEventListener("pointerdown", () => { lastTap = Date.now(); }, true);
  setInterval(() => { if (Date.now() - lastTap >= LOCK_IDLE_MS) lock(); }, 30e3);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt >= LOCK_AWAY_MS) lock();
  });

  // ---------- the page ----------
  function paint() {
    const root = $("#reg-root");
    const top = el("header", { class: "reg-top" },
      el("div", { class: "reg-brand" }, el("img", { src: "icons/favicon-64.png", alt: "", width: "32", height: "32" }), el("span", { text: "399 Trees" })),
      sandboxOn() ? el("span", { class: "reg-test reg-sbx-chip", title: "Sandbox: nothing is recorded" }, "SANDBOX")
        : stripe.mode === "test" ? el("span", { class: "reg-test", title: "Stripe test mode: no real money" }, "TEST", el("span", { class: "reg-test-m", text: " MODE" })) : null,
      el("div", { class: "reg-top-r" },
        el("button", { type: "button", id: "reg-reader", class: "reg-chip", onclick: readerSheet, "aria-label": "Card reader" }),
        el("button", { type: "button", id: "reg-cashier", class: `reg-chip reg-cashier${!cashier ? " need" : cashierOn() === false ? " warn" : ""}`, onclick: () => cashierSheet(), "aria-label": "Change cashier" },
          icon("person"), el("span", { text: cashier ? cashier.name : "Pick cashier" })),
        update?.available ? el("button", { type: "button", id: "reg-update", class: "reg-chip reg-update", onclick: () => updateSheet(), "aria-label": `Update to version ${update.version}` }, icon("sync"), el("span", { text: "Update" })) : null,
        el("button", { type: "button", class: "reg-icon", onclick: menuSheet, "aria-label": "Menu" }, icon("more_vert"))));

    const inCart = (name) => cart.filter((x) => x.k === "item" && x.name === name).reduce((a, x) => a + x.qty, 0);
    const treeN = (k) => cart.filter((x) => x.k === "tree" && x.name === k).reduce((a, x) => a + x.qty, 0);
    const btn = (x) => {
      const n = inCart(x.name);
      return longPress(el("button", { type: "button", class: `reg-item${n ? " in" : ""}`, onclick: () => { if (justPressed()) return; add({ k: "item", name: x.name, each: cents(x.price) }); hangerAsk(x); }, "aria-label": `Add ${x.name}, ${money(cents(x.price))}${n ? `, ${n} in this sale. Press and hold to take one off` : ""}` },
        el("span", { class: "reg-item-n", text: x.name }), el("span", { class: "reg-item-p", text: money(cents(x.price)) }),
        n ? el("span", { class: "reg-item-q", "aria-hidden": "true", text: `×${n}` }) : null), () => takeOne(x.name));
    };
    // Every swag is one button (Dec 6, 2026); a single swag item stays a plain button.
    const SWAG = /swag/i;
    const swags = items.filter((x) => SWAG.test(x.name)).sort((a, b) => cents(a.price) - cents(b.price));
    const swagBtn = () => {
      const n = swags.reduce((a, x) => a + inCart(x.name), 0);
      const lo = cents(swags[0].price), hi = cents(swags[swags.length - 1].price);
      return el("button", { type: "button", id: "reg-swag", class: `reg-item${n ? " in" : ""}`, onclick: () => swagSheet(swags), "aria-label": `Swag, ${swags.length} kinds${n ? `, ${n} in this sale` : ""}. Pick which` },
        el("span", { class: "reg-item-n", text: "Swag" }), el("span", { class: "reg-item-p", text: lo === hi ? money(lo) : `${money(lo)}–${hi / 100}` }),
        n ? el("span", { class: "reg-item-q", "aria-hidden": "true", text: `×${n}` }) : null);
    };
    const groupItems = (list) => {
      if (swags.length < 2) return list.map(btn);
      const out = []; let placed = false;
      for (const x of list) {
        if (!SWAG.test(x.name)) out.push(btn(x));
        else if (!placed && x === items.find((y) => SWAG.test(y.name))) { out.push(swagBtn()); placed = true; }
      }
      return out;
    };
    const misc = cart.filter((x) => x.k === "item" && /^Misc(:|$)/.test(x.name)).reduce((a, x) => a + x.qty, 0), tip = inCart("Tip");
    const setupNote = native && !stripe.keySet ? el("p", { class: "reg-warn", text: "Cards are off until a leader adds the Stripe key: menu (top right) > Settings. Cash works now." }) : null;
    const catalog = el("section", { class: "reg-catalog", "aria-label": "Items" },
      sandboxOn() ? el("p", { id: "reg-sbx-bar", class: "reg-sbx-bar", role: "status" }, icon("bolt"), el("span", { text: "Sandbox: sales, cards and VIPs stay on this tablet. Nothing goes to this season's records." })) : null,
      setupNote,
      el("button", { type: "button", id: "reg-trouble", class: "reg-trouble", hidden: true, onclick: troubleSheet }, icon("error"), el("span", {})),
      el("div", { class: "reg-trees" }, TREES.map((t) => el("button", { type: "button", class: `reg-tree reg-tree-${t.toLowerCase()}`, onclick: () => priceSheet(t, true) },
        icon("park", "fill"), el("span", { text: t }),
        // Each of this kind's SKUs as a tag swatch, so the cashier sees every size is covered.
        skusOf(t).length ? el("span", { class: "reg-tree-tags", "aria-hidden": "true" }, skusOf(t).map((x) => swatch(x.tag, "sm"))) : null,
        treeN(t) ? el("span", { class: "reg-item-q", text: `×${treeN(t)}` }) : null))),
      groups(items).map((g) => [g, groupItems(g.items)]).filter(([, b]) => b.length).map(([g, b]) => el("div", { class: "reg-sec" }, el("h2", { class: "reg-h", text: g.name }), el("div", { class: "reg-items" }, b))),
      !items.length ? el("p", { class: "reg-hint", text: listState === "loading" ? "Loading prices…" : listState === "failed" ? "Couldn't load the prices. Check the Wi-Fi, then menu > Refresh." : "No other items have prices yet." }) : null,
      el("div", { class: "reg-sec" }, el("h2", { class: "reg-h", text: "Misc" }), el("div", { class: "reg-items" },
        longPress(el("button", { type: "button", class: `reg-item reg-misc${misc ? " in" : ""}`, onclick: () => { if (!justPressed()) priceSheet("Misc", false); } },
          el("span", { class: "reg-item-n", text: "Misc item" }), el("span", { class: "reg-item-p" }, icon("edit"), "Type price"), misc ? el("span", { class: "reg-item-q", "aria-hidden": "true", text: `×${misc}` }) : null), () => takeOne("Misc", "Misc item")),
        longPress(el("button", { type: "button", id: "reg-tip", class: `reg-item reg-misc${tip ? " in" : ""}`, onclick: () => { if (!justPressed()) priceSheet("Tip", false); } },
          el("span", { class: "reg-item-n", text: "Tip" }), el("span", { class: "reg-item-p" }, icon("edit"), "Type amount"), tip ? el("span", { class: "reg-item-q", "aria-hidden": "true", text: `×${tip}` }) : null), () => takeOne("Tip")))));

    const t = total();
    // Portrait and phones (Matt, Dec 6, 2026: the sale at the bottom "takes up too much screen
    // space ... covers up alot of the items"): only the total, Card and Cash stay at the bottom;
    // the lines open in a sheet from the total (reg-sum). Landscape keeps the full side column.
    const sum = el("button", { type: "button", id: "reg-sum", class: `reg-sum${cart.length ? "" : " empty"}`, disabled: !cart.length, onclick: linesSheet, "aria-label": cart.length ? `This sale: ${count()} item${count() === 1 ? "" : "s"}, ${money(t)}. Show the items` : "No items yet" },
      el("span", { class: "reg-sum-l" }, el("small", { text: cart.length ? `${count()} item${count() === 1 ? "" : "s"}` : "No items yet" }), cart.length ? el("span", { class: "reg-sum-v" }, icon("receipt_long"), "View") : null),
      el("strong", { text: money(t) }));
    const ticket = el("section", { class: "reg-ticket", "aria-labelledby": "reg-sale-h" },
      el("div", { class: "reg-ticket-top" }, el("h2", { id: "reg-sale-h", text: "This sale" }),
        cart.length ? el("button", { type: "button", class: `reg-clear${clearArmed ? " armed" : ""}`, onclick: clearSale }, clearArmed ? "Tap again to clear" : "Clear") : null),
      el("div", { class: "reg-lines-wrap" },
        cart.length ? linesList()
          : el("div", { class: "reg-empty" }, icon("calculate"), el("p", { text: "Tap a tree or an item to start a sale." }),
            last ? el("p", { class: "reg-last", text: `Last sale ${money(last.total)} · ${last.pay}${last.undone ? " · undone" : ""}` }) : null)),
      el("p", { id: "reg-waiting", class: "reg-waiting", role: "status", hidden: !waitingText(), text: waitingText() }),
      sum,
      el("div", { class: "reg-total" }, el("span", { text: cart.length ? `${count()} item${count() === 1 ? "" : "s"}` : "Total" }), el("strong", { id: "reg-total", text: money(t) })),
      cart.length ? el("p", { class: "reg-rec-note", text: "Recorded when it's paid." }) : null,
      el("div", { class: "reg-pay-btns" },
        el("button", { type: "button", class: "btn reg-card", disabled: !t, onclick: cardStart }, icon("credit_card"), el("span", { text: "Card" })),
        el("button", { type: "button", class: "btn reg-cash", disabled: !t, onclick: cashSheet }, icon("payments"), el("span", { text: "Cash" }))));
    // Keep where each list was scrolled (Matt, Dec 6, 2026: "every time i choose an item to add
    // to the bill, the app immediately scrolls up to the top. it should not scroll at all").
    const keep = [".reg-catalog", ".reg-lines-wrap"].map((q) => [q, $(q)?.scrollTop || 0]);
    document.body.classList.toggle("reg-sbx", sandboxOn());
    root.replaceChildren(top, el("main", { class: "reg-main" }, catalog, ticket));
    for (const [q, y] of keep) { const n = $(q); if (n && y) n.scrollTop = y; }
    paintReader(); paintTroubles();
    if (linesSheetOpen) { if (cart.length) linesSheet(); else closeSheet(); }
  }
  const linesList = () => el("ul", { class: "reg-lines" }, cart.map((x, i) => el("li", { class: "reg-line" },
    el("div", { class: "reg-line-n" }, el("strong", {}, x.tag ? swatch(x.tag) : null, lineName(x)), el("small", { text: [x.tag ? `${tagWords(x.tag)} tag` : "", x.qty > 1 ? `${x.qty} × ${money(x.each)}` : money(x.each)].filter(Boolean).join(" · ") })),
    el("div", { class: "reg-qty" },
      el("button", { type: "button", class: "reg-qbtn", "aria-label": x.qty > 1 ? `One less ${x.name}` : `Remove ${x.name}`, onclick: () => setQty(i, x.qty - 1) }, icon(x.qty > 1 ? "remove" : "delete")),
      el("span", { class: "reg-q", text: String(x.qty) }),
      el("button", { type: "button", class: "reg-qbtn", "aria-label": `One more ${x.name}`, onclick: () => setQty(i, x.qty + 1) }, icon("add"))),
    el("span", { class: "reg-line-t", text: money(x.each * x.qty) }))));
  // The sale's lines in a sheet (portrait and phones), with the same quantity buttons and Clear.
  let linesSheetOpen = false;
  function linesSheet() {
    if (!cart.length) return;
    const keepY = linesSheetOpen ? body.scrollTop : 0;
    openSheet([
      el("div", { class: "reg-ticket-top" }, sheetH("receipt_long", "This sale"),
        el("button", { type: "button", class: `reg-clear${clearArmed ? " armed" : ""}`, onclick: clearSale }, clearArmed ? "Tap again to clear" : "Clear")),
      linesList(),
      el("div", { class: "reg-total" }, el("span", { text: `${count()} item${count() === 1 ? "" : "s"}` }), el("strong", { text: money(total()) })),
      el("p", { class: "reg-rec-note", text: "Recorded when it's paid." }),
      el("button", { type: "button", class: "btn btn-go reg-wide", onclick: closeSheet }, "Done"),
    ], "pad");
    linesSheetOpen = true;
    body.scrollTop = keepY;
  }

  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { flush(); loadOnLot(); } });
  // The tablet's Back button (MainActivity): closes an open sheet, except a card payment in progress.
  window.__regBack = () => { if (locked) return true; if (!dlg.open) return false; if (!sheetLock) closeSheet(); return true; };

  paint();
  lock();
  loadItems();
  loadOnLot();
  flush();
  sendVips();
  resumePaying();
  setInterval(resumePaying, 60e3);
  settleUnsure();
  sendReceipts();
  if (native && stripe.keySet) connectReader(!!getJ("reg.simulated"));
  setInterval(loadOnLot, 2 * 60e3);
  setInterval(loadItems, 30 * 60e3);
  checkUpdate();
  setInterval(checkUpdate, 6 * 3600e3);
  window.__reg = { get state() { return { cart, cashier, reader, stripe, skus, sandbox: sandboxOn() }; } };
})();
