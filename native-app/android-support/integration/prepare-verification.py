"""Copy/integrate the parent's existing scaffold for verification; never scaffolds a new app."""
from pathlib import Path
import shutil
import sys
import xml.etree.ElementTree as ET

support, parent, snapshot, sdk = map(lambda value: Path(value).resolve(), sys.argv[1:])
android = snapshot / 'android'
shutil.copytree(parent / 'android', android,
                ignore=shutil.ignore_patterns('build', '.gradle', 'local.properties', '.DS_Store'))
(snapshot / 'node_modules').symlink_to(parent / 'node_modules', target_is_directory=True)

java = android / 'app/src/main/java/net/blkstone/radio'
java.mkdir(parents=True, exist_ok=True)
for source in (support / 'src/main/java/net/blkstone/radio').glob('*.java'):
    shutil.copy2(source, java / source.name)
# Merge the resource entry instead of replacing the parent's app strings.
res = android / 'app/src/main/res'
(res / 'drawable').mkdir(parents=True, exist_ok=True)
shutil.copy2(support / 'src/main/res/drawable/ic_blackstone_audio.xml', res / 'drawable')
strings_path = res / 'values/strings.xml'
strings = ET.parse(strings_path)
if not any(child.attrib.get('name') == 'blackstone_playback_channel' for child in strings.getroot()):
    for child in ET.parse(support / 'src/main/res/values/strings.xml').getroot():
        strings.getroot().append(child)
strings.write(strings_path, encoding='utf-8', xml_declaration=True)

NS = 'http://schemas.android.com/apk/res/android'
ET.register_namespace('android', NS)
manifest_path = android / 'app/src/main/AndroidManifest.xml'
manifest = ET.parse(manifest_path)
root = manifest.getroot()
app = root.find('application')
for child in ET.parse(support / 'src/main/AndroidManifest.xml').getroot():
    if child.tag == 'application':
        for component in child:
            name = component.get('{' + NS + '}name')
            for old in list(app):
                if old.tag == component.tag and old.get('{' + NS + '}name') == name:
                    app.remove(old)
            app.append(component)
    elif child.tag == 'uses-permission':
        if not any(old.get('{' + NS + '}name') == child.get('{' + NS + '}name')
                   for old in root.findall('uses-permission')):
            root.append(child)
manifest.write(manifest_path, encoding='utf-8', xml_declaration=True)

activity = java / 'MainActivity.java'
text = activity.read_text()
if 'registerPlugin(BlackstonePlayerPlugin.class)' not in text:
    if 'super.onCreate(savedInstanceState);' in text:
        text = text.replace('super.onCreate(savedInstanceState);',
                            'registerPlugin(BlackstonePlayerPlugin.class);\n        super.onCreate(savedInstanceState);')
    elif 'extends BridgeActivity {' in text:
        text = text.replace('extends BridgeActivity {', '''extends BridgeActivity {
    @Override public void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugin(BlackstonePlayerPlugin.class);
        super.onCreate(savedInstanceState);
    }
''')
    else:
        raise SystemExit('Cannot integrate unknown MainActivity into verification copy')
activity.write_text(text)

build = android / 'app/build.gradle'
text = build.read_text()
# Copy mode is used for the verification snapshot.
text = '\n'.join(line for line in text.splitlines()
                 if not ('apply from:' in line and 'android-support/integration/blackstone-player' in line))
text += "\ndependencies {\n    implementation 'androidx.media3:media3-exoplayer:1.11.1'\n    implementation 'androidx.media3:media3-session:1.11.1'\n}\n"
build.write_text(text)
(android / 'local.properties').write_text('sdk.dir=' + str(sdk).replace('\\', '\\\\') + '\n')
# Plugin subprojects are read through node_modules, but ALL their outputs are redirected here.
(snapshot / 'isolated-build.gradle').write_text('''gradle.beforeProject { p ->
    def key = p.path.replace(':', '_')
    p.layout.buildDirectory.set(new File(gradle.startParameter.currentDir.parentFile, 'build-projects/' + key))
}
''')
print('Prepared verification copy:', snapshot)
