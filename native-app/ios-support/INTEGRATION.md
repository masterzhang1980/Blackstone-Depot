# Blackstone iOS native audio integration

Prepared against the parent's generated Capacitor **8.6.3** project at
`native-app/ios/App`, with SPM and bundle identifier **net.blkstone.radio**.
The parent owns `scripts/install-native.mjs`; this work does not modify it or
the generated iOS project. No scaffolding is performed here.

## Recommended: copy into the existing App target

Copy these four files from
`plugins/blackstone-player/ios/Sources/BlackstonePlayerPlugin/` into `ios/App/App/`:

1. `PlayerPolicy.swift`
2. `AuthenticatedAudioResourceLoader.swift`
3. `BlackstoneAudioPlayer.swift`
4. `BlackstonePlayerPlugin.swift`

Also copy `ios-support/MainViewController.swift` into `ios/App/App/`.
The parent's xcode npm library integration must add **all five Swift files**
to the App group's file references and App target's `PBXSourcesBuildPhase`.
The generated project uses explicit PBX groups, so copying files alone will
not compile them. Use idempotent additions to avoid duplicate sources.

Copy `PrivacyInfo.xcprivacy` from that same plugin source directory to
`ios/App/App/PrivacyInfo.xcprivacy`, and add it to the App target's
`PBXResourcesBuildPhase`. If the parent already has an application privacy
manifest, merge the UserDefaults reason `CA92.1` into its
`NSPrivacyAccessedAPITypes` array instead of installing a second manifest.
This covers app-local saved episode positions and the sleep deadline.

`MainViewController` contains the complete registration code:

```swift
import Capacitor

@objc(MainViewController)
class MainViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(BlackstonePlayerPlugin())
    }
}
```

The supplied file has an optional module import for package integration; it
is inactive when the source files are copied into the App target.

In `ios/App/App/Base.lproj/Main.storyboard`, change the generated controller
element from:

```xml
<viewController id="BYZ-38-t0r" customClass="CAPBridgeViewController" customModule="Capacitor" sceneMemberID="viewController"/>
```

to:

```xml
<viewController id="BYZ-38-t0r" customClass="MainViewController" customModule="App" customModuleProvider="target" sceneMemberID="viewController"/>
```

**The generated 8.6.3 `SceneDelegate.swift` bypasses that storyboard** by
creating a fresh bridge controller. In `scene(_:willConnectTo:options:)`,
replace exactly:

```swift
window?.rootViewController = CAPBridgeViewController()
```

with:

```swift
window?.rootViewController = MainViewController()
```

Keep the scene proxy forwarding and existing scene configuration. Registration
will otherwise never run on this generated project even if the storyboard
custom class is correct. There must be one active player plugin instance.

Merge the contents of `Info.background-audio.plist` into `ios/App/App/Info.plist`:

```xml
<key>UIBackgroundModes</key>
<array>
    <string>audio</string>
</array>
```

Preserve any existing background modes. In Xcode this is Signing & Capabilities
→ Background Modes → Audio, AirPlay, and Picture in Picture. No microphone
permission, background task identifier, special audio entitlement, ATS
exception, or global TLS relaxation is required by this implementation.

The Swift code imports `AVFoundation`, `MediaPlayer`, `UIKit`, and
`UniformTypeIdentifiers`. System frameworks autolink with these imports.
Keep the existing iOS 15 minimum deployment target. The UI stays bundled in
the local Capacitor app; no `server.url` is needed.

Run the parent's installer after `cap sync ios`; do not also add the local
plugin as a package dependency when using this copy route. The included
`Package.swift` is an optional local SPM packaging alternative, not an
additional installation step. Never compile both copies.

## Bridge contract

Objective-C registration/identifier: **`BlackstonePlayerPlugin`**.
Swift class: **`BlackstonePlayerPlugin`**.
JavaScript plugin name: **`BlackstonePlayer`**.
Event: **`playbackState`**.

All eight methods return a promise resolving directly to this playback state:

```text
{ episodeId: string, title: string, channel: string,
  position: number, duration: number, volume: number, sleepDeadline: number,
  loaded: boolean, paused: boolean, ended: boolean, buffering: boolean, error?: string }
```

`position` and `duration` are seconds. An unknown duration is `0`.
`paused` represents native playback intent, so buffering after play has
`paused:false, buffering:true`. `loaded` is true only after a native item is
ready and its initial position is restored, and false after a fatal failure.
A cold launch returns the last successful selection with `loaded:false`,
`paused:true`, `buffering:false`; it does not create an AVPlayer or fetch audio.
With no saved selection, or after stop, `episodeId` is `""`.
`sleepDeadline` is epoch milliseconds (`0` cancels), and `volume` is `0...1`.
`error`, when present, is a stable error code, never a raw URLSession error
or request dump. Native progress events are emitted roughly once per second
and on state changes. Call `getState()` after reconnecting/foregrounding;
events are not queued indefinitely for a suspended JavaScript runtime.

Methods:

| Method | Arguments and behavior |
| --- | --- |
| `load` | `{url,episodeId,title,channel,position?,volume,authorization?}`; validates inputs before replacing the current episode, prepares and seeks, resolves **paused**. |
| `play` | No arguments; activates the `.playback` audio session and starts AVPlayer. |
| `pause` | No arguments; pauses, persists position, and clears automatic interruption resume. |
| `seek` | `{position}`; finite nonnegative seconds; clamps to known duration and resolves after the seek completes. |
| `setVolume` | `{volume}`; finite number `0...1`, persists the preference even without a loaded player, and controls this player's volume if present. |
| `stop` | No arguments; persists the current bookmark, cancels pending loads/seeks and timer, clears the active saved selection and lock-screen metadata, and retains bookmarks and volume. |
| `getState` | No arguments; current native state, without triggering a network request. |
| `setSleepTimer` | `{deadline}`; absolute epoch **milliseconds**; `0` cancels; a past nonzero deadline pauses immediately. |

An explicit `position`, including `0`, overrides the native bookmark.
Omitting it restores the episode's native bookmark. Saved positions are
bounded to the last 100 episodes, updated at most every five seconds during
normal playback and on pause, seek, interruption, background transition,
end, stop, or episode replacement. A failed initial load does not overwrite
a saved bookmark or replace the last successful saved selection.
The last successful episode's ID, title, channel, position, duration and ended
state are persisted alongside a volume preference. The saved metadata has no
URL, token, or playback intent. Tokens and source URLs are never persisted.
There is no cold-launch autoplay: the parent must load the restored episode
with a fresh session token before playing. A cold snapshot also leaves
lock-screen metadata unset until the parent loads an episode.

Although the agreed argument is syntactically optional, `authorization` must
be present for this protected endpoint. Supply the bearer token value only;
native code constructs `Authorization: Bearer <value>`. Empty/missing tokens
reject with `E_UNAUTHORIZED`, malformed tokens with `E_INVALID_ARGUMENT`.
An 8-hour session cannot be renewed autonomously from the lock screen.
The parent must renew on foreground play, then call `load` with the fresh
token and preserved position before calling `play`. A running loader retains
only its in-memory token; it does not consult cookies or persist credentials.

Promise rejection uses Capacitor's `code` field. Error codes:

```text
E_INVALID_ARGUMENT E_INVALID_URL E_UNAUTHORIZED E_FORBIDDEN E_NOT_FOUND
E_NETWORK E_HTTP E_RANGE E_REDIRECT E_UNSUPPORTED_MEDIA E_NOT_LOADED
E_NOT_READY E_AUDIO_SESSION E_PLAYBACK E_SEEK E_CANCELLED E_TIMEOUT
E_MEDIA_SERVICES_RESET
```

Async playback/network failures also publish `playbackState.error` and pause.
Reload to recover from failed items or media services reset. If audio session
activation fails, `play` rejects with `E_AUDIO_SESSION`. Stop/pause and timer
cancellation are safe before a load. New loads cancel old pending promises;
new seeks cancel replaced seek promises. Loading and seeking have native
timeouts. Calls to play/seek while the initial position is being restored
reject with `E_NOT_READY`.

## Public API transport and endpoint requirements

There is **no use of `AVURLAssetHTTPHeaderFieldsKey`**, undocumented AVURLAsset
options, KVC header injection, private selectors, query tokens, or external
URLs. Apple's documented AVURLAsset initializer does not expose an arbitrary
HTTP authorization header option. This implementation uses the documented
`AVAssetResourceLoaderDelegate` custom-scheme mechanism and `URLSession`:

1. Validate exactly `https://blkstone.net/api/native/radio/episode/<UUID>`,
   matching `episodeId`. Reject other origins, ports, credentials in URLs,
   queries, fragments, escaped path aliases, file URLs and caller-supplied
   custom-scheme URLs. Only the loader creates the private asset URL.
2. Give AVPlayer that private URL and fulfill its resource-loading requests.
3. Send authenticated HTTPS GETs with a bounded `Range` of at most **256 KiB**.
   Run at most **four** upstream transfers simultaneously. Each AVFoundation
   loading request can continue through sequential ranges until fulfilled or
   cancelled; a still-live request for all remaining bytes can stream forward.
4. Forward `URLSession` data chunks directly using `respond(with:)`. The plugin
   does not accumulate the complete file in memory, download to disk, or wait
   for a complete episode before playing. AVFoundation manages its own buffer.
5. Require HTTP **206**, correct `Content-Range`, total length, and a supported
   media `Content-Type` (`audio/*`, `video/mp4`, or `application/mp4` mapping to
   a system UTType). Reject HTTP 200 rather than silently downloading a file
   that ignored Range. Use strong ETags with `If-Range` when available and
   reject a changed content length or entity tag between sequential ranges.
6. Cancel the active transfer and queued work when AVFoundation cancels a
   request; invalidate the entire session on stop/replacement/fatal failure.
   Sessions are ephemeral with disk cache, cookie store and credential store
   disabled. Default system certificate validation remains intact.
7. Reject **all redirects**, including same-origin redirects. This is stricter
   than a same-origin-only policy and keeps both the token and media on the
   one approved endpoint. The server must proxy/serve the byte range directly;
   it cannot redirect the device to its upstream audio host.

Tradeoff: this avoids private APIs and URL credentials but introduces a native
range transport that requires real-device verification with the actual media
formats and endpoint. It handles finite progressive audio files (MP3/M4A/etc.),
not HLS manifests, live streams or offline DRM. Extra bounded range requests
are expected. No signed query URL fallback was introduced.

## Background, interruptions and sleep behavior

`.playback` plus the `audio` background mode keeps native audio eligible to
play while the app is backgrounded or the JavaScript context is suspended.
The lock screen/control center exposes play, pause, toggle, and absolute seek
with title, channel, duration and elapsed position. Headphone/Bluetooth route
removal pauses without resuming on the speaker. Interruptions pause; resume
only if playback was previously requested and the OS gives `.shouldResume`.
User pause, route removal, stop, or sleep expiry cancels that resume intent.

The timer is a native wall-clock dispatch task plus a native progress check;
no JavaScript callback is needed to pause AVPlayer. Its deadline is persisted
and checked again at native activation and significant clock changes. This
works while native background audio is executing and JS is suspended. iOS
does not guarantee application code runs at a deadline after process
termination or full process suspension; there is then no app-owned playback
to pause. If a pending deadline passes while inactive, it is cleared and
applied on the next native activation. Stop explicitly cancels the timer;
loading the next episode preserves a future deadline.

## Validation and remaining device checks

Run from any directory:

```sh
sh /Users/blackstone/Desktop/黑石电台/blackstone-v2/native-app/ios-support/check-ios.sh
```

The check parses the five Swift files, typechecks the transport against the
available macOS AVFoundation SDK, compiles and executes Foundation-only
URL/token/range/numeric/bookmark checks, and validates plist syntax.
It does not claim an iOS SDK typecheck/build. The current
machine has Swift 5.8.1 command-line tools and no full Xcode/iOS SDK.

The parent should verify source/resource membership, storyboard and SceneDelegate
registration, and merged Info.plist after its installer runs. Then with Xcode
and a physical iPhone verify:

- Authenticated HTTP 206 range playback, a seek near EOF, 401 renewal, and
  blocked external/file/query/redirect URLs without credential leakage.
- Load remains paused; load/play/pause/getState resolve state; events track
  buffering, progress, EOF, and error; rapid loads/seeks settle old promises.
- Lock device or background the bundled UI: audio and lock-screen play/pause/
  scrub continue. Disconnect headphones/Bluetooth: audio pauses.
- Phone/Siri interruption: resume only when appropriate; a pause or sleep
  deadline during interruption prevents automatic resume.
- Set a near-term sleep deadline, suspend JS/lock the phone, and confirm
  native pause; test cancel, past deadline, and a deadline across episodes.
- Relaunch and confirm getState returns the previous episode metadata, position,
  duration and volume, with loaded:false/paused:true and no network request.
  Obtain a fresh token, omit position on load, and verify the saved bookmark
  restores paused and loaded:true. Verify explicit `position:0` restarts.
- Stop and relaunch: the active selection must be empty, volume retained, and
  loading an earlier episode without position must still restore its bookmark.

## Official references consulted

- Capacitor custom native code / explicit instance registration:
  https://capacitorjs.com/docs/ios/custom-code
- Capacitor Swift plugin declarations and promise methods:
  https://capacitorjs.com/docs/plugins/ios
- Installed official Capacitor 8.6.3 source: `CAPPluginCall.swift`,
  `CAPBridgeViewController.swift`, `CAPBridgeProtocol.swift`.
- AVURLAsset initializer and documented options:
  https://developer.apple.com/documentation/avfoundation/avurlasset/init(url:options:)
- Resource loader delegate:
  https://developer.apple.com/documentation/avfoundation/avassetresourceloaderdelegate
- Incremental resource data delivery:
  https://developer.apple.com/documentation/avfoundation/avassetresourceloadingdatarequest/respond(with:)
- Audio interruptions:
  https://developer.apple.com/documentation/avfaudio/handling-audio-interruptions
- Background modes:
  https://developer.apple.com/documentation/bundleresources/information-property-list/uibackgroundmodes
