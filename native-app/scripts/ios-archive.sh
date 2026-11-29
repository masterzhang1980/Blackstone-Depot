#!/bin/sh
# Unsigned archive preparation; signed export stays in Xcode with the owner's account.
set -eu
app_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
if ! xcodebuild -version >/dev/null 2>&1; then
  echo 'Full Xcode and an iOS SDK are required. This Mac currently has only Command Line Tools.' >&2
  exit 2
fi
cd "$app_root"
pnpm sync
mkdir -p output/ios
xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$app_root/output/ios/Blackstone.xcarchive" \
  CODE_SIGNING_ALLOWED=NO archive
echo 'Unsigned archive created. This is not an installable IPA. Configure the owner signing team in Xcode before exporting.'
