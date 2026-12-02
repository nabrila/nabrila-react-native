package com.nabrila.reactnative

import java.io.File
import java.util.UUID

/**
 * The folder for the screenshot and the replay video until they are sealed. JavaScript only ever
 * holds a [ref], a plain file name; it can never point at another folder. It is the cache folder:
 * what is left from an earlier run is not valid any more and is deleted at start.
 */
internal class Attachments(val dir: File) {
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

  /** The bytes behind [ref]; fails with `io` when they are gone. */
  fun read(ref: String): ByteArray {
    val file = fileOf(ref)
    if (!file.isFile) throw NativeFailure(NativeFailure.IO, "attachment is gone: $ref")
    return file.readBytes()
  }

  fun release(ref: String) {
    fileOf(ref).delete()
  }

  fun deleteAll() {
    dir.listFiles()?.forEach { it.delete() }
  }
}
