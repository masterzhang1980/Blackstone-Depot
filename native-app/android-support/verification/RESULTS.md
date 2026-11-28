# Verification record — 2026-11-28

## Delivered scope

Implementation and integration inputs exist only in `native-app/android-support`.
Java package: `net.blkstone.radio`; bridge registration: `BlackstonePlayer`.
No parent generated Android, iOS or web files were modified by this implementation task.

Six implementation classes:

- BlackstonePlayerPlugin
- BlackstonePlaybackService
- RestrictedAudioDataSource
- PlaybackRequest
- PlaybackStore
- SleepTimerReceiver

Pinned dependencies: `androidx.media3:media3-exoplayer:1.11.1` and
`androidx.media3:media3-session:1.11.1`. Google's official release page identifies 1.11.1
as stable; official Google Maven metadata and published AAR/source archives were inspected.
The published exoplayer AAR requires compileSdk 36. No Kotlin project setup was added.

## Checks actually performed

1. **Passed:** `integration/test-boundary.sh`, using the parent's JDK 21.
   Output: `PlaybackRequest boundary assertions passed: 46`.
   Covers exact HTTPS origin/path/UUID matching, arbitrary URL schemes/hosts/userinfo/ports,
   extra paths/query/fragment/encoding, malformed identifiers, header injection, bearer handling,
   missing/restored versus explicit positions, numeric finiteness/ranges and safe timer integers.
2. **Passed:** parsed `src/main/AndroidManifest.xml` and every supplied resource XML with
   Python ElementTree. This checks XML syntax; it is not Android resource processing/manifest merging.
3. **Passed:** `sh -n` for both integration shell scripts and Python syntax compilation of
   `integration/prepare-verification.py`.
4. **Limited API check passed:** javac 21 checked the five service/data-source/store/request/
   receiver implementation classes against actual Android API 36, Media3 1.11.1 classes,
   AndroidX lifecycle classes and the parent's actual Capacitor JSObject source. The app R class
   was substituted only for resource constants in this limited check. The Capacitor plugin class,
   generated resources, manifest merge, lint, D8, packaging and complete dependency graph were
   **not** verified by this check. This is not a complete Android build.
5. **Source inspection:** checked Media3 service/session/notification API signatures from official
   published sources and the installed Capacitor 8.6.3 plugin lifecycle/bridge implementation.
   Capacitor Bridge logs full methodData when logging is enabled. The plugin disables its shared
   logger during registration. Parent reports both root and Android `loggingBehavior: "none"` set.
6. **Blocked:** `integration/verify-android.sh` exited 2 with:

   ```text
   BLOCKED: Android SDK platform android-36 is missing from /Users/blackstone/Desktop/黑石电台/blackstone-v2/native-app/.toolchain/android-sdk; parent must review licenses/install it.
   ```

## Exact outstanding build blocker

The parent has generated Capacitor Android targeting 36 with Java 21 and Gradle 8.14.3,
and integrated support source sets and manifest. SDK license review is pending the user.
The official `platforms;android-36` platform is not installed in the parent's SDK, and
build-tools are not installed there either. This task did not accept licenses or install SDK
packages. Full `:app:assembleDebug` / `:app:lintDebug` has **not passed or run to completion**.
Do not report the plugin or APK as fully compiled, installed or device-tested.

After the parent resolves SDK licensing/installation, run `integration/verify-android.sh`.
It copies the real parent scaffold, integrates this support into the copy and redirects all
project/plugin build outputs to `android-support/.verification-build/`. It neither scaffolds
an app nor writes into the parent's Android/node_modules tree. It runs assembleDebug and
lintDebug; a successful run is still not device playback acceptance.

## Pending real device acceptance

No Android emulator/device or live authenticated episode playback was tested in this task.
Use a published episode and a valid backend playback ticket after a full build succeeds:

- Load A paused at a known position. Play, lock the screen, background and swipe away the task;
  verify continuing audio and title/channel notification, play/pause and seek controls.
- Pause/play/seek from lockscreen and Bluetooth, then call getState; compare episode/position,
  duration, paused/ended/buffering and events. Recreate the WebView without duplicating audio.
- Interrupt with another focus owner/call; verify pause/duck behavior. Disconnect wired/Bluetooth
  headphones and verify pause without speaker playback.
- While playing A, load B paused; verify new metadata, position, duration reset and no stale errors,
  no autoplay and no cross-episode credentials. A slow old request must not restore A's state.
- Test direct audio 200, proper 206 Range, 401/403, truncated/network-error response, and redirect
  refusal. Check logcat/preferences contain no tokens; never include a real token in QA reports.
- Set a near-future sleep deadline, suspend the WebView/lock the screen, verify native pause near
  the deadline and persisted position. Replace/cancel and test an already-expired deadline.
  Native main-loop timer checks once per second; backup alarm is inexact under Android policy.
- Test ended -> explicit play (restart), seek while paused, volume, stop -> empty metadata and
  canceled timer. Test same-episode reload and per-episode bookmark restoration.
- Kill the process and reopen: saved position available but `loaded:false,paused:true`; obtain
  fresh auth and explicitly load/play. Force-stop/boot must not auto-resume audio.


## Follow-up: actual dependency API review — 2026-11-28

**Found and fixed one definite Java compile error:** `BlackstonePlayerPlugin.load()` called
`CapConfig.Builder.build()`. Capacitor 8.6.3's builder method is `create()`. Updated accordingly.

**Expanded check passed:** `integration/check-java-api.py`, JDK 21, actual downloaded Android 36
platform classes, official Media3 1.11.1/AndroidX/Cordova Maven AAR/JARs and the installed Capacitor
8.6.3's **complete Java source set**. This includes all six player classes and the MainActivity
registration snippet. Exit code 0. Six deprecation warnings are from Capacitor's `new URL(String)`
uses; no player API signature errors remain in this check. Resolved library inputs and SHA-256s
are recorded in `verification/API-ARTIFACTS.json`.

The Gradle step used only its base plugin and official Maven POM dependencies. It did not use
AGP or reproduce final Android/Kotlin variant selection. The Java check substitutes generated app
and Capacitor R identifiers; **resource processing/manifest merge/lint/D8/APK are still untested**.
The check does not establish complete Android build success. No SDK package was installed and
no SDK license was accepted.

**Cold-state improvements:** no-service getState returns SharedPreferences bookmark data without
constructing ExoPlayer, with loaded:false/paused:true/buffering:false. It clears an expired timer.
Running-service snapshots still use the service; queued requests retain ordering. On disconnect,
the event retains the saved bookmark instead of resetting episodeId and time to empty/zero.

**Tests passed:** 46 request boundary assertions, plus **24 cold-state/storage assertions** covering
new-store recreation, millisecond bookmark precision, last active episode metadata, loaded:false,
paused/ended/buffering semantics, timer metadata, per-episode bookmarks, stop clearing active
metadata while retaining bookmarks, and absence of URL/token keys. Tests use the real
SharedPreferences interface and Capacitor JSObject with a fake in-memory storage backing and
org.json JVM implementation. They are not Android process-death/device tests.

**Adapter finding:** the inspected parent adapter drops cold snapshots while its local episodeId
is empty and normally calls load with position:0. Handoff details are in ADAPTER-HANDOFF.md for
the parent/Plato; adapter sources remain outside this task's ownership and were not modified.

The Android 36 SDK platform/build-tools/licensing blocker remains. Complete assembleDebug/lint
and real authenticated background playback acceptance await the parent/user SDK review.
