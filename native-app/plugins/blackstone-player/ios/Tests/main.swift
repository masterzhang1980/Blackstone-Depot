import Foundation

var count = 0
func check(_ label: String, _ test: @autoclosure () throws -> Bool) {
    do {
        guard try test() else { fatalError("FAIL: \(label)") }
        count += 1
    } catch { fatalError("FAIL: \(label): \(error)") }
}
func rejects(_ label: String, code: PlayerErrorCode, _ operation: () throws -> Void) {
    do { try operation(); fatalError("FAIL: \(label) accepted") }
    catch let error as PlayerFailure { check(label, error.code == code) }
    catch { fatalError("FAIL: \(label) wrong error") }
}

let id = "6d664fd1-13c0-4f52-9cd4-49ac18a62968"
let base = "https://blkstone.net/api/native/radio/episode/\(id)"
check("canonical episode URL", try PlayerPolicy.episodeURL(base, episodeID: id).absoluteString == base)
for bad in [
    "http://blkstone.net/api/native/radio/episode/\(id)",
    "https://evil.example/api/native/radio/episode/\(id)",
    "https://blkstone.net.evil.example/api/native/radio/episode/\(id)",
    "https://%62lkstone.net/api/native/radio/episode/\(id)",
    "https://blkstone.net:443/api/native/radio/episode/\(id)",
    "https://user:pass@blkstone.net/api/native/radio/episode/\(id)",
    base + "?token=secret", base + "?", base + "#fragment", base + "#", base + "/",
    base.replacingOccurrences(of: "episode/", with: "episode/../episode/"),
    base.replacingOccurrences(of: "episode", with: "%65pisode"),
    "file:///tmp/\(id)", "blackstone-audio://episode/\(id)", "data:audio/mpeg;base64,AA=="
] {
    rejects("unsafe URL \(bad)", code: .invalidURL) { _ = try PlayerPolicy.episodeURL(bad, episodeID: id) }
}
rejects("mismatched episode", code: .invalidURL) { _ = try PlayerPolicy.episodeURL(base, episodeID: UUID().uuidString) }
rejects("invalid UUID", code: .invalidURL) { _ = try PlayerPolicy.episodeURL(base, episodeID: "episode") }
check("JWT bearer", try PlayerPolicy.bearer("eyJ.abc-_.123") == "Bearer eyJ.abc-_.123")
check("opaque b64 bearer", try PlayerPolicy.bearer("abc+/==") == "Bearer abc+/==")
for bad in [nil, ""] as [String?] {
    rejects("missing token", code: .unauthorized) { _ = try PlayerPolicy.bearer(bad) }
}
for bad in ["Bearer abc", "abc\r\nRange: bytes=0-1", "abc token", "🪨", "abc=def", String(repeating: "a", count: 8193)] {
    rejects("malformed token", code: .invalidArgument) { _ = try PlayerPolicy.bearer(bad) }
}
for bad in [Double.nan, .infinity, -.infinity, -1, Double(Int64.max)] {
    rejects("invalid position", code: .invalidArgument) { _ = try PlayerPolicy.position(bad) }
}
check("zero position", try PlayerPolicy.position(0) == 0)
check("fractional position", try PlayerPolicy.position(123.456) == 123.456)
for bad in [Double.nan, .infinity, -0.1, 1.1] {
    rejects("invalid volume", code: .invalidArgument) { _ = try PlayerPolicy.volume(bad) }
}
check("mute", try PlayerPolicy.volume(0) == 0)
check("full volume", try PlayerPolicy.volume(1) == 1)
check("cancel timer", try PlayerPolicy.deadline(0) == 0)
check("epoch milliseconds", try PlayerPolicy.deadline(1_795_824_000_000) == 1_795_824_000_000)
for bad in [Double.nan, .infinity, -1, 8_640_000_000_000_001] {
    rejects("invalid deadline", code: .invalidArgument) { _ = try PlayerPolicy.deadline(bad) }
}
check("range start", PlayerPolicy.ByteRange.parse("bytes 0-1/100")?.start == 0)
check("range end", PlayerPolicy.ByteRange.parse("bytes 50-99/100")?.end == 99)
check("range total", PlayerPolicy.ByteRange.parse("bytes 50-99/100")?.total == 100)
check("bounded open-ended range", try PlayerPolicy.rangeEnd(start: 0, desiredEnd: nil) == 262143)
check("bounded subsequent range", try PlayerPolicy.rangeEnd(start: 262144, desiredEnd: nil) == 524287)
check("short explicit range", try PlayerPolicy.rangeEnd(start: 5, desiredEnd: 8) == 8)
check("clip range to EOF", try PlayerPolicy.rangeEnd(start: 5, desiredEnd: 100, total: 10) == 9)
check("overflow safe", try PlayerPolicy.rangeEnd(start: Int64.max - 5, desiredEnd: nil) == Int64.max)
rejects("negative range offset", code: .range) { _ = try PlayerPolicy.rangeEnd(start: -1, desiredEnd: nil) }
rejects("past EOF range", code: .range) { _ = try PlayerPolicy.rangeEnd(start: 10, desiredEnd: nil, total: 10) }
rejects("reversed range", code: .range) { _ = try PlayerPolicy.rangeEnd(start: 10, desiredEnd: 5) }
for bad in ["bytes */100", "bytes 0-100/100", "bytes 20-10/100", "bytes 0-1/*", "bytes 0-1/0", "bits 0-1/100", "bytes 0-999999999999999999999/100", "bytes -1-2/100", "bytes 0-1//100"] {
    check("invalid range", PlayerPolicy.ByteRange.parse(bad) == nil)
}
check("401 typed", PlayerPolicy.httpFailure(401).code == .unauthorized)
check("403 typed", PlayerPolicy.httpFailure(403).code == .forbidden)
check("404 typed", PlayerPolicy.httpFailure(404).code == .notFound)
check("416 typed", PlayerPolicy.httpFailure(416).code == .range)
check("500 typed", PlayerPolicy.httpFailure(500).code == .http)

let suite = "BlackstonePlayer.PolicyTests.\(UUID().uuidString)"
let defaults = UserDefaults(suiteName: suite)!
defer { defaults.removePersistentDomain(forName: suite) }
let store = PlayerPositionStore(defaults: defaults)
check("empty bookmark", store.position(for: id) == 0)
store.save(id: id, position: 42.5)
check("saved bookmark", store.position(for: id) == 42.5)
check("survives store recreation", PlayerPositionStore(defaults: defaults).position(for: id) == 42.5)
store.save(id: id, position: .nan)
check("invalid save ignored", store.position(for: id) == 42.5)
check("token is not persisted", defaults.dictionaryRepresentation().keys.filter { $0.hasPrefix("BlackstonePlayer") } == ["BlackstonePlayer.positions.v1"])
for index in 0..<110 { store.save(id: "episode-\(index)", position: Double(index)) }
check("bounded bookmark storage", defaults.dictionary(forKey: "BlackstonePlayer.positions.v1")?.count == 100)

let resume = PlayerResumeStore(defaults: defaults)
let deadline = 1_795_824_000_000.0
let emptyState = resume.coldState(sleepDeadline: 0)
check("fresh cold state is unloaded", emptyState["loaded"] as? Bool == false)
check("fresh cold selection is empty", emptyState["episodeId"] as? String == "")
check("fresh volume matches native default", emptyState["volume"] as? Double == 1)
let saved = PlayerResumeSnapshot(episodeID: id, title: "夜航 · Blackstone", channel: "爵士",
                                 position: 42.5, duration: 3600.25, ended: false)
resume.save(saved, volume: 0.25)
store.save(id: id, position: saved.position)
let reopened = PlayerResumeStore(defaults: UserDefaults(suiteName: suite)!)
check("last selection survives store recreation", reopened.snapshot == saved)
check("volume survives store recreation", reopened.volume == 0.25)
let cold = reopened.coldState(sleepDeadline: deadline)
check("cold episode restored", cold["episodeId"] as? String == id)
check("cold title restored", cold["title"] as? String == saved.title)
check("cold channel restored", cold["channel"] as? String == saved.channel)
check("cold position restored", cold["position"] as? Double == 42.5)
check("cold duration restored", cold["duration"] as? Double == 3600.25)
check("cold volume restored", cold["volume"] as? Double == 0.25)
check("cold sleep deadline exposed", cold["sleepDeadline"] as? Double == deadline)
check("cold item is not loaded", cold["loaded"] as? Bool == false)
check("cold item is paused", cold["paused"] as? Bool == true)
check("cold item is not buffering", cold["buffering"] as? Bool == false)
check("cold item has no playback error", cold["error"] == nil)
let live = saved.state(loaded: true, paused: false, buffering: true, volume: 0, sleepDeadline: 0)
check("same state builder reports live load", live["loaded"] as? Bool == true)
check("same state builder reports playback intent", live["paused"] as? Bool == false)
check("same state builder exposes cancelled deadline", live["sleepDeadline"] as? Double == 0)
let activeKey = "BlackstonePlayer.lastEpisode.v1"
let volumeKey = "BlackstonePlayer.volume.v1"
let storedFields = try PropertyListSerialization.propertyList(from: defaults.data(forKey: activeKey)!, format: nil) as! [String: Any]
check("persisted episode field allowlist", Set(storedFields.keys) == Set(["episodeID", "title", "channel", "position", "duration", "ended"]))
check("persisted native state key allowlist", Set(defaults.dictionaryRepresentation().keys.filter { $0.hasPrefix("BlackstonePlayer") }) == Set([activeKey, volumeKey, "BlackstonePlayer.positions.v1"]))
check("URL and credentials absent from cold bridge", cold["url"] == nil && cold["authorization"] == nil)
for bad in [
    PlayerResumeSnapshot(episodeID: "invalid", title: "", channel: "", position: 0, duration: 0, ended: false),
    PlayerResumeSnapshot(episodeID: id, title: "", channel: "", position: -1, duration: 0, ended: false),
    PlayerResumeSnapshot(episodeID: id, title: "", channel: "", position: 0, duration: -1, ended: false),
    PlayerResumeSnapshot(episodeID: id, title: String(repeating: "x", count: 513), channel: "", position: 0, duration: 0, ended: false),
    PlayerResumeSnapshot(episodeID: id, title: "", channel: String(repeating: "x", count: 257), position: 0, duration: 0, ended: false)
] {
    resume.save(bad, volume: 0.5)
    check("invalid save preserves selection", resume.snapshot == saved && resume.volume == 0.25)
    defaults.set(try PropertyListEncoder().encode(bad), forKey: activeKey)
    check("invalid persisted metadata ignored", resume.snapshot == nil)
    resume.save(saved, volume: 0.25)
}
resume.save(saved, volume: .nan)
check("invalid snapshot volume ignored", resume.snapshot == saved && resume.volume == 0.25)
resume.setVolume(0)
check("mute preference persists before loading", reopened.coldState(sleepDeadline: 0)["volume"] as? Double == 0)
resume.setVolume(.infinity)
check("invalid volume preference ignored", resume.volume == 0)
defaults.set(2.0, forKey: volumeKey)
check("corrupt volume falls back safely", resume.volume == 1)
resume.setVolume(0.75)
defaults.set(Data("not-a-property-list".utf8), forKey: activeKey)
check("corrupt snapshot falls back safely", resume.snapshot == nil && resume.coldState(sleepDeadline: 0)["loaded"] as? Bool == false)
check("invalid cold deadline is sanitized", resume.coldState(sleepDeadline: .nan)["sleepDeadline"] as? Double == 0)
let nextID = UUID().uuidString
let next = PlayerResumeSnapshot(episodeID: nextID, title: "Next", channel: "Reading", position: 120, duration: 120, ended: true)
resume.save(next, volume: 0.75)
store.save(id: nextID, position: 120)
check("last successful episode replaces selection", reopened.snapshot == next)
check("cold EOF survives restart", reopened.coldState(sleepDeadline: 0)["ended"] as? Bool == true)
resume.clearActive()
let stopped = reopened.coldState(sleepDeadline: 0)
check("stop clears active selection", reopened.snapshot == nil && stopped["episodeId"] as? String == "")
check("stop stays unloaded and paused", stopped["loaded"] as? Bool == false && stopped["paused"] as? Bool == true)
check("stop clears selected position and duration", stopped["position"] as? Double == 0 && stopped["duration"] as? Double == 0)
check("stop keeps volume preference", stopped["volume"] as? Double == 0.75)
check("stop keeps previous episode bookmark", store.position(for: id) == 42.5)
check("stop keeps last episode bookmark", store.position(for: nextID) == 120)
check("clear active is idempotent", { resume.clearActive(); return resume.snapshot == nil }())
print("PASS: \(count) Foundation policy and persistence checks")
