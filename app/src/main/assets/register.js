// 399 Register (Dec 6, 2026): the tree lot's tablet register, a separate Android app. Matt: "i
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
//   GET  /api/pos          the items and prices (the timesheet's Pricing tab)
//   GET  /api/clocked-in   who's clocked in, for the cashier picker
//   POST /api/sales        record a finished sale (needs the cashier clocked in), and Undo
// Nothing on the site was changed for the register.
//
// Same rules as the phone's Sale Calculator (pos.js on the site): trees are Fraser or Balsam
// plus the tag price; everything else is one tap; long press takes one off; Misc is typed; no
// tax; adding up records nothing; Clear is two taps; a sale is recorded only when it's paid.
//
// Card, through window.RegisterApp (ReaderBridge.kt): charge(sid, cents, summary) makes the
// Stripe PaymentIntent on the tablet (the same sale id and amount always give the same one, so
// a retry never charges twice), takes the card on the reader, then asks Stripe what was paid
// and reports the card's brand and last 4. The sale is recorded only on "succeeded". A payment
// in flight is kept in reg.paying, so if the app closes mid-payment the next open asks Stripe
// and records it if it went through.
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
  let cart = Array.isArray(getJ("reg.cart")) ? getJ("reg.cart") : []; // { k: tree|item, name, each, qty }
  const saveCart = () => setJ("reg.cart", cart);
  const total = () => cart.reduce((a, x) => a + x.each * x.qty, 0);
  const count = () => cart.reduce((a, x) => a + x.qty, 0);
  let cashier = getJ("reg.cashier"); // { name, role }
  let onLot = getJ("reg.onlot") || null; // { adults: [{name}], scouts: [{name}], at }
  // The app's Stripe settings: { keySet, mode: test | live, pinSet }. Never the key.
  const appStatus = () => (native ? fromApp(() => native.status(), {}) : {});
  let stripe = appStatus();
  let listState = items.length ? "ok" : "loading";
  let reader = { status: native ? "disconnected" : "none" };
  let clearArmed = false, clearTimer = null;
  let last = getJ("reg.last");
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
    readerSheetOpen = false; updateSheetOpen = false;
    body.replaceChildren(...kids.flat().filter(Boolean));
    dlg.className = `reg-sheet${cls ? ` ${cls}` : ""}`;
    if (!dlg.open) (dlg.showModal ? dlg.showModal() : dlg.setAttribute("open", ""));
  }
  const closeSheet = () => { sheetLock = false; readerSheetOpen = false; updateSheetOpen = false; if (dlg.open) dlg.close(); };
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
    const same = cart.find((x) => x.k === line.k && x.name === line.name && x.each === line.each);
    if (same) same.qty += 1; else cart.push({ ...line, qty: 1 });
    saveCart(); paint(); buzz(12);
  }
  function setQty(i, q) { if (q <= 0) cart.splice(i, 1); else cart[i].qty = q; saveCart(); paint(); }
  function takeOne(name, label = name) {
    let i = -1;
    cart.forEach((x, j) => { if (x.k === "item" && x.name === name) i = j; });
    if (i < 0) return;
    const left = cart.filter((x) => x.k === "item" && x.name === name).reduce((a, x) => a + x.qty, 0) - 1;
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
  const summaryOf = (lines) => lines.map((x) => `${x.qty > 1 ? `${x.qty} x ` : ""}${x.name}${x.k === "tree" ? " tree" : ""}`).join(", ");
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
    const log = (Array.isArray(getJ("reg.log")) ? getJ("reg.log") : []).filter((x) => x.sid !== sale.sid);
    log.push({ sid: sale.sid, at: sale.at, total: sale.total, pay: sale.pay, by: sale.by, what: summaryOf(sale.lines), trees: sale.lines.filter((x) => x.k === "tree").reduce((a, x) => a + x.qty, 0), ...(card ? { card } : {}) });
    setJ("reg.log", log.slice(-400));
  }
  function record(pay, extra = {}, lines = cart, sid = newSid()) {
    const t = lines.reduce((a, x) => a + x.each * x.qty, 0);
    const sale = { sid, at: new Date().toISOString(), lines: lines.map(({ k, name, each, qty }) => ({ k, name, each, qty })), total: t, pay, given: extra.given ?? null,
      by: cashier?.name || "", role: cashier?.role || "" };
    if (!queue().some((x) => x.sid === sale.sid)) setJ("reg.salesq", [...queue(), sale]);
    logSale(sale, extra.card || null);
    last = { sid: sale.sid, total: t, pay, at: sale.at, undone: false }; setJ("reg.last", last);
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
      last = { ...(last || {}), sid: sale.sid, undone: true }; setJ("reg.last", last);
      setJ("reg.log", (getJ("reg.log") || []).map((x) => (x.sid === sale.sid ? { ...x, undone: true } : x)));
      paint(); toast(text);
    };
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
  addEventListener("online", flush);
  setInterval(flush, 60e3);
  function waitingText() {
    const q = queue(), n = q.length;
    const slow = sendFailed || q.some((x) => Date.now() - Date.parse(x.at || "") >= 5000);
    const refused = q.filter((x) => x.refused).length;
    return [n && slow ? `${n} sale${n === 1 ? "" : "s"} saved on this tablet, sending when there's internet.` : "", refused ? `${refused} waiting on a clock-in: the cashier wasn't clocked in.` : ""].filter(Boolean).join(" ");
  }
  function paintWaiting() { const w = $("#reg-waiting"); if (w) { const t = waitingText(); w.textContent = t; w.hidden = !t; } }

  // ---------- loading from the site ----------
  async function loadItems() {
    try {
      const r = await fetch("/api/pos", { cache: "no-cache", credentials: "same-origin" });
      const d = await r.json();
      if (r.ok && Array.isArray(d.items)) { items = d.items; setJ("reg.items", items); listState = "ok"; } else if (!items.length) listState = "failed";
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
  const cashierOn = () => !onLot || !cashier ? null : [...onLot.adults, ...onLot.scouts].some((p) => p.name === cashier.name);

  // ---------- the card reader ----------
  // From the app: { type: "reader", status, battery, serial, simulated, progress, message }
  // | { type: "prompt", text } | { type: "intent", pi } | { type: "payment", status, pi, brand, last4, error }
  // | { type: "check", pi, paid, amount, brand, last4, error }.
  let payHandler = null, checkHandler = null;
  window.__regEvent = (raw) => {
    let e; try { e = typeof raw === "string" ? JSON.parse(raw) : raw; } catch { return; }
    if (e.type === "reader") { reader = { ...reader, ...e }; paintReader(); if (readerSheetOpen) readerSheet(); if (e.message && e.status === "disconnected") toast(e.message, 5000); }
    else if (e.type === "check") { if (checkHandler) checkHandler(e); }
    else if (e.type === "update") onUpdate(e);
    else if (payHandler) payHandler(e);
  };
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
    if (!native) rows.push(el("p", { class: "reg-hint", text: "This page is open in a browser, not the 399 Register app, so it can't run the card reader. Card sales are run on the reader by hand, then recorded here." }));
    else {
      rows.push(el("div", { class: `reg-rstate ${readerReady() ? "ok" : busy ? "busy" : "off"}` },
        icon(busy ? "progress_activity" : "nfc", busy ? "spin" : ""),
        el("div", {}, el("strong", { text: readerLabel() }),
          el("span", { text: readerReady() ? `${reader.simulated ? "Simulated reader" : "Stripe Reader M2"}${reader.serial ? ` · ${reader.serial}` : ""}` : reader.status === "updating" ? "Keep the reader close and on. It can take a few minutes the first time." : busy ? "Turn the reader on (press its button until the lights move) and keep it near the tablet." : reader.message || "Turn the reader on, then Connect." }))));
      if (reader.status === "updating") rows.push(el("div", { class: "reg-progress", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(Math.round((reader.progress || 0) * 100)) }, el("i", { style: `width:${Math.round((reader.progress || 0) * 100)}%` })));
      if (!stripe.keySet) rows.push(el("p", { class: "reg-warn", text: "No Stripe key yet. Add it in Settings (menu, top right)." }));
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
    if (e.status === "downloading") { updateProgress = e.progress || 0; if (updateSheetOpen) updateSheet(); return; }
    if (e.status === "installing") { updateProgress = null; if (updateSheetOpen) updateSheet("Tap Install on the next screen. The register reopens on the new version."); return; }
    if (e.status === "error") { updateProgress = null; if (updateSheetOpen) updateSheet(e.error || "Couldn't check for updates."); }
  }
  const checkUpdate = () => { if (native?.checkUpdate) native.checkUpdate(); };
  function updateSheet(note = "") {
    const busy = cart.length || getJ("reg.paying");
    const rows = [];
    if (!update) rows.push(el("p", { class: "reg-hint", text: "Checking GitHub for a newer version…" }));
    else if (!update.available) rows.push(el("p", { class: "reg-hint", text: `This is the newest version (${update.current || ""}).` }));
    else {
      rows.push(el("p", { class: "reg-hint", text: `Version ${update.version} is ready. This tablet has ${update.current}. The Stripe key, PIN, cashier and today's log stay.` }));
      if (updateProgress != null) rows.push(el("div", { class: "reg-progress", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(Math.round(updateProgress * 100)) }, el("i", { style: `width:${Math.round(updateProgress * 100)}%` })));
      else if (busy) rows.push(el("p", { class: "reg-warn", text: "Finish or clear the sale on the register first." }));
      else rows.push(el("button", { type: "button", class: "btn btn-go reg-wide", onclick: () => { updateProgress = 0; updateSheet(); native.installUpdate(update.url); } }, icon("sync"), "Update now"));
    }
    if (note) rows.push(el("p", { class: "reg-warn", text: note }));
    openSheet([sheetH("sync", "Update the register"), ...rows,
      update && !update.available ? el("button", { type: "button", class: "btn btn-ghost reg-wide", onclick: () => { update = null; updateSheet(); checkUpdate(); } }, icon("refresh"), "Check again") : null,
      ghost("Close", closeSheet)]);
    updateSheetOpen = true;
  }

  // ---------- cashier ----------
  function cashierSheet(then = null) {
    const pick = (p, role) => { cashier = { name: p.name, role }; setJ("reg.cashier", cashier); closeSheet(); paint(); toast(`Cashier: ${p.name}`); if (then) then(); };
    const list = (title, people, role) => people.length ? [el("h3", { class: "reg-h", text: title }), el("div", { class: "reg-people" }, people.map((p) => el("button", { type: "button", class: `reg-person${cashier?.name === p.name ? " on" : ""}`, onclick: () => pick(p, role) }, icon("person"), el("span", { text: p.name }))))] : [];
    const a = onLot?.adults || [], s = onLot?.scouts || [];
    openSheet([
      sheetH("person", "Who's at the register?"),
      a.length || s.length ? el("p", { class: "reg-hint", text: "Tap your name. Only people clocked in are listed." }) : el("p", { class: "reg-warn", text: onLot ? "Nobody is clocked in. Clock in on your phone, then Refresh." : "Couldn't load who's clocked in. Check the Wi-Fi, then Refresh." }),
      ...list("Adults", a, "adult"), ...list("Scouts", s, "youth"),
      el("button", { type: "button", class: "btn btn-ghost reg-wide", onclick: async (e) => { e.currentTarget.disabled = true; await loadOnLot(); cashierSheet(then); } }, icon("refresh"), "Refresh"),
      ghost("Cancel", closeSheet),
    ], "wide");
  }
  const needCashier = (go) => { if (!cashier) { cashierSheet(go); return true; } return false; };

  // ---------- tree, misc ----------
  function priceSheet(kind, isTree) {
    let dollars = 0;
    const shown = el("p", { class: "reg-amt", "aria-live": "polite", text: "$0" });
    const label = isTree ? `${kind} tree` : "Misc item";
    const go = el("button", { type: "button", class: "btn btn-go reg-wide reg-add", disabled: true, onclick: () => { add({ k: isTree ? "tree" : "item", name: isTree ? kind : "Misc", each: dollars * 100 }); closeSheet(); toast(`${label}, ${money(dollars * 100)}, added`); } }, `Add ${label}`);
    const pad = keypad((d) => { dollars = d; shown.textContent = money(d * 100); go.disabled = !d; go.textContent = d ? `Add ${label}, ${money(d * 100)}` : `Add ${label}`; }, 2000);
    openSheet([sheetH(isTree ? "park" : "edit", isTree ? `${kind} tree: price on the tag` : "Misc item: type its price"), shown, pad, go, ghost("Cancel", closeSheet)], "pad");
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
        toast(`Cash sale recorded · ${money(t)}`, UNDO_MS, { label: "Undo", run: () => undo(sale) });
      } }, icon("check"), "Done, record the sale"),
      ghost("Back", cashSheet),
    ], "pad");
  }

  // ---------- card ----------
  function cardStart() {
    if (needCashier(cardStart)) return;
    if (!native) return manualCardSheet();
    stripe = appStatus();
    if (!stripe.keySet) return openSheet([sheetH("credit_card", "Card"), el("p", { class: "reg-warn", text: "No Stripe key yet. A leader adds it in Settings (menu, top right)." }), ghost("Close", closeSheet)]);
    if (total() < 50) return openSheet([sheetH("credit_card", "Card"), el("p", { class: "reg-warn", text: "Cards need at least $0.50." }), ghost("Close", closeSheet)]);
    if (!readerReady()) return readerSheet();
    charge();
  }
  // reg.paying: { sid, total, lines, pi? } from the tap on Card until it's recorded or canceled.
  function charge(again = null) {
    const lines = again?.lines || cart.map(({ k, name, each, qty }) => ({ k, name, each, qty }));
    const t = lines.reduce((a, x) => a + x.each * x.qty, 0);
    const pay = again || { sid: newSid(), total: t, lines, at: new Date().toISOString() };
    setJ("reg.paying", pay);
    sheetLock = true;
    const msg = el("p", { class: "reg-pay-msg", role: "status", "aria-live": "polite", text: "Getting the reader ready…" });
    const art = el("div", { class: "reg-pay-art busy" }, icon("progress_activity", "spin"));
    const cancelBtn = el("button", { type: "button", class: "btn btn-ghost reg-wide", onclick: () => { cancelBtn.disabled = true; msg.textContent = "Canceling…"; native.cancel(); } }, "Cancel");
    openSheet([sheetH("credit_card", "Card"), el("div", { class: "reg-pay" }, art, el("strong", { class: "reg-pay-amt", text: money(t) }), msg), cancelBtn], "pay");
    payHandler = (e) => {
      if (e.type === "intent") { setJ("reg.paying", { ...pay, pi: e.pi }); pay.pi = e.pi; return; }
      if (e.type === "prompt") { msg.textContent = e.text; art.className = "reg-pay-art"; art.replaceChildren(icon("credit_card")); return; }
      if (e.type !== "payment") return;
      payHandler = null;
      if (e.status === "succeeded") return cardDone(pay, e);
      if (e.status === "canceled") { setJ("reg.paying", null); closeSheet(); toast("Card canceled. Nothing was charged."); return; }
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
  const cardText = (c) => `${c.brand ? c.brand[0].toUpperCase() + c.brand.slice(1) : "Card"}${c.last4 ? ` ending ${c.last4}` : ""}`;
  function cardDone(pay, e) {
    const card = { pi: e.pi || pay.pi, brand: e.brand || "", last4: e.last4 || "", ...(stripe.mode === "test" ? { test: true } : {}) };
    const sale = record("card", { card }, pay.lines, pay.sid);
    if (cart.length && JSON.stringify(cart.map(({ k, name, each, qty }) => ({ k, name, each, qty }))) === JSON.stringify(pay.lines)) { cart = []; saveCart(); }
    setJ("reg.paying", null);
    buzz([15, 60, 15]);
    openSheet([sheetH("check_circle", "Approved"), el("div", { class: "reg-pay" }, el("div", { class: "reg-pay-art ok" }, icon("check_circle", "fill")), el("strong", { class: "reg-pay-amt", text: money(sale.total) }), el("p", { class: "reg-pay-msg", text: `${cardText(card)}. Sale recorded. Hand back the card.` })),
      el("button", { type: "button", class: "btn btn-go reg-wide", onclick: closeSheet }, icon("add"), "Next sale")], "pay");
    paint();
    setTimeout(() => { if (dlg.open && $("#reg-sheet-h")?.textContent.includes("Approved")) closeSheet(); }, 4000);
  }
  // The app closed during a card payment: Stripe says what happened.
  function resumePaying() {
    const p = getJ("reg.paying");
    if (!p?.pi || !native) return;
    checkHandler = (e) => {
      if (e.pi !== p.pi) return;
      checkHandler = null;
      if (e.error) return; // no internet: asked again on the next open
      if (e.paid) {
        if (!queue().some((x) => x.sid === p.sid) && !(getJ("reg.log") || []).some((x) => x.sid === p.sid)) record("card", { card: { pi: p.pi, brand: e.brand || "", last4: e.last4 || "" } }, p.lines, p.sid);
        toast(`A card payment from before went through (${money(p.total)}). It's recorded.`, 6000);
      }
      setJ("reg.paying", null);
    };
    native.check(p.pi);
  }
  function manualCardSheet() {
    const t = total();
    openSheet([
      sheetH("credit_card", "Card"),
      el("div", { class: "reg-change none" }, el("small", { text: "Run this on the card reader" }), el("strong", { text: money(t) })),
      el("p", { class: "reg-hint", text: "Once the card goes through, record the sale." }),
      el("button", { type: "button", class: "btn btn-go reg-wide reg-done", onclick: () => { const sale = record("card"); closeSheet(); toast(`Card sale recorded · ${money(t)}`, UNDO_MS, { label: "Undo", run: () => undo(sale) }); } }, icon("check"), "Paid, record the sale"),
      ghost("Back", closeSheet),
    ], "pad");
  }

  // ---------- today on this tablet ----------
  const timeOf = (iso) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  function todaySheet() {
    const day = lotDay(new Date().toISOString());
    const rows = (getJ("reg.log") || []).filter((x) => lotDay(x.at) === day && !x.undone).reverse();
    const sum = (f) => rows.filter(f).reduce((a, x) => a + x.total, 0);
    const stat = (label, value, sub) => el("div", { class: "reg-stat" }, el("small", { text: label }), el("strong", { text: value }), sub ? el("span", { text: sub }) : null);
    openSheet([
      sheetH("receipt_long", "Today on this tablet"),
      el("div", { class: "reg-stats" }, stat("Total", money(sum(() => true)), `${rows.length} sale${rows.length === 1 ? "" : "s"}`), stat("Trees", String(rows.reduce((a, x) => a + (x.trees || 0), 0))), stat("Cash", money(sum((x) => x.pay === "cash"))), stat("Card", money(sum((x) => x.pay === "card")))),
      rows.length ? el("ul", { class: "reg-slist" }, rows.map((s) => el("li", { class: "reg-srow" },
        el("div", { class: "reg-srow-t" }, el("strong", { text: `${money(s.total)} ${s.pay}` }), el("span", { text: [timeOf(s.at), s.by, s.card ? `${cardText(s.card)}${s.card.test ? " (test)" : ""}` : ""].filter(Boolean).join(" · ") })),
        el("p", { class: "reg-srow-w", text: s.what })))) : el("p", { class: "reg-hint", text: "No sales on this tablet today." }),
      el("p", { class: "reg-hint", text: "The full record is the tree lot app's Sales (leaders). A mistake is voided there; a card is refunded in the Stripe Dashboard > Payments." }),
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
    if (!native) return toast("Settings are in the 399 Register app.");
    stripe = appStatus();
    if (!stripe.pinSet) return settingsSheet("");
    pinPad("Settings PIN", "Type the register's settings PIN.", (p) => { if (!native.checkPin(p)) return "Wrong PIN."; settingsSheet(p); return ""; });
  }
  function settingsSheet(pin) {
    stripe = appStatus();
    const key = el("input", { type: "password", id: "reg-key", autocomplete: "off", autocapitalize: "off", spellcheck: "false", placeholder: stripe.keySet ? "Saved. Paste a new key to replace it" : "rk_live_… or sk_test_…" });
    const newPin = el("input", { type: "password", id: "reg-newpin", inputmode: "numeric", maxlength: "4", autocomplete: "off", placeholder: stripe.pinSet ? "Leave blank to keep it" : "4 digits" });
    const err = el("p", { class: "reg-warn", role: "alert", hidden: true });
    openSheet([
      sheetH("settings", "Register settings"),
      el("p", { class: "reg-hint", text: `${stripe.keySet ? `Stripe key saved (${stripe.mode === "live" ? "live: real cards" : "test mode"}).` : "No Stripe key yet."} The key stays in this app on this tablet; it isn't shown again.` }),
      el("label", { class: "field" }, el("span", { text: "Stripe key" }), key),
      el("p", { class: "reg-hint", text: "Best: a restricted key (Stripe Dashboard > Developers > API keys > Create restricted key) with Terminal and PaymentIntents set to Write, nothing else. sk_test_ or rk_test_ is test mode." }),
      el("label", { class: "field" }, el("span", { text: stripe.pinSet ? "New settings PIN" : "Settings PIN (so only leaders change this)" }), newPin),
      err,
      el("button", { type: "button", class: "btn btn-go reg-wide", onclick: () => {
        const r = fromApp(() => native.saveSettings(pin, key.value.trim(), newPin.value.trim()), { ok: false, error: "The app didn't answer." });
        if (!r.ok) { err.textContent = r.error; err.hidden = false; return; }
        stripe = appStatus(); closeSheet(); paint(); toast(r.message || "Saved");
        if (stripe.keySet && !readerReady() && !busyReader()) connectReader(!!getJ("reg.simulated"));
      } }, icon("check"), "Save"),
      ghost("Cancel", closeSheet),
    ], "pad");
  }

  function menuSheet() {
    const info = native ? fromApp(() => native.info(), {}) : {};
    openSheet([
      sheetH("more_vert", "Register"),
      el("button", { type: "button", class: "reg-mrow", onclick: todaySheet }, icon("receipt_long"), el("span", { text: "Today on this tablet" })),
      el("button", { type: "button", class: "reg-mrow", onclick: readerSheet }, icon("nfc"), el("span", { text: "Card reader" })),
      el("button", { type: "button", class: "reg-mrow", onclick: () => cashierSheet() }, icon("person"), el("span", { text: "Change cashier" })),
      el("button", { type: "button", class: "reg-mrow", onclick: () => { closeSheet(); loadItems(); loadOnLot(); flush(); toast("Prices and names refreshed"); } }, icon("refresh"), el("span", { text: "Refresh prices and names" })),
      native?.checkUpdate ? el("button", { type: "button", class: "reg-mrow", onclick: () => { if (!update?.available) { update = null; checkUpdate(); } updateSheet(); } }, icon("sync"), el("span", { text: update?.available ? `Update to ${update.version}` : "Check for updates" })) : null,
      el("button", { type: "button", class: "reg-mrow", onclick: howSheet }, icon("info"), el("span", { text: "How it works" })),
      el("button", { type: "button", class: "reg-mrow", onclick: settingsGate }, icon("settings"), el("span", { text: "Settings (leaders)" })),
      el("p", { class: "reg-hint reg-ver", text: `${native ? `399 Register ${info.version || ""}` : "In a browser"} · ${stripe.mode === "live" ? "Live payments" : stripe.mode === "test" ? "Test mode" : "No Stripe key"}` }),
      ghost("Close", closeSheet),
    ]);
  }
  function howSheet() {
    const row = (ic, title, text) => el("li", { class: "reg-how-row" }, el("span", { class: "reg-how-ic", "aria-hidden": "true" }, icon(ic)), el("div", {}, el("strong", { text: title }), el("span", { text })));
    openSheet([sheetH("info", "How it works"),
      el("ul", { class: "reg-how" },
        row("person", "Cashier", "Tap the name at the top and pick yourself. Only people clocked in are listed."),
        row("park", "Trees", "Tap Fraser or Balsam, type the price on the tag, then Add."),
        row("touch_app", "Everything else", "Tap to add one. Press and hold to take one off."),
        row("credit_card", "Card", "Tap Card. The customer taps, inserts or swipes on the reader. The sale records itself when the card is approved."),
        row("payments", "Cash", "Pick what they handed you. It shows the change. Then Done."),
        row("nfc", "Reader", "The chip at the top says if the reader is ready. Charge it every night."),
        row("signal_cellular_off", "No internet", "Cash sales wait on the tablet and send on their own. Cards need the Wi-Fi.")),
      el("button", { type: "button", class: "btn btn-go reg-wide", onclick: closeSheet }, "Got it")]);
  }

  // ---------- the page ----------
  function paint() {
    const root = $("#reg-root");
    const top = el("header", { class: "reg-top" },
      el("div", { class: "reg-brand" }, el("img", { src: "icons/favicon-64.png", alt: "", width: "32", height: "32" }), el("span", { text: "399 Register" })),
      stripe.mode === "test" ? el("span", { class: "reg-test", title: "Stripe test mode: no real money" }, "TEST", el("span", { class: "reg-test-m", text: " MODE" })) : null,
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
      return longPress(el("button", { type: "button", class: `reg-item${n ? " in" : ""}`, onclick: () => { if (!justPressed()) add({ k: "item", name: x.name, each: cents(x.price) }); }, "aria-label": `Add ${x.name}, ${money(cents(x.price))}${n ? `, ${n} in this sale. Press and hold to take one off` : ""}` },
        el("span", { class: "reg-item-n", text: x.name }), el("span", { class: "reg-item-p", text: money(cents(x.price)) }),
        n ? el("span", { class: "reg-item-q", "aria-hidden": "true", text: `×${n}` }) : null), () => takeOne(x.name));
    };
    const misc = inCart("Misc");
    const setupNote = native && !stripe.keySet ? el("p", { class: "reg-warn", text: "Cards are off until a leader adds the Stripe key: menu (top right) > Settings. Cash works now." }) : null;
    const catalog = el("section", { class: "reg-catalog", "aria-label": "Items" },
      setupNote,
      el("div", { class: "reg-trees" }, TREES.map((t) => el("button", { type: "button", class: `reg-tree reg-tree-${t.toLowerCase()}`, onclick: () => priceSheet(t, true) },
        icon("park", "fill"), el("span", { text: t }), treeN(t) ? el("span", { class: "reg-item-q", text: `×${treeN(t)}` }) : null))),
      groups(items).map((g) => el("div", { class: "reg-sec" }, el("h2", { class: "reg-h", text: g.name }), el("div", { class: "reg-items" }, g.items.map(btn)))),
      !items.length ? el("p", { class: "reg-hint", text: listState === "loading" ? "Loading prices…" : listState === "failed" ? "Couldn't load the prices. Check the Wi-Fi, then menu > Refresh." : "No other items have prices yet." }) : null,
      el("div", { class: "reg-sec" }, el("h2", { class: "reg-h", text: "Misc" }), el("div", { class: "reg-items" },
        longPress(el("button", { type: "button", class: `reg-item reg-misc${misc ? " in" : ""}`, onclick: () => { if (!justPressed()) priceSheet("Misc", false); } },
          el("span", { class: "reg-item-n", text: "Misc item" }), el("span", { class: "reg-item-p" }, icon("edit"), "Type price"), misc ? el("span", { class: "reg-item-q", "aria-hidden": "true", text: `×${misc}` }) : null), () => takeOne("Misc", "Misc item")))));

    const t = total();
    const ticket = el("section", { class: "reg-ticket", "aria-labelledby": "reg-sale-h" },
      el("div", { class: "reg-ticket-top" }, el("h2", { id: "reg-sale-h", text: "This sale" }),
        cart.length ? el("button", { type: "button", class: `reg-clear${clearArmed ? " armed" : ""}`, onclick: clearSale }, clearArmed ? "Tap again to clear" : "Clear") : null),
      el("div", { class: "reg-lines-wrap" },
        cart.length ? el("ul", { class: "reg-lines" }, cart.map((x, i) => el("li", { class: "reg-line" },
          el("div", { class: "reg-line-n" }, el("strong", { text: x.k === "tree" ? `${x.name} tree` : x.name }), el("small", { text: x.qty > 1 ? `${x.qty} × ${money(x.each)}` : money(x.each) })),
          el("div", { class: "reg-qty" },
            el("button", { type: "button", class: "reg-qbtn", "aria-label": x.qty > 1 ? `One less ${x.name}` : `Remove ${x.name}`, onclick: () => setQty(i, x.qty - 1) }, icon(x.qty > 1 ? "remove" : "delete")),
            el("span", { class: "reg-q", text: String(x.qty) }),
            el("button", { type: "button", class: "reg-qbtn", "aria-label": `One more ${x.name}`, onclick: () => setQty(i, x.qty + 1) }, icon("add"))),
          el("span", { class: "reg-line-t", text: money(x.each * x.qty) }))))
          : el("div", { class: "reg-empty" }, icon("calculate"), el("p", { text: "Tap a tree or an item to start a sale." }),
            last ? el("p", { class: "reg-last", text: `Last sale ${money(last.total)} · ${last.pay}${last.undone ? " · undone" : ""}` }) : null)),
      el("p", { id: "reg-waiting", class: "reg-waiting", role: "status", hidden: !waitingText(), text: waitingText() }),
      el("div", { class: "reg-total" }, el("span", { text: cart.length ? `${count()} item${count() === 1 ? "" : "s"}` : "Total" }), el("strong", { id: "reg-total", text: money(t) })),
      cart.length ? el("p", { class: "reg-rec-note", text: "Recorded when it's paid." }) : null,
      el("div", { class: "reg-pay-btns" },
        el("button", { type: "button", class: "btn reg-card", disabled: !t, onclick: cardStart }, icon("credit_card"), el("span", { text: "Card" })),
        el("button", { type: "button", class: "btn reg-cash", disabled: !t, onclick: cashSheet }, icon("payments"), el("span", { text: "Cash" }))));
    root.replaceChildren(top, el("main", { class: "reg-main" }, catalog, ticket));
    paintReader();
  }

  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { flush(); loadOnLot(); } });
  // The tablet's Back button (MainActivity): closes an open sheet, except a card payment in progress.
  window.__regBack = () => { if (!dlg.open) return false; if (!sheetLock) closeSheet(); return true; };

  paint();
  loadItems();
  loadOnLot();
  flush();
  resumePaying();
  if (native && stripe.keySet) connectReader(!!getJ("reg.simulated"));
  setInterval(loadOnLot, 2 * 60e3);
  setInterval(loadItems, 30 * 60e3);
  checkUpdate();
  setInterval(checkUpdate, 6 * 3600e3);
  window.__reg = { get state() { return { cart, cashier, reader, stripe }; } };
})();
