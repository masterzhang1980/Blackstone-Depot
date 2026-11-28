#!/bin/sh
set -eu
SUPPORT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
PARENT_JDK="$SUPPORT_DIR/../.toolchain/java/jdk-21.0.13.1+2/Contents/Home"
JDK_DIR=${BLACKSTONE_TEST_JAVA_HOME:-${JAVA_HOME:-$PARENT_JDK}}
TEST_DIR=$(mktemp -d "${TMPDIR:-/tmp}/blackstone-player-test.XXXXXX")
trap 'rm -rf "$TEST_DIR"' EXIT HUP INT TERM
"$JDK_DIR/bin/javac" -d "$TEST_DIR" \
  "$SUPPORT_DIR/src/main/java/net/blkstone/radio/PlaybackRequest.java" \
  "$SUPPORT_DIR/tests/PlaybackRequestTest.java"
"$JDK_DIR/bin/java" -cp "$TEST_DIR" net.blkstone.radio.PlaybackRequestTest
