import Foundation

/// The one request that brings a file from the helper. It follows no redirect and keeps nothing on disk.
struct FileRequest {
    let request: URLRequest
    /// What to tell the person when the helper does not answer, by `URLError` code or HTTP status.
    let failures: [String: String]

    /// Nil when `fields` asks for anything but an address of the helper at `origin`.
    init?(_ fields: [String: Any], origin: String) {
        guard origin != "", let address = fields["url"] as? String, address.hasPrefix(origin + "/"),
              let url = URL(string: address), let method = fields["method"] as? String,
              let headers = fields["headers"] as? [String: String] else { return nil }
        var request = URLRequest(url: url, timeoutInterval: FileLoad.longestSilence)
        request.httpMethod = method
        request.allHTTPHeaderFields = headers
        request.httpBody = (fields["body"] as? String).map { Data($0.utf8) }
        self.request = request
        failures = fields["failures"] as? [String: String] ?? [:]
    }
}

final class FileLoad: NSObject, URLSessionTaskDelegate {
    static let longestSilence: TimeInterval = 15
    private static let longest: TimeInterval = 45
    private static let notLoaded = "The file did not load. Try again."
    private static let tooSlow = "The file took too long to load. Try again."

    enum Outcome {
        case loaded(Data)
        case failed(String)
    }

    private var session: URLSession?
    private var task: URLSessionTask?

    /// Calls `done` once on the main thread, unless `cancel` comes first.
    init(_ file: FileRequest, done: @escaping (Outcome) -> Void) {
        super.init()
        let settings = URLSessionConfiguration.ephemeral
        settings.urlCache = nil
        settings.timeoutIntervalForResource = FileLoad.longest
        let session = URLSession(configuration: settings, delegate: self, delegateQueue: .main)
        self.session = session
        task = session.dataTask(with: file.request) { [weak self] data, response, error in
            guard let self, self.session != nil else { return }
            let hadStarted = (self.task?.countOfBytesReceived ?? 0) > 0
            self.cancel()
            if let error {
                let code = (error as NSError).code
                let isTooSlow = code == NSURLErrorTimedOut && hadStarted
                return done(.failed(isTooSlow ? FileLoad.tooSlow : file.failures[String(code)] ?? FileLoad.notLoaded))
            }
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            if status == 200, let data { return done(.loaded(data)) }
            let answer = data.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]
            done(.failed(answer?["error"] as? String ?? file.failures[String(status)] ?? FileLoad.notLoaded))
        }
        task?.resume()
    }

    func cancel() {
        session?.invalidateAndCancel()
        session = nil
        task = nil
    }

    func urlSession(
        _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
    ) { completionHandler(nil) }
}
