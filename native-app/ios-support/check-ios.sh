#!/bin/sh
set -eu
support_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
plugin_dir="$support_dir/../plugins/blackstone-player"
scratch_dir=$(mktemp -d "${TMPDIR:-/tmp}/blackstone-ios-check.XXXXXX")
trap 'rm -rf "$scratch_dir"' EXIT HUP INT TERM

# Parsing catches Swift syntax without pretending to typecheck unavailable iOS
# frameworks. Foundation policy tests below are compiled and executed for macOS.
swiftc -frontend -parse "$plugin_dir"/ios/Sources/BlackstonePlayerPlugin/*.swift \
    "$support_dir/MainViewController.swift"
swiftc -typecheck -target "$(uname -m)-apple-macosx12.0" \
    -module-cache-path "$scratch_dir/module-cache" \
    "$plugin_dir/ios/Sources/BlackstonePlayerPlugin/PlayerPolicy.swift" \
    "$plugin_dir/ios/Sources/BlackstonePlayerPlugin/AuthenticatedAudioResourceLoader.swift"
swiftc -module-cache-path "$scratch_dir/module-cache" \
    "$plugin_dir/ios/Sources/BlackstonePlayerPlugin/PlayerPolicy.swift" \
    "$plugin_dir/ios/Tests/main.swift" -o "$scratch_dir/policy-tests"
"$scratch_dir/policy-tests"
plutil -lint "$support_dir/Info.background-audio.plist" \
    "$plugin_dir/ios/Sources/BlackstonePlayerPlugin/PrivacyInfo.xcprivacy"
printf '%s\n' 'PASS: Swift syntax, macOS resource-loader API typecheck, policy execution, plist syntax.' \
    'NOT RUN: iOS SDK typecheck/build, signing, AVPlayer network or physical-device background tests.'
