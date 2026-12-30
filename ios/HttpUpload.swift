import Foundation

/// What is sent as the body: a file streamed from disk, small bytes, or nothing.
enum UploadBody {
  case file(URL)
  case bytes(Data)
}

struct UploadSpec {
  let method: String
  let url: URL
  let headers: [(String, String)]
  let body: UploadBody?
  let idleMs: Double
  let totalMs: Double
  let ceilingMs: Double
}

/// Header names in lowercase; repeated headers are joined with ", ".
struct UploadReply {
  let status: Int
  let headers: [String: String]
  let body: String
}

/// One HTTP request with `URLSession`. A file body is streamed from disk (`uploadTask(fromFile:)`),
/// so a 2 MB report is never held in memory. `timeoutIntervalForRequest` is the idle timeout (time
/// without a byte going out or coming in) and `timeoutIntervalForResource` the ceiling, which is
/// what the Dart and TypeScript SDKs cut at; the total only cuts a link that is also quiet, which
/// the idle timeout already does.
enum HttpUpload {
  private static let maxReplyBytes = 64 * 1024

  /// Never follows a redirect: the API does not redirect, and a redirect would leak the app key.
  /// It also hears the open connection take the body, and tells `took`: the first piece, some while
  /// it moves, and the last one.
  private final class Watcher: NSObject, URLSessionTaskDelegate {
    private static let tookEvery: UInt64 = 200_000_000
    private let took: ((Bool) -> Void)?
    private var told: UInt64?

    init(took: ((Bool) -> Void)?) { self.took = took }

    func urlSession(
      _ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64,
      totalBytesSent: Int64, totalBytesExpectedToSend: Int64
    ) {
      guard let took else { return }
      let last = totalBytesSent >= totalBytesExpectedToSend
      let now = DispatchTime.now().uptimeNanoseconds
      if !last, let told, now - told < Self.tookEvery { return }
      told = now
      took(last)
    }

    func urlSession(
      _ session: URLSession, task: URLSessionTask,
      willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
      completionHandler: @escaping (URLRequest?) -> Void
    ) {
      completionHandler(nil)
    }
  }

  /// `took` hears the open connection take a file body, with `true` once it took all of it.
  static func send(
    _ spec: UploadSpec, took: ((Bool) -> Void)? = nil,
    done: @escaping (Result<UploadReply, NativeFailure>) -> Void
  ) {
    let config = URLSessionConfiguration.ephemeral
    config.timeoutIntervalForRequest = max(spec.idleMs, 1) / 1000
    config.timeoutIntervalForResource = max(spec.ceilingMs, 1) / 1000
    config.waitsForConnectivity = false
    config.httpCookieStorage = nil
    config.urlCache = nil
    let session = URLSession(configuration: config, delegate: Watcher(took: took), delegateQueue: nil)

    var request = URLRequest(url: spec.url)
    request.httpMethod = spec.method
    for (name, value) in spec.headers { request.setValue(value, forHTTPHeaderField: name) }

    let finish: (Data?, URLResponse?, Error?) -> Void = { data, response, error in
      session.finishTasksAndInvalidate()
      if let error {
        return done(.failure(NativeFailure.of(error, fallback: "network")))
      }
      guard let http = response as? HTTPURLResponse else {
        return done(.failure(NativeFailure(code: "network", message: "not an HTTP response")))
      }
      var headers: [String: String] = [:]
      for (name, value) in http.allHeaderFields {
        headers[String(describing: name).lowercased()] = String(describing: value)
      }
      let text = String(decoding: (data ?? Data()).prefix(maxReplyBytes), as: UTF8.self)
      done(.success(UploadReply(status: http.statusCode, headers: headers, body: text)))
    }

    switch spec.body {
    case .file(let url):
      guard FileManager.default.fileExists(atPath: url.path) else {
        session.invalidateAndCancel()
        return done(.failure(NativeFailure(code: "io", message: "no such outbox file: \(url.lastPathComponent)")))
      }
      session.uploadTask(with: request, fromFile: url, completionHandler: finish).resume()
    case .bytes(let data):
      session.uploadTask(with: request, from: data, completionHandler: finish).resume()
    case nil:
      session.dataTask(with: request, completionHandler: finish).resume()
    }
  }
}
