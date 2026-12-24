// Author: Matt Riordan, Troop 399, Evansville, IN. Dec 6, 2026.
// Copyright (c) 2026 Matt Riordan, Troop 399, Evansville, IN. All rights reserved.
// Updates:
//   Dec 24, 2026: cards with no Wi-Fi, payments nobody is sure about, emailed receipts, reader updates.
// Browser tests for the register screen (app/src/main/assets), Dec 6, 2026. The page runs the
// way the app runs it: served at <site>/_register/ with the site's API beside it. The site is
// the tree lot app's own test server (its harness, in the "399 Tree Lot App" folder next to
// this one, or TREELOT_APP), and the app's window.RegisterApp is faked here.
// Run: node --test tests/register.e2e.mjs   (TZ=America/Chicago, like the tree lot tests)
// Screenshots go to tests/output/.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join, extname, resolve } from "node:path";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const ASSETS = join(HERE, "../app/src/main/assets");
const TREELOT = resolve(process.env.TREELOT_APP || join(HERE, "../../399 Tree Lot App"));
const OUT = join(HERE, "output/");
const { chromium } = await import(pathToFileURL(join(TREELOT, "node_modules/playwright/index.mjs")).href);
const { startServer } = await import(pathToFileURL(join(TREELOT, "tests/harness/server.mjs")).href);
const { setTestEnv, TEST_PIN } = await import(pathToFileURL(join(TREELOT, "tests/harness/env.mjs")).href);
const TYPES = { ".svg": "image/svg+xml", ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".woff2": "font/woff2" };
const LAND = { viewport: { width: 960, height: 600 }, deviceScaleFactor: 1.33, isMobile: true, hasTouch: true };
const PORT = { viewport: { width: 600, height: 960 }, deviceScaleFactor: 1.33, isMobile: true, hasTouch: true };
const PHONE = { viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
let app, browser, ipN = 0;
before(async () => {
  setTestEnv(); delete process.env.SHEET_SYNC_URL;
  await mkdir(OUT, { recursive: true });
  app = await startServer();
  browser = await chromium.launch({ channel: process.env.PW_CHANNEL || "chromium" });
});
after(async () => { await browser?.close(); await app?.close(); });

// The app's bridge (ReaderBridge.kt), faked: settings with a PIN, a reader that connects, and a
// charge the test approves or declines. window.__app holds what it was asked.
const BRIDGE = ({ keySet }) => {
  const send = (e) => setTimeout(() => window.__regEvent(JSON.stringify(e)), 30);
  const st = JSON.parse(localStorage.getItem("fake.app") || "null") || { keySet, mode: keySet ? "test" : "", pinSet: keySet, pin: keySet ? "2468" : "", sandbox: false, testKeySet: false };
  const save = () => localStorage.setItem("fake.app", JSON.stringify(st));
  window.__app = { calls: [] };
  const off = () => JSON.parse(localStorage.getItem("fake.off") || "null") || { on: false, cap: 0, total: 0, count: 0, cents: 0, online: true, rows: [] };
  const saveOff = (o) => { localStorage.setItem("fake.off", JSON.stringify(o)); send({ type: "offline", ...o, error: "" }); };
  window.RegisterApp = {
    // Sandbox (StripeApi.kt): the test key is the one in use while it's on.
    status: () => JSON.stringify({ ...(st.sandbox ? { keySet: st.testKeySet, mode: st.testKeySet ? "test" : "", pinSet: st.pinSet, sandbox: true, testKeySet: st.testKeySet, mainMode: st.mode }
      : { keySet: st.keySet, mode: st.mode, pinSet: st.pinSet, sandbox: false, testKeySet: st.testKeySet, mainMode: st.mode }), appPinSet: !!st.appPin,
      kiosk: { build: false, owner: false, wanted: true, locked: false, pkg: "org.troop399.register.kiosk", ...JSON.parse(localStorage.getItem("fake.kiosk") || "{}") } }),
    // The kiosk build (Kiosk.kt): fake.kiosk = { build, owner, wanted }.
    kiosk: (pin, what) => { if (pin !== st.pin) return JSON.stringify({ ok: false, error: "Wrong settings PIN." }); const k = JSON.parse(localStorage.getItem("fake.kiosk") || "{}"); if (what === "leave") k.wanted = false; if (what === "resume") k.wanted = true; if (what === "remove") { k.owner = false; k.wanted = true; } localStorage.setItem("fake.kiosk", JSON.stringify(k)); window.__app.calls.push(["kiosk", what]); return JSON.stringify({ ok: true }); },
    // The app lock (StripeApi.kt saveAppPin / checkAppPin).
    checkAppPin: (p) => !st.appPin || p === st.appPin,
    saveAppPin: (sp, p) => { if (st.pinSet && sp !== st.pin) return JSON.stringify({ ok: false, error: "Wrong settings PIN." }); if (p && !/^\d{4}$/.test(p)) return JSON.stringify({ ok: false, error: "The app PIN is 4 digits." }); st.appPin = p || ""; save(); return JSON.stringify({ ok: true, message: p ? "App PIN saved." : "App PIN off." }); },
    setSandbox: (pin, on) => { if (st.pinSet && pin !== st.pin) return JSON.stringify({ ok: false, error: "Wrong settings PIN." }); if (!on && !st.keySet) return JSON.stringify({ ok: false, error: "This tablet stays in the sandbox until a leader saves its own Stripe key above." }); st.sandbox = !!on; save(); window.__app.calls.push(["setSandbox", !!on]); send({ type: "reader", status: "disconnected", message: "Connect again" }); return JSON.stringify({ ok: true }); },
    saveTestKey: (pin, key) => { if (!/_test_/.test(key)) return JSON.stringify({ ok: false, error: "The sandbox only takes a test key (rk_test_ or sk_test_), so no real card can be charged." }); st.testKeySet = true; save(); return JSON.stringify({ ok: true }); },
    info: () => JSON.stringify({ version: "1.0.test" }),
    checkPin: (p) => !st.pinSet || p === st.pin,
    saveSettings: (old, key, pin) => {
      if (st.pinSet && old !== st.pin) return JSON.stringify({ ok: false, error: "Wrong settings PIN." });
      if (key && !/^(sk|rk)_(test|live)_\w{16,}$/.test(key)) return JSON.stringify({ ok: false, error: "That doesn't look like a Stripe key." });
      if (!st.pinSet && !pin) return JSON.stringify({ ok: false, error: "Pick a 4 digit settings PIN, so only leaders can change this." });
      if (key) { st.keySet = true; st.mode = key.includes("_live_") ? "live" : "test"; }
      if (pin) { st.pin = pin; st.pinSet = true; }
      save(); return JSON.stringify({ ok: true, message: "Saved. Test mode: no real money." });
    },
    connect: (sim) => { window.__app.calls.push(["connect", sim]); send({ type: "reader", status: "connecting" }); send({ type: "reader", status: "connected", battery: 0.82, serial: "STRM26138003393", simulated: !!sim }); },
    disconnect: () => send({ type: "reader", status: "disconnected" }),
    charge: (sid, cents, summary) => { window.__app.calls.push(["charge", sid, cents, summary]); window.__app.pi = `pi_test${sid.slice(0, 8)}`; send({ type: "intent", pi: window.__app.pi }); send({ type: "prompt", text: "Tap, insert or swipe the card on the reader" }); },
    cancel: () => { window.__app.calls.push(["cancel"]); send({ type: "payment", status: "canceled" }); },
    // fake.paid: the PaymentIntents the test says the reader took (kept across a reload).
    // Self update (Updater.kt): fake.update in localStorage says a newer release exists.
    checkUpdate: () => { const v = localStorage.getItem("fake.update"); send({ type: "update", status: "checked", available: !!v, version: v || "1.0.test", current: "1.0.test", code: 99, ready: localStorage.getItem("fake.ready") === "1", url: "https://github.com/mattar12/399-register/releases/download/v1.0.99/399-Register-1.0.99.apk" }); },
    installUpdate: (url) => { window.__app.calls.push(["installUpdate", url]); const silent = !!JSON.parse(localStorage.getItem("fake.kiosk") || "{}").owner; send({ type: "update", status: "downloading", progress: 0.5 }); setTimeout(() => send({ type: "update", status: "installing", silent }), 60); },
    // What became of a sale's card (ReaderBridge.kt checkSale). fake.noanswer: Stripe can't be reached.
    checkSale: (sid, pi) => {
      window.__app.calls.push(["checkSale", sid, pi]);
      if (localStorage.getItem("fake.noanswer")) return send({ type: "check", sid, pi, error: "No internet" });
      const row = off().rows.find((x) => x.sid === sid);
      if (row) return send({ type: "check", ...row, paid: true, offline: true });
      const paid = (JSON.parse(localStorage.getItem("fake.paid") || "[]")).includes(pi);
      send({ type: "check", sid, pi, paid, amount: 0, brand: "visa", last4: "4242", status: paid ? "succeeded" : "canceled" });
    },
    // Cards with no Wi-Fi (OfflineLog.kt): fake.off = the state the app keeps.
    offline: () => JSON.stringify(off()),
    saveOffline: (pin, on, cap, total) => { if (pin !== st.pin) return JSON.stringify({ ok: false, error: "Wrong settings PIN." }); if (on && total < cap) return JSON.stringify({ ok: false, error: "The limit for all of them together can't be less than the limit for one sale." }); window.__app.calls.push(["saveOffline", on, cap, total]); saveOff({ ...off(), on, ...(on ? { cap: cap * 100, total: total * 100 } : {}) }); return JSON.stringify({ ok: true, message: on ? "On." : "Off.", warn: localStorage.getItem("fake.offwarn") || "" }); },
    // fake.rcpt: how Stripe answers a receipt ("ok" by default, "wait", "bad").
    emailReceipt: (sid, pi, email) => { window.__app.calls.push(["emailReceipt", sid, pi, email]); const a = localStorage.getItem("fake.rcpt") || "ok"; if (a === "silent") return; send({ type: "receipt", sid, [a]: true, error: a === "bad" ? "Invalid email" : "" }); },
    updateReader: () => { window.__app.calls.push(["updateReader"]); send({ type: "reader", status: "updating", progress: 0.4, message: "Updating the reader" }); window.__readerDone = () => send({ type: "reader", status: "connected", battery: 0.8, serial: "STRM26138003393", message: "The reader is updated." }); },
  };
  window.__approve = () => send({ type: "payment", status: "succeeded", pi: window.__app.pi, brand: "mastercard", last4: "5100", paid: true });
  // The SDK saved the card; later the Wi-Fi is back and Stripe charged it or the bank said no.
  window.__saveCard = (sid, cents) => { const o = off(); saveOff({ ...o, online: false, count: o.count + 1, cents: o.cents + cents, rows: [...o.rows, { sid, cents, at: Date.now(), brand: "visa", last4: "4242", status: "stored", pi: "" }] }); send({ type: "payment", status: "succeeded", offline: true, pi: "", brand: "visa", last4: "4242" }); };
  window.__forward = (status) => { const o = off(); saveOff({ ...o, online: true, count: 0, cents: 0, rows: o.rows.map((x) => (x.status === "stored" ? { ...x, status, pi: "pi_late", error: status === "declined" ? "Your card has insufficient funds." : "" } : x)) }); };
  window.__unsure = () => send({ type: "payment", status: "failed", unsure: true, pi: window.__app.pi, error: "The answer from Stripe never arrived, so it's not known yet if the card was charged." });
  window.__decline = () => send({ type: "payment", status: "failed", error: "Your card was declined." });
};

async function tablet(size = LAND, { keySet = true, bridge = true, scheme = "light" } = {}) {
  const ctx = await browser.newContext({ ...size, colorScheme: scheme, extraHTTPHeaders: { "x-test-ip": `172.47.0.${++ipN}` } });
  await ctx.route("**/_register/**", async (route) => {
    const p = new URL(route.request().url()).pathname.replace(/^\/_register\//, "") || "index.html";
    try { await route.fulfill({ body: await readFile(join(ASSETS, p)), contentType: TYPES[extname(p)] || "application/octet-stream" }); }
    catch { await route.fulfill({ status: 404, body: "" }); }
  });
  if (bridge) await ctx.addInitScript(BRIDGE, { keySet });
  const page = await ctx.newPage();
  const errors = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(app.base + "/_register/index.html");
  await page.waitForSelector(".reg-ticket");
  return { ctx, page, errors };
}
const clockIn = (req, name, role) => req.post(app.base + "/api/punch", { data: { id: `reg-in-${Math.random().toString(36).slice(2, 10)}`, name, role, action: "in", ts: new Date(Date.now() - 60e3).toISOString() } })
  .then(async (r) => { assert.equal(r.status(), 200, await r.text()); await app.settle?.(); });
const key = (page, d) => page.locator("#reg-sheet .reg-key", { hasText: new RegExp(`^${d}$`) }).click();
// Tag check (Dec 6, 2026): after the price, Yes takes the tag the price points to; `tag` picks
// another one instead (its color word, as the button shows it).
async function addTree(page, kind, dollars, tag = null) {
  await page.locator(`.reg-tree-${kind.toLowerCase()}`).click();
  for (const d of String(dollars)) await key(page, d);
  await page.locator(".reg-add").click();
  if (tag) await page.locator("#reg-sheet .reg-tag", { hasText: new RegExp(`^${tag}`, "i") }).click();
  else await page.locator("#reg-tag-yes").click();
  // The tree accessories question (Dec 6, 2026) shows when the site lists any: Done.
  if (await page.locator("#reg-sheet[open] #reg-acc-done").count()) await page.locator("#reg-acc-done").click();
}
async function pickCashier(page, name) { await page.locator("#reg-cashier").click(); await page.locator(".reg-person", { hasText: name }).click(); }
const leaderSales = async () => {
  const r = await fetch(app.base + "/api/leader-unlock", { method: "POST", headers: { "content-type": "application/json", "x-test-ip": "10.90.0.1", "x-device-id": "dev-reg-check-0001" }, body: JSON.stringify({ pin: TEST_PIN, name: "Check Leader" }) });
  return (await fetch(app.base + "/api/sales", { headers: { cookie: r.headers.get("set-cookie").split(";")[0], "x-test-ip": "10.90.0.1" } })).json();
};
async function layout(page, where, w) {
  const r = await page.evaluate(() => {
    const vis = (b) => { const x = b.getBoundingClientRect(); return b.offsetParent && x.width && x.height; };
    const pay = document.querySelector(".reg-card")?.getBoundingClientRect();
    return { sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight, ih: innerHeight,
      wide: [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).map((e) => `${e.tagName}.${e.className}`).slice(0, 5).join(" "),
      small: [...document.querySelectorAll("button, a, input")].filter((b) => vis(b) && !b.closest("dialog:not([open])") && b.getBoundingClientRect().height < 44).map((b) => b.outerHTML.slice(0, 80)),
      payIn: pay ? pay.bottom <= innerHeight + 1 && pay.top >= 0 : null };
  });
  assert.ok(r.sw <= w, `${where}: page is ${r.sw}px wide (${r.wide})`);
  assert.ok(r.sh <= r.ih + 1, `${where}: the page itself scrolls`);
  assert.deepEqual(r.small, [], `${where}: small tap targets`);
  if (r.payIn !== null) assert.equal(r.payIn, true, `${where}: Card and Cash stay on screen`);
}

test("Register: prices from the site, cashier from who's clocked in, cash with change recorded to the site's Sales", async () => {
  const { ctx, page, errors } = await tablet(LAND);
  await clockIn(page.request, "Rita Register", "adult");
  await page.reload(); await page.waitForSelector(".reg-item");
  await page.waitForFunction(() => document.querySelector("#reg-reader")?.textContent.includes("Reader ready"));
  assert.ok((await page.locator(".reg-item-n").allTextContents()).some((t) => /wreath/i.test(t)), "items come from the site's /api/pos");
  await addTree(page, "Fraser", 120);
  await addTree(page, "Balsam", 65);
  assert.equal(await page.locator("#reg-total").textContent(), "$185");
  await layout(page, "landscape", 960);
  await page.screenshot({ animations: "disabled", path: `${OUT}01-sale-960.png` });
  await page.locator(".reg-cash").click();
  await page.locator(".reg-person", { hasText: "Rita Register" }).click();
  await page.locator(".reg-give", { hasText: "$200" }).click();
  assert.equal(await page.locator("#reg-change").textContent(), "$15");
  await page.locator(".reg-done").click();
  await page.waitForFunction(() => !(JSON.parse(localStorage.getItem("reg.salesq") || "[]")).length);
  const s = await leaderSales();
  assert.equal(s.count, 1); assert.equal(s.sales[0].by, "Rita Register"); assert.equal(s.sales[0].pay, "cash"); assert.equal(s.total, 18500);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("Register: card through the app; decline, try again, approved; recorded to Sales; Today on this tablet shows the card; Cancel records nothing", async () => {
  const { ctx, page, errors } = await tablet(LAND);
  await clockIn(page.request, "Carl Cardman", "adult");
  await page.reload(); await page.waitForSelector(".reg-ticket");
  await pickCashier(page, "Carl Cardman");
  await page.waitForFunction(() => document.querySelector("#reg-reader")?.textContent.includes("Reader ready"));
  await addTree(page, "Fraser", 95);
  await page.locator(".reg-card").click();
  await page.waitForFunction(() => window.__app.calls.some((c) => c[0] === "charge"));
  await page.screenshot({ animations: "disabled", path: `${OUT}02-card-960.png` });
  assert.deepEqual((await page.evaluate(() => window.__app.calls.find((c) => c[0] === "charge"))).slice(2), [9500, "Fraser 6–7 ft tree"]);
  await page.evaluate(() => window.__decline());
  await page.waitForSelector("text=Card didn't go through");
  await page.locator("button", { hasText: "Try the card again" }).click();
  const charges = await page.evaluate(() => window.__app.calls.filter((c) => c[0] === "charge").map((c) => c[1]));
  assert.equal(new Set(charges).size, 1, "the retry is the same sale id, so Stripe gives back the same PaymentIntent");
  await page.evaluate(() => window.__approve());
  await page.waitForSelector("text=Approved");
  assert.match(await page.locator(".reg-pay-msg").textContent(), /Mastercard ending 5100/);
  await page.screenshot({ animations: "disabled", path: `${OUT}03-approved-960.png` });
  await page.waitForFunction(() => !(JSON.parse(localStorage.getItem("reg.salesq") || "[]")).length && !localStorage.getItem("reg.paying"));
  const s = await leaderSales();
  assert.equal(s.card, 9500); assert.equal(s.sales.find((x) => x.pay === "card").by, "Carl Cardman");
  await page.locator(".reg-pay .reg-pay-art.ok").waitFor({ state: "detached", timeout: 6000 }).catch(() => {});
  if (await page.locator("#reg-sheet[open]").count()) await page.locator("#reg-sheet button", { hasText: "Next sale" }).click();
  await page.locator(".reg-icon").click(); await page.locator(".reg-mrow", { hasText: "Today on this tablet" }).click();
  assert.match(await page.locator(".reg-srow").first().textContent(), /Mastercard ending 5100/);
  await page.screenshot({ animations: "disabled", path: `${OUT}04-today-960.png` });
  await page.locator("#reg-sheet button", { hasText: "Close" }).last().click();
  await addTree(page, "Balsam", 50);
  await page.locator(".reg-card").click();
  await page.waitForFunction(() => window.__app.calls.filter((c) => c[0] === "charge").length === 3);
  await page.locator("#reg-sheet button", { hasText: "Cancel" }).click();
  await page.waitForFunction(() => !localStorage.getItem("reg.paying"));
  assert.equal(await page.locator("#reg-total").textContent(), "$50", "the sale stays for cash");
  assert.equal((await leaderSales()).sales.filter((x) => x.pay === "card").length, 1, "the canceled card recorded nothing");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("Register: a card paid before the app closed is recorded once on the next open", async () => {
  const { ctx, page } = await tablet(LAND);
  await clockIn(page.request, "Ivy Interrupt", "adult");
  await page.reload(); await page.waitForSelector(".reg-ticket");
  await pickCashier(page, "Ivy Interrupt");
  await page.waitForFunction(() => document.querySelector("#reg-reader")?.textContent.includes("Reader ready"));
  await addTree(page, "Fraser", 140);
  await page.locator(".reg-card").click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("reg.paying") || "{}").pi);
  const pi = await page.evaluate(() => JSON.parse(localStorage.getItem("reg.paying")).pi);
  await page.evaluate((id) => localStorage.setItem("fake.paid", JSON.stringify([id])), pi);
  await page.reload();
  await page.waitForFunction(() => !localStorage.getItem("reg.paying"));
  await page.waitForFunction(() => !(JSON.parse(localStorage.getItem("reg.salesq") || "[]")).length);
  const s = await leaderSales();
  assert.equal(s.sales.filter((x) => x.total === 14000).length, 1);
  await ctx.close();
});

test("Register: first run asks a leader for the Stripe key and a settings PIN; later the PIN guards Settings", async () => {
  const { ctx, page, errors } = await tablet(LAND, { keySet: false });
  assert.match(await page.locator(".reg-catalog .reg-warn").textContent(), /Cards are off/);
  await page.locator(".reg-icon").click(); await page.locator(".reg-mrow", { hasText: "Settings" }).click();
  await page.fill("#reg-key", "sk_test_abcdefghijklmnop1234");
  await page.locator("#reg-sheet button", { hasText: "Save" }).click();
  assert.match(await page.locator("#reg-sheet .reg-warn").textContent(), /4 digit settings PIN/);
  await page.fill("#reg-newpin", "2468");
  await page.screenshot({ animations: "disabled", path: `${OUT}05-settings-960.png` });
  await page.locator("#reg-sheet button", { hasText: "Save" }).click();
  await page.waitForSelector(".reg-test");
  await page.waitForFunction(() => document.querySelector("#reg-reader")?.textContent.includes("Reader ready"));
  await page.locator(".reg-icon").click(); await page.locator(".reg-mrow", { hasText: "Settings" }).click();
  for (const d of "1111") await key(page, d);
  assert.match(await page.locator("#reg-sheet .reg-warn").textContent(), /Wrong PIN/);
  for (const d of "2468") await key(page, d);
  await page.waitForSelector("#reg-key");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("Register: portrait tablet, a phone at 375 px, dark, and a plain browser with no app", async () => {
  for (const [size, w, name] of [[PORT, 600, "600"], [PHONE, 375, "375"]]) {
    for (const scheme of ["light", "dark"]) {
      const { ctx, page, errors } = await tablet(size, { scheme });
      await addTree(page, "Fraser", 110);
      await layout(page, `${name} ${scheme}`, w);
      await page.screenshot({ animations: "disabled", path: `${OUT}06-sale-${name}-${scheme}.png` });
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  }
  const { ctx, page } = await tablet(LAND, { bridge: false });
  await clockIn(page.request, "Bea Browser", "adult");
  await page.reload(); await page.waitForSelector(".reg-ticket");
  assert.match(await page.locator("#reg-reader").textContent(), /No card reader app/);
  await pickCashier(page, "Bea Browser");
  await addTree(page, "Balsam", 45);
  await page.locator(".reg-card").click();
  await page.locator(".reg-done", { hasText: "Paid, record the sale" }).click();
  await page.waitForFunction(() => !(JSON.parse(localStorage.getItem("reg.salesq") || "[]")).length);
  await ctx.close();
});

test("Register: a newer version on GitHub shows Update; it waits for an open sale, then hands the download to Android's installer", async () => {
  const { ctx, page, errors } = await tablet(LAND);
  assert.equal(await page.locator("#reg-update").count(), 0, "no chip when this is the newest");
  await page.evaluate(() => localStorage.setItem("fake.update", "1.0.99"));
  await page.reload(); await page.waitForSelector("#reg-update");
  await addTree(page, "Fraser", 100);
  await page.locator("#reg-update").click();
  assert.match(await page.locator("#reg-sheet .reg-warn").textContent(), /Finish or clear the sale/);
  await page.screenshot({ animations: "disabled", path: `${OUT}07-update-960.png` });
  await page.locator("#reg-sheet button", { hasText: "Close" }).click();
  await page.locator(".reg-clear").click(); await page.locator(".reg-clear").click();
  await page.locator("#reg-update").click();
  await page.locator("#reg-sheet button", { hasText: "Update now" }).click();
  await page.waitForSelector("text=Tap Install on the next screen");
  assert.deepEqual(await page.evaluate(() => window.__app.calls.find((c) => c[0] === "installUpdate")), ["installUpdate", "https://github.com/mattar12/399-register/releases/download/v1.0.99/399-Register-1.0.99.apk"]);
  await layout(page, "landscape with the update chip", 960);
  assert.deepEqual(errors, []);
  await ctx.close();
});

// ---------- Dec 6, 2026: every SKU, the tag check, the VIP list ----------
test("399 Trees: the tag check asks about the tag the price points to; another tag can be picked; the site counts it by that size", async () => {
  const { ctx, page, errors } = await tablet(LAND);
  await clockIn(page.request, "Tara Tagger", "adult");
  await page.reload(); await page.waitForSelector(".reg-item");
  // Every SKU of each kind shows as a swatch on its button.
  const skus = await page.evaluate(() => window.__reg.state.skus);
  assert.ok(skus.length >= 10, "every tree SKU from /api/pos");
  for (const k of ["Fraser", "Balsam"]) assert.equal(await page.locator(`.reg-tree-${k.toLowerCase()} .reg-sw`).count(), skus.filter((x) => x.kind === k).length, `${k}: one swatch per SKU`);
  await page.locator(".reg-tree-fraser").click();
  for (const d of "250") await key(page, d);
  await page.locator(".reg-add").click();
  const want = skus.find((x) => x.kind === "Fraser" && 250 >= x.low && 250 <= x.high);
  assert.match(await page.locator("#reg-tag-yes").textContent(), new RegExp(`Yes, ${want.tag} tag.*${want.size}`));
  assert.equal(await page.locator("#reg-sheet .reg-tag").count(), skus.filter((x) => x.kind === "Fraser").length - 1, "every other Fraser tag to pick from");
  await layout(page, "tag check, landscape", 960);
  await page.screenshot({ animations: "disabled", path: `${OUT}08-tag-check-960.png` });
  assert.match(await page.locator("#reg-tag-unsure").textContent(), new RegExp(`Not sure: use ${want.tag}`), "unsure goes with the suggested tag");
  // The tag is really purple: pick it.
  const purple = skus.find((x) => x.kind === "Fraser" && x.tag === "purple");
  await page.locator("#reg-sheet .reg-tag", { hasText: /^purple/i }).click();
  assert.match(await page.locator(".reg-line-n").first().textContent(), new RegExp(`Fraser ${purple.size} tree.*purple tag`));
  // Change the price goes back to the keypad.
  await page.locator(".reg-tree-balsam").click(); for (const d of "50") await key(page, d); await page.locator(".reg-add").click();
  await page.locator("#reg-sheet button", { hasText: "Change the price" }).click();
  await page.waitForSelector("#reg-sheet .reg-key");
  await page.locator("#reg-sheet button", { hasText: "Cancel" }).click();
  await pickCashier(page, "Tara Tagger");
  await page.locator(".reg-cash").click();
  await page.locator(".reg-give").first().click();
  await page.locator(".reg-done").click();
  // A purple Fraser is 11 ft and up, so the VIP question comes next; not now.
  await page.locator(".reg-vip-no").click();
  await page.waitForFunction(() => !JSON.parse(localStorage.getItem("reg.salesq") || "[]").length);
  const s = await leaderSales();
  const line = s.sales[0].lines[0];
  assert.deepEqual([line.name, line.each, line.size, line.tag], ["Fraser", 25000, purple.size, "purple"], "the size and tag reach the site");
  const sizes = s.trees.Fraser.sizes.map((z) => z.size);
  assert.ok(sizes.includes(purple.size) && !sizes.includes(want.size), `the site counts it as the tag the cashier picked, not the price (${sizes})`);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("399 Trees: a paid sale with a 10 ft+ tree asks about the VIP list: QR code, or their details sent to the site's VIP list", async () => {
  const { ctx, page, errors } = await tablet(LAND);
  const vipSends = [];
  page.on("response", async (r) => { if (r.url().includes("/api/vip")) vipSends.push([r.status(), await r.text().catch(() => "")]); });
  await clockIn(page.request, "Vic Vipper", "adult");
  await page.reload(); await page.waitForSelector(".reg-item");
  await pickCashier(page, "Vic Vipper");
  // A small tree asks nothing.
  await addTree(page, "Fraser", 95);
  await page.locator(".reg-cash").click(); await page.locator(".reg-give").first().click(); await page.locator(".reg-done").click();
  await page.waitForTimeout(300);
  assert.equal(await page.locator("#reg-vip").count(), 0, "no VIP question for a 6–7 ft tree");
  // Card, 10–11 ft: the Approved screen carries the question and stays up.
  await addTree(page, "Fraser", 255);
  await page.locator(".reg-card").click();
  await page.waitForSelector(".reg-pay-msg:has-text('Tap')");
  await page.evaluate(() => window.__approve());
  await page.waitForSelector("#reg-vip");
  assert.match(await page.locator("#reg-vip").textContent(), /Fraser 10–11 ft/);
  await layout(page, "approved with the VIP question", 960);
  await page.screenshot({ animations: "disabled", path: `${OUT}09-vip-ask-960.png` });
  await page.waitForTimeout(4300);
  assert.equal(await page.locator("#reg-vip").count(), 1, "doesn't close by itself while the question is up");
  await page.locator("#reg-vip button", { hasText: "Show the QR code" }).click();
  await page.waitForSelector(".reg-qr img");
  assert.ok(await page.locator(".reg-qr img").evaluate((i) => i.complete && i.naturalWidth > 0), "the QR code loads from the app");
  await page.screenshot({ animations: "disabled", path: `${OUT}10-vip-qr-960.png` });
  await page.locator("#reg-sheet button", { hasText: "Type their details instead" }).click();
  await page.locator("#reg-vip-name").fill("Gwen Giant");
  await page.locator("#reg-sheet button", { hasText: "Add to the VIP list" }).click();
  assert.match(await page.locator("#reg-sheet .reg-warn").textContent(), /10 digit cell/);
  await page.locator("#reg-vip-phone").fill("812-555-0199");
  await page.locator("#reg-vip-email").fill("gwen@example.com");
  await page.screenshot({ animations: "disabled", path: `${OUT}11-vip-form-960.png` });
  await page.locator("#reg-sheet button", { hasText: "Add to the VIP list" }).click();
  await page.waitForFunction(() => !JSON.parse(localStorage.getItem("reg.vipq") || "[]").length);
  // On the site's VIP list, added by the cashier, with the tree they bought.
  const r = await fetch(app.base + "/api/leader-unlock", { method: "POST", headers: { "content-type": "application/json", "x-test-ip": "10.90.0.2", "x-device-id": "dev-reg-vip-0001" }, body: JSON.stringify({ pin: TEST_PIN, name: "Check Leader" }) });
  // The site rebuilds its VIP list just after answering, so give it a moment (it failed once in a full run).
  let v = null;
  for (let i = 0; i < 20 && !v; i++) {
    const list = await (await fetch(app.base + "/api/vip", { headers: { cookie: r.headers.get("set-cookie").split(";")[0], "x-test-ip": "10.90.0.2", "x-device-id": "dev-reg-vip-0001" } })).json();
    v = (list.rows || list.vips || list.list || []).find((x) => x.name === "Gwen Giant");
    if (!v) await new Promise((ok) => setTimeout(ok, 250));
  }
  assert.ok(v, `Gwen is on the VIP list (the tablet's sends: ${JSON.stringify(vipSends)})`);
  assert.equal(v.addedBy, "Vic Vipper");
  assert.match(v.tree || "", /10–11 ft Fraser/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("399 Trees: the tag check, the VIP question, the QR and the form at 600 portrait and 375", async () => {
  for (const [size, w, name] of [[PORT, 600, "600"], [PHONE, 375, "375"]]) {
    const { ctx, page, errors } = await tablet(size);
    const who = `Pat Portrait${name}`;
    await clockIn(page.request, who, "adult");
    await page.reload(); await page.waitForFunction(() => window.__reg.state.skus.length);
    await pickCashier(page, who);
    await page.locator(".reg-tree-balsam").click(); for (const d of "180") await key(page, d); await page.locator(".reg-add").click();
    await page.waitForSelector("#reg-tag-yes");
    await layout(page, `tag check ${name}`, w);
    await page.screenshot({ animations: "disabled", path: `${OUT}12-tag-check-${name}.png` });
    // Not sure: the suggested tag goes on the sale.
    await page.locator("#reg-tag-unsure").click();
    assert.match(await page.evaluate(() => JSON.parse(localStorage.getItem("reg.cart")).at(-1).size), /10–12 ft/);
    await page.locator(".reg-cash").click(); await page.locator(".reg-give").first().click(); await page.locator(".reg-done").click();
    await page.waitForSelector("#reg-vip");
    assert.match(await page.locator("#reg-vip").textContent(), /Balsam 10–12 ft/, "Balsam 10–12 counts as 10 ft+");
    assert.equal(await page.locator("#reg-sheet .reg-vip-done button", { hasText: "Undo" }).count(), 1, "the cash Undo is on the sheet, not hidden behind it");
    await layout(page, `VIP question ${name}`, w);
    await page.screenshot({ animations: "disabled", path: `${OUT}13-vip-ask-${name}.png` });
    await page.locator("#reg-vip button", { hasText: "Show the QR code" }).click();
    await page.waitForSelector(".reg-qr img");
    await layout(page, `QR ${name}`, w);
    await page.screenshot({ animations: "disabled", path: `${OUT}14-vip-qr-${name}.png` });
    await page.locator("#reg-sheet button", { hasText: "Type their details instead" }).click();
    await layout(page, `VIP form ${name}`, w);
    await page.screenshot({ animations: "disabled", path: `${OUT}15-vip-form-${name}.png` });
    // Back returns to the question (the form's Cancel became Back on Dec 6, 2026).
    await page.locator("#reg-sheet button", { hasText: "Back" }).click();
    await page.waitForSelector("#reg-vip");
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

// ---------- Dec 6, 2026 (second round): slim sale bar, Tip, adult cashiers, no scroll jump ----------
test("399 Trees: portrait keeps only the total, Card and Cash at the bottom; the items open in a sheet; adding never scrolls; Tip; adults only as cashier", async () => {
  for (const [size, w, name] of [[PORT, 600, "600"], [PHONE, 375, "375"]]) {
    const { ctx, page, errors } = await tablet(size);
    await clockIn(page.request, `Ada Adult${name}`, "adult");
    await clockIn(page.request, `Sam Scout${name}`, "youth");
    await page.reload(); await page.waitForSelector(".reg-item");
    // The bar is small: most of the screen is items.
    const bar = await page.locator(".reg-ticket").boundingBox();
    assert.ok(bar.height <= (name === "375" ? 170 : 110), `${name}: the sale bar is ${bar.height}px tall`);
    assert.equal(await page.locator(".reg-lines-wrap").isVisible(), false, "the lines aren't pinned to the bottom");
    // Adults only.
    await page.locator("#reg-cashier").click();
    assert.equal(await page.locator(".reg-person", { hasText: `Sam Scout${name}` }).count(), 0, "scouts aren't offered as cashier");
    await page.locator(".reg-person", { hasText: `Ada Adult${name}` }).click();
    // Scroll down the items, add one: the list stays where it was.
    // (A tall list for the test: the real one is long once every item is priced.)
    await page.addStyleTag({ content: ".reg-catalog { padding-bottom: 900px !important; }" });
    // A tap from the script, so the test tool doesn't scroll the button into view first.
    const y0 = await page.evaluate(() => { const c = document.querySelector(".reg-catalog"); c.scrollTop = 200; const was = c.scrollTop; [...document.querySelectorAll(".reg-item")].find((b) => /wreath/i.test(b.textContent)).click(); return was; });
    await page.waitForFunction(() => document.querySelector(".reg-item.in"));
    const y = await page.evaluate(() => document.querySelector(".reg-catalog").scrollTop);
    assert.ok(y0 >= 150 && y === y0, `${name}: adding an item kept the scroll (${y0} then ${y})`);
    await page.evaluate(() => [...document.querySelectorAll("style")].pop().remove());
    // Tip: typed like Misc.
    await page.locator("#reg-tip").click();
    for (const d of "10") await key(page, d);
    await page.locator(".reg-add").click();
    assert.match(await page.locator("#reg-sum").textContent(), /2 items.*\$45|2 items.*\$55/);
    await layout(page, `slim bar ${name}`, w);
    await page.screenshot({ animations: "disabled", path: `${OUT}16-slim-bar-${name}.png` });
    // The items in a sheet: change a count there, then Done.
    await page.locator("#reg-sum").click();
    await page.waitForSelector("#reg-sheet .reg-line");
    assert.ok((await page.locator("#reg-sheet .reg-line-n").allTextContents()).some((t) => /^Tip/.test(t)), "Tip is a line");
    await layout(page, `items sheet ${name}`, w);
    await page.screenshot({ animations: "disabled", path: `${OUT}17-items-sheet-${name}.png` });
    await page.locator("#reg-sheet .reg-qbtn[aria-label^='One more Tip']").click();
    assert.equal(await page.locator("#reg-sheet .reg-line").count(), 2, "the sheet stays open and redraws");
    await page.locator("#reg-sheet button", { hasText: "Done" }).click();
    await page.locator(".reg-cash").click(); await page.locator(".reg-give").first().click(); await page.locator(".reg-done").click();
    await page.waitForFunction(() => !JSON.parse(localStorage.getItem("reg.salesq") || "[]").length);
    const sale = (await leaderSales()).sales.find((x) => x.by === `Ada Adult${name}`);
    assert.ok(sale.lines.some((l) => l.name === "Tip" && l.each === 1000 && l.qty === 2), "the tip is recorded as an item");
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test("399 Trees: a scout saved as cashier by an older version is dropped", async () => {
  const { ctx, page, errors } = await tablet(LAND);
  await page.evaluate(() => localStorage.setItem("reg.cashier", JSON.stringify({ name: "Old Scout", role: "youth" })));
  await page.reload(); await page.waitForSelector(".reg-ticket");
  assert.match(await page.locator("#reg-cashier").textContent(), /Pick cashier/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

// ---------- Dec 6, 2026: sandbox for next season's work ----------
test("399 Trees: sandbox (behind the PIN) keeps sales and VIPs on the tablet; nothing reaches the site; off again records as before", async () => {
  const { ctx, page, errors } = await tablet(LAND);
  await page.waitForSelector(".reg-item");
  const before = (await leaderSales()).sales.length;
  // Settings > Turn sandbox on (PIN 2468). A live key is refused for the sandbox.
  const settings = async () => {
    await page.locator(".reg-icon[aria-label='Menu']").click();
    await page.locator(".reg-mrow", { hasText: "Settings" }).click();
    for (const d of "2468") await page.locator("#reg-sheet .reg-key", { hasText: new RegExp(`^${d}$`) }).click();
    await page.waitForSelector("#reg-sbx-flip");
  };
  await settings();
  await page.locator("#reg-testkey").fill("rk_live_abcdefghijklmnop1234");
  await page.locator("#reg-sheet button", { hasText: "Save" }).click();
  assert.match(await page.locator("#reg-sheet .reg-warn").textContent(), /only takes a test key/);
  await page.locator("#reg-testkey").fill("rk_test_abcdefghijklmnop1234");
  await page.locator("#reg-sheet button", { hasText: "Save" }).click();
  await settings();
  await page.locator("#reg-sbx-flip").click();
  await page.waitForSelector("#reg-sbx-bar");
  assert.match(await page.locator(".reg-sbx-chip").textContent(), /SANDBOX/);
  await layout(page, "sandbox landscape", 960);
  await page.screenshot({ animations: "disabled", path: `${OUT}18-sandbox-960.png` });
  // Off season: no one clocked in, so the sandbox's test cashier.
  await page.locator("#reg-cashier").click();
  await page.locator(".reg-person", { hasText: "Sandbox tester" }).click();
  // A cash sale with a 10 ft+ tree, a VIP typed in, and a card sale.
  await addTree(page, "Fraser", 255);
  await page.locator(".reg-cash").click(); await page.locator(".reg-give").first().click(); await page.locator(".reg-done").click();
  assert.match(await page.locator(".reg-vip-done").textContent(), /Sandbox cash sale \(not recorded\)/);
  await page.locator("#reg-vip button", { hasText: "Type their details" }).click();
  await page.locator("#reg-vip-name").fill("Sandy Testcase"); await page.locator("#reg-vip-phone").fill("8125550100");
  await page.locator("#reg-sheet button", { hasText: "Add to the VIP list" }).click();
  await page.waitForSelector("#reg-toast:has-text('Sandbox')");
  await addTree(page, "Balsam", 50);
  await page.locator(".reg-card").click();
  try { await page.waitForSelector(".reg-pay-msg:has-text('Tap')", { timeout: 5000 }); }
  catch (e) { await page.screenshot({ path: `${OUT}debug-sbx.png` }); throw new Error(`no card prompt: ${await page.locator("#reg-sheet").textContent().catch(() => "")} | reader ${await page.locator("#reg-reader").textContent()}`); }
  await page.evaluate(() => window.__approve());
  await page.waitForSelector(".reg-pay-msg:has-text('Sandbox: not recorded')");
  await page.locator("#reg-sheet button", { hasText: "Next sale" }).click();
  await page.waitForTimeout(500);
  const q = await page.evaluate(() => [JSON.parse(localStorage.getItem("reg.salesq") || "[]").length, JSON.parse(localStorage.getItem("reg.vipq") || "[]").length, JSON.parse(localStorage.getItem("reg.sbx.log") || "[]").length]);
  assert.deepEqual(q, [0, 0, 2], "nothing queued for the site; two sales in the sandbox log");
  assert.equal((await leaderSales()).sales.length, before, "the site has no new sale");
  const r = await fetch(app.base + "/api/leader-unlock", { method: "POST", headers: { "content-type": "application/json", "x-test-ip": "10.90.0.3", "x-device-id": "dev-reg-sbx-0001" }, body: JSON.stringify({ pin: TEST_PIN, name: "Check Leader" }) });
  const list = await (await fetch(app.base + "/api/vip", { headers: { cookie: r.headers.get("set-cookie").split(";")[0], "x-test-ip": "10.90.0.3", "x-device-id": "dev-reg-sbx-0001" } })).json();
  assert.ok(!(list.rows || []).some((x) => x.name === "Sandy Testcase"), "no VIP added on the site");
  // Today in the sandbox shows them; the real log doesn't.
  await page.locator(".reg-icon[aria-label='Menu']").click();
  await page.locator(".reg-mrow", { hasText: "Today" }).click();
  assert.match(await page.locator("#reg-sheet-h").textContent(), /sandbox/);
  assert.equal(await page.locator(".reg-srow").count(), 2);
  await page.locator("#reg-sheet button", { hasText: "Clear the sandbox sales" }).click();
  // Off again: no bar, and a sale goes to the site as before (with a real clocked-in adult).
  await settings();
  await page.locator("#reg-sbx-flip").click();
  await page.waitForFunction(() => !document.querySelector("#reg-sbx-bar"));
  assert.deepEqual((await page.evaluate(() => window.__app.calls.filter((c) => c[0] === "setSandbox"))).map((c) => c[1]), [true, false]);
  await clockIn(page.request, "Real Ringer", "adult");
  await page.reload(); await page.waitForSelector(".reg-item");
  await pickCashier(page, "Real Ringer");
  await addTree(page, "Balsam", 50);
  await page.locator(".reg-cash").click(); await page.locator(".reg-give").first().click(); await page.locator(".reg-done").click();
  await page.waitForFunction(() => !JSON.parse(localStorage.getItem("reg.salesq") || "[]").length);
  assert.equal((await leaderSales()).sales.length, before + 1, "recorded again once sandbox is off");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("399 Trees: sandbox can't be switched with a sale open; the bar fits at 600 and 375", async () => {
  for (const [size, w, name] of [[PORT, 600, "600"], [PHONE, 375, "375"]]) {
    const { ctx, page, errors } = await tablet(size);
    await page.waitForSelector(".reg-item");
    await page.locator(".reg-item").first().click();
    await page.locator(".reg-icon[aria-label='Menu']").click();
    await page.locator(".reg-mrow", { hasText: "Settings" }).click();
    for (const d of "2468") await page.locator("#reg-sheet .reg-key", { hasText: new RegExp(`^${d}$`) }).click();
    await layout(page, `settings ${name}`, w);
    await page.screenshot({ animations: "disabled", path: `${OUT}19-settings-${name}.png` });
    await page.locator("#reg-sbx-flip").click();
    assert.match(await page.locator("#reg-sheet .reg-warn").textContent(), /Finish or clear the sale/);
    await page.keyboard.press("Escape");
    await page.evaluate(() => { localStorage.setItem("reg.cart", "[]"); const a = JSON.parse(localStorage.getItem("fake.app") || "null") || { keySet: true, mode: "test", pinSet: true, pin: "2468", testKeySet: false }; a.sandbox = true; localStorage.setItem("fake.app", JSON.stringify(a)); });
    await page.reload(); await page.waitForSelector("#reg-sbx-bar");
    await layout(page, `sandbox ${name}`, w);
    await page.screenshot({ animations: "disabled", path: `${OUT}20-sandbox-${name}.png` });
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

// ---------- Dec 6, 2026: the app PIN ----------
test("399 Trees: a leader sets the app PIN; the app opens locked; a wrong PIN says so; the right one opens it with the sale still there", async () => {
  const { ctx, page, errors } = await tablet(LAND);
  await page.waitForSelector(".reg-item");
  assert.equal(await page.locator("#reg-lock").count(), 0, "no lock until a PIN is set");
  await page.locator(".reg-icon[aria-label='Menu']").click();
  await page.locator(".reg-mrow", { hasText: "Settings" }).click();
  for (const d of "2468") await page.locator("#reg-sheet .reg-key", { hasText: new RegExp(`^${d}$`) }).click();
  await page.locator("#reg-apppin").fill("5937");
  await page.locator("#reg-sheet button", { hasText: "Save" }).click();
  await page.locator(".reg-item").first().click();
  await page.reload(); await page.waitForSelector("#reg-lock");
  await layout(page, "lock 960", 960);
  await page.screenshot({ animations: "disabled", path: `${OUT}21-lock-960.png` });
  const lockKey = (d) => page.locator("#reg-lock .reg-key", { hasText: new RegExp(`^${d}$`) }).click();
  for (const d of "1111") await lockKey(d);
  assert.match(await page.locator("#reg-lock .reg-warn").textContent(), /Wrong PIN/);
  // Back doesn't get around it.
  assert.equal(await page.evaluate(() => window.__regBack()), true);
  assert.equal(await page.locator("#reg-lock").count(), 1);
  for (const d of "5937") await lockKey(d);
  await page.waitForFunction(() => !document.querySelector("#reg-lock"));
  assert.equal(await page.locator(".reg-line, #reg-sum").first().count(), 1);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("reg.cart")).length), 1, "the sale stayed");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("399 Trees: the lock fits at 600 and 375, and five wrong tries wait", async () => {
  for (const [size, w, name] of [[PORT, 600, "600"], [PHONE, 375, "375"]]) {
    const { ctx, page, errors } = await tablet(size);
    await page.evaluate(() => { const a = JSON.parse(localStorage.getItem("fake.app") || "null") || { keySet: true, mode: "test", pinSet: true, pin: "2468" }; a.appPin = "5937"; localStorage.setItem("fake.app", JSON.stringify(a)); });
    await page.reload(); await page.waitForSelector("#reg-lock");
    await layout(page, `lock ${name}`, w);
    await page.screenshot({ animations: "disabled", path: `${OUT}22-lock-${name}.png` });
    for (let i = 0; i < 5; i++) for (const d of "9999") await page.locator("#reg-lock .reg-key", { hasText: new RegExp(`^${d}$`) }).click();
    assert.match(await page.locator("#reg-lock .reg-warn").textContent(), /Wait 30 seconds/);
    for (const d of "5937") await page.locator("#reg-lock .reg-key", { hasText: new RegExp(`^${d}$`) }).click();
    assert.equal(await page.locator("#reg-lock").count(), 1, "still locked while waiting, even with the right PIN");
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

// ---------- Dec 6, 2026 (evening): swag types, Misc notes, tree pickup sign-up ----------
// Extra items on the site's price list for these tests only.
async function withItems(page, extra) {
  await page.route("**/api/pos*", async (route) => {
    const r = await route.fetch(); const d = await r.json();
    await route.fulfill({ response: r, json: { ...d, items: [...d.items, ...extra] } });
  });
}
const EXTRA = [
  { name: "Swag", price: 25, category: "Decorative" }, { name: "Jingle Bell Swag", price: 35, category: "Decorative" },
  { name: "Pine Swag", price: 20, category: "Decorative" }, { name: "Tree Disposal", price: 25, category: "End of Season" },
];
const ADDONS = [...EXTRA, { name: "Tree stand", price: 20, category: "Tree Accessory" }, { name: "Wrap", price: 5, category: "Tree Accessory" },
  { name: "Wreath (Small)", price: 35, category: "Wreaths" }, { name: "Wreath Hanger", price: 5, category: "Wreaths" }];

test("399 Trees: every swag is one button that asks which; a Misc item takes a note that reaches the site", async () => {
  for (const [size, w, name] of [[LAND, 960, "960"], [PHONE, 375, "375"]]) {
    const { ctx, page, errors } = await tablet(size);
    await withItems(page, EXTRA);
    await clockIn(page.request, `Sue Swagger${name}`, "adult");
    await page.reload(); await page.waitForSelector("#reg-swag");
    assert.equal(await page.locator(".reg-item", { hasText: /Swag/ }).count(), 1, "one Swag button");
    assert.match(await page.locator("#reg-swag").textContent(), /\$20–35/);
    await page.locator("#reg-swag").click();
    assert.deepEqual((await page.locator("#reg-sheet .reg-item-n").allTextContents()), ["Pine Swag", "Swag", "Jingle Bell Swag"], "cheapest first");
    await layout(page, `swag picker ${name}`, w);
    await page.screenshot({ animations: "disabled", path: `${OUT}23-swag-${name}.png` });
    await page.locator("#reg-sheet .reg-item", { hasText: "Jingle Bell Swag" }).click();
    assert.match(await page.locator("#reg-swag").textContent(), /×1/);
    // Misc with a note.
    await page.locator(".reg-misc", { hasText: "Misc item" }).click();
    for (const d of "12") await key(page, d);
    await page.locator("#reg-misc-note").fill("Hand-tied bow");
    await layout(page, `misc note ${name}`, w);
    await page.screenshot({ animations: "disabled", path: `${OUT}24-misc-note-${name}.png` });
    await page.locator(".reg-add").click();
    assert.match(await page.locator(".reg-misc", { hasText: "Misc item" }).textContent(), /×1/, "a noted Misc still counts on the Misc button");
    await pickCashier(page, `Sue Swagger${name}`);
    await page.locator(".reg-cash").click(); await page.locator(".reg-give").first().click(); await page.locator(".reg-done").click();
    await page.waitForFunction(() => !JSON.parse(localStorage.getItem("reg.salesq") || "[]").length);
    const sale = (await leaderSales()).sales.find((x) => x.by === `Sue Swagger${name}`);
    assert.deepEqual(sale.lines.map((l) => [l.name, l.each]).sort(), [["Jingle Bell Swag", 3500], ["Misc: Hand-tied bow", 1200]]);
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test("399 Trees: tree disposal asks for the pickup sign-up (QR or the form); with a 10 ft+ tree both questions come, one after the other", async () => {
  const { ctx, page, errors } = await tablet(LAND);
  await withItems(page, EXTRA);
  await clockIn(page.request, "Dee Disposal", "adult");
  await page.reload(); await page.waitForSelector(".reg-item");
  await pickCashier(page, "Dee Disposal");
  await page.locator(".reg-item", { hasText: "Tree Disposal" }).click();
  await addTree(page, "Fraser", 255);
  await page.locator(".reg-cash").click(); await page.locator(".reg-give").first().click(); await page.locator(".reg-done").click();
  await page.waitForSelector("#reg-disp");
  assert.match(await page.locator("#reg-sheet-h").textContent(), /Two quick things/);
  assert.equal(await page.locator("#reg-vip").count(), 1);
  assert.equal(await page.locator("#reg-disp a").getAttribute("href"), "https://forms.gle/kdxAYYjXjUQghUgS7");
  await layout(page, "after a sale, both questions", 960);
  await page.screenshot({ animations: "disabled", path: `${OUT}25-after-both-960.png` });
  await page.locator("#reg-disp button", { hasText: "Show the QR code" }).click();
  await page.waitForSelector(".reg-qr img[src='disposal-qr.svg']");
  assert.ok(await page.locator(".reg-qr img").evaluate((i) => i.complete && i.naturalWidth > 0));
  await page.locator("#reg-sheet button", { hasText: "Done" }).click();
  // Back to what's left: the VIP question.
  await page.waitForSelector("#reg-vip");
  assert.equal(await page.locator("#reg-disp").count(), 0);
  await page.locator(".reg-vip-no").click();
  await page.waitForFunction(() => !document.querySelector("#reg-sheet[open]"));
  // Card with disposal only: the Approved screen asks, and doesn't close by itself.
  await page.locator(".reg-item", { hasText: "Tree Disposal" }).click();
  await page.locator(".reg-card").click();
  await page.waitForSelector(".reg-pay-msg:has-text('Tap')");
  await page.evaluate(() => window.__approve());
  await page.waitForSelector("#reg-disp");
  await page.waitForTimeout(4300);
  assert.equal(await page.locator("#reg-disp").count(), 1);
  await page.locator("#reg-disp .reg-vip-no").click();
  await page.waitForFunction(() => !document.querySelector("#reg-sheet[open]"));
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("399 Trees: the pickup questions fit at 600 and 375", async () => {
  for (const [size, w, name] of [[PORT, 600, "600"], [PHONE, 375, "375"]]) {
    const { ctx, page, errors } = await tablet(size);
    await withItems(page, EXTRA);
    await clockIn(page.request, `Pat Pickup${name}`, "adult");
    await page.reload(); await page.waitForSelector(".reg-item");
    await pickCashier(page, `Pat Pickup${name}`);
    await page.locator(".reg-item", { hasText: "Tree Disposal" }).click();
    await addTree(page, "Balsam", 180);
    await page.locator(".reg-cash").click(); await page.locator(".reg-give").first().click(); await page.locator(".reg-done").click();
    await page.waitForSelector("#reg-disp");
    await layout(page, `both questions ${name}`, w);
    await page.screenshot({ animations: "disabled", path: `${OUT}26-after-both-${name}.png` });
    await page.locator("#reg-disp button", { hasText: "Show the QR code" }).click();
    await layout(page, `pickup QR ${name}`, w);
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test("399 Trees: a tester's copy with no key of its own stays in the sandbox; the built-in test key needs no typing", async () => {
  const { ctx, page, errors } = await tablet(LAND, { keySet: false });
  await page.evaluate(() => localStorage.setItem("fake.app", JSON.stringify({ keySet: false, mode: "", pinSet: true, pin: "2468", sandbox: true, testKeySet: true })));
  await page.reload(); await page.waitForSelector("#reg-sbx-bar");
  assert.equal(await page.evaluate(() => window.__reg.state.stripe.keySet), true, "cards work in the sandbox with the built-in key");
  await page.locator(".reg-icon[aria-label='Menu']").click();
  await page.locator(".reg-mrow", { hasText: "Settings" }).click();
  for (const d of "2468") await page.locator("#reg-sheet .reg-key", { hasText: new RegExp(`^${d}$`) }).click();
  await page.locator("#reg-sbx-flip").click();
  assert.match(await page.locator("#reg-sheet .reg-warn").textContent(), /stays in the sandbox/);
  assert.equal(await page.evaluate(() => window.__reg.state.sandbox), true);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("399 Trees: an update downloaded in the background says Install now and goes straight to Android's installer", async () => {
  const { ctx, page, errors } = await tablet(LAND);
  await page.evaluate(() => { localStorage.setItem("fake.update", "1.0.99"); localStorage.setItem("fake.ready", "1"); });
  await page.reload(); await page.waitForSelector("#reg-update");
  await page.locator("#reg-update").click();
  assert.match(await page.locator("#reg-update-go").textContent(), /Install now/);
  assert.match(await page.locator("#reg-sheet").textContent(), /downloaded and ready/);
  await page.locator("#reg-update-go").click();
  await page.waitForSelector("text=Tap Install on the next screen, then Open.");
  assert.deepEqual(await page.evaluate(() => window.__app.calls.find((c) => c[0] === "installUpdate")), ["installUpdate", "https://github.com/mattar12/399-register/releases/download/v1.0.99/399-Register-1.0.99.apk"]);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("399 Trees: after a tree, the tree accessories to add; after a wreath, a hanger unless there's one per wreath", async () => {
  for (const [size, w, name] of [[LAND, 960, "960"], [PHONE, 375, "375"]]) {
    const { ctx, page, errors } = await tablet(size);
    await withItems(page, ADDONS);
    await page.reload(); await page.waitForSelector(".reg-item");
    await page.locator(".reg-tree-fraser").click(); for (const d of "95") await key(page, d); await page.locator(".reg-add").click();
    await page.locator("#reg-tag-yes").click();
    await page.waitForSelector("#reg-acc");
    assert.deepEqual(await page.locator("#reg-acc .reg-item-n").allTextContents(), ["Tree Disposal", "Tree stand", "Wrap"], "the accessories and tree disposal");
    await page.locator("#reg-acc .reg-item", { hasText: "Tree stand" }).click();
    await page.locator("#reg-acc .reg-item", { hasText: "Wrap" }).click();
    await page.locator("#reg-acc .reg-item", { hasText: "Wrap" }).click();
    assert.match(await page.locator("#reg-acc .reg-item", { hasText: "Wrap" }).textContent(), /×2/, "the sheet stays up and counts");
    await layout(page, `accessories ${name}`, w);
    await page.screenshot({ animations: "disabled", path: `${OUT}27-accessories-${name}.png` });
    await page.locator("#reg-acc-done").click();
    // A wreath: asked for a hanger; yes adds one; a second wreath asks again; a hanger already there for each, no.
    await page.locator(".reg-item", { hasText: "Wreath (Small)" }).click();
    await page.waitForSelector("#reg-hanger-yes");
    await layout(page, `hanger ${name}`, w);
    await page.screenshot({ animations: "disabled", path: `${OUT}28-hanger-${name}.png` });
    await page.locator("#reg-hanger-yes").click();
    await page.locator(".reg-item", { hasText: "Wreath (Small)" }).click();
    await page.waitForSelector("#reg-hanger-yes");
    await page.locator("#reg-sheet button", { hasText: "No thanks" }).click();
    await page.locator(".reg-item", { hasText: "Wreath Hanger" }).click();
    await page.waitForTimeout(200);
    assert.equal(await page.locator("#reg-sheet[open] #reg-hanger-yes").count(), 0, "a hanger itself never asks");
    const cart = await page.evaluate(() => Object.fromEntries(JSON.parse(localStorage.getItem("reg.cart")).map((x) => [x.name, x.qty])));
    assert.deepEqual(cart, { Fraser: 1, "Tree stand": 1, Wrap: 2, "Wreath (Small)": 2, "Wreath Hanger": 2 });
    // With a hanger for every wreath, another hanger-less ask doesn't come.
    await page.evaluate(() => { const c = JSON.parse(localStorage.getItem("reg.cart")); c.find((x) => x.name === "Wreath Hanger").qty = 3; localStorage.setItem("reg.cart", JSON.stringify(c)); });
    await page.reload(); await page.waitForSelector(".reg-item");
    await page.locator(".reg-item", { hasText: "Wreath (Small)" }).click();
    await page.waitForTimeout(200);
    assert.equal(await page.locator("#reg-sheet[open] #reg-hanger-yes").count(), 0, "3 hangers for 3 wreaths: no question");
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

// ---------- Dec 6, 2026: the kiosk build ----------
const settingsOpen = async (page) => {
  await page.locator(".reg-icon[aria-label='Menu']").click();
  await page.locator(".reg-mrow", { hasText: "Settings" }).click();
  for (const d of "2468") await page.locator("#reg-sheet .reg-key", { hasText: new RegExp(`^${d}$`) }).click();
};
test("399 Trees Kiosk: Settings shows the one USB command before setup; then leave, back on, and remove (two taps)", async () => {
  const { ctx, page, errors } = await tablet(LAND);
  await page.evaluate(() => localStorage.setItem("fake.kiosk", JSON.stringify({ build: true, owner: false })));
  await page.reload(); await page.waitForSelector(".reg-item");
  await settingsOpen(page);
  assert.match(await page.locator("#reg-kiosk").textContent(), /not set up yet/);
  assert.equal(await page.locator(".reg-cmd").textContent(), "adb shell dpm set-device-owner org.troop399.register.kiosk/org.troop399.register.KioskAdmin");
  await layout(page, "kiosk not set up", 960);
  await page.keyboard.press("Escape");
  await page.evaluate(() => localStorage.setItem("fake.kiosk", JSON.stringify({ build: true, owner: true, wanted: true })));
  await page.reload(); await page.waitForSelector(".reg-item");
  await settingsOpen(page);
  assert.match(await page.locator("#reg-kiosk").textContent(), /Kiosk mode is on/);
  await page.screenshot({ animations: "disabled", path: `${OUT}29-kiosk-settings-960.png` });
  await page.locator("#reg-kiosk-leave").click();
  await page.waitForSelector("#reg-toast:has-text('Kiosk mode off')");
  await settingsOpen(page);
  await page.locator("#reg-kiosk-resume").click();
  await page.waitForSelector("#reg-toast:has-text('Kiosk mode on')");
  await settingsOpen(page);
  await page.locator("#reg-kiosk-remove").click();
  assert.match(await page.locator("#reg-kiosk-remove").textContent(), /Tap again/);
  await page.locator("#reg-kiosk-remove").click();
  await page.waitForSelector("#reg-toast:has-text('Kiosk removed')");
  assert.deepEqual((await page.evaluate(() => window.__app.calls.filter((c) => c[0] === "kiosk"))).map((c) => c[1]), ["leave", "resume", "remove"]);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("399 Trees Kiosk: a downloaded update installs by itself once the register sits idle with no sale; the regular app never does", async () => {
  for (const owner of [true, false]) {
    const { ctx, page, errors } = await tablet(LAND);
    await page.clock.install();
    await page.evaluate((o) => { localStorage.setItem("fake.kiosk", JSON.stringify({ build: o, owner: o })); localStorage.setItem("fake.update", "1.0.99"); localStorage.setItem("fake.ready", "1"); }, owner);
    await page.reload(); await page.waitForSelector("#reg-update");
    // A sale on the register: never mid sale.
    await page.locator(".reg-item").first().click();
    await page.clock.fastForward("05:00");
    assert.equal(await page.evaluate(() => window.__app.calls.filter((c) => c[0] === "installUpdate").length), 0, "not with a sale open");
    await page.locator(".reg-clear").click(); await page.locator(".reg-clear").click();
    await page.clock.fastForward("02:00");
    assert.equal(await page.evaluate(() => window.__app.calls.filter((c) => c[0] === "installUpdate").length), 0, "not until 3 quiet minutes");
    await page.clock.fastForward("02:00");
    const n = await page.evaluate(() => window.__app.calls.filter((c) => c[0] === "installUpdate").length);
    assert.equal(n, owner ? 1 : 0, owner ? "the kiosk installs it" : "the regular app waits for a tap");
    if (owner) await page.waitForSelector("#reg-toast:has-text('reopens by itself')");
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test("399 Trees Kiosk: the kiosk card fits at 600 and 375", async () => {
  for (const [size, w, name] of [[PORT, 600, "600"], [PHONE, 375, "375"]]) {
    const { ctx, page, errors } = await tablet(size);
    await page.evaluate(() => localStorage.setItem("fake.kiosk", JSON.stringify({ build: true, owner: false })));
    await page.reload(); await page.waitForSelector(".reg-item");
    await settingsOpen(page);
    await page.locator("#reg-kiosk").scrollIntoViewIfNeeded();
    await layout(page, `kiosk card ${name}`, w);
    await page.screenshot({ animations: "disabled", path: `${OUT}30-kiosk-${name}.png` });
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

// ---------- Dec 24, 2026: cards with no Wi-Fi, "not sure", receipts, reader updates ----------
const openSettings = async (page) => {
  await page.locator(".reg-icon[aria-label='Menu']").click(); await page.locator(".reg-mrow", { hasText: "Settings" }).click();
  for (const d of "2468") await key(page, d);
  await page.waitForSelector("#reg-key");
};
const callsTo = (page, name) => page.evaluate((n) => window.__app.calls.filter((c) => c[0] === n), name);
// A clocked-in cashier, a tree on the register, and the card prompt up. Returns the sale id.
async function cardUp(page, name, dollars) {
  await addTree(page, "Fraser", dollars);
  if (!(await page.locator("#reg-cashier").textContent()).includes(name)) await pickCashier(page, name);
  await page.waitForFunction(() => document.querySelector("#reg-reader")?.textContent.includes("Reader ready"));
  const n = (await callsTo(page, "charge")).length;
  await page.locator(".reg-card").click();
  await page.waitForFunction((k) => window.__app.calls.filter((c) => c[0] === "charge").length > k, n);
  await page.waitForSelector(".reg-pay-msg:has-text('Tap')");
  return (await callsTo(page, "charge")).at(-1)[1];
}
async function withCashier(size, name) {
  const t = await tablet(size);
  await clockIn(t.page.request, name, "adult");
  await t.page.reload(); await t.page.waitForSelector(".reg-item");
  return t;
}
const recorded = async (total) => (await leaderSales()).sales.filter((x) => x.total === total).length;
const sent = (page) => page.waitForFunction(() => !(JSON.parse(localStorage.getItem("reg.salesq") || "[]")).length);

test("399 Trees: a leader sets the limits for cards without Wi-Fi; bad limits are refused; Stripe's own switch can need a hand; off again", async () => {
  const { ctx, page, errors } = await tablet(LAND);
  await openSettings(page);
  assert.match(await page.locator("#reg-off").textContent(), /Cards without Wi-Fi: off.*the troop loses that sale/);
  await page.locator("#reg-off-save").click();
  assert.match(await page.locator("#reg-off .reg-warn").textContent(), /Type both limits/);
  await page.fill("#reg-off-cap", "500"); await page.fill("#reg-off-total", "200"); await page.locator("#reg-off-save").click();
  assert.match(await page.locator("#reg-off .reg-warn").textContent(), /can't be less than/);
  assert.deepEqual(await callsTo(page, "saveOffline"), [], "nothing saved yet");
  await page.evaluate(() => localStorage.setItem("fake.offwarn", "Turn it on yourself: Stripe Dashboard > Terminal > Locations"));
  await page.fill("#reg-off-cap", "$300"); await page.fill("#reg-off-total", "1,200"); await page.locator("#reg-off-save").click();
  assert.match(await page.locator("#reg-off .reg-warn").textContent(), /Turn it on yourself/, "what Stripe wouldn't do stays on screen");
  assert.deepEqual(await callsTo(page, "saveOffline"), [["saveOffline", true, 300, 1200]]);
  await page.evaluate(() => localStorage.removeItem("fake.offwarn"));
  await page.locator("#reg-sheet button", { hasText: "Cancel" }).click();
  await openSettings(page);
  assert.match(await page.locator("#reg-off").textContent(), /Cards without Wi-Fi: on/);
  await page.locator("#reg-off").scrollIntoViewIfNeeded();
  await page.screenshot({ animations: "disabled", path: `${OUT}40-offline-settings-960.png` });
  await page.locator("#reg-off-off").click();
  assert.deepEqual((await callsTo(page, "saveOffline")).at(-1).slice(0, 2), ["saveOffline", false]);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("399 Trees: a card saved with no Wi-Fi is recorded once and shown as waiting; charged later it goes quiet", async () => {
  const { ctx, page, errors } = await withCashier(LAND, "Ollie Offline");
  const sid = await cardUp(page, "Ollie Offline", 93);
  await page.evaluate((s) => window.__saveCard(s, 9300), sid);
  await page.waitForSelector("#reg-sheet-h:has-text('Card saved')");
  assert.match(await page.locator(".reg-pay-msg").textContent(), /Visa ending 4242\. No Wi-Fi: saved here and charged when it's back/);
  await page.screenshot({ animations: "disabled", path: `${OUT}41-card-saved-960.png` });
  await page.locator("#reg-sheet button", { hasText: "Next sale" }).click();
  assert.match(await page.locator("#reg-waiting").textContent(), /1 card \(\$93\) saved on this tablet, charging when there's Wi-Fi/);
  await layout(page, "a card waiting", 960);
  await sent(page); assert.equal(await recorded(9300), 1);
  await page.evaluate(() => window.__forward("paid"));
  await page.waitForFunction(() => document.querySelector("#reg-waiting").hidden);
  assert.equal(await page.locator("#reg-trouble").isVisible(), false);
  assert.equal(await recorded(9300), 1, "still one sale");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("399 Trees: a saved card declined later stays up until a leader deals with it, at 960, 600 and 375", async () => {
  for (const [size, w] of [[LAND, 960], [PORT, 600], [PHONE, 375]]) {
    const { ctx, page, errors } = await withCashier(size, `Dee Declined ${w}`);
    const sid = await cardUp(page, `Dee Declined ${w}`, 94);
    await page.evaluate((s) => window.__saveCard(s, 9400), sid);
    await page.locator("#reg-sheet button", { hasText: "Next sale" }).click();
    await page.evaluate(() => window.__forward("declined"));
    await page.waitForSelector("#reg-trouble:visible");
    await layout(page, `declined later ${w}`, w);
    await page.screenshot({ animations: "disabled", path: `${OUT}42-declined-${w}.png` });
    await page.reload(); await page.waitForSelector("#reg-trouble:visible");
    await page.locator("#reg-trouble").click();
    const text = await page.locator("#reg-sheet .reg-srow").textContent();
    for (const want of [/\$94/, /Dee Declined/, /Visa ending 4242/, /insufficient funds/, /Fraser 6–7 ft tree/]) assert.match(text, want);
    await layout(page, `the declined sheet ${w}`, w);
    const b = await page.locator("#reg-sheet button", { hasText: "A leader took care of it" }).boundingBox();
    assert.ok(b.width > 250 && b.height < 80, "the button takes the row's width");
    await page.screenshot({ animations: "disabled", path: `${OUT}43-declined-sheet-${w}.png` });
    await page.locator("#reg-sheet button", { hasText: "A leader took care of it" }).click();
    await page.waitForFunction(() => document.querySelector("#reg-trouble").hidden);
    await page.reload(); await page.waitForSelector(".reg-item");
    assert.equal(await page.locator("#reg-trouble").isVisible(), false, "handled stays handled");
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test("399 Trees: when nobody knows if the card was charged, there's no second try and no cash; Check again records it once", async () => {
  const { ctx, page, errors } = await withCashier(LAND, "Una Unsure");
  await cardUp(page, "Una Unsure", 96);
  await page.evaluate(() => { localStorage.setItem("fake.noanswer", "1"); window.__unsure(); });
  await page.waitForSelector("#reg-unsure-check");
  assert.equal(await page.locator("#reg-sheet button", { hasText: /Try the card|cash/i }).count(), 0, "nothing that could take the money twice");
  await page.evaluate(() => window.__regBack());
  assert.equal(await page.locator("#reg-sheet[open]").count(), 1, "Back doesn't close it");
  await layout(page, "not sure", 960);
  await page.screenshot({ animations: "disabled", path: `${OUT}44-not-sure-960.png` });
  await page.locator("#reg-unsure-check").click();
  await page.waitForSelector("text=Still no answer from Stripe");
  await page.evaluate(() => { localStorage.removeItem("fake.noanswer"); localStorage.setItem("fake.paid", JSON.stringify([window.__app.pi])); });
  await page.locator("#reg-unsure-check").click();
  await page.waitForSelector("#reg-sheet-h:has-text('Approved')");
  await sent(page); assert.equal(await recorded(9600), 1);
  assert.equal((await callsTo(page, "charge")).length, 1, "the card ran once");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("399 Trees: a payment set aside settles by itself: charged records the sale under its cashier, not charged asks for a leader", async () => {
  const { ctx, page, errors } = await withCashier(LAND, "Sid Setaside");
  for (const [dollars, paid] of [[97, true], [98, false]]) {
    await cardUp(page, "Sid Setaside", dollars);
    await page.evaluate(() => { localStorage.setItem("fake.noanswer", "1"); window.__unsure(); });
    await page.locator("#reg-unsure-aside").click();
    assert.equal(await page.evaluate(() => window.__reg.state.cart.length), 0, "the register is free for the next customer");
    assert.match(await page.locator("#reg-waiting").textContent(), /1 card payment set aside/);
    await page.waitForTimeout(200); await sent(page);
    assert.equal(await recorded(dollars * 100), 0, "not recorded while it's unknown");
    await page.evaluate((p) => { localStorage.removeItem("fake.noanswer"); localStorage.setItem("fake.paid", JSON.stringify(p ? [window.__app.pi] : [])); }, paid);
    await page.reload(); await page.waitForSelector(".reg-item");
    await page.waitForFunction(() => !JSON.parse(localStorage.getItem("reg.unsure") || "[]").length);
    await sent(page);
    assert.equal(await recorded(dollars * 100), paid ? 1 : 0);
    assert.equal(await page.locator("#reg-trouble").isVisible(), !paid);
  }
  assert.equal((await leaderSales()).sales.find((x) => x.total === 9700).by, "Sid Setaside");
  await page.locator("#reg-trouble").click();
  assert.match(await page.locator("#reg-sheet .reg-srow").textContent(), /\$98.*never charged/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("399 Trees: the app closing while a card is saved with no Wi-Fi still records the sale once", async () => {
  const { ctx, page } = await withCashier(LAND, "Cleo Closed");
  const sid = await cardUp(page, "Cleo Closed", 99);
  // The SDK saved it, but the app died before the page heard.
  await page.evaluate((s) => localStorage.setItem("fake.off", JSON.stringify({ on: true, cap: 30000, total: 100000, count: 1, cents: 9900, online: false, rows: [{ sid: s, cents: 9900, at: Date.now(), brand: "", last4: "", status: "stored", pi: "" }] })), sid);
  await page.reload(); await page.waitForFunction(() => !localStorage.getItem("reg.paying"));
  await sent(page); assert.equal(await recorded(9900), 1);
  assert.equal(await page.evaluate(() => window.__reg.state.cart.length), 0, "it isn't left on the register to be charged again");
  await ctx.close();
});

test("399 Trees: Email a receipt: a bad address is caught; it waits for internet; the address is gone once sent; fits at 375", async () => {
  for (const [size, w] of [[LAND, 960], [PHONE, 375]]) {
    const { ctx, page, errors } = await withCashier(size, `Remy Receipt ${w}`);
    await page.evaluate(() => localStorage.setItem("fake.rcpt", "wait"));
    await cardUp(page, `Remy Receipt ${w}`, 92);
    await page.evaluate(() => window.__approve());
    await layout(page, `approved with a receipt ${w}`, w);
    await page.screenshot({ animations: "disabled", path: `${OUT}45-approved-receipt-${w}.png` });
    await page.locator(".reg-receipt").click();
    await page.fill("#reg-receipt-mail", "not an email"); await page.locator("#reg-receipt-send").click();
    assert.match(await page.locator("#reg-sheet .reg-warn").textContent(), /doesn't look right/);
    await layout(page, `the receipt form ${w}`, w);
    await page.screenshot({ animations: "disabled", path: `${OUT}46-receipt-${w}.png` });
    await page.fill("#reg-receipt-mail", "pat@example.com"); await page.locator("#reg-receipt-send").click();
    await page.waitForFunction(() => window.__app.calls.some((c) => c[0] === "emailReceipt"));
    const c = (await callsTo(page, "emailReceipt"))[0];
    assert.match(c[2], /^pi_/); assert.equal(c[3], "pat@example.com");
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("reg.rcptq")).length), 1, "kept while there's no internet");
    await page.evaluate(() => { localStorage.setItem("fake.rcpt", "ok"); dispatchEvent(new Event("online")); });
    await page.waitForFunction(() => !JSON.parse(localStorage.getItem("reg.rcptq")).length);
    assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes("pat@example.com")), false, "the address isn't kept");
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test("399 Trees: with a VIP question up, a receipt can still be sent, and the question comes back; cash has no receipt button", async () => {
  const { ctx, page, errors } = await withCashier(LAND, "Vera Viprcpt");
  await cardUp(page, "Vera Viprcpt", 255);
  await page.evaluate(() => window.__approve());
  await page.waitForSelector("#reg-vip");
  await page.screenshot({ animations: "disabled", path: `${OUT}47-approved-vip-receipt-960.png` });
  await page.locator(".reg-receipt").click();
  await page.fill("#reg-receipt-mail", "vera@example.com"); await page.locator("#reg-receipt-send").click();
  await page.waitForSelector("#reg-vip");
  assert.equal(await page.locator(".reg-receipt").count(), 0, "asked once");
  await page.locator("#reg-vip button", { hasText: "No thanks" }).click();
  await addTree(page, "Balsam", 55);
  await page.locator(".reg-cash").click(); await page.locator(".reg-give").first().click(); await page.locator(".reg-done").click();
  assert.equal(await page.locator(".reg-receipt").count(), 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("399 Trees: Update reader shows only when the reader has an update; progress, then ready again", async () => {
  const { ctx, page, errors } = await tablet(LAND);
  await page.waitForFunction(() => document.querySelector("#reg-reader")?.textContent.includes("Reader ready"));
  await page.locator("#reg-reader").click();
  assert.equal(await page.locator("#reg-reader-update").count(), 0);
  await page.evaluate(() => window.__regEvent(JSON.stringify({ type: "reader", status: "connected", battery: 0.8, serial: "STRM26138003393", update: { version: "2.1", time: "2 to 5 minutes" } })));
  assert.match(await page.locator("#reg-sheet").textContent(), /Takes 2 to 5 minutes/);
  await page.screenshot({ animations: "disabled", path: `${OUT}48-reader-update-960.png` });
  await page.locator("#reg-reader-update").click();
  await page.waitForSelector("#reg-sheet .reg-progress");
  await page.evaluate(() => window.__readerDone());
  await page.waitForFunction(() => document.querySelector("#reg-reader")?.textContent.includes("Reader ready"));
  assert.equal(await page.locator("#reg-reader-update").count(), 0, "gone once it's installed");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("399 Trees: a card still being checked can't be charged over, and the Stripe key can't change under it", async () => {
  const { ctx, page, errors } = await withCashier(LAND, "Kay Keyhold");
  await cardUp(page, "Kay Keyhold", 88);
  // The app dies mid payment and Stripe can't be reached on the next open.
  await page.evaluate(() => { localStorage.setItem("fake.noanswer", "1"); localStorage.setItem("fake.paid", JSON.stringify([window.__app.pi])); });
  await page.reload(); await page.waitForSelector(".reg-item");
  await openSettings(page);
  await page.fill("#reg-key", "rk_test_another"); await page.locator("#reg-sheet button", { hasText: /^\S*\s*Save$/ }).last().click();
  await page.waitForSelector("text=then change the key");
  await page.locator("#reg-sheet button", { hasText: "Cancel" }).click();
  await page.waitForFunction(() => document.querySelector("#reg-reader")?.textContent.includes("Reader ready"));
  await page.locator(".reg-card").click();
  await page.waitForSelector("text=An earlier card payment ($88) is still being checked");
  assert.equal((await callsTo(page, "charge")).length, 0, "no second charge");
  await page.evaluate(() => localStorage.removeItem("fake.noanswer"));
  await page.locator("#reg-unsure-check").click();
  await page.waitForSelector("#reg-sheet-h:has-text('Approved')");
  await sent(page); assert.equal(await recorded(8800), 1);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("399 Trees: a receipt goes once at a time, a corrected address isn't lost, and another Stripe mode never uses it up", async () => {
  const { ctx, page, errors } = await withCashier(LAND, "Rae Resend");
  await page.evaluate(() => localStorage.setItem("fake.rcpt", "silent"));
  await cardUp(page, "Rae Resend", 87);
  await page.evaluate(() => window.__approve());
  await page.locator(".reg-receipt").click();
  await page.fill("#reg-receipt-mail", "first@example.com"); await page.locator("#reg-receipt-send").click();
  await page.evaluate(() => { dispatchEvent(new Event("online")); dispatchEvent(new Event("online")); });
  assert.equal((await callsTo(page, "emailReceipt")).length, 1, "not sent again while the first is on its way");
  // A second address, then the answer to the first.
  await page.evaluate(() => { const q = JSON.parse(localStorage.getItem("reg.rcptq")); q[0].email = "second@example.com"; localStorage.setItem("reg.rcptq", JSON.stringify(q)); localStorage.setItem("fake.rcpt", "ok"); window.__regEvent(JSON.stringify({ type: "receipt", sid: q[0].sid, ok: true })); });
  await page.waitForFunction(() => !JSON.parse(localStorage.getItem("reg.rcptq")).length);
  assert.deepEqual((await callsTo(page, "emailReceipt")).map((c) => c[3]), ["first@example.com", "second@example.com"]);
  await page.evaluate(() => { localStorage.setItem("reg.rcptq", JSON.stringify([{ sid: "other", pi: "pi_other", email: "x@example.com", mode: "elsewhere live" }])); dispatchEvent(new Event("online")); });
  assert.equal((await callsTo(page, "emailReceipt")).length, 2, "left for its own key");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("399 Trees: a card charged after the tablet said no asks for a leader", async () => {
  const { ctx, page, errors } = await tablet(LAND);
  await page.waitForSelector(".reg-item");
  await page.evaluate(() => window.__regEvent(JSON.stringify({ type: "offline", on: true, cap: 30000, total: 100000, count: 0, cents: 0, online: true, rows: [{ sid: "late1", cents: 8600, at: Date.now(), brand: "visa", last4: "4242", status: "paid", pi: "pi_late", late: true }] })));
  await page.locator("#reg-trouble").click();
  assert.match(await page.locator("#reg-sheet .reg-srow").textContent(), /\$86.*charged later.*refund this one/);
  assert.deepEqual(errors, []);
  await ctx.close();
});
