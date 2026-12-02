package com.nabrila.reactnative

import com.nabrila.core.EnvelopeTooLargeException
import java.io.IOException
import java.net.SocketTimeoutException

/** A native step that failed, with the stable code the TypeScript side matches on. */
internal class NativeFailure(val code: String, message: String?, cause: Throwable? = null) :
  Exception(message ?: code, cause) {
  companion object {
    const val UNSUPPORTED = "unsupported"
    const val CAPTURE_FAILED = "capture_failed"
    const val TOO_LARGE = "too_large"
    const val IO = "io"
    const val NETWORK = "network"
    const val TIMEOUT = "timeout"
  }
}

/**
 * Whatever went wrong, as a [NativeFailure] (never crashes the host app). [fallback] is the code
 * for a failure that is not one of the known kinds, so each operation names its own.
 */
internal fun Throwable.toFailure(fallback: String): NativeFailure =
  when (this) {
    is NativeFailure -> this
    is EnvelopeTooLargeException -> NativeFailure(NativeFailure.TOO_LARGE, message, this)
    is SocketTimeoutException -> NativeFailure(NativeFailure.TIMEOUT, message, this)
    is IOException -> NativeFailure(if (fallback == NativeFailure.NETWORK) fallback else NativeFailure.IO, message, this)
    is IllegalArgumentException -> NativeFailure(NativeFailure.IO, message, this)
    is OutOfMemoryError -> NativeFailure(fallback, "out of memory", this)
    else -> NativeFailure(fallback, toString(), this)
  }
