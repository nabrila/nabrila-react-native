package android.graphics

class Bitmap {
  companion object { var weight = 1 }
  enum class CompressFormat { JPEG }
  val width = 100
  val height = 100
  var isRecycled = false
  fun recycle() { isRecycled = true }
  fun compress(format: CompressFormat, quality: Int, out: java.io.OutputStream): Boolean {
    out.write(ByteArray(weight) { 1 })
    return true
  }
}

class Matrix { fun mapVectors(values: FloatArray) = Unit }
