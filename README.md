<!-- Author: Matt Riordan, Troop 399, Evansville, IN. Dec 6, 2026.
     Copyright (c) 2026 Matt Riordan, Troop 399, Evansville, IN. All rights reserved.
     Updates: Dec 24, 2026: cards without Wi-Fi, emailed receipts, reader updates. -->
# 399 Trees

The Troop 399 tree lot's card register: a separate Android app for the Galaxy Tab A 8.0
(SM-T290) with a Stripe Reader M2 over Bluetooth. Built Dec 6, 2026 as "399 Register" and
renamed **399 Trees** the same day (the folder, the GitHub repo mattar12/399-register and the
Android package id org.troop399.register keep the old name: changing the package id would make
it a different app that can't update the installed one). **Nothing of it is on Netlify.**

Copyright (c) 2026 Matt Riordan, Troop 399, Evansville, IN. All rights reserved. Every code
file carries that header; new files get it too.

## How it works

- The register screen (`app/src/main/assets`: index.html, register.js, register.css) ships
  inside the APK, with a copy of the tree lot app's styles and fonts (base.css, fonts/) so it
  looks the same and opens with no internet.
- It uses the tree lot site's public API: **prices and tree SKUs** (`/api/pos`: the
  timesheet's Pricing tab, plus every tree size with its price range and tag color from the
  price card), **who's clocked in** (`/api/clocked-in`, for the cashier picker), **recording
  each sale** (`/api/sales`) and **adding a VIP** (`/api/vip`). Sales show up in the tree lot
  app's Sales, the Sheet and the nightly email like any other. The site was changed once for
  this app (v236, Dec 6, 2026, Matt's choice): the SKUs on /api/pos, and a tree in a sale can
  name its size and tag, which the site then counts it by.
  (The app serves its screen at https://399trees.netlify.app/_register/ from the APK so those
  calls work; that address doesn't exist on the real site.)
- **Cards**: the app holds the Stripe key and does everything itself (StripeApi.kt,
  ReaderBridge.kt): it makes the PaymentIntent, takes the card on the reader, and records the
  sale only after Stripe says it's paid for the right amount. The card's brand and last 4 come
  from Stripe and are kept in the tablet's own log (menu > Today on this tablet).
- **Cash** works with no internet: sales wait on the tablet and send later.
- **Cards without Wi-Fi** (Dec 24, 2026): off until a leader turns it on with two dollar limits.
  See "Cards when the Wi-Fi is down" below.
- **Not sure**: if Stripe's answer never arrives, the tablet says so and offers no second try and
  no cash, because the customer could pay twice. **Check again** asks Stripe. **Set it aside** frees
  the register; the tablet asks every minute, then records the sale or says it wasn't charged.
- **Receipts** (Dec 24, 2026): after a card sale, **Email a receipt** (or later, menu > Today on
  this tablet). Stripe writes and sends it. The address stays on the tablet only until Stripe has
  it. Test and sandbox payments never send an email. Cash sales have no receipt.
- **Reader updates**: ones Stripe requires install while the reader connects. For optional ones,
  tap the reader chip > **Update reader** at a quiet time.
- **Trees** (Dec 6, 2026): tap Fraser or Balsam, type the tag price, then the tablet asks "Yes,
  pink tag?" for the size that price falls in. If the tag is a different color, tap that color
  instead; the sale is counted as that size. The swatches on each tree button are its sizes.
- **VIP list**: a paid sale with a tree 10 ft or taller (from the size) asks if the customer
  wants to join the VIP tree list: show the QR code (the site's /join code, a copy in the app)
  or type their name, cell and email. It's added to the site's VIP list as added by the cashier.
- **Tip**: in Misc, typed like a Misc item, recorded as the item "Tip".
- **Add-ons**: after each tree, "Anything for the tree?" lists the site's Tree Accessory items and
  Tree Disposal to tap (tap again for another), then Done. After a wreath, "Wreath hanger?" unless
  the sale already has a hanger for every wreath. Both follow the site's price list.
- **Misc note**: a Misc item has an optional "What's it for?" box; the sale records it as
  "Misc: <note>".
- **Swag**: every item with "swag" in its name is one Swag button (showing the price range);
  tapping it asks which. To add a type or change a price, edit the site's price list (the Sale
  Calculator's item editor or the timesheet's Pricing tab) and put "swag" in the name. The
  tablet picks it up at the next refresh (menu > Refresh prices and names, or within 30 minutes).
- **Tree disposal**: a paid sale with an item named like "Tree Disposal" asks for the January
  pickup sign-up: show the QR code (customer fills the troop's Google Form on their phone) or
  open the form on the tablet. Answers go to that form's own sheet. With a 10 ft+ tree too, both
  questions come on one screen. The form's address is DISPOSAL_FORM in register.js and the QR
  is made by scripts/make-qr.mjs; for a new season's form, change both and rerun it.
- **Cashier**: adults only, picked from the adults clocked in.
- **App PIN**: a leader sets it in Settings (it's typed in on the tablet and never
  written in this folder, because the GitHub repo is public). The app opens locked, and locks again
  after 30 minutes with no taps or 2 minutes in the background, never during a card payment.
  Five wrong tries wait 30 seconds. Settings > Turn the app PIN off removes it.
- **Sandbox key built in**: the sandbox's Stripe TEST key comes from the GitHub secret
  `STRIPE_SANDBOX_KEY` when GitHub builds the app, so testers never type a key. The build refuses
  anything but a test key, because anyone with the APK can read what's built in: a live key is
  only ever typed on the tablet. A tablet with no key of its own starts in the sandbox and can't
  leave it until a leader saves the tablet's own Stripe key, so a tester's copy never records a
  real sale. To change the built-in key: GitHub > the repo > Settings > Secrets and variables >
  Actions > STRIPE_SANDBOX_KEY, then push any change (or re-run the build).
- **Sandbox** (Settings, behind the settings PIN): for testing and next season's changes. While
  it's on, sales and VIP sign-ups stay on the tablet (menu > Today in the sandbox, with Clear)
  and never reach the site, and cards use the sandbox's own Stripe **test** key (Settings; live
  keys are refused there), so no real money moves. The live key stays saved. Prices, SKUs and
  who's clocked in are still read from the site. A striped SANDBOX chip and a note show it's on;
  off season, "Sandbox tester" stands in as cashier. It can't be switched with a sale open.
- **Portrait** (the tablet stood up) and phones: only the total, Card and Cash stay at the
  bottom; tap the total to see and change the items. Landscape keeps the sale down the right.

## Setting up (each season, or a new tablet)

1. **Stripe**: the troop's Stripe account. Order a Stripe Reader M2 (Dashboard > Terminal > Shop).
2. **Key**: Dashboard > Developers > API keys > **Create restricted key**, with **Terminal:
   Write** and **PaymentIntents: Write**, nothing else. A restricted key can't move money out,
   so a lost tablet is less of a problem: delete the key in Stripe. A test key (`rk_test_`,
   `sk_test_`) uses a simulated reader and no real money; the register says TEST MODE.
3. **Install** the APK on the tablet (the newest file in `apk/`, or GitHub > 399-register >
   Releases). Allow installs from that source, then open **399 Register** and allow
   **Location** (Android 11 needs it to find the Bluetooth reader). Keep Location on.
4. In the app: menu (top right) > **Settings (leaders)**. Paste the key, pick a 4 digit
   **settings PIN**, Save. The key stays on the tablet and is never shown again.
5. Turn the reader on (press its button until the lights move), tap the reader chip, **Connect
   reader**. The first connect may update the reader (a few minutes).
6. Connect the tablet to the lot's Wi-Fi.

Each sale: the cashier taps their name (adults clocked in are listed), adds trees and
items, then **Card** or **Cash**.

**Refunds and mistakes**: a leader voids the sale in the tree lot app's Sales; a card is
refunded in the Stripe Dashboard > Payments. Cash sales have a 5 second Undo on the tablet.

## Cards when the Wi-Fi is down

Stripe saves the card on the tablet, encrypted, and charges it by itself when the internet is
back. If the bank declines it then, the customer is gone and **the troop loses that sale**. The two
limits cap how much that can be.

**Turn it on** (once per tablet, with Wi-Fi):
1. Menu > Settings (leaders) > **Cards without Wi-Fi**. Type the most for one sale and the most
   that can wait on the tablet at once, then **Turn on with these limits**.
2. The app also turns on Stripe's own offline switch. If the restricted key isn't allowed to, the
   app says so: do it in Stripe Dashboard > Terminal > Locations > Troop 399 Tree Lot > Offline mode.
3. Wait 10 minutes, then disconnect the reader and connect it again while there's still Wi-Fi.

**Each day**: connect the reader once while there's Wi-Fi. Stripe only allows cards without
internet on a reader that has connected online at this location and was updated in the last 30 days.

**While cards are waiting**, a note on the register shows how many and how much:
- Tap or insert only. Swiping doesn't work without internet.
- Keep the tablet on, and open the app on Wi-Fi before the day ends.
- **Never uninstall the app, clear its data or reset the tablet**: the waiting payments are lost.
- The Stripe key and the sandbox switch are locked until they've been sent.

**If one is declined later**, a gold bar says a card payment needs a leader. It shows the sale, the
time, the cashier and the card. The sale is still in Sales as paid, so void it there if the money
isn't coming, then tap **A leader took care of it**.

## Emailed receipts: before the first live season

Stripe prints the business details on every receipt. In the live account, fill in Dashboard >
Settings > Business > Public details: the troop's name, support email, support address and phone.

## Two versions: the app and the kiosk

Every push builds two APKs, both on the same GitHub release
(https://github.com/mattar12/399-register/releases/latest):

- **399-Trees-1.0.N.apk**: the regular app (package org.troop399.register). For phones,
  testers, any tablet. Updates with Update > Install.
- **399-Trees-Kiosk-1.0.N.apk**: **399 Trees Kiosk** (package org.troop399.register.kiosk), a
  separate app for the dedicated tablet. Once it's the tablet's "device owner" it:
  - locks the tablet to itself (no home screen, recents, notifications or other apps; the power
    button still turns it off),
  - is the home screen, so turning the tablet on opens the register,
  - grants its own Bluetooth and location permissions and keeps Location on,
  - downloads updates in the background and installs them by itself, with no taps, once the
    register has sat for 3 minutes with no sale; then it reopens on the new version.
  Settings (settings PIN) > Kiosk: **Leave kiosk mode** (to change Wi-Fi or other tablet settings),
  **Turn kiosk mode back on**, or **Remove kiosk mode** (two taps; a normal tablet again).

Each version only ever updates to its own APK, so the two never mix. They're separate apps, so
the kiosk tablet's Stripe key, PINs and sandbox setting are typed into the kiosk app.

### Setting up the kiosk tablet (once, about 30 minutes, a PC and a USB cable)

Android only lets an app become device owner on a tablet with **no accounts**, so this starts with
a factory reset. Do it off season (January is good); the Stripe key and PINs are typed again after.

1. **Reset**: Settings > General management > Reset > Factory data reset.
2. **Set up without accounts**: connect to Wi-Fi, but **skip** the Google account and the Samsung
   account (you can add them after step 6 if you want).
3. **Developer options**: Settings > About tablet > Software information > tap **Build number**
   7 times. Then Settings > Developer options > turn on **USB debugging**.
4. **Install the kiosk app**: in the tablet's browser open the releases link above and install
   **399-Trees-Kiosk-…apk** (allow installs from the browser when asked). Don't open it yet.
5. **On the PC**: download Google's "SDK Platform-Tools for Windows"
   (https://developer.android.com/tools/releases/platform-tools), unzip it, open a Command Prompt
   in that folder, plug the tablet in by USB and tap **Allow** on the tablet's USB debugging
   question. Then run:

       adb shell dpm set-device-owner org.troop399.register.kiosk/org.troop399.register.KioskAdmin

   It should answer "Success: Device owner set". ("Not allowed ... already several accounts"
   means an account got added: remove it in Settings > Accounts, or reset again.)
6. **Open 399 Trees Kiosk.** It locks in. Menu > Settings: the Stripe key, the settings PIN, the
   app PIN and the sandbox setting, as on any tablet.
7. Optional: turn USB debugging back off (Settings > Developer options, after Leave kiosk mode).

To undo: Settings > Remove kiosk mode, or a factory reset.

## Updating the app on the tablet

The app updates itself from GitHub. When a newer build exists, a gold **Update** chip shows at
the top (it checks when the register opens and every 6 hours; menu > Check for updates checks
now). Tap it, then **Update now** (it waits until no sale is open). Android shows its own
**Install** screen: tap Install, then Open. The new build downloads in the background as soon
as the app sees it, so by the time anyone taps Update it's usually already here ("Install now").
To stop Android's "scan this app?" prompt on each update, turn off Play Store > profile > Play
Protect > gear > Scan apps with Play Protect (and Improve harmful app detection) on the tablet. The first time only, Android asks to allow installs from 399
Trees: turn on **Allow from this source** and it carries on. The Stripe key, PIN, cashier
and log stay. Android only accepts an update signed with the troop's key, so nothing else can
install over the app.

This needs the GitHub repo to be **public** (Matt chose that, Dec 6, 2026): the app reads its
releases with no login. The repo holds no keys or passwords: the signing key is in GitHub
secrets and the Stripe key only on the tablet. Never commit either.

## Building

- Source of truth: this folder, `Tree Sales & Fundraising/399 Register App`. A copy is pushed
  to the public GitHub repo **mattar12/399-register**; every push builds the APK on GitHub
  (Actions tab) and attaches it to a Release named `v1.0.<build>`.
- **Signing**: until the four repo secrets below are set, each build is signed with a throwaway
  key, and every new APK needs the old app uninstalled first (which clears the key and the
  tablet's log). The permanent key is `register.jks` in `signing/` (kept out of the repo), with
  its passwords in `signing/passwords.txt`. Add on GitHub > 399-register > Settings > Secrets
  and variables > Actions: `REGISTER_KEYSTORE_B64` (the file in base64; PowerShell:
  `[Convert]::ToBase64String([IO.File]::ReadAllBytes("register.jks"))`), `REGISTER_KEYSTORE_PASSWORD`
  and `REGISTER_KEY_PASSWORD` (the password in passwords.txt), `REGISTER_KEY_ALIAS` (`register`).
  Keep the key: once the tablet has an APK signed with it, only APKs signed with it install over it.
- Only a change in this folder needs a new APK. Prices, people and sales come from the site.
  Push, and the tablet offers the update within 6 hours (or at once from the menu).

## Tests

`tests/register.e2e.mjs` runs the register screen in a browser against the tree lot app's own
test server (the "399 Tree Lot App" folder next to this one) with the app's bridge faked:
cash, card with a decline and retry, cancel, an interrupted payment, first run settings and the
PIN, updates, the tag check, the VIP question (QR and form), Tip, adult cashiers, no scroll jump,
cards with no Wi-Fi (charged later, declined later), payments nobody is sure about, emailed
receipts, reader updates, and the layouts at 960 x 600, 600 x 960 and 375 px, light and dark. From this folder:
`TZ=America/Chicago node --test tests/register.e2e.mjs`. Screenshots go to tests/output/.
The Kotlin side is checked by the GitHub build; the reader itself, real
offline payments and Stripe's emails only on a tablet.

PINs in the tests are made up, or come from the tree lot app's test server. Never type a real one there.
