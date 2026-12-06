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
const { setTestEnv } = await import(pathToFileURL(join(TREELOT, "tests/harness/env.mjs")).href);
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".woff2": "font/woff2" };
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
  const st = JSON.parse(localStorage.getItem("fake.app") || "null") || { keySet, mode: keySet ? "test" : "", pinSet: keySet, pin: keySet ? "2468" : "" };
  const save = () => localStorage.setItem("fake.app", JSON.stringify(st));
  window.__app = { calls: [] };
  window.RegisterApp = {
    status: () => JSON.stringify({ keySet: st.keySet, mode: st.mode, pinSet: st.pinSet }),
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
    checkUpdate: () => { const v = localStorage.getItem("fake.update"); send({ type: "update", status: "checked", available: !!v, version: v || "1.0.test", current: "1.0.test", url: "https://github.com/mattar12/399-register/releases/download/v1.0.99/399-Register-1.0.99.apk" }); },
    installUpdate: (url) => { window.__app.calls.push(["installUpdate", url]); send({ type: "update", status: "downloading", progress: 0.5 }); setTimeout(() => send({ type: "update", status: "installing" }), 60); },
    check: (pi) => { const paid = (JSON.parse(localStorage.getItem("fake.paid") || "[]")).includes(pi); send({ type: "check", pi, paid, amount: 0, brand: "visa", last4: "4242", status: paid ? "succeeded" : "requires_payment_method" }); },
  };
  window.__approve = () => send({ type: "payment", status: "succeeded", pi: window.__app.pi, brand: "mastercard", last4: "5100", paid: true });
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
async function addTree(page, kind, dollars) {
  await page.locator(`.reg-tree-${kind.toLowerCase()}`).click();
  for (const d of String(dollars)) await key(page, d);
  await page.locator(".reg-add").click();
}
async function pickCashier(page, name) { await page.locator("#reg-cashier").click(); await page.locator(".reg-person", { hasText: name }).click(); }
const leaderSales = async () => {
  const r = await fetch(app.base + "/api/leader-unlock", { method: "POST", headers: { "content-type": "application/json", "x-test-ip": "10.90.0.1", "x-device-id": "dev-reg-check-0001" }, body: JSON.stringify({ pin: "1225", name: "Check Leader" }) });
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
  assert.deepEqual((await page.evaluate(() => window.__app.calls.find((c) => c[0] === "charge"))).slice(2), [9500, "Fraser tree"]);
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
