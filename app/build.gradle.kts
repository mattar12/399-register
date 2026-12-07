// Author: Matt Riordan, Troop 399, Evansville, IN. Dec 6, 2026.
// Copyright (c) 2026 Matt Riordan, Troop 399, Evansville, IN. All rights reserved.
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// The build number from GitHub Actions (each push builds a new APK), so an update always
// installs over the last one. Local builds are 1.
val buildNumber = (System.getenv("GITHUB_RUN_NUMBER") ?: "1").toInt()

android {
    namespace = "org.troop399.register"
    compileSdk = 35

    defaultConfig {
        applicationId = "org.troop399.register"
        // Stripe Terminal needs Android 8 (API 26) or later. The SM-T290 runs Android 11.
        minSdk = 26
        targetSdk = 35
        versionCode = buildNumber
        versionName = "1.0.$buildNumber"
        // The sandbox's Stripe key, built in so testers never type one (Matt, Dec 6, 2026: "Can you
        // save the stripe keys (sandbox key for now)? They are hard to get on the tablet and the
        // end user doesn't need to have that ability"; "I don't want to send that to everyone that
        // is testing the app"). It comes from the GitHub secret STRIPE_SANDBOX_KEY at build time,
        // never from this public repo. Only a TEST key is accepted: anyone with the APK can read
        // what's built in, so a live key must never go this way (it stays typed on the tablet).
        val sandboxKey = (System.getenv("STRIPE_SANDBOX_KEY") ?: "").trim()
            .takeIf { Regex("^(sk|rk)_test_[A-Za-z0-9]{16,250}$").matches(it) } ?: ""
        buildConfigField("String", "SANDBOX_KEY", "\"$sandboxKey\"")
    }

    // The release key lives in GitHub secrets (see README.md); without it (a local build) the
    // release build is signed with the debug key so it still installs for testing.
    val ks = System.getenv("REGISTER_KEYSTORE")
    signingConfigs {
        if (ks != null && file(ks).exists()) {
            create("release") {
                storeFile = file(ks)
                storePassword = System.getenv("REGISTER_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("REGISTER_KEY_ALIAS")
                keyPassword = System.getenv("REGISTER_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            // No shrinking: the page talks to the app through @JavascriptInterface methods,
            // which R8 would rename, and the APK's size doesn't matter on one tablet.
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
        }
    }

    // Two builds from one code base (Matt, Dec 6, 2026: "Can we have an app version and a kiosk
    // version?"). "app" is 399 Trees as it has always been (same package, so installed copies keep
    // updating). "kiosk" is a separate app, 399 Trees Kiosk (package ...register.kiosk), for the
    // dedicated tablet: made the tablet's device owner once over USB, it locks the tablet to
    // itself, is the home screen, grants its own permissions and installs its updates silently
    // (Kiosk.kt). Both are built on every push and attached to the same release.
    flavorDimensions += "mode"
    productFlavors {
        create("app") {
            dimension = "mode"
            buildConfigField("boolean", "KIOSK", "false")
        }
        create("kiosk") {
            dimension = "mode"
            applicationIdSuffix = ".kiosk"
            buildConfigField("boolean", "KIOSK", "true")
        }
    }
    buildFeatures { buildConfig = true }
    // The release build's lint pass would stop on the SDK's permission annotations; the app
    // checks the permissions itself (MainActivity.hasPermissions) before any scan.
    lint { abortOnError = false; checkReleaseBuilds = false }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlin { compilerOptions { jvmTarget = JvmTarget.JVM_17 } }
}

dependencies {
    val stripeTerminalVersion = "6.1.0"
    implementation("com.stripe:stripeterminal-core:$stripeTerminalVersion")
    implementation("com.stripe:stripeterminal-ktx:$stripeTerminalVersion")
    implementation("androidx.appcompat:appcompat:1.6.1")
    implementation("androidx.core:core-ktx:1.12.0")
    implementation("androidx.activity:activity:1.9.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.6.2")
    implementation("androidx.webkit:webkit:1.12.1") // WebViewAssetLoader: the register page from the APK
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.7.3")
}
