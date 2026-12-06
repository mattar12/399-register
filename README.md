# 399 Register (Android app for the tablet register)

The tree lot's card register: the Galaxy Tab A 8.0 (SM-T290) plus a Stripe Reader M2 over
Bluetooth. Built Dec 6, 2026.

## What it is

- The app is a full screen window onto **https://399trees.netlify.app/register** (the
  register page in `public/register.js`), plus the Stripe Terminal SDK for the card reader.
- Everything the cashier sees is the web page. A change to the screen is a normal Netlify
  deploy; the tablet picks it up on the next reload. **You only rebuild the app** for a new
  Stripe SDK version, a new site address, or a change to how the reader is driven
  (`ReaderBridge.kt`).
- The app never holds a Stripe key. The page gets connection tokens and PaymentIntents from
  `/api/register` (leader session), and the server checks every card sale with Stripe.

## Where the code lives

- Source of truth: this `android/` folder in the 399 Tree Lot App folder.
- A copy is pushed to the private GitHub repo **mattar12/399-register**. Every push builds the
  APK on GitHub's servers (Actions tab), and attaches it to a Release named `v1.0.<build>`.
- Signing: a fixed release key, `register.jks`, is in `399 Tree Lot App - not deployed/android-signing/`
  with its passwords in `passwords.txt`. GitHub builds use it once these four repo secrets are
  set (GitHub > 399-register > Settings > Secrets and variables > Actions):
  `REGISTER_KEYSTORE_B64` (the .jks file in base64: in PowerShell,
  `[Convert]::ToBase64String([IO.File]::ReadAllBytes("register.jks"))`), `REGISTER_KEYSTORE_PASSWORD`,
  `REGISTER_KEY_PASSWORD` (both the password in passwords.txt) and `REGISTER_KEY_ALIAS` (`register`).
  Without them a build is signed with a throwaway key, and each new APK needs the old app
  uninstalled first (which logs the register out). **Keep the key**: once the tablet has an APK
  signed with it, only APKs signed with it install over it.

## Installing on the tablet

1. On the tablet, open the latest APK link (GitHub repo > Releases, or the copy in
   `399 Tree Lot App - not deployed/android-signing/`).
2. Android asks to allow installs from that source: allow it, then Install.
3. Open **399 Register**. Allow **Location** (Android 11 needs it to find Bluetooth readers).
   Keep the tablet's Location setting **on**.
4. A leader types their name and the leader PIN once (lasts 60 days).
5. Turn the M2 on (press its button until the lights move), tap the reader chip at the top,
   **Connect reader**. The first connect can install a reader update (a few minutes).

## Each season

Nothing to rebuild. Check:
- The Stripe key on the timesheet's Settings tab (CARD PAYMENTS). `sk_test_` is test mode,
  `sk_live_` takes real cards.
- Charge the M2 and the tablet. Unlock the register with the leader PIN again (sessions last
  60 days, and a new PIN logs it out).

## Building by hand (only if GitHub is unavailable)

Android Studio (Hedgehog or newer): open this folder, Build > Generate Signed APK, use
`register.jks`. Or with the Android SDK and Gradle 8.14: `gradle assembleRelease` with the
`REGISTER_*` environment variables set as in `.github/workflows/build.yml`.
