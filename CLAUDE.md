<!-- Author: Matt Riordan, Troop 399, Evansville, IN. Dec 6, 2026.
     Copyright (c) 2026 Matt Riordan, Troop 399, Evansville, IN. All rights reserved. -->
# CLAUDE.md: 399 Trees (first named 399 Register)

The tree lot's tablet card register, a separate Android app (Dec 6, 2026). Read README.md first.
Renamed 399 Trees the same day: user-facing text only. The package id org.troop399.register,
the JS bridge RegisterApp and the file names stay, so installed tablets keep updating.

Matt's words that set the shape: "i have a 8' galaxy tablet sm-t290 that i want to make into a
POS terminal for the tree lot. I want to be able to actually charge customers cards with the
tablet." Then: "I do not want this POS app to be deployed to netlify at all. This should be a
totally separate android app." He chose: Stripe + Stripe Reader M2 (Bluetooth; the SM-T290 has
no NFC and is Wi-Fi only); the Stripe key kept on the tablet; read and record against the tree
lot site's existing API with no change to the site; the cashier picked from who's clocked in.

Rules:
- Change the tree lot app (399 Tree Lot App folder, 399trees.netlify.app) for this app only when
  Matt says so. He did once (v236, Dec 6, 2026): GET /api/pos `trees` (every SKU: kind, size,
  price, tag, low, high) and tree lines in POST /api/sales may carry size and tag. The app uses
  GET /api/pos, GET /api/clocked-in, POST /api/sales (and its undo) and POST /api/vip {action
  "add"}. If those change there, this app must follow.
- Every code file starts with the author header (Matt, Dec 6, 2026): "Author: Matt Riordan,
  Troop 399, Evansville, IN. <date>." and "Copyright (c) <year> Matt Riordan, Troop 399,
  Evansville, IN. All rights reserved." New files get it. join-qr.svg is a copy of the site's
  generated code (scripts/make-qr.mjs there): copy it again if that changes, never edit it.
- Cashiers are adults clocked in (Matt, Dec 6, 2026). Tip is a typed item named "Tip".
- Adding anything must never move the item list's scroll (paint() keeps scrollTop).
- Sandbox (Matt, Dec 6, 2026: nothing he tests for next season may reach this season's sales):
  while stripe.sandbox is on, record() never queues for the site (reg.sbx.log), VIP adds stay in
  reg.sbx.vip, and StripeApi uses the separate test-only key. Anything new that writes to the
  site must check sandboxOn() first.
- App PIN (Matt chose 1225): set on the tablet, stored as a salted hash (StripeApi.kt). Never
  put the PIN itself in this repo: it's public.
- The page (app/src/main/assets) is served by MainActivity at https://399trees.netlify.app/_register/
  from the APK (WebViewAssetLoader), so its /api calls are same origin. base.css and fonts/ are
  copies from the tree lot app's public/ (styles.css with url(/fonts/ made relative): copy again
  if the design changes there.
- The Stripe key never reaches the page. The page asks RegisterApp.status() (keySet, mode,
  pinSet, sandbox, testKeySet, appPinSet) and saves through saveSettings() / saveTestKey() /
  saveAppPin() / setSandbox(); StripeApi.kt keeps the key and a salted PIN hash.
- A PaymentIntent's idempotency key is pi-<sale id>-<cents>, so a retry never charges twice.
  "succeeded" goes to the page only after Stripe says the PaymentIntent is paid for the sale's
  amount. A card in flight is kept in localStorage reg.paying and settled on the next open.
- A sale is never blocked: cash queues in reg.salesq; the site refuses a sale whose cashier
  isn't clocked in (409), the tablet keeps retrying, and after five the site records it flagged.
- Card sales have no Undo (money moved): void in the tree lot app's Sales, refund in Stripe.
- textContent only in register.js. 48 px tap targets or more; check 960x600, 600x960 and 375.
- The repo mattar12/399-register is PUBLIC (so the app can update itself, Updater.kt). Never
  commit a key, password or keystore. The release tag v1.0.<build> must stay that shape: the
  app compares <build> with its versionCode.
- After a change: run tests/register.e2e.mjs, push to mattar12/399-register, check the Actions
  build is green, put the new APK in apk/. The tablet picks it up through Update.
