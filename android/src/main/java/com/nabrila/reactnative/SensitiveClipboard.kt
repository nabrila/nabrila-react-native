package com.nabrila.reactnative

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.PersistableBundle

/** Copies a link that carries a report key; the same as the Flutter SDK. */
internal object SensitiveClipboard {
  /**
   * Android 13 and later keep the copy out of the clipboard preview and the keyboard's suggestions
   * (`ClipDescription.EXTRA_IS_SENSITIVE`, by name so it builds with any compileSdk; older versions
   * ignore it). False when the system refused.
   */
  fun copy(context: Context, text: String): Boolean =
    try {
      val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
      val clip = ClipData.newPlainText("Nabrila", text)
      clip.description.extras = PersistableBundle().apply { putBoolean("android.content.extra.IS_SENSITIVE", true) }
      clipboard.setPrimaryClip(clip)
      true
    } catch (_: Throwable) {
      false
    }
}
