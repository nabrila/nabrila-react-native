package com.nabrila.reactnative

import java.io.File
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * The folder for the screenshot and the replay video until they are sealed. JavaScript only ever
 * holds a [ref], a plain file name; it can never point at another folder. It is the cache folder:
 * what is left from an earlier run is not valid any more and is deleted at start.
 */
internal class Attachments(val dir: File) {
  /** The JPEG of each screenshot by the ref of its PNG, empty when the PNG travels. */
  private val shots = ConcurrentHashMap<String, ByteArray>()

  /** A new, empty file for a capture, named `<kind>-<uuid>.<extension>`. */
  fun create(kind: String, extension: String): Pair<String, File> {
    dir.mkdirs()
    val ref = "$kind-${UUID.randomUUID()}.$extension"
    return ref to File(dir, ref)
  }

  /** The file behind [ref]. Rejects anything that is not a plain name. */
  fun fileOf(ref: String): File {
    require(ref.isNotEmpty() && !ref.contains('/') && !ref.contains('\\') && ref != "." && ref != "..") {
      "not an attachment ref: $ref"
    }
    return File(dir, ref)
  }

  /**
   * Makes [jpeg] travel instead of the PNG of the screenshot [ref], which is still what the person sees
   * and draws on; null says that the PNG travels. In memory: the report already says how much it weighs,
   * and the system can delete a file.
   */
  fun send(jpeg: ByteArray?, insteadOf: String) {
    shots[insteadOf] = jpeg ?: ByteArray(0)
  }

  /**
   * Whether a screenshot that nobody released travels as a PNG. The next one is the same with drawings on
   * it: a screen of text stays as sharp with them.
   */
  fun holdsPng(): Boolean = shots.values.any { it.isEmpty() }

  /** What travels of the screenshot [ref]: its JPEG when it has one, or its PNG. */
  fun readShot(ref: String): ByteArray = shots[ref]?.takeIf { it.isNotEmpty() } ?: read(ref)

  /** The bytes behind [ref]; fails with `io` when they are gone. */
  fun read(ref: String): ByteArray {
    val file = fileOf(ref)
    if (!file.isFile) throw NativeFailure(NativeFailure.IO, "attachment is gone: $ref")
    return file.readBytes()
  }

  fun release(ref: String) {
    fileOf(ref).delete()
    shots.remove(ref)
  }

  fun deleteAll() {
    dir.listFiles()?.forEach { it.delete() }
    shots.clear()
  }
}
