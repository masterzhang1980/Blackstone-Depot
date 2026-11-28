import Capacitor
import Foundation
import CoreFoundation

@objc(BlackstonePlayerPlugin)
public class BlackstonePlayerPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "BlackstonePlayerPlugin"
    public let jsName = "BlackstonePlayer"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "load", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "play", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pause", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "seek", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setVolume", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setSleepTimer", returnType: CAPPluginReturnPromise)
    ]

    private lazy var audio: BlackstoneAudioPlayer = {
        let engine = BlackstoneAudioPlayer()
        engine.onState = { [weak self] state in self?.notifyListeners("playbackState", data: state) }
        return engine
    }()

    @objc public func load(_ call: CAPPluginCall) {
        onMain(call) { engine in
            guard let rawURL = call.getString("url"), let episodeID = call.getString("episodeId"),
                  let title = call.getString("title"), let channel = call.getString("channel"),
                  title.count <= 512, channel.count <= 256 else {
                throw PlayerFailure(code: .invalidArgument, message: "url, episodeId, title and channel are required strings.")
            }
            let url = try PlayerPolicy.episodeURL(rawURL, episodeID: episodeID)
            let authorization = try PlayerPolicy.bearer(call.getString("authorization"))
            let volume = try PlayerPolicy.volume(try self.number(call, "volume"))
            var position: Double?
            if call.options["position"] != nil {
                position = try PlayerPolicy.position(try self.number(call, "position"))
            }
            engine.load(url: url, episodeID: episodeID, title: title, channel: channel,
                        position: position, volume: volume, authorization: authorization,
                        completion: self.completion(call))
        }
    }

    @objc public func play(_ call: CAPPluginCall) {
        onMain(call) { engine in try engine.play(); call.resolve(engine.state()) }
    }

    @objc public func pause(_ call: CAPPluginCall) {
        onMain(call) { engine in engine.pause(); call.resolve(engine.state()) }
    }

    @objc public func seek(_ call: CAPPluginCall) {
        onMain(call) { engine in
            let position = try PlayerPolicy.position(try self.number(call, "position"))
            try engine.seek(position: position, completion: self.completion(call))
        }
    }

    @objc public func setVolume(_ call: CAPPluginCall) {
        onMain(call) { engine in
            try engine.setVolume(PlayerPolicy.volume(try self.number(call, "volume")))
            call.resolve(engine.state())
        }
    }

    @objc public func stop(_ call: CAPPluginCall) {
        onMain(call) { engine in engine.stop(); call.resolve(engine.state()) }
    }

    @objc public func getState(_ call: CAPPluginCall) {
        onMain(call) { engine in call.resolve(engine.state()) }
    }

    @objc public func setSleepTimer(_ call: CAPPluginCall) {
        onMain(call) { engine in
            engine.setSleepTimer(try PlayerPolicy.deadline(try self.number(call, "deadline")))
            call.resolve(engine.state())
        }
    }

    private func number(_ call: CAPPluginCall, _ key: String) throws -> Double {
        // NSNumber also represents Bool in bridged JS; reject it explicitly.
        guard let value = call.options[key] as? NSNumber,
              CFGetTypeID(value) != CFBooleanGetTypeID() else {
            throw PlayerFailure(code: .invalidArgument, message: "\(key) must be a number.")
        }
        return value.doubleValue
    }

    private func onMain(_ call: CAPPluginCall, action: @escaping (BlackstoneAudioPlayer) throws -> Void) {
        DispatchQueue.main.async { [self] in
            do { try action(audio) }
            catch let failure as PlayerFailure { reject(call, failure) }
            catch { reject(call, PlayerFailure(code: .playback, message: "The native player operation failed.")) }
        }
    }

    private func completion(_ call: CAPPluginCall) -> BlackstoneAudioPlayer.Completion {
        { [weak self] result in
            switch result {
            case .success(let state): call.resolve(state)
            case .failure(let failure): self?.reject(call, failure)
            }
        }
    }

    private func reject(_ call: CAPPluginCall, _ failure: PlayerFailure) {
        call.reject(failure.message, failure.code.rawValue, failure.nsError)
    }
}
