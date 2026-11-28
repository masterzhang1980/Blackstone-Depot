import AVFoundation
import Foundation
import UniformTypeIdentifiers

/// AVURLAsset has no public arbitrary-HTTP-headers option. Use its documented
/// resource-loader delegate and a private URLSession to handle each byte range.
final class AuthenticatedAudioResourceLoader: NSObject, AVAssetResourceLoaderDelegate, URLSessionDataDelegate {
    let assetURL: URL
    private let origin: URL
    private let authorization: String
    private let queue = DispatchQueue(label: "net.blkstone.player.resources")
    private var session: URLSession!
    private var requests: [Int: Transfer] = [:]
    private var waiting: [PendingRange] = []
    private var invalidated = false
    private let maximumConcurrentRequests = 4
    private let onFailure: (PlayerFailure) -> Void

    private struct Transfer {
        let loading: AVAssetResourceLoadingRequest
        let task: URLSessionDataTask
        let start: Int64
        let requestedEnd: Int64
        let desiredEnd: Int64?
        var total: Int64
        var entityTag: String?
        var expected: Int64 = 0
        var received: Int64 = 0
    }

    private struct PendingRange {
        let loading: AVAssetResourceLoadingRequest
        let start: Int64
        let desiredEnd: Int64?
        var total: Int64 = 0
        var entityTag: String?
    }

    init(origin: URL, authorization: String, onFailure: @escaping (PlayerFailure) -> Void) {
        self.origin = origin
        self.authorization = authorization
        // Only this private URL is given to AVPlayer; it cannot issue an
        // unauthenticated HTTPS request behind the delegate's back.
        self.assetURL = URL(string: "blackstone-audio://episode/\(UUID().uuidString)")!
        self.onFailure = onFailure
        super.init()
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.urlCredentialStorage = nil
        configuration.timeoutIntervalForRequest = 30
        configuration.timeoutIntervalForResource = 60
        configuration.httpMaximumConnectionsPerHost = maximumConcurrentRequests
        let delegateQueue = OperationQueue()
        delegateQueue.maxConcurrentOperationCount = 1
        delegateQueue.underlyingQueue = queue
        session = URLSession(configuration: configuration, delegate: self, delegateQueue: delegateQueue)
    }

    func attach(to asset: AVURLAsset) { asset.resourceLoader.setDelegate(self, queue: queue) }

    func invalidate() {
        queue.async { [self] in
            invalidated = true
            for transfer in requests.values {
                transfer.task.cancel()
                transfer.loading.finishLoading(with: PlayerFailure(code: .cancelled, message: "Audio load cancelled.").nsError)
            }
            requests.removeAll()
            for range in waiting {
                range.loading.finishLoading(with: PlayerFailure(code: .cancelled, message: "Audio load cancelled.").nsError)
            }
            waiting.removeAll()
            session.invalidateAndCancel() // Break URLSession's strong delegate reference.
        }
    }

    func resourceLoader(_ resourceLoader: AVAssetResourceLoader,
                        shouldWaitForLoadingOfRequestedResource loading: AVAssetResourceLoadingRequest) -> Bool {
        guard !invalidated, loading.request.url == assetURL else { return false }
        let data = loading.dataRequest
        let start = data.map { max($0.requestedOffset, $0.currentOffset) } ?? 0
        var end: Int64?
        if let data = data, !data.requestsAllDataToEndOfResource {
            let (exclusiveEnd, overflow) = data.requestedOffset.addingReportingOverflow(Int64(data.requestedLength))
            guard !overflow, start >= 0, exclusiveEnd > start else {
                loading.finishLoading(with: PlayerFailure(code: .range, message: "Invalid requested range.").nsError)
                return true
            }
            end = exclusiveEnd - 1
        } else if data == nil {
            end = 1 // Content information probe; do not download the entire episode.
        }
        enqueue(PendingRange(loading: loading, start: start, desiredEnd: end))
        return true
    }

    private func enqueue(_ range: PendingRange) {
        guard !invalidated, !range.loading.isCancelled, !range.loading.isFinished else { return }
        guard requests.count < maximumConcurrentRequests else { waiting.append(range); return }
        let end: Int64
        do { end = try PlayerPolicy.rangeEnd(start: range.start, desiredEnd: range.desiredEnd, total: range.total) }
        catch {
            let failure = PlayerFailure(code: .range, message: "Invalid requested byte range.")
            DispatchQueue.main.async { [onFailure] in onFailure(failure) }
            range.loading.finishLoading(with: failure.nsError)
            return
        }
        var request = URLRequest(url: origin)
        request.setValue(authorization, forHTTPHeaderField: "Authorization")
        request.setValue("bytes=\(range.start)-\(end)", forHTTPHeaderField: "Range")
        request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
        if let tag = range.entityTag { request.setValue(tag, forHTTPHeaderField: "If-Range") }
        let task = session.dataTask(with: request)
        requests[task.taskIdentifier] = Transfer(loading: range.loading, task: task, start: range.start,
                                              requestedEnd: end, desiredEnd: range.desiredEnd,
                                              total: range.total, entityTag: range.entityTag)
        task.resume()
    }

    private func pumpWaiting() {
        while requests.count < maximumConcurrentRequests, !waiting.isEmpty { enqueue(waiting.removeFirst()) }
    }

    func resourceLoader(_ resourceLoader: AVAssetResourceLoader,
                        didCancel loading: AVAssetResourceLoadingRequest) {
        waiting.removeAll { $0.loading === loading }
        if let pair = requests.first(where: { $0.value.loading === loading }) {
            requests.removeValue(forKey: pair.key)
            pair.value.task.cancel()
        }
        pumpWaiting()
    }

    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        // Never follow redirects, including same-host redirects. Bearer credentials
        // and media stay on the single URL validated at load time.
        completionHandler(nil)
        fail(task.taskIdentifier, PlayerFailure(code: .redirect, message: "Audio redirects are not allowed."))
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask,
                    didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        guard var transfer = requests[dataTask.taskIdentifier] else { completionHandler(.cancel); return }
        guard let http = response as? HTTPURLResponse, http.url == origin else {
            completionHandler(.cancel)
            fail(dataTask.taskIdentifier, PlayerFailure(code: .network, message: "Invalid audio response."))
            return
        }
        guard http.statusCode == 206 else {
            completionHandler(.cancel)
            fail(dataTask.taskIdentifier, http.statusCode == 200
                 ? PlayerFailure(code: .range, message: "The audio endpoint must honor Range with HTTP 206.")
                 : PlayerPolicy.httpFailure(http.statusCode))
            return
        }
        guard let span = PlayerPolicy.ByteRange.parse(http.value(forHTTPHeaderField: "Content-Range") ?? ""),
              span.start == transfer.start,
              span.end == min(transfer.requestedEnd, span.total - 1),
              transfer.total == 0 || transfer.total == span.total,
              response.expectedContentLength == -1 || response.expectedContentLength == span.end - span.start + 1,
              http.value(forHTTPHeaderField: "Content-Encoding") == nil ||
                http.value(forHTTPHeaderField: "Content-Encoding")?.lowercased() == "identity" else {
            completionHandler(.cancel)
            fail(dataTask.taskIdentifier, PlayerFailure(code: .range, message: "The server returned an inconsistent byte range."))
            return
        }
        guard let mime = response.mimeType,
              mime.hasPrefix("audio/") || mime == "video/mp4" || mime == "application/mp4",
              let contentType = UTType(mimeType: mime) else {
            completionHandler(.cancel)
            fail(dataTask.taskIdentifier, PlayerFailure(code: .unsupportedMedia, message: "The endpoint must return an audio file with a supported Content-Type."))
            return
        }
        if let info = transfer.loading.contentInformationRequest {
            info.contentType = contentType.identifier
            info.contentLength = span.total
            info.isByteRangeAccessSupported = true
        }
        transfer.expected = span.end - span.start + 1
        transfer.total = span.total
        if let tag = http.value(forHTTPHeaderField: "ETag"), tag.hasPrefix("\"") {
            if let previous = transfer.entityTag, previous != tag {
                completionHandler(.cancel)
                fail(dataTask.taskIdentifier, PlayerFailure(code: .range, message: "The audio changed during streaming. Reload the episode."))
                return
            }
            transfer.entityTag = tag
        }
        requests[dataTask.taskIdentifier] = transfer
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard var transfer = requests[dataTask.taskIdentifier] else { return }
        guard Int64(data.count) <= transfer.expected - transfer.received else {
            fail(dataTask.taskIdentifier, PlayerFailure(code: .range, message: "The audio response exceeded its byte range."))
            return
        }
        transfer.received += Int64(data.count)
        requests[dataTask.taskIdentifier] = transfer
        transfer.loading.dataRequest?.respond(with: data) // Stream chunks; never buffer a whole file.
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let transfer = requests[task.taskIdentifier] else { return }
        if error != nil {
            fail(task.taskIdentifier, PlayerFailure(code: .network, message: "The audio request failed. Check connectivity and reload."))
        } else if transfer.received != transfer.expected || transfer.expected == 0 {
            fail(task.taskIdentifier, PlayerFailure(code: .range, message: "The audio response ended before its byte range was complete."))
        } else {
            requests.removeValue(forKey: task.taskIdentifier)
            let nextOffset = transfer.start + transfer.received
            let end = min(transfer.desiredEnd ?? (transfer.total - 1), transfer.total - 1)
            if nextOffset <= end {
                // Each upstream response is at most 256 KiB. Hand chunks directly
                // to AVFoundation and continue only this still-live loading request.
                enqueue(PendingRange(loading: transfer.loading, start: nextOffset,
                                     desiredEnd: transfer.desiredEnd, total: transfer.total,
                                     entityTag: transfer.entityTag))
            } else {
                transfer.loading.finishLoading()
            }
            pumpWaiting()
        }
    }

    private func fail(_ id: Int, _ failure: PlayerFailure) {
        guard let transfer = requests.removeValue(forKey: id) else { return }
        transfer.task.cancel()
        // Queue our typed error before AVPlayer can report its generic failure.
        DispatchQueue.main.async { [onFailure] in onFailure(failure) }
        transfer.loading.finishLoading(with: failure.nsError)
    }
}
