#!/usr/bin/env python3
"""Java API check only. No Android Gradle plugin, SDK installation, licenses or APK build.

Dependencies must already be in .verification-build/api-dependencies; see README.
Resource identifier placeholders are generated for this check and are NOT resource validation.
"""
from pathlib import Path
import os
import subprocess
import sys
import zipfile

support = Path(__file__).resolve().parents[1]
parent = support.parent
work = support / '.verification-build/java-api'
work.mkdir(parents=True, exist_ok=True)
deps = support / '.verification-build/api-dependencies'
java_home = Path(os.environ.get('BLACKSTONE_TEST_JAVA_HOME', os.environ.get('JAVA_HOME',
    str(parent / '.toolchain/java/jdk-21.0.13.1+2/Contents/Home'))))
platform = Path(os.environ.get('BLACKSTONE_ANDROID_API_JAR',
    str(parent / '.toolchain/android-sdk/platforms/android-36/android.jar')))
if not platform.is_file():
    raise SystemExit('Set BLACKSTONE_ANDROID_API_JAR to an already downloaded Android 36 android.jar. '
                     'This script does not install an SDK or accept licenses.')
if not (deps / 'media3-session-1.11.1.aar').is_file():
    raise SystemExit('Resolve official Maven artifacts using verification/dependency-api.gradle first.')

jars = []
for artifact in sorted(deps.iterdir()):
    if artifact.suffix == '.jar':
        jars.append(artifact)
    elif artifact.suffix == '.aar':
        with zipfile.ZipFile(artifact) as archive:
            for name in archive.namelist():
                if name == 'classes.jar' or name.startswith('libs/') and name.endswith('.jar'):
                    dest = work / (artifact.stem + '-' + name.replace('/', '_'))
                    dest.write_bytes(archive.read(name))
                    jars.append(dest)

# These are the normal build-generated resource IDs, NOT replacement AndroidX/Capacitor APIs.
resource_sources = {
    'net/blkstone/radio/R.java': '''package net.blkstone.radio;
public final class R {
    public static final class string { public static final int blackstone_playback_channel=1; }
    public static final class drawable { public static final int ic_blackstone_audio=2; }
}''',
    'com/getcapacitor/android/R.java': '''package com.getcapacitor.android;
public final class R {
    public static final class id { public static final int webview=1; }
    public static final class style { public static final int AppTheme_NoActionBar=2; }
    public static final class layout { public static final int capacitor_bridge_layout_main=3, no_webview=4; }
}'''
}
generated = work / 'resource-id-placeholders'
for name, source in resource_sources.items():
    target = generated / name
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(source)
activity = work / 'registration/net/blkstone/radio/MainActivity.java'
activity.parent.mkdir(parents=True, exist_ok=True)
activity.write_text((support / 'integration/MainActivity.java.snippet').read_text())
capacitor = parent / 'node_modules/@capacitor/android/capacitor/src/main/java'
sources = sorted(capacitor.rglob('*.java'))
sources += sorted((support / 'src/main/java').rglob('*.java'))
sources += sorted(generated.rglob('*.java')) + [activity]
classpath = os.pathsep.join(map(str, [platform] + jars))
classes = work / 'classes'
classes.mkdir(exist_ok=True)
command = [str(java_home / 'bin/javac'), '-encoding', 'UTF-8', '-Xlint:deprecation',
           '-d', str(classes), '-cp', classpath] + list(map(str, sources))
result = subprocess.run(command, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
(work / 'javac.log').write_text(result.stdout)
print(result.stdout[-18000:], flush=True)
print('Java API check exit:', result.returncode)
print('Sources: actual Capacitor Java sources + all six player classes + registration snippet')
print('Limit: resource-ID placeholders only; no manifest/resource processing, D8, APK, lint or device testing.')
if result.returncode:
    raise SystemExit(result.returncode)
# API signatures and compilation include the Android framework's org.json stub. Tests execute
# JSObject with a real JVM JSON implementation placed first, not with Android's throw-stub methods.
json_jar = support / '.verification-build/json-20250517.jar'
if not json_jar.is_file():
    print('Cold-state test skipped: .verification-build/json-20250517.jar not downloaded.')
    raise SystemExit(0)
tests = sorted((support / 'tests').glob('*.java'))
subprocess.run([str(java_home / 'bin/javac'), '-encoding', 'UTF-8', '-d', str(classes),
                '-cp', str(classes) + os.pathsep + classpath] + list(map(str, tests)), check=True)
run_classpath = os.pathsep.join(map(str, [json_jar, classes, platform] + jars))
for name in ['PlaybackRequestTest', 'PlaybackStoreTest']:
    subprocess.run([str(java_home / 'bin/java'), '-cp', run_classpath, 'net.blkstone.radio.' + name], check=True)
