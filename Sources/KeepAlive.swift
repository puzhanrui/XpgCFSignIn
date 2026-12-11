import AVFoundation
import UIKit

/// Background keep-alive for the shell.
///
/// iOS suspends a backgrounded app quickly and may terminate its web
/// content process under memory pressure; coming back then reloads the
/// start page and can drop the login session mid-flow (for example while
/// the user is in the QQ app scanning the login QR code). Two layers:
///
/// 1. A background task on entering background buys a short grace window.
/// 2. When enabled, a silent audio loop (UIBackgroundModes = audio) keeps
///    the app resident while backgrounded. No sound is audible; the file
///    is 1s of silence generated at runtime so the repo stays text-only.
///    Toggle it from the menu; it defaults to on because the user asked
///    for keep-alive, and turning it off saves battery.
final class KeepAlive: NSObject {
    static let shared = KeepAlive()

    private enum Keys { static let enabled = "keepAliveEnabled" }

    private var player: AVAudioPlayer?
    private var backgroundTask: UIBackgroundTaskIdentifier = .invalid

    var isEnabled: Bool {
        get {
            if UserDefaults.standard.object(forKey: Keys.enabled) == nil { return true }
            return UserDefaults.standard.bool(forKey: Keys.enabled)
        }
        set { UserDefaults.standard.set(newValue, forKey: Keys.enabled) }
    }

    private override init() {
        super.init()
        NotificationCenter.default.addObserver(
            self, selector: #selector(didEnterBackground),
            name: UIApplication.didEnterBackgroundNotification, object: nil)
        NotificationCenter.default.addObserver(
            self, selector: #selector(willEnterForeground),
            name: UIApplication.willEnterForegroundNotification, object: nil)
        NotificationCenter.default.addObserver(
            self, selector: #selector(audioInterrupted(_:)),
            name: AVAudioSession.interruptionNotification, object: nil)
    }

    @objc private func didEnterBackground() {
        beginBackgroundTask()
        if isEnabled { startSilentAudio() }
        SessionStore.save()
        FlowLog.append("keepalive", "backgrounded, audio=\(isEnabled)")
    }

    @objc private func willEnterForeground() {
        endBackgroundTask()
        stopSilentAudio()
        FlowLog.append("keepalive", "foregrounded")
    }

    @objc private func audioInterrupted(_ notification: Notification) {
        guard let info = notification.userInfo,
              let typeValue = info[AVAudioSessionInterruptionTypeKey] as? UInt,
              let type = AVAudioSession.InterruptionType(rawValue: typeValue)
        else { return }
        if type == .ended,
           UIApplication.shared.applicationState == .background,
           isEnabled {
            startSilentAudio()
        }
    }

    private func beginBackgroundTask() {
        endBackgroundTask()
        backgroundTask = UIApplication.shared.beginBackgroundTask { [weak self] in
            self?.endBackgroundTask()
        }
    }

    private func endBackgroundTask() {
        if backgroundTask != .invalid {
            UIApplication.shared.endBackgroundTask(backgroundTask)
            backgroundTask = .invalid
        }
    }

    private func startSilentAudio() {
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playback, mode: .default, options: [])
            try session.setActive(true)
            let url = try silenceFileURL()
            let player = try AVAudioPlayer(contentsOf: url)
            player.numberOfLoops = -1
            player.volume = 0
            player.play()
            self.player = player
        } catch {
            FlowLog.append("keepalive-audio-failed", error.localizedDescription)
        }
    }

    private func stopSilentAudio() {
        player?.stop()
        player = nil
        try? AVAudioSession.sharedInstance().setActive(false)
    }

    /// 1s of silence, 8kHz mono 16-bit PCM, written to the caches directory.
    private func silenceFileURL() throws -> URL {
        let url = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("silence.wav")
        if FileManager.default.fileExists(atPath: url.path) { return url }
        var data = Data()
        func u32(_ v: UInt32) { var x = v.littleEndian; data.append(Data(bytes: &x, count: 4)) }
        func u16(_ v: UInt16) { var x = v.littleEndian; data.append(Data(bytes: &x, count: 2)) }
        let sampleRate: UInt32 = 8000
        let samples: UInt32 = 8000
        let bytesPerSample: UInt16 = 2
        data.append(contentsOf: "RIFF".utf8)
        u32(36 + samples * UInt32(bytesPerSample))
        data.append(contentsOf: "WAVE".utf8)
        data.append(contentsOf: "fmt ".utf8)
        u32(16)
        u16(1) // PCM
        u16(1) // mono
        u32(sampleRate)
        u32(sampleRate * UInt32(bytesPerSample))
        u16(bytesPerSample)
        u16(16) // bits per sample
        data.append(contentsOf: "data".utf8)
        u32(samples * UInt32(bytesPerSample))
        data.append(Data(count: Int(samples) * Int(bytesPerSample)))
        try data.write(to: url)
        return url
    }
}
