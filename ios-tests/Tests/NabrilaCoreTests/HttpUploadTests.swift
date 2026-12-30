import Foundation
import Network
import XCTest

@testable import NabrilaCore

/// A one-request HTTP server on 127.0.0.1 that answers every request with `reply` and keeps what
/// it received.
private final class LocalServer: @unchecked Sendable {
  private let listener: NWListener
  private let queue = DispatchQueue(label: "nabrila.test.server")
  private let reply: String
  private(set) var requests: [String] = []
  let ready = DispatchSemaphore(value: 0)

  init(reply: String) throws {
    self.reply = reply
    listener = try NWListener(using: .tcp, on: .any)
    listener.stateUpdateHandler = { [ready] state in
      if case .ready = state { ready.signal() }
    }
    listener.newConnectionHandler = { [self] connection in
      connection.start(queue: queue)
      receive(connection, Data())
    }
    listener.start(queue: queue)
  }

  var port: UInt16 { listener.port?.rawValue ?? 0 }

  private func receive(_ connection: NWConnection, _ buffer: Data) {
    connection.receive(minimumIncompleteLength: 1, maximumLength: 1 << 20) { [self] data, _, done, _ in
      var buffer = buffer
      if let data { buffer.append(data) }
      let text = String(decoding: buffer, as: UTF8.self)
      if let end = text.range(of: "\r\n\r\n") {
        let head = text[..<end.lowerBound]
        let length = head.split(separator: "\r\n")
          .first { $0.lowercased().hasPrefix("content-length:") }
          .flatMap { Int($0.split(separator: ":")[1].trimmingCharacters(in: .whitespaces)) } ?? 0
        if text.utf8.count - text[..<end.upperBound].utf8.count >= length {
          requests.append(text)
          connection.send(content: Data(reply.utf8), completion: .contentProcessed { _ in connection.cancel() })
          return
        }
      }
      if done { connection.cancel() } else { receive(connection, buffer) }
    }
  }

  func stop() { listener.cancel() }
}

final class HttpUploadTests: XCTestCase {
  private func send(_ spec: UploadSpec) -> Result<UploadReply, NativeFailure> {
    let done = expectation(description: "upload")
    var result: Result<UploadReply, NativeFailure>!
    HttpUpload.send(spec) {
      result = $0
      done.fulfill()
    }
    wait(for: [done], timeout: 10)
    return result
  }

  private func spec(_ port: UInt16, body: UploadBody?, idleMs: Double = 5_000) -> UploadSpec {
    UploadSpec(
      method: "POST", url: URL(string: "http://127.0.0.1:\(port)/v1/reports")!,
      headers: [("X-App-Key", "nbr_test")], body: body, idleMs: idleMs, totalMs: 10_000, ceilingMs: 60_000)
  }

  func testSendsBytesAndReadsStatusLowercaseHeadersAndBody() throws {
    let server = try LocalServer(
      reply: "HTTP/1.1 201 Created\r\nX-Request-Id: abc\r\nContent-Length: 7\r\nConnection: close\r\n\r\n{\"a\":1}")
    defer { server.stop() }
    XCTAssertEqual(server.ready.wait(timeout: .now() + 5), .success)
    let reply = try send(spec(server.port, body: .bytes(Data("hello".utf8)))).get()
    XCTAssertEqual(reply.status, 201)
    XCTAssertEqual(reply.headers["x-request-id"], "abc")
    XCTAssertEqual(reply.body, #"{"a":1}"#)
    XCTAssertTrue(server.requests.first?.hasSuffix("\r\n\r\nhello") ?? false)
    XCTAssertTrue(server.requests.first?.lowercased().contains("x-app-key: nbr_test") ?? false)
  }

  func testAnErrorStatusIsAResponseNotAFailure() throws {
    let server = try LocalServer(reply: "HTTP/1.1 429 Too Many Requests\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
    defer { server.stop() }
    XCTAssertEqual(server.ready.wait(timeout: .now() + 5), .success)
    XCTAssertEqual(try send(spec(server.port, body: nil)).get().status, 429)
  }

  /// A redirect would carry the app key to another host: it is handed back, never followed.
  func testNeverFollowsARedirect() throws {
    let server = try LocalServer(
      reply: "HTTP/1.1 307 Temporary Redirect\r\nLocation: http://127.0.0.1:9/steal\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
    defer { server.stop() }
    XCTAssertEqual(server.ready.wait(timeout: .now() + 5), .success)
    let reply = try send(spec(server.port, body: .bytes(Data("x".utf8)))).get()
    XCTAssertEqual(reply.status, 307)
    XCTAssertEqual(server.requests.count, 1)
  }

  func testAMissingOutboxFileIsAnIoFailureAndNothingIsSent() {
    let gone = FileManager.default.temporaryDirectory.appendingPathComponent("nabrila-gone-\(UUID().uuidString).nbr")
    switch send(spec(9, body: .file(gone))) {
    case .success: XCTFail("expected a failure")
    case .failure(let failure): XCTAssertEqual(failure.code, "io")
    }
  }

  /// Sends a file of `size` bytes and gathers what the connection says it took.
  private func took(_ port: UInt16, scheme: String = "http", size: Int, idleMs: Double) throws -> [Bool] {
    let file = FileManager.default.temporaryDirectory.appendingPathComponent("nabrila-\(UUID().uuidString).nbr")
    try Data(count: size).write(to: file)
    defer { try? FileManager.default.removeItem(at: file) }
    let made = spec(port, body: .file(file), idleMs: idleMs)
    let target = UploadSpec(
      method: made.method, url: URL(string: "\(scheme)://127.0.0.1:\(port)/v1/reports")!,
      headers: made.headers, body: made.body, idleMs: idleMs, totalMs: 10_000, ceilingMs: 60_000)
    let done = expectation(description: "upload")
    let lock = NSLock()
    var heard: [Bool] = []
    HttpUpload.send(target, took: { last in lock.withLock { heard.append(last) } }) { _ in done.fulfill() }
    wait(for: [done], timeout: 10)
    return lock.withLock { heard }
  }

  func testAnOpenConnectionSaysWhenItTookAllOfTheFile() throws {
    let server = try LocalServer(reply: "HTTP/1.1 201 Created\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
    defer { server.stop() }
    XCTAssertEqual(server.ready.wait(timeout: .now() + 5), .success)
    let heard = try took(server.port, size: 300_000, idleMs: 5_000)
    XCTAssertEqual(heard.last, true)
    XCTAssertEqual(heard.filter { $0 }.count, 1)
  }

  /// The server takes the connection and never answers the handshake: nothing of the report left.
  func testAHandshakeThatNeverEndsTakesNothing() throws {
    let server = try LocalServer(reply: "")
    defer { server.stop() }
    XCTAssertEqual(server.ready.wait(timeout: .now() + 5), .success)
    XCTAssertEqual(try took(server.port, scheme: "https", size: 300_000, idleMs: 700), [])
  }

  func testNoServerIsANetworkFailure() throws {
    // Port 9 (discard) on loopback is closed on a test machine: the connection is refused.
    switch send(spec(9, body: nil)) {
    case .success: XCTFail("expected a failure")
    case .failure(let failure): XCTAssertTrue(["network", "timeout"].contains(failure.code), failure.code)
    }
  }
}
