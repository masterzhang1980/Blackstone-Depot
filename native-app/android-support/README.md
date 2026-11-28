# Blackstone Android native player support

Java package / app namespace: `net.blkstone.radio`. Capacitor plugin name: `BlackstonePlayer`.
This directory contains implementation and integration inputs, not an Android application scaffold.
No parent Android/iOS/web files are owned or changed here.

## Parent installer integration (copy mode)

1. Copy **all six** Java files from `src/main/java/net/blkstone/radio/` to the generated
   `android/app/src/main/java/net/blkstone/radio/`.
2. Copy `src/main/res/drawable/ic_blackstone_audio.xml` and
   `src/main/res/values/strings.xml` into the app's corresponding resource folders.
   Merge the string entry if the app already has `values/strings.xml`; do not overwrite it.
3. Merge the four permissions, service, and receiver from `src/main/AndroidManifest.xml`
   into the app manifest. Preserve the parent's application/activity/provider configuration.
   The service/receiver are private. System notification/lockscreen transport controls use
   the published MediaSession token and immutable explicit PendingIntents.
4. Register `BlackstonePlayerPlugin.class` in `MainActivity.onCreate`, before
   `super.onCreate(savedInstanceState)`. See `integration/MainActivity.java.snippet`.
5. Add these dependencies to `android/app/build.gradle` (or apply
   `integration/blackstone-player-dependencies.gradle`):

   ```groovy
   implementation 'androidx.media3:media3-exoplayer:1.11.1'
   implementation 'androidx.media3:media3-session:1.11.1'
   ```

   Root repositories must include `google()` and `mavenCentral()`.
   Use Java 21, compileSdk 36, targetSdk 36, minSdk 24 for the Capacitor 8 parent.
   No Kotlin plugin is needed.

Alternative: apply `integration/blackstone-player.gradle` from app/build.gradle to compile
Java/resources directly from this directory. Then do **not** also copy Java/resources.
Manifest merging and MainActivity registration are still required.

`integration/BlackstonePlayer.ts` documents the bridge contract; the parent may retain its
existing `registerPlugin('BlackstonePlayer')` adapter.

## Classes

| Source | Responsibility |
| --- | --- |
| `BlackstonePlayerPlugin.java` | Bridge, lazy local binding, serialized main-looper calls, events |
| `BlackstonePlaybackService.java` | ExoPlayer, MediaSessionService, notification, focus, canonical state |
| `RestrictedAudioDataSource.java` | Immutable URL/token binding, HTTP Range, redirect refusal |
| `PlaybackRequest.java` | Strict origin/path/UUID/token/number boundary |
| `PlaybackStore.java` | One SharedPreferences store and per-episode bookmarks |
| `SleepTimerReceiver.java` | Native alarm backup; never starts playback |

## API semantics

All commands return `Promise<PlaybackState>`. Every state snapshot uses this shape:

```ts
{
  episodeId: string | null,
  position: number, duration: number, // seconds, duration 0 means unknown
  paused: boolean, ended: boolean, buffering: boolean,
  error?: string,
  loaded: boolean, title: string, channel: string,
  volume: number, sleepDeadline: number // 0 or epoch milliseconds
}
```

- `load({url,episodeId,title,channel,position?,volume,authorization?})` always pauses,
  clears the old playlist/metadata/error/duration, installs a new immutable media source and
  prepares it. It does not autoplay. A successful promise means the load request was installed;
  asynchronous network/decoder errors arrive via `playbackState` and `getState()`.
- `position` is seconds. Omission restores that episode's native bookmark; explicit `0`
  starts over. Finite nonnegative positions only. Seeks clamp to known duration.
- `volume` is 0–1. `play`, `pause`, `seek`, `setVolume`, `stop`, `getState`, and
  `setSleepTimer({deadline})` use one service instance and one ExoPlayer.
- `paused` is true for explicit pause, audio-focus suppression/loss, end, error, or no loaded
  item. Buffering while play is requested has `paused:false,buffering:true`.
- Events are emitted for player transitions, commands, native timer expiration, and once per
  second while the bridge is bound. Attach the listener, then call `getState()` for initial state.
  Events are not retained or replayed as a stale backlog after WebView recreation.
- Progress is saved every five seconds and immediately on transitions/commands/task removal/
  service destruction. The native store is authoritative across bridge instances. Sudden process
  death can lose the last few seconds. Tokens/URLs are never persisted.
- After process death, `getState()` reads preferences without starting a service/player and returns
  the saved episode/position, `paused:true,loaded:false`. Pending commands retain FIFO order; a
  running service is bound for live state. Disconnection events retain the saved bookmark too.
  The parent obtains a fresh session token and calls `load` before `play`/`seek`. There is no
  automatic authenticated replay or boot receiver. `stop` saves the episode bookmark, clears
  active metadata and error, cancels the timer, clears the notification playlist and stops the
  service's started lifecycle. A bound bridge can keep the empty service alive.

## Playback, focus and native sleep

The service hosts the ExoPlayer and MediaSession independently of the WebView. Media3 owns
foreground promotion/demotion and its MediaStyle notification. Title/channel metadata and
seek/play/pause controls flow through the session to Android system controls. Notification taps
open the existing app task. Swiping away the app leaves ongoing playback running.

`setAudioAttributes(..., true)` gives ExoPlayer audio focus management; focus loss and ducking
use Media3 behavior. `setHandleAudioBecomingNoisy(true)` pauses when the headphone route is
removed. `WAKE_MODE_NETWORK` plus WAKE_LOCK supports screen-off audio and native timer ticks.
The web layer must never play an HTML audio element in parallel.

`setSleepTimer({deadline})` persists an absolute wall-clock deadline. `0` cancels. A past deadline
pauses immediately. A main-looper timer checks once per second even when the WebView is suspended;
an `RTC_WAKEUP` alarm supplements it without exact-alarm permission. The backup alarm is inexact
and can be delayed by Android power policy. This is not a hard real-time guarantee.
Expiry clears the deadline and pauses at the current position. Later manual play is allowed.
Replacing/canceling a deadline invalidates a previously delivered alarm by checking persisted state.
If the process is killed, audio has already stopped; the receiver does not restart it.

## Backend contract and credential handling

Only `https://blkstone.net/api/native/radio/episode/<UUID>` is accepted, with the path UUID
matching `episodeId`. No user info, alternate port, extra path, query, fragment, file/content URI,
or arbitrary external host. UUID casing is normalized. `authorization` may be the raw bearer
token or `Bearer <token>`. It is only attached as an HTTP Authorization header to this exact URL.

Every media source/data source captures its own credentials; switching episodes cannot pick up
another episode's mutable default headers. All redirects, including same-host redirects, fail
with `audio_http_3xx`. Never redirect this endpoint to object storage/CDN. It must proxy the
progressive audio bytes directly, including Range requests (206 + valid Content-Range), or return
200. A 200 that ignores Range is handled by skipping bytes, at bandwidth cost. Use identity
content encoding, meaningful Content-Length when available and a supported progressive format
(MP3, M4A/MP4, AAC, FLAC, Ogg, WAV); no HLS/DASH playlist is followed.

401/403 fail as sanitized `audio_http_401`/`audio_http_403`. The parent renews the session and
calls `load` with the current position and fresh authorization before explicit play. Error
snapshots contain only safe codes, never raw response bodies, Java exceptions, tokens or URLs.
No saved request headers or credentials in media metadata/intents/preferences.
Capacitor 8's default debug logger prints complete bridge methodData, which would expose tokens
before `load(PluginCall)` executes. This plugin disables Capacitor's shared Logger during plugin
registration, before JavaScript runs. The parent should also set `android.loggingBehavior: "none"`
in capacitor.config.json so logging stays off from app startup and across bridge recreation.
This intentionally disables Capacitor logging for the app; native player code never logs tokens.

## Official dependency verification

Verified 2026-11-28 against Google's official Media3 release documentation and Google Maven:

- Release notes: https://developer.android.google.cn/jetpack/androidx/releases/media3?hl=en
  lists **1.11.1** as the stable release.
- Maven metadata: https://dl.google.com/dl/android/maven2/androidx/media3/media3-exoplayer/maven-metadata.xml
  includes stable 1.11.1 and later **1.12.0-rc01** prerelease. Do not blindly use Maven's
  `<latest>` or `<release>` field, which currently names the prerelease.
- Official AAR `META-INF/com/android/build/gradle/aar-metadata.properties`:
  `minCompileSdk=36` for `media3-exoplayer:1.11.1`.
- Background service guide:
  https://developer.android.google.cn/media/media3/session/background-playback?hl=en
- Capacitor 8 Java bridge guide: https://capacitorjs.com/docs/plugins/android

The google.cn documentation mirror was reachable; developer.android.com timed out in this session.

## Verification

Run `integration/test-boundary.sh` for JVM boundary tests (no Android device/framework required).
It accepts `BLACKSTONE_TEST_JAVA_HOME` or `JAVA_HOME`, otherwise uses the parent's local JDK 21.

After the parent installer has integrated these inputs and reviewed/installed SDK licenses:

```sh
cd native-app/android
./gradlew :app:assembleDebug :app:lintDebug
```

See `verification/RESULTS.md` for the exact checks performed and remaining device acceptance.

## SDK-free Java API review (2026-11-28 follow-up)

Found and fixed a real compile error in the logger initialization: Capacitor 8.6.3
`CapConfig.Builder` has `create()`, not `build()`.

`integration/check-java-api.py` compiles **all six player classes**, the installed Capacitor's
actual Java sources and `MainActivity.java.snippet` against actual official Maven AAR/JAR classes.
It requires an already downloaded Android 36 `android.jar`; it never installs a platform or accepts
SDK licenses. Only app/Capacitor resource identifiers are placeholders, so this check does not
validate Android resources, manifest merge, lint, desugaring, D8 or APK packaging.
The check uses official POM resolution for a Java classpath; it does not reproduce AGP/Kotlin
variant selection or prove the final Android dependency graph.

Resolve review dependencies with the parent's Gradle 8.14.3, with JAVA_HOME set to its JDK 21:

```sh
GRADLE --no-daemon --console=plain --max-workers=2 \
  --gradle-user-home android-support/.verification-build/gradle-api-home \
  -p android-support/verification -b dependency-api.gradle resolveApi
```

Run from native-app, setting BLACKSTONE_ANDROID_API_JAR to an existing Android 36 jar:

```sh
BLACKSTONE_ANDROID_API_JAR=/absolute/path/to/android.jar \
  python3 android-support/integration/check-java-api.py
```

For cold-state JVM tests the script additionally uses the official Maven JSON test dependency
`org.json:json:20250517` in `.verification-build/json-20250517.jar`.
Results: Java API check exit 0; 46 request boundary assertions and 24 cold-state assertions passed.
The only javac deprecation warnings were in the parent's actual Capacitor source, not player code.
`verification/API-ARTIFACTS.json` records resolved artifact names and SHA-256 values.

See `verification/ADAPTER-HANDOFF.md` for the parent/Plato cold bookmark contract and adapter
integration points. No external chat was messaged. Full Android build and device checks remain
blocked/pending as recorded in `verification/RESULTS.md`.
