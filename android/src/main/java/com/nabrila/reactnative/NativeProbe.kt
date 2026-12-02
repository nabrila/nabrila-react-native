package com.nabrila.reactnative

/** The smallest native class, called from [NabrilaModule] to prove the bridge works. */
object NativeProbe {
  fun describe(): String = "android-kotlin"
}
