package com.nabrila.core

import java.io.File
import java.nio.file.Files
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

class TextStoreTest {
  private lateinit var root: File
  private lateinit var store: TextStore

  @Before
  fun setUp() {
    root = Files.createTempDirectory("nabrila-store").toFile()
    store = TextStore(File(root, "store"))
  }

  @After
  fun tearDown() {
    root.deleteRecursively()
  }

  @Test
  fun writesReadsAndRemovesNestedNames() {
    assertNull(store.read("loop/sent.json"))
    store.write("loop/sent.json", """{"a":"ñ"}""")
    assertEquals("""{"a":"ñ"}""", store.read("loop/sent.json"))
    store.write("loop/sent.json", "[]")
    assertEquals("[]", store.read("loop/sent.json"))
    assertEquals(listOf("sent.json"), File(store.dir, "loop").list()!!.toList())
    assertTrue(store.remove("loop/sent.json"))
    assertFalse(store.remove("loop/sent.json"))
    assertNull(store.read("loop/sent.json"))
  }

  @Test
  fun namesCannotLeaveTheStore() {
    for (bad in listOf("", "../x", "a/../b", "/abs", "a//b", "a\\b", "x.tmp", ".")) {
      try {
        store.write(bad, "x")
        fail("expected IllegalArgumentException for '$bad'")
      } catch (e: IllegalArgumentException) {
        assertTrue(e.message.orEmpty().isNotEmpty())
      }
    }
  }
}
