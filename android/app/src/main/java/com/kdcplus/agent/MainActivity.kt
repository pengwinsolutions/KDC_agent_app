package com.kdcplus.agent

import android.os.Bundle
import android.view.WindowManager
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

class MainActivity : ReactActivity() {

  /**
   * react-native-screens: screens can't be rebuilt from Android's saved state. When the system
   * killed the app in the background and a notification (or the recents list) reopens it, restoring
   * that state crashes with "Unable to instantiate fragment ScreenStackFragment". The app starts
   * fresh instead; navigation and stores restore themselves.
   */
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(null)
    // Release: health details stay out of screenshots, screen recordings and the recent-apps preview.
    if (!BuildConfig.DEBUG) window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)
  }

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "AgentApp"

  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)
}
