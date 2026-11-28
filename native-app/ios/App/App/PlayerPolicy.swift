import Foundation

enum PlayerErrorCode: String {
    case invalidArgument = "E_INVALID_ARGUMENT"
    case invalidURL = "E_INVALID_URL"
    case unauthorized = "E_UNAUTHORIZED"
    case forbidden = "E_FORBIDDEN"
    case notFound = "E_NOT_FOUND"
    case network = "E_NETWORK"
    case http = "E_HTTP"
    case range = "E_RANGE"
    case redirect = "E_REDIRECT"
    case unsupportedMedia = "E_UNSUPPORTED_MEDIA"
    case notLoaded = "E_NOT_LOADED"
    case notReady = "E_NOT_READY"
    case audioSession = "E_AUDIO_SESSION"
    case playback = "E_PLAYBACK"
    case seek = "E_SEEK"
    case cancelled = "E_CANCELLED"
    case timeout = "E_TIMEOUT"
    case mediaServicesReset = "E_MEDIA_SERVICES_RESET"
}

struct PlayerFailure: LocalizedError {
    let code: PlayerErrorCode
    let message: String
    var errorDescription: String? { message }
    var nsError: NSError {
        NSError(domain: "BlackstonePlayer.\(code.rawValue)", code: 1,
                userInfo: [NSLocalizedDescriptionKey: message])
    }
}

/// Shared, Foundation-only policy: executable tests do not need an iOS SDK.
enum PlayerPolicy {
    static let maximumRangeBytes: Int64 = 256 * 1024

    static func rangeEnd(start: Int64, desiredEnd: Int64?, total: Int64 = 0) throws -> Int64 {
        guard start >= 0, desiredEnd.map({ $0 >= start }) ?? true,
              total == 0 || total > start else {
            throw PlayerFailure(code: .range, message: "Invalid requested byte offset.")
        }
        let (end, overflow) = start.addingReportingOverflow(maximumRangeBytes - 1)
        return min(overflow ? Int64.max : end, desiredEnd ?? Int64.max,
                   total > 0 ? total - 1 : Int64.max)
    }

    static func episodeURL(_ raw: String, episodeID: String) throws -> URL {
        guard let id = UUID(uuidString: episodeID),
              let c = URLComponents(string: raw),
              c.scheme == "https", c.host == "blkstone.net", c.percentEncodedHost == "blkstone.net", c.port == nil,
              c.user == nil, c.password == nil, c.query == nil, c.fragment == nil,
              c.percentEncodedPath == "/api/native/radio/episode/\(episodeID)",
              let url = c.url,
              url.absoluteString == raw,
              UUID(uuidString: String(c.path.split(separator: "/").last ?? "")) == id else {
            throw PlayerFailure(code: .invalidURL,
                                message: "Use the HTTPS blkstone.net native episode URL matching episodeId.")
        }
        return url
    }

    static func bearer(_ value: String?) throws -> String {
        // RFC 6750 b64token; callers supply the token only, without 'Bearer '.
        guard let value = value, !value.isEmpty else {
            throw PlayerFailure(code: .unauthorized, message: "An access token is required.")
        }
        guard value.count <= 8192,
              value.range(of: "^[A-Za-z0-9._~+/-]+=*$", options: .regularExpression) != nil else {
            throw PlayerFailure(code: .invalidArgument, message: "authorization must be a bearer token value.")
        }
        return "Bearer \(value)"
    }

    static func position(_ value: Double) throws -> Double {
        guard value.isFinite, value >= 0, value <= Double(Int64.max / 1000) else {
            throw PlayerFailure(code: .invalidArgument, message: "position must be finite, nonnegative seconds.")
        }
        return value
    }

    static func volume(_ value: Double) throws -> Float {
        guard value.isFinite, (0...1).contains(value) else {
            throw PlayerFailure(code: .invalidArgument, message: "volume must be between 0 and 1.")
        }
        return Float(value)
    }

    static func deadline(_ value: Double) throws -> Double {
        guard value.isFinite, value >= 0, value <= 8_640_000_000_000_000 else {
            throw PlayerFailure(code: .invalidArgument, message: "deadline must be epoch milliseconds, or 0.")
        }
        return value
    }

    struct ByteRange {
        let start: Int64
        let end: Int64
        let total: Int64

        static func parse(_ raw: String) -> ByteRange? {
            let parts = raw.split(separator: " ")
            guard parts.count == 2, parts[0].lowercased() == "bytes" else { return nil }
            let sizes = parts[1].split(separator: "/", omittingEmptySubsequences: false)
            guard sizes.count == 2, let total = Int64(sizes[1]), total > 0 else { return nil }
            let span = sizes[0].split(separator: "-", omittingEmptySubsequences: false)
            guard span.count == 2, let start = Int64(span[0]), let end = Int64(span[1]),
                  start >= 0, end >= start, end < total else { return nil }
            return ByteRange(start: start, end: end, total: total)
        }
    }

    static func httpFailure(_ status: Int) -> PlayerFailure {
        switch status {
        case 401: return PlayerFailure(code: .unauthorized, message: "The access token expired or is invalid. Reload with a fresh token.")
        case 403: return PlayerFailure(code: .forbidden, message: "Access to this episode was denied.")
        case 404: return PlayerFailure(code: .notFound, message: "The episode was not found.")
        case 416: return PlayerFailure(code: .range, message: "The server rejected the requested byte range.")
        default: return PlayerFailure(code: .http, message: "The audio server returned HTTP \(status).")
        }
    }
}

final class PlayerPositionStore {
    private let defaults: UserDefaults
    private let key = "BlackstonePlayer.positions.v1"
    init(defaults: UserDefaults = .standard) { self.defaults = defaults }

    func position(for id: String) -> Double {
        let entry = (defaults.dictionary(forKey: key)?[id] as? [String: Double])
        let value = entry?["position"] ?? 0
        return value.isFinite && value >= 0 ? value : 0
    }

    func save(id: String, position: Double) {
        guard !id.isEmpty, position.isFinite, position >= 0 else { return }
        var entries = defaults.dictionary(forKey: key) as? [String: [String: Double]] ?? [:]
        entries[id] = ["position": position, "updated": Date().timeIntervalSince1970]
        if entries.count > 100 {
            let keep = entries.sorted { ($0.value["updated"] ?? 0) > ($1.value["updated"] ?? 0) }.prefix(100)
            entries = Dictionary(uniqueKeysWithValues: keep.map { ($0.key, $0.value) })
        }
        defaults.set(entries, forKey: key)
    }
}

/// Deliberately excludes source URLs, credentials, and playback intent. A saved
/// selection can populate the UI, but only a fresh authorized load makes it live.
struct PlayerResumeSnapshot: Codable, Equatable {
    let episodeID: String
    let title: String
    let channel: String
    let position: Double
    let duration: Double
    let ended: Bool

    var isValid: Bool {
        UUID(uuidString: episodeID) != nil && title.count <= 512 && channel.count <= 256 &&
        (try? PlayerPolicy.position(position)) != nil &&
        (try? PlayerPolicy.position(duration)) != nil
    }

    func state(loaded: Bool, paused: Bool, buffering: Bool, volume: Float,
               sleepDeadline: Double) -> [String: Any] {
        ["episodeId": episodeID, "title": title, "channel": channel,
         "position": position, "duration": duration, "ended": ended,
         "loaded": loaded, "paused": paused, "buffering": buffering,
         "volume": Double(volume), "sleepDeadline": sleepDeadline]
    }
}

final class PlayerResumeStore {
    private let defaults: UserDefaults
    private let activeKey = "BlackstonePlayer.lastEpisode.v1"
    private let volumeKey = "BlackstonePlayer.volume.v1"
    init(defaults: UserDefaults = .standard) { self.defaults = defaults }

    var snapshot: PlayerResumeSnapshot? {
        guard let data = defaults.data(forKey: activeKey),
              let saved = try? PropertyListDecoder().decode(PlayerResumeSnapshot.self, from: data),
              saved.isValid else { return nil }
        return saved
    }

    var volume: Float {
        guard let value = defaults.object(forKey: volumeKey) as? Double,
              let validated = try? PlayerPolicy.volume(value) else { return 1 }
        return validated
    }

    func setVolume(_ volume: Float) {
        guard (try? PlayerPolicy.volume(Double(volume))) != nil else { return }
        defaults.set(Double(volume), forKey: volumeKey)
    }

    func save(_ snapshot: PlayerResumeSnapshot, volume: Float) {
        guard snapshot.isValid, (try? PlayerPolicy.volume(Double(volume))) != nil,
              let data = try? PropertyListEncoder().encode(snapshot) else { return }
        defaults.set(data, forKey: activeKey)
        setVolume(volume)
    }

    func clearActive() { defaults.removeObject(forKey: activeKey) }

    func coldState(sleepDeadline: Double) -> [String: Any] {
        let saved = snapshot ?? PlayerResumeSnapshot(episodeID: "", title: "", channel: "",
                                                     position: 0, duration: 0, ended: false)
        return saved.state(loaded: false, paused: true, buffering: false, volume: volume,
                           sleepDeadline: (try? PlayerPolicy.deadline(sleepDeadline)) ?? 0)
    }
}
