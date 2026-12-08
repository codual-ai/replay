// The app network-live.test.ts runs with and without Replay's network library: each kind of request prints one
// [NETCHECK] line saying how it ended, so the two runs' lines show whether the library changed anything.
import UIKit

func say(_ text: String) { print("[NETCHECK] \(text)"); fflush(stdout) }
func status(_ r: URLResponse?) -> String { (r as? HTTPURLResponse).map { String($0.statusCode) } ?? "none" }
func short(_ e: Error) -> String { let n = e as NSError; return "\(n.domain) \(n.code)" }

final class Pinned: NSObject, URLSessionDataDelegate {
  let subject = ProcessInfo.processInfo.environment["PINNED_SUBJECT"] ?? "none"
  var challenges = 0
  var received = Data()
  var done: ((Error?) -> Void)?
  func urlSession(_ s: URLSession, didReceive c: URLAuthenticationChallenge, completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
    challenges += 1
    guard c.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust, let trust = c.protectionSpace.serverTrust,
          let leaf = (SecTrustCopyCertificateChain(trust) as? [SecCertificate])?.first,
          SecCertificateCopySubjectSummary(leaf) as String? == subject else {
      return completionHandler(.cancelAuthenticationChallenge, nil)
    }
    completionHandler(.useCredential, URLCredential(trust: trust))
  }
  func urlSession(_ s: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) { received.append(data) }
  func urlSession(_ s: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) { done?(error) }
}

@main
class AppDelegate: UIResponder, UIApplicationDelegate {
  var window: UIWindow?
  func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
    window = UIWindow(frame: UIScreen.main.bounds)
    window?.rootViewController = UIViewController()
    window?.makeKeyAndVisible()
    Task { await run(); exit(0) }
    return true
  }

  func run() async {
    do {
      async let shorter = URLSession.shared.data(from: URL(string: "https://httpbin.org/delay/1")!)
      async let longer = URLSession.shared.data(from: URL(string: "https://httpbin.org/delay/3")!)
      let (_, rShort) = try await shorter
      let (_, rLong) = try await longer
      say("OVERLAP \(status(rShort)) \(status(rLong))")
      let (_, r1) = try await URLSession.shared.data(from: URL(string: "https://httpbin.org/get?item=42")!)
      say("GET \(status(r1))")
      var post = URLRequest(url: URL(string: "https://httpbin.org/post")!)
      post.httpMethod = "POST"
      post.setValue("Bearer sk_live_TEST123", forHTTPHeaderField: "Authorization")
      post.setValue("application/json", forHTTPHeaderField: "Content-Type")
      post.httpBody = #"{"cart":3,"apiToken":"sk_live_TEST123"}"#.data(using: .utf8)
      let config = URLSessionConfiguration.ephemeral
      config.httpAdditionalHeaders = ["X-Custom": "hello"]
      config.timeoutIntervalForRequest = 2
      let ephemeral = URLSession(configuration: config)
      let (d2, r2) = try await ephemeral.data(for: post)
      let echoed = try JSONSerialization.jsonObject(with: d2) as! [String: Any]
      let headers = echoed["headers"] as! [String: String]
      say("EPHEMERAL POST \(status(r2)) custom=\(headers["X-Custom"] ?? "missing") body=\(echoed["data"] as! String)")
      do { _ = try await ephemeral.data(from: URL(string: "https://httpbin.org/delay/5")!); say("TIMEOUT none") } catch { say("TIMEOUT \(short(error))") }
      let (_, r3) = try await URLSession.shared.upload(for: post, from: Data("uploaded".utf8))
      say("UPLOAD \(status(r3))")
      var deflated = URLRequest(url: URL(string: "https://httpbin.org/post")!)
      deflated.httpMethod = "POST"
      deflated.setValue("deflate", forHTTPHeaderField: "Content-Encoding")
      deflated.httpBody = try (Data(#"{"event":"compressed_open"}"#.utf8) as NSData).compressed(using: .zlib) as Data
      let (_, r6) = try await URLSession.shared.data(for: deflated)
      say("DEFLATE POST \(status(r6))")
      let (gzipped, r7) = try await URLSession.shared.data(from: URL(string: "https://httpbin.org/gzip")!)
      say("GZIP GET \(status(r7)) json=\((try? JSONSerialization.jsonObject(with: gzipped)) != nil)")
      let (_, r4) = try await URLSession.shared.data(from: URL(string: "https://httpbin.org/redirect/1")!)
      say("REDIRECT \(status(r4)) \(r4.url!.path)")
      do { _ = try await URLSession.shared.data(from: URL(string: "https://nothing-here.invalid/")!) } catch { say("BAD HOST \(short(error))") }
      let handler: String = await withCheckedContinuation { done in
        URLSession.shared.dataTask(with: URL(string: "https://httpbin.org/status/418")!) { data, r, e in done.resume(returning: "\(status(r)) \(data?.count ?? -1)") }.resume()
      }
      say("HANDLER \(handler)")
      let pinned = Pinned()
      let pinnedSession = URLSession(configuration: .default, delegate: pinned, delegateQueue: nil)
      let (_, r5) = try await pinnedSession.data(from: URL(string: "https://httpbin.org/get?pinned=1")!)
      say("PINNED OK \(status(r5))")
      do { _ = try await pinnedSession.data(from: URL(string: "https://example.com/")!); say("PINNED OTHER allowed") } catch { say("PINNED OTHER \(short(error))") }
      let delegated: Error? = await withCheckedContinuation { done in
        pinned.done = { done.resume(returning: $0) }
        pinnedSession.dataTask(with: URL(string: "https://httpbin.org/bytes/100")!).resume()
      }
      say("DELEGATE \(delegated.map(short) ?? "ok") \(pinned.received.count) bytes, challenges>0=\(pinned.challenges > 0)")
      let socket = URLSession.shared.webSocketTask(with: URL(string: "wss://echo.websocket.org")!)
      socket.resume()
      try await socket.send(.string("ping"))
      _ = try await socket.receive()
      if case .string(let text) = try await socket.receive() { say("WS \(text)") }
      socket.cancel(with: .goingAway, reason: nil)
      try await Task.sleep(nanoseconds: 500_000_000)
    } catch {
      say("failed \(short(error))")
    }
  }
}
