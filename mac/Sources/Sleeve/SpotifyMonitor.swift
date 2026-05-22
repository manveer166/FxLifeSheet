import Foundation
import AppKit
import Combine

struct Track: Equatable {
    var title: String
    var artist: String
    var album: String
    var artworkURL: String
    var isPlaying: Bool
}

@MainActor
final class SpotifyMonitor: ObservableObject {
    @Published var track: Track?
    @Published var artwork: NSImage?
    @Published var errorMessage: String?

    private var timer: Timer?
    private var lastArtworkURL: String?

    func start() {
        tick()
        timer = Timer.scheduledTimer(withTimeInterval: 2.0, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.tick() }
        }
    }

    func stop() {
        timer?.invalidate()
        timer = nil
    }

    private func tick() {
        let script = """
        tell application "System Events"
            set isRunning to (name of processes) contains "Spotify"
        end tell
        if isRunning is false then return ""
        tell application "Spotify"
            try
                set s to player state as text
                if s is "stopped" then return ""
                set t to name of current track
                set a to artist of current track
                set al to album of current track
                set art to artwork url of current track
                return t & "‖" & a & "‖" & al & "‖" & art & "‖" & s
            on error
                return ""
            end try
        end tell
        """
        guard let appleScript = NSAppleScript(source: script) else { return }
        var err: NSDictionary?
        let result = appleScript.executeAndReturnError(&err)
        if let err = err {
            let code = err[NSAppleScript.errorNumber] as? Int ?? 0
            if code == -1743 {
                errorMessage = "Grant Automation permission to control Spotify in System Settings → Privacy & Security."
            } else if let msg = err[NSAppleScript.errorMessage] as? String {
                errorMessage = msg
            }
            return
        }
        errorMessage = nil
        guard let output = result.stringValue, !output.isEmpty else {
            track = nil
            artwork = nil
            lastArtworkURL = nil
            return
        }
        let parts = output.components(separatedBy: "‖")
        guard parts.count >= 5 else { return }
        let newTrack = Track(
            title: parts[0],
            artist: parts[1],
            album: parts[2],
            artworkURL: parts[3],
            isPlaying: parts[4] == "playing"
        )
        if track != newTrack {
            track = newTrack
        }
        if newTrack.artworkURL != lastArtworkURL, let url = URL(string: newTrack.artworkURL) {
            lastArtworkURL = newTrack.artworkURL
            loadArtwork(from: url)
        }
    }

    private func loadArtwork(from url: URL) {
        Task.detached { [weak self] in
            guard let data = try? Data(contentsOf: url), let image = NSImage(data: data) else { return }
            await MainActor.run { self?.artwork = image }
        }
    }
}
