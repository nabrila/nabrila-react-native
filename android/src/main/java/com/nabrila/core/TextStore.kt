package com.nabrila.core

import android.content.Context
import java.io.File

/**
 * Small JSON state the SDK keeps between launches (`loop/sent.json`, `loop/config.json`): text
 * files in a private folder, out of backups. Names may have folders (`loop/sent.json`) but never
 * climb out of the store. Writes go through a temporary file and a rename.
 */
internal class TextStore(val dir: File) {
  /** The text of [name], or null when it is not there. */
  fun read(name: String): String? = fileOf(name).takeIf { it.isFile }?.readText(Charsets.UTF_8)

  fun write(name: String, text: String) {
    OutboxFiles.writeAtomically(fileOf(name), name, text.toByteArray(Charsets.UTF_8))
  }

  /** True when [name] existed. */
  fun remove(name: String): Boolean = fileOf(name).delete()

  private fun fileOf(name: String): File {
    val parts = name.split('/')
    require(
      name.isNotEmpty() &&
        !name.contains('\\') &&
        !name.contains('\u0000') &&
        parts.none { it.isEmpty() || it == "." || it == ".." },
    ) {
      "not a store name: $name"
    }
    require(!name.endsWith(TEMP_SUFFIX)) { "reserved suffix: $name" }
    return File(dir, name)
  }

  companion object {
    private const val TEMP_SUFFIX = ".tmp"
    private const val FOLDER = "nabrila-storage"

    fun inside(context: Context) = TextStore(File(context.noBackupFilesDir, FOLDER))
  }
}
