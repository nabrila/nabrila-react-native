package com.nabrila.core

import java.io.File
import java.nio.file.Files
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PaceStoreTest {
  private val root = Files.createTempDirectory("nabrila-pace").toFile()
  private val file = File(root, PaceStore.NAME)
  private fun store() = PaceStore(TextStore(root))

  @After
  fun clean() {
    root.deleteRecursively()
  }

  @Test
  fun whatThePhoneKeepsUpWithIsThereTheNextTime() {
    assertNull(store().load())
    store().save(Pace(2, 8))
    assertEquals(Pace(2, 8), store().load())
  }

  @Test
  fun aBrokenFileIsNoMemoryAtAll() {
    for (text in listOf("", "{", "[]", """{"v":2,"step":1,"patience":2}""", """{"v":1,"step":7,"patience":2}""")) {
      file.parentFile!!.mkdirs()
      file.writeText(text)
      assertNull(text, store().load())
    }
  }

  @Test
  fun theSamePaceIsNotWrittenTwice() {
    val store = store()
    store.save(Pace(1, 2))
    file.delete()
    store.save(Pace(1, 2))
    assertNull(store.load())
    store.save(Pace(0, 2))
    assertEquals(Pace(0, 2), store().load())
  }
}
