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
