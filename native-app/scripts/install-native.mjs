import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';

const root=fileURLToPath(new URL('../',import.meta.url)),r=file=>path.join(root,file);
const require=createRequire(import.meta.url),cliRequire=createRequire(require.resolve('@capacitor/cli/package.json'));
const xcode=cliRequire('xcode');
const appVersion=JSON.parse(await fs.readFile(r('package.json'),'utf8')).version;
// Source-set references keep the Android implementation single and reviewable.
const gradle=r('android/app/build.gradle');let android=await fs.readFile(gradle,'utf8');
const include="apply from: '../../android-support/integration/blackstone-player.gradle'";
if(!android.includes(include))android+='\n'+include+'\n';
android=android.replace(/versionName "[^"]+"/,`versionName "${appVersion}"`);
const release=JSON.parse(await fs.readFile(r('../release.json'),'utf8'));
if(release.androidVersionName!==appVersion||!Number.isSafeInteger(release.androidVersionCode)||release.androidVersionCode<1)throw new Error('Invalid Android release metadata');
android=android.replace(/versionCode \d+/,`versionCode ${release.androidVersionCode}`);
await fs.writeFile(gradle,android);
await fs.copyFile(r('android-support/integration/MainActivity.java.snippet'),r('android/app/src/main/java/net/blkstone/radio/MainActivity.java'));
const appDir=r('ios/App/App'),sources=r('plugins/blackstone-player/ios/Sources/BlackstonePlayerPlugin');
const swiftFiles=(await fs.readdir(sources)).filter(name=>name.endsWith('.swift'));
for(const name of [...swiftFiles,'PrivacyInfo.xcprivacy'])await fs.copyFile(path.join(sources,name),path.join(appDir,name));
await fs.copyFile(r('ios-support/MainViewController.swift'),path.join(appDir,'MainViewController.swift'));
let scene=await fs.readFile(path.join(appDir,'SceneDelegate.swift'),'utf8');
scene=scene.replace('rootViewController = CAPBridgeViewController()','rootViewController = MainViewController()');
await fs.writeFile(path.join(appDir,'SceneDelegate.swift'),scene);
let storyboard=await fs.readFile(path.join(appDir,'Base.lproj/Main.storyboard'),'utf8');
storyboard=storyboard.replace('customClass="CAPBridgeViewController" customModule="Capacitor"','customClass="MainViewController" customModule="App" customModuleProvider="target"');
await fs.writeFile(path.join(appDir,'Base.lproj/Main.storyboard'),storyboard);
const projectPath=r('ios/App/App.xcodeproj/project.pbxproj'),project=xcode.project(projectPath);project.parseSync();
const appGroup=project.pbxGroupByName('App'),groupId=Object.entries(project.hash.project.objects.PBXGroup).find(([id,g])=>!id.endsWith('_comment')&&g===appGroup)?.[0];
if(!groupId)throw new Error('iOS App group not found');
for(const name of [...swiftFiles,'MainViewController.swift'])if(!project.hasFile(name))project.addSourceFile(name,{target:project.getFirstTarget().uuid},groupId);
if(!project.hasFile('PrivacyInfo.xcprivacy'))project.addResourceFile('PrivacyInfo.xcprivacy',{target:project.getFirstTarget().uuid},groupId);
for(const [id,file] of Object.entries(project.pbxFileReferenceSection()))if(!id.endsWith('_comment')&&typeof file==='object'){
  for(const key of Object.keys(file))if(file[key]===undefined||file[key]==='undefined')delete file[key];
  if(String(file.path||'').includes('PrivacyInfo.xcprivacy'))file.lastKnownFileType='text.xml';
}
for(const [id,config] of Object.entries(project.pbxXCBuildConfigurationSection()))if(!id.endsWith('_comment')&&config.buildSettings?.MARKETING_VERSION)config.buildSettings.MARKETING_VERSION=appVersion;
await fs.writeFile(projectPath,project.writeSync());
// Use standard XML/plist parsers rather than fragile text substitutions.
execFileSync('/usr/bin/python3',['-c',String.raw`
import copy,pathlib,plistlib,xml.etree.ElementTree as E
root=pathlib.Path(__import__('sys').argv[1]); a='{http://schemas.android.com/apk/res/android}'
E.register_namespace('android',a[1:-1])
dest=root/'android/app/src/main/AndroidManifest.xml';tree=E.parse(dest);manifest=tree.getroot()
support=E.parse(root/'android-support/src/main/AndroidManifest.xml').getroot()
app=manifest.find('application');app.set(a+'allowBackup','false');app.set(a+'usesCleartextTraffic','false')
for child in support:
 if child.tag=='application':
  for item in child:
   if not any(old.tag==item.tag and old.get(a+'name')==item.get(a+'name') for old in app):app.append(copy.deepcopy(item))
 elif not any(old.tag==child.tag and old.get(a+'name')==child.get(a+'name') for old in manifest):manifest.insert(0,copy.deepcopy(child))
tree.write(dest,encoding='utf-8',xml_declaration=True)
dest=root/'ios/App/App/Info.plist';data=plistlib.loads(dest.read_bytes());data['UIStatusBarHidden']=True;data['UIBackgroundModes']=['audio'];data['CFBundleLocalizations']=['zh-Hans','en'];data['CFBundleDevelopmentRegion']='en';dest.write_bytes(plistlib.dumps(data,sort_keys=False))
`,root],{stdio:'inherit'});
console.log('Installed native background playback, platform registration, permissions and iOS privacy manifest.');
