package com.nabrila.reactnative

import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.nio.file.Files
import java.util.concurrent.atomic.AtomicReference
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

/** Runs against a bare-bones HTTP server on a socket (the JVM's own `HttpServer` is not on the Android classpath). */
class HttpUploadTest {
  private lateinit var server: ServerSocket
  private lateinit var root: File
  private val seen = AtomicReference<Seen>()
  private var answer: (Socket) -> Unit = {}

  private class Seen(val method: String, val headers: Map<String, String>, val body: ByteArray)

  private val port get() = server.localPort
  private val url get() = "http://127.0.0.1:$port"

  @Before
  fun setUp() {
    root = Files.createTempDirectory("nabrila-http").toFile()
    server = ServerSocket(0, 10, InetAddress.getByName("127.0.0.1"))
    Thread {
      while (!server.isClosed) {
        val socket = try { server.accept() } catch (_: Exception) { return@Thread }
        Thread {
          try {
            readRequest(socket)
            answer(socket)
          } catch (_: Exception) {
          } finally {
            socket.close()
          }
        }.start()
      }
    }.start()
  }

  @After
  fun tearDown() {
    server.close()
    root.deleteRecursively()
  }

  private fun line(input: InputStream): String {
    val out = ByteArrayOutputStream()
    while (true) {
      val b = input.read()
      if (b < 0 || b == '\n'.code) break
      if (b != '\r'.code) out.write(b)
    }
    return out.toString("UTF-8")
  }

  private fun readRequest(socket: Socket) {
    val input = socket.getInputStream()
    val method = line(input).substringBefore(' ')
    val headers = HashMap<String, String>()
    while (true) {
      val l = line(input)
      if (l.isEmpty()) break
      headers[l.substringBefore(':').lowercase()] = l.substringAfter(':').trim()
    }
    val body = ByteArray(headers["content-length"]?.toInt() ?: 0)
    var read = 0
    while (read < body.size) {
      val n = input.read(body, read, body.size - read)
      if (n < 0) break
      read += n
    }
    seen.set(Seen(method, headers, body))
  }

  private fun reply(status: Int, body: String, vararg headers: Pair<String, String>) {
    answer = { socket ->
      val bytes = body.toByteArray()
      val head = StringBuilder("HTTP/1.1 $status X\r\nContent-Length: ${bytes.size}\r\nConnection: close\r\n")
      headers.forEach { (k, v) -> head.append("$k: $v\r\n") }
      socket.getOutputStream().apply {
        write((head.toString() + "\r\n").toByteArray())
        write(bytes)
        flush()
      }
    }
  }

  private fun silence(ms: Long) {
    answer = { Thread.sleep(ms) }
  }

  private fun spec(path: String, body: UploadBody?, method: String = "POST", idle: Long = 5_000, total: Long = 10_000, ceiling: Long = 60_000) =
    UploadSpec(method, url + path, listOf("Content-Type" to "application/octet-stream", "Authorization" to "Bearer k"), body, idle, total, ceiling)

  @Test
  fun streamsAFileAndReadsStatusLowercaseHeadersAndBody() {
    reply(201, """{"id":"abc"}""", "X-Request-Id" to "r1", "Content-Type" to "application/json")
    val file = File(root, "a.nbr").also { it.writeBytes(ByteArray(300_000) { i -> (i % 251).toByte() }) }
    val response = HttpUpload.send(spec("/reports", UploadBody.FromFile(file)))
    assertEquals(201, response.status)
    assertEquals("""{"id":"abc"}""", response.body)
    assertEquals("r1", response.headers["x-request-id"])
    assertTrue(response.headers.keys.all { it == it.lowercase() })
    assertEquals("POST", seen.get().method)
    assertEquals("Bearer k", seen.get().headers["authorization"])
    assertArrayEquals(file.readBytes(), seen.get().body)
  }

  @Test
  fun sendsSmallBytesAndAnErrorStatusIsAResponseNotAFailure() {
    reply(403, """{"error":"forbidden"}""")
    val response = HttpUpload.send(spec("/key", UploadBody.Bytes(byteArrayOf(1, 2, 3)), "PUT"))
    assertEquals(403, response.status)
    assertEquals("""{"error":"forbidden"}""", response.body)
    assertEquals("PUT", seen.get().method)
    assertArrayEquals(byteArrayOf(1, 2, 3), seen.get().body)
  }

  @Test
  fun aRequestWithoutBodyAndAnEmptyReply() {
    reply(204, "")
    val response = HttpUpload.send(spec("/cfg", null, "GET"))
    assertEquals(204, response.status)
    assertEquals("", response.body)
  }

  @Test
  fun aSilentServerIsCutAsATimeout() {
    silence(4_000)
    val started = System.nanoTime()
    try {
      HttpUpload.send(spec("/slow", UploadBody.Bytes(byteArrayOf(1)), idle = 600, total = 1_000))
      fail("expected NativeFailure")
    } catch (e: NativeFailure) {
      assertEquals("timeout", e.code)
    }
    assertTrue((System.nanoTime() - started) / 1_000_000 < 3_500)
  }

  @Test
  fun theCeilingCutsWhateverIsStillGoing() {
    silence(4_000)
    try {
      HttpUpload.send(spec("/slow", UploadBody.Bytes(byteArrayOf(1)), idle = 30_000, total = 30_000, ceiling = 600))
      fail("expected NativeFailure")
    } catch (e: NativeFailure) {
      assertEquals("timeout", e.code)
    }
  }

  @Test
  fun aRefusedConnectionIsANetworkFailure() {
    val port = port
    server.close()
    try {
      HttpUpload.send(UploadSpec("GET", "http://127.0.0.1:$port/", emptyList(), null, 2_000, 2_000, 5_000))
      fail("expected NativeFailure")
    } catch (e: NativeFailure) {
      assertEquals("network", e.code)
    }
  }

  @Test
  fun anOpenConnectionSaysWhenItTookAllOfTheFile() {
    reply(201, "{}")
    val file = File(root, "a.nbr").also { it.writeBytes(ByteArray(300_000)) }
    val took = mutableListOf<Boolean>()
    HttpUpload.send(spec("/reports", UploadBody.FromFile(file))) { of, last ->
      assertEquals(file, of)
      took += last
    }
    assertEquals(false, took.first())
    assertEquals(listOf(true), took.filter { it })
    assertEquals(true, took.last())
  }

  @Test
  fun aHandshakeThatNeverEndsTakesNothing() {
    val file = File(root, "a.nbr").also { it.writeBytes(ByteArray(300_000)) }
    val took = mutableListOf<Boolean>()
    // The server reads the hello as a request that never ends, and says nothing.
    val quiet = UploadSpec("POST", "https://127.0.0.1:$port/", emptyList(), UploadBody.FromFile(file), 600, 1_000, 5_000)
    try {
      HttpUpload.send(quiet) { _, last -> took += last }
      fail("expected NativeFailure")
    } catch (_: NativeFailure) {
    }
    assertEquals(emptyList<Boolean>(), took)
  }

  @Test
  fun aMissingBodyFileIsAnIoFailure() {
    try {
      HttpUpload.send(spec("/x", UploadBody.FromFile(File(root, "gone.nbr"))))
      fail("expected NativeFailure")
    } catch (e: NativeFailure) {
      assertEquals("io", e.code)
    }
  }

  @Test
  fun stopsReadingResponseBodyAtMaxReplyBytesWithoutDrainingForever() {
    // Server streams 64 KiB and then hangs for 5 seconds without closing; HttpUpload must return
    // immediately once 64 KiB is read instead of waiting for EOF or timing out.
    answer = { socket ->
      val out = socket.getOutputStream()
      out.write("HTTP/1.1 200 OK\r\nContent-Length: 1048576\r\nConnection: close\r\n\r\n".toByteArray())
      out.write(ByteArray(64 * 1024) { 'x'.code.toByte() })
      out.flush()
      try { Thread.sleep(5_000) } catch (_: InterruptedException) {}
    }
    val started = System.nanoTime()
    val reply = HttpUpload.send(spec("/huge", null, "GET", idle = 2_000, total = 2_000, ceiling = 3_000))
    val elapsedMs = (System.nanoTime() - started) / 1_000_000
    assertEquals(200, reply.status)
    assertEquals(64 * 1024, reply.body.length)
    assertTrue("expected immediate return at 64 KiB cap, took ${elapsedMs}ms", elapsedMs < 1_500)
  }
}
