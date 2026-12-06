// Author: Matt Riordan, Troop 399, Evansville, IN. Dec 6, 2026.
// Copyright (c) 2026 Matt Riordan, Troop 399, Evansville, IN. All rights reserved.
package org.troop399.register

import android.app.Application
import com.stripe.stripeterminal.TerminalApplicationDelegate

// Stripe Terminal needs to hear about the app's lifecycle from the very start.
class RegisterApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        TerminalApplicationDelegate.onCreate(this)
    }
}
