package com.nabrila.reactnative

private const val URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
private const val STD_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

/** Base64 without `java.util.Base64` (API 26) or `android.util.Base64` (a stub on the JVM). */
internal object Base64Url {
  /** The URL-safe alphabet with no padding, how the link carries the key. */
  fun encode(bytes: ByteArray): String {
    val out = StringBuilder((bytes.size * 4 + 2) / 3)
    var i = 0
    while (i < bytes.size) {
      val b0 = bytes[i].toInt() and 0xff
      val b1 = if (i + 1 < bytes.size) bytes[i + 1].toInt() and 0xff else 0
      val b2 = if (i + 2 < bytes.size) bytes[i + 2].toInt() and 0xff else 0
      out.append(URL_ALPHABET[b0 shr 2])
      out.append(URL_ALPHABET[((b0 and 3) shl 4) or (b1 shr 4)])
      if (i + 1 < bytes.size) out.append(URL_ALPHABET[((b1 and 15) shl 2) or (b2 shr 6)])
      if (i + 2 < bytes.size) out.append(URL_ALPHABET[b2 and 63])
      i += 3
    }
    return out.toString()
  }

  /** Standard or URL-safe, with or without padding, whitespace ignored. */
  fun decode(text: String): ByteArray {
    val clean = text.filter { !it.isWhitespace() && it != '=' }
    require(clean.length % 4 != 1) { "not base64" }
    val out = java.io.ByteArrayOutputStream(clean.length * 3 / 4)
    var buffer = 0
    var bits = 0
    for (c in clean) {
      val v = URL_ALPHABET.indexOf(c).takeIf { it >= 0 } ?: STD_ALPHABET.indexOf(c)
      require(v >= 0) { "not base64" }
      buffer = (buffer shl 6) or v
      bits += 6
      if (bits >= 8) {
        bits -= 8
        out.write((buffer shr bits) and 0xff)
      }
    }
    return out.toByteArray()
  }
}
