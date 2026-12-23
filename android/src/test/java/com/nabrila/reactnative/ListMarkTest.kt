package com.nabrila.reactnative

import org.junit.Assert.assertEquals
import org.junit.Test

/** An offset that changes together with the content moves nothing on screen. */
class ListMarkTest {
  private fun put(by: Way, vararg ways: Way, exact: Boolean = false) = putInPlace(by, ways.toList(), exact, dp = 2.5f)

  @Test
  fun aListThatScrollsMovesItsContent() {
    assertEquals(Way.NONE, put(Way(0, 40), Way(0, 0), Way(0, 0), Way(0, 0)))
    assertEquals(Way.NONE, put(Way(0, 40), Way(0, 1)))
    // Nothing of it is left to go by.
    assertEquals(Way.NONE, put(Way(0, 40)))
  }

  @Test
  fun aChatThatAddsOlderMessagesAboveStaysWhereItWas() {
    val rows = Way(0, 900)
    assertEquals(rows, put(rows, rows, rows, rows))
    assertEquals(rows, put(rows, rows))
    assertEquals(rows, put(rows, rows, rows, rows, exact = true))
    // Each one is rounded on its own.
    assertEquals(Way(0, 901), put(Way(0, 901), rows, rows, exact = true))
  }

  /** While it flies, it goes on by itself: only what its content went is not seen. */
  @Test
  fun whatItGoesOnItsOwnInThatFrameIsSeen() {
    assertEquals(Way(0, 900), put(Way(0, 960), Way(0, 900), Way(0, 900)))
    assertEquals(Way(-900, 0), put(Way(-870, 0), Way(-900, 0)))
  }

  @Test
  fun aHeaderThatStaysAtTheTopSaysNothingOfTheRest() {
    assertEquals(Way.NONE, put(Way(0, 40), Way(0, 40), Way(0, 0), Way(0, 0)))
    assertEquals(Way.NONE, put(Way(0, 40), Way(0, 40), Way(0, 0)))
    assertEquals(Way(0, 900), put(Way(0, 900), Way(0, 0), Way(0, 900), Way(0, 900)))
  }

  /** Something above grew long ago: that says nothing of the scroll that begins now. */
  @Test
  fun anOldMarkOnlyTellsTheSameDistance() {
    assertEquals(Way.NONE, put(Way(0, 960), Way(0, 900), Way(0, 900), exact = true))
  }

  @Test
  fun contentThatMovesWithoutTheListSaysNothingOfIt() {
    assertEquals(Way.NONE, put(Way(0, 20), Way(0, 900), Way(0, 900)))
    assertEquals(Way.NONE, put(Way(0, 900), Way(0, 500), Way(0, 500)))
  }
}
