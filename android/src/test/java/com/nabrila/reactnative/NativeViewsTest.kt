package com.nabrila.reactnative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NativeViewsTest {
  @Test
  fun theEdgeStaysBetweenOneAndFourPixels() {
    assertEquals(1.0, markStrokeWidth(0.2), 0.0)
    assertEquals(3.0, markStrokeWidth(1.5), 0.0)
    assertEquals(4.0, markStrokeWidth(10.0), 0.0)
  }

  @Test
  fun theLabelIsWrittenOnlyWhenItFits() {
    // 80 x 28 dp is the least: a 160 x 56 px view at 2 px per dp is exactly too small.
    assertFalse(markLabelFits(160, 56, 2.0))
    assertTrue(markLabelFits(161, 57, 2.0))
    assertFalse(markLabelFits(400, 20, 1.0))
    assertFalse(markLabelFits(60, 300, 1.0))
    assertTrue(markLabelFits(400, 200, 1.0))
  }

  @Test
  fun aViewScrolledPartlyAwayIsCutToThePicture() {
    assertEquals(PixelRect(0, 50, 100, 300), maskRect(-50, 100, 300, 700, 0.5f, 0.5f, 100 to 300))
    assertNull(maskRect(-500, 100, -10, 700, 0.5f, 0.5f, 100 to 300))
  }
}
