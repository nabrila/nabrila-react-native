package com.nabrila.core

import java.io.ByteArrayOutputStream
import java.util.zip.GZIPOutputStream

/**
 * A standard gzip stream (RFC 1952: header, deflate, CRC-32, length) that the
 * viewer's decoder opens. Only the report's JSON goes through it; the PNG and
 * the video are already compressed.
 */
internal object Gzip {
  fun compress(bytes: ByteArray): ByteArray {
    val out = ByteArrayOutputStream(bytes.size / 2 + 32)
    GZIPOutputStream(out).use { it.write(bytes) }
    return out.toByteArray()
  }
}
