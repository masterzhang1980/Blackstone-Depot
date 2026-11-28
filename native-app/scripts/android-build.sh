#!/bin/sh
set -eu
app_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
export JAVA_HOME="$app_root/.toolchain/java/jdk-21.0.13.1+2/Contents/Home"
export ANDROID_HOME="$app_root/.toolchain/android-sdk"
export ANDROID_USER_HOME="$app_root/.toolchain/android-user"
export GRADLE_USER_HOME="$app_root/.toolchain/gradle"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH"
cd "$app_root"
if [ ! -d "$ANDROID_HOME/platforms/android-36" ]; then
  echo 'SDK 36 is not installed. Review and accept the official SDK license before installation.' >&2
  exit 1
fi
exec "$app_root/android/gradlew" -p "$app_root/android" --console=plain "$@"
