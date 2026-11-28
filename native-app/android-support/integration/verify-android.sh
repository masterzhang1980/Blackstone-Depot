#!/bin/sh
# Compile a COPY of the parent's real scaffold. Never changes generated Android or node_modules.
# Does not download/install Android SDK packages or accept SDK licenses.
set -eu
SUPPORT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
PARENT_DIR=$(CDPATH= cd -- "$SUPPORT_DIR/.." && pwd)
JAVA_DIR=${BLACKSTONE_TEST_JAVA_HOME:-${JAVA_HOME:-$PARENT_DIR/.toolchain/java/jdk-21.0.13.1+2/Contents/Home}}
SDK_DIR=${ANDROID_SDK_ROOT:-${ANDROID_HOME:-$PARENT_DIR/.toolchain/android-sdk}}
if [ ! -x "$JAVA_DIR/bin/javac" ]; then
    echo "BLOCKED: JDK 21 is missing. Set BLACKSTONE_TEST_JAVA_HOME." >&2
    exit 2
fi
if [ ! -f "$SDK_DIR/platforms/android-36/android.jar" ]; then
    echo "BLOCKED: Android SDK platform android-36 is missing from $SDK_DIR; parent must review licenses/install it." >&2
    exit 2
fi
if [ ! -f "$PARENT_DIR/android/gradlew" ]; then
    echo "BLOCKED: Parent Capacitor Android scaffold does not exist." >&2
    exit 2
fi
WORK_DIR="$SUPPORT_DIR/.verification-build"
mkdir -p "$WORK_DIR"
SNAPSHOT=$(mktemp -d "$WORK_DIR/scaffold.XXXXXX")
# Keep the snapshot/build for inspection. Parent sources are only ever read/copied.
python3 "$SUPPORT_DIR/integration/prepare-verification.py" "$SUPPORT_DIR" "$PARENT_DIR" "$SNAPSHOT" "$SDK_DIR"
export JAVA_HOME="$JAVA_DIR"
export ANDROID_HOME="$SDK_DIR"
export ANDROID_SDK_ROOT="$SDK_DIR"
# A separately configured Gradle user home avoids touching the parent's toolchain cache.
export GRADLE_USER_HOME="$WORK_DIR/gradle-home"
export PATH="$JAVA_HOME/bin:$PATH"
GRADLE_BIN=${BLACKSTONE_TEST_GRADLE:-}
if [ -z "$GRADLE_BIN" ]; then
    GRADLE_BIN=$(find "$PARENT_DIR/.toolchain/gradle/wrapper/dists" -type f -path '*/gradle-8.14.3/bin/gradle' -print -quit 2>/dev/null || true)
fi
if [ -z "$GRADLE_BIN" ]; then GRADLE_BIN="$SNAPSHOT/android/gradlew"; fi
cd "$SNAPSHOT/android"
"$GRADLE_BIN" --no-daemon --console=plain --max-workers=2 \
    --init-script "$SNAPSHOT/isolated-build.gradle" \
    -Pandroid.builder.sdkDownload=false :app:assembleDebug :app:lintDebug "$@"
echo "Verified snapshot: $SNAPSHOT"
