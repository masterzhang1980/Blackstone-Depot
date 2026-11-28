import AVFoundation
import MediaPlayer
import UIKit

/// All state and AVPlayer mutations run on the main queue. Resource loading has
/// its own serial queue and dispatches failures here with a generation guard.
final class BlackstoneAudioPlayer {
    typealias Completion = (Result<[String: Any], PlayerFailure>) -> Void
    var onState: (([String: Any]) -> Void)?

    private var player: AVPlayer?
    private var loader: AuthenticatedAudioResourceLoader?
    private var observations: [NSKeyValueObservation] = []
    private var notifications: [NSObjectProtocol] = []
    private var itemNotifications: [NSObjectProtocol] = []
    private var timeObserver: Any?
    private var remoteTargets: [(MPRemoteCommand, Any)] = []
    private var generation = UUID()
    private var pendingLoad: Completion?
    private var pendingSeek: Completion?
    private var loadTimeout: DispatchWorkItem?
    private var seekTimeout: DispatchWorkItem?
    private var seekGeneration = UUID()
    private var sleepWork: DispatchWorkItem?
    private let positions = PlayerPositionStore()
    private let resumeStore = PlayerResumeStore()
    private let defaults = UserDefaults.standard
    private let sleepKey = "BlackstonePlayer.sleepDeadline.v1"
    private var episodeID = ""
    private var title = ""
    private var channel = ""
    private var intendedPosition = 0.0
    private var savedDuration = 0.0
    private var volume: Float = 1
    private var preparing = false
    private var positionEstablished = false
    private var wantsPlayback = false
    private var ended = false
    private var failure: PlayerFailure?
    private var interrupted = false
    private var resumeAfterInterruption = false
    private var sleepDeadline = 0.0
    private var lastSave = Date.distantPast

    init() {
        sleepDeadline = (try? PlayerPolicy.deadline(defaults.double(forKey: sleepKey))) ?? 0
        volume = resumeStore.volume
        if let saved = resumeStore.snapshot {
            episodeID = saved.episodeID
            title = saved.title
            channel = saved.channel
            intendedPosition = saved.position
            savedDuration = saved.duration
            ended = saved.ended
        }
        observeSession()
        installRemoteCommands()
        scheduleSleep()
    }

    deinit {
        sleepWork?.cancel()
        loadTimeout?.cancel()
        seekTimeout?.cancel()
        for token in notifications + itemNotifications { NotificationCenter.default.removeObserver(token) }
        for (command, target) in remoteTargets { command.removeTarget(target) }
        if let timeObserver = timeObserver { player?.removeTimeObserver(timeObserver) }
        player?.pause()
        loader?.invalidate()
    }

    func load(url: URL, episodeID: String, title: String, channel: String,
              position: Double?, volume: Float, authorization: String,
              completion: @escaping Completion) {
        teardown(cancelPending: true)
        generation = UUID()
        let currentGeneration = generation
        self.episodeID = episodeID
        self.title = title
        self.channel = channel
        self.volume = volume
        resumeStore.setVolume(volume)
        intendedPosition = position ?? positions.position(for: episodeID)
        savedDuration = 0
        ended = false
        failure = nil
        wantsPlayback = false
        resumeAfterInterruption = false
        pendingLoad = completion
        preparing = true
        positionEstablished = false
        loader = AuthenticatedAudioResourceLoader(origin: url, authorization: authorization) { [weak self] error in
            guard let self = self, self.generation == currentGeneration else { return }
            self.fail(error)
        }
        guard let loader = loader else { return }
        let asset = AVURLAsset(url: loader.assetURL)
        loader.attach(to: asset)
        let item = AVPlayerItem(asset: asset)
        let newPlayer = AVPlayer(playerItem: item)
        newPlayer.volume = volume
        newPlayer.automaticallyWaitsToMinimizeStalling = true
        player = newPlayer
        observations = [
            item.observe(\.status, options: [.initial, .new]) { [weak self] item, _ in
                DispatchQueue.main.async {
                    guard let self = self, self.generation == currentGeneration else { return }
                    switch item.status {
                    case .readyToPlay: self.finishLoad(item: item, generation: currentGeneration)
                    case .failed: self.fail(PlayerFailure(code: .playback, message: "The audio could not be decoded or loaded."))
                    default: self.emit()
                    }
                }
            },
            newPlayer.observe(\.timeControlStatus, options: [.new]) { [weak self] _, _ in
                DispatchQueue.main.async {
                    guard let self = self, self.generation == currentGeneration else { return }
                    self.emit()
                }
            },
            item.observe(\.duration, options: [.new]) { [weak self] _, _ in
                DispatchQueue.main.async {
                    guard let self = self, self.generation == currentGeneration else { return }
                    self.emit()
                }
            }
        ]
        itemNotifications = [
            NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) { [weak self] _ in
                guard let self = self, self.generation == currentGeneration else { return }
                self.ended = true
                self.wantsPlayback = false
                self.resumeAfterInterruption = false
                self.persist(force: true)
                self.deactivateSession()
                self.emit()
            },
            NotificationCenter.default.addObserver(forName: .AVPlayerItemFailedToPlayToEndTime, object: item, queue: .main) { [weak self] _ in
                guard let self = self, self.generation == currentGeneration else { return }
                self.fail(PlayerFailure(code: .playback, message: "Audio playback failed before the episode ended."))
            },
            NotificationCenter.default.addObserver(forName: .AVPlayerItemPlaybackStalled, object: item, queue: .main) { [weak self] _ in
                guard let self = self, self.generation == currentGeneration else { return }
                self.emit()
            }
        ]
        timeObserver = newPlayer.addPeriodicTimeObserver(forInterval: CMTime(seconds: 1, preferredTimescale: 600), queue: .main) { [weak self] _ in
            guard let self = self, self.generation == currentGeneration else { return }
            self.expireSleepIfNeeded()
            self.persist(force: false)
            self.emit()
        }
        let timeout = DispatchWorkItem { [weak self] in
            guard let self = self, self.generation == currentGeneration, self.pendingLoad != nil else { return }
            self.fail(PlayerFailure(code: .timeout, message: "Audio preparation timed out."))
        }
        loadTimeout = timeout
        DispatchQueue.main.asyncAfter(deadline: .now() + 30, execute: timeout)
        emit()
    }

    private func finishLoad(item: AVPlayerItem, generation: UUID) {
        guard pendingLoad != nil else { return }
        // Status may be delivered more than once. Taking the callback ensures
        // only one initial seek is issued; timeout remains until it completes.
        let callback = pendingLoad
        pendingLoad = nil
        pendingSeek = callback
        let target = clamped(intendedPosition)
        player?.seek(to: CMTime(seconds: target, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] finished in
            DispatchQueue.main.async {
                guard let self = self, self.generation == generation, self.failure == nil else { return }
                self.loadTimeout?.cancel()
                self.seekTimeout?.cancel()
                let callback = self.pendingSeek
                self.pendingSeek = nil
                if finished {
                    self.preparing = false
                    self.positionEstablished = true
                    self.intendedPosition = target
                    self.persist(force: true)
                    self.emit()
                    callback?(.success(self.state()))
                } else {
                    let error = PlayerFailure(code: .seek, message: "The initial audio position could not be restored.")
                    self.fail(error)
                    callback?(.failure(error))
                }
            }
        }
        // Initial seeks can hang on a stalled range request as well.
        loadTimeout?.cancel()
        let timeout = DispatchWorkItem { [weak self] in
            guard let self = self, self.generation == generation, self.pendingSeek != nil else { return }
            self.fail(PlayerFailure(code: .timeout, message: "Restoring the audio position timed out."))
        }
        seekTimeout = timeout
        DispatchQueue.main.asyncAfter(deadline: .now() + 30, execute: timeout)
    }

    func play() throws {
        try requireReady()
        guard !interrupted else { throw PlayerFailure(code: .notReady, message: "An audio interruption is active.") }
        expireSleepIfNeeded()
        try activateSession()
        if ended {
            // Replay is also a native operation, including from the lock screen.
            ended = false
            player?.seek(to: .zero)
        }
        wantsPlayback = true
        resumeAfterInterruption = false
        player?.play()
        emit()
    }

    func pause() {
        wantsPlayback = false
        resumeAfterInterruption = false
        player?.pause()
        persist(force: true)
        deactivateSession()
        emit()
    }

    func seek(position: Double, completion: @escaping Completion) throws {
        try requireReady()
        pendingSeek?(.failure(PlayerFailure(code: .cancelled, message: "A newer seek replaced this request.")))
        pendingSeek = completion
        seekTimeout?.cancel()
        seekGeneration = UUID()
        let token = seekGeneration
        let currentGeneration = generation
        let target = clamped(position)
        player?.seek(to: CMTime(seconds: target, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] finished in
            DispatchQueue.main.async {
                guard let self = self, self.generation == currentGeneration, self.seekGeneration == token,
                      self.failure == nil else { return }
                self.seekTimeout?.cancel()
                let callback = self.pendingSeek
                self.pendingSeek = nil
                if finished {
                    self.ended = false
                    self.intendedPosition = target
                    self.persist(force: true)
                    self.emit()
                    callback?(.success(self.state()))
                } else {
                    callback?(.failure(PlayerFailure(code: .seek, message: "The audio seek was interrupted.")))
                }
            }
        }
        let timeout = DispatchWorkItem { [weak self] in
            guard let self = self, self.generation == currentGeneration, self.seekGeneration == token else { return }
            self.fail(PlayerFailure(code: .timeout, message: "Seeking timed out. Reload the episode to retry."))
        }
        seekTimeout = timeout
        DispatchQueue.main.asyncAfter(deadline: .now() + 30, execute: timeout)
    }

    func setVolume(_ volume: Float) throws {
        self.volume = volume
        player?.volume = volume
        resumeStore.setVolume(volume)
        persist(force: true)
        emit()
    }

    func stop() {
        teardown(cancelPending: true)
        episodeID = ""
        title = ""
        channel = ""
        intendedPosition = 0
        savedDuration = 0
        positionEstablished = false
        resumeStore.clearActive()
        failure = nil
        ended = false
        // A stop cancels the native timer; load alone preserves it across episodes.
        setSleepTimer(0)
        emit()
    }

    func setSleepTimer(_ deadline: Double) {
        sleepDeadline = deadline
        defaults.set(deadline, forKey: sleepKey)
        scheduleSleep()
        emit()
    }

    func state() -> [String: Any] {
        let loaded = player?.currentItem?.status == .readyToPlay && !preparing && failure == nil
        let buffering = failure == nil && (pendingLoad != nil || (pendingSeek != nil && !wantsPlayback) ||
            (wantsPlayback && player?.timeControlStatus == .waitingToPlayAtSpecifiedRate))
        let snapshot = PlayerResumeSnapshot(episodeID: episodeID, title: title, channel: channel,
                                            position: currentPosition, duration: duration, ended: ended)
        var result = snapshot.state(loaded: loaded, paused: !wantsPlayback, buffering: buffering,
                                    volume: volume, sleepDeadline: sleepDeadline)
        if let failure = failure { result["error"] = failure.code.rawValue }
        return result
    }

    private var duration: Double {
        guard player != nil else { return savedDuration }
        let seconds = player?.currentItem?.duration.seconds ?? 0
        return seconds.isFinite && seconds > 0 ? seconds : 0
    }

    private var currentPosition: Double {
        guard let player = player else { return intendedPosition }
        if pendingLoad != nil || pendingSeek != nil { return intendedPosition }
        let seconds = player.currentTime().seconds
        return seconds.isFinite && seconds >= 0 ? seconds : intendedPosition
    }

    private func clamped(_ position: Double) -> Double { duration > 0 ? min(position, duration) : position }

    private func requireReady() throws {
        guard player != nil else { throw PlayerFailure(code: .notLoaded, message: "Load an episode first.") }
        if let failure = failure { throw failure }
        guard !preparing, player?.currentItem?.status == .readyToPlay else {
            throw PlayerFailure(code: .notReady, message: "The episode is still loading.")
        }
    }

    private func activateSession() throws {
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playback, mode: .default, options: [])
            try session.setActive(true)
        } catch {
            throw PlayerFailure(code: .audioSession, message: "iOS could not activate the playback audio session.")
        }
    }

    private func deactivateSession() {
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    private func fail(_ error: PlayerFailure) {
        guard failure == nil else { return }
        failure = error
        wantsPlayback = false
        resumeAfterInterruption = false
        player?.pause()
        persist(force: true)
        loadTimeout?.cancel()
        seekTimeout?.cancel()
        let load = pendingLoad
        let seek = pendingSeek
        pendingLoad = nil
        pendingSeek = nil
        preparing = false
        loader?.invalidate()
        loader = nil
        deactivateSession()
        emit()
        load?(.failure(error))
        seek?(.failure(error))
    }

    private func teardown(cancelPending: Bool) {
        persist(force: true)
        generation = UUID()
        loadTimeout?.cancel()
        seekTimeout?.cancel()
        let error = PlayerFailure(code: .cancelled, message: "Playback was stopped or replaced by a new load.")
        if cancelPending {
            pendingLoad?(.failure(error))
            pendingSeek?(.failure(error))
        }
        pendingLoad = nil
        pendingSeek = nil
        preparing = false
        observations.removeAll()
        for token in itemNotifications { NotificationCenter.default.removeObserver(token) }
        itemNotifications.removeAll()
        if let timeObserver = timeObserver { player?.removeTimeObserver(timeObserver) }
        timeObserver = nil
        player?.pause()
        player?.replaceCurrentItem(with: nil)
        player = nil
        loader?.invalidate()
        loader = nil
        wantsPlayback = false
        resumeAfterInterruption = false
        deactivateSession()
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
    }

    private func persist(force: Bool) {
        guard positionEstablished, !episodeID.isEmpty, pendingLoad == nil, pendingSeek == nil,
              force || Date().timeIntervalSince(lastSave) >= 5 else { return }
        positions.save(id: episodeID, position: currentPosition)
        resumeStore.save(PlayerResumeSnapshot(episodeID: episodeID, title: title, channel: channel,
                                              position: currentPosition, duration: duration, ended: ended),
                         volume: volume)
        lastSave = Date()
    }

    private func emit() {
        updateNowPlaying()
        onState?(state())
    }

    private func updateNowPlaying() {
        let ready = player?.currentItem?.status == .readyToPlay && failure == nil
        let center = MPRemoteCommandCenter.shared()
        center.playCommand.isEnabled = ready
        center.pauseCommand.isEnabled = ready
        center.togglePlayPauseCommand.isEnabled = ready
        center.changePlaybackPositionCommand.isEnabled = ready && duration > 0
        guard player != nil, !episodeID.isEmpty else { MPNowPlayingInfoCenter.default().nowPlayingInfo = nil; return }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = [
            MPMediaItemPropertyTitle: title,
            MPMediaItemPropertyArtist: channel,
            MPMediaItemPropertyAlbumTitle: "Blackstone Radio",
            MPMediaItemPropertyPlaybackDuration: duration,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: currentPosition,
            MPNowPlayingInfoPropertyPlaybackRate: player?.timeControlStatus == .playing ? 1.0 : 0.0,
            MPNowPlayingInfoPropertyDefaultPlaybackRate: 1.0,
            MPNowPlayingInfoPropertyExternalContentIdentifier: episodeID,
            MPNowPlayingInfoPropertyIsLiveStream: false
        ]
    }

    private func installRemoteCommands() {
        let center = MPRemoteCommandCenter.shared()
        let play = center.playCommand.addTarget { [weak self] _ in
            self?.remote { player in try player.play() } ?? .commandFailed
        }
        let pause = center.pauseCommand.addTarget { [weak self] _ in
            self?.remote { player in player.pause() } ?? .commandFailed
        }
        let toggle = center.togglePlayPauseCommand.addTarget { [weak self] _ in
            self?.remote { player in if player.wantsPlayback { player.pause() } else { try player.play() } } ?? .commandFailed
        }
        let seek = center.changePlaybackPositionCommand.addTarget { [weak self] event in
            guard let event = event as? MPChangePlaybackPositionCommandEvent else { return .commandFailed }
            return self?.remote { player in
                let position = try PlayerPolicy.position(event.positionTime)
                try player.seek(position: position) { _ in }
            } ?? .commandFailed
        }
        remoteTargets = [(center.playCommand, play), (center.pauseCommand, pause),
                         (center.togglePlayPauseCommand, toggle), (center.changePlaybackPositionCommand, seek)]
        center.nextTrackCommand.isEnabled = false
        center.previousTrackCommand.isEnabled = false
        updateNowPlaying()
    }

    private func remote(_ action: @escaping (BlackstoneAudioPlayer) throws -> Void) -> MPRemoteCommandHandlerStatus {
        let execute: () -> MPRemoteCommandHandlerStatus = {
            guard self.player != nil else { return .noSuchContent }
            do { try action(self); return .success } catch { return .commandFailed }
        }
        return Thread.isMainThread ? execute() : DispatchQueue.main.sync(execute: execute)
    }

    private func observeSession() {
        let center = NotificationCenter.default
        notifications.append(center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
            guard let self = self,
                  let raw = (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? NSNumber)?.uintValue,
                  let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
            if type == .began {
                self.interrupted = true
                self.resumeAfterInterruption = self.wantsPlayback
                self.wantsPlayback = false
                self.player?.pause()
                self.persist(force: true)
                self.emit()
            } else {
                self.interrupted = false
                let rawOptions = (note.userInfo?[AVAudioSessionInterruptionOptionKey] as? NSNumber)?.uintValue ?? 0
                let shouldResume = AVAudioSession.InterruptionOptions(rawValue: rawOptions).contains(.shouldResume)
                let resume = self.resumeAfterInterruption && shouldResume
                self.resumeAfterInterruption = false
                let sleepExpired = self.expireSleepIfNeeded()
                if resume && !sleepExpired && !self.ended && self.failure == nil {
                    do { try self.play() } catch { self.pause() }
                } else { self.emit() }
            }
        })
        notifications.append(center.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] note in
            let reason = (note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? NSNumber)?.uintValue
            if reason == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue { self?.pause() }
        })
        notifications.append(center.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: .main) { [weak self] _ in
            guard let self = self, self.player != nil else { return }
            self.interrupted = false
            self.fail(PlayerFailure(code: .mediaServicesReset, message: "iOS audio services restarted. Reload the episode."))
        })
        for name in [UIApplication.didEnterBackgroundNotification, UIApplication.willTerminateNotification] {
            notifications.append(center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in self?.persist(force: true) })
        }
        notifications.append(center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            self?.scheduleSleep()
            self?.emit()
        })
        notifications.append(center.addObserver(forName: UIApplication.significantTimeChangeNotification, object: nil, queue: .main) { [weak self] _ in self?.scheduleSleep() })
    }

    private func scheduleSleep() {
        sleepWork?.cancel()
        guard sleepDeadline > 0 else { return }
        if expireSleepIfNeeded() { return }
        let delay = min((sleepDeadline - Date().timeIntervalSince1970 * 1000) / 1000, 86_400)
        let work = DispatchWorkItem { [weak self] in self?.scheduleSleep() }
        sleepWork = work
        // Wall-clock deadline also respects an epoch deadline while JS is suspended.
        DispatchQueue.main.asyncAfter(wallDeadline: .now() + max(0, delay), execute: work)
    }

    @discardableResult private func expireSleepIfNeeded() -> Bool {
        guard sleepDeadline > 0, Date().timeIntervalSince1970 * 1000 >= sleepDeadline else { return false }
        sleepDeadline = 0
        defaults.set(0, forKey: sleepKey)
        sleepWork?.cancel()
        pause() // Clears interruption resume intent as well as pausing AVPlayer.
        return true
    }
}
