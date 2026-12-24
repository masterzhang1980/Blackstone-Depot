// Only a successfully verified APK can enable the official download button.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const repo = path.resolve(root, '..');
const version = fs.readFileSync(path.join(repo, 'VERSION'), 'utf8').trim();
if (!/^v\d+\.\d+$/.test(version)) throw new Error('Invalid version');
const apk = path.join(root, 'output/signed/blackstone-release.apk');
const tools = path.join(root, '.toolchain/android-sdk/build-tools/36.0.0');
const env = {...process.env, JAVA_HOME: path.join(root, '.toolchain/java/jdk-21.0.13.1+2/Contents/Home')};
const signature = execFileSync(path.join(tools, 'apksigner'), ['verify', '--verbose', '--print-certs', apk], {env, encoding: 'utf8'});
const metadata = execFileSync(path.join(tools, 'aapt2'), ['dump', 'badging', apk], {env, encoding: 'utf8'});
if (!metadata.includes("package: name='net.blkstone.radio'") || !/(?:minSdkVersion|sdkVersion):'24'/i.test(metadata)) throw new Error('Unexpected package identity/minimum SDK');
if (metadata.includes('application-debuggable')) throw new Error('Public APK must not be debuggable');
const packageMetadata = /package: name='net\.blkstone\.radio' versionCode='(\d+)' versionName='([^']+)'/.exec(metadata);
if (!packageMetadata || !/^\d+\.\d+\.\d+$/.test(packageMetadata[2])) throw new Error('Invalid APK version metadata');
const versionCode = Number(packageMetadata[1]), versionName = packageMetadata[2];
const releaseConfig = JSON.parse(fs.readFileSync(path.join(repo, 'release.json'), 'utf8'));
if (versionCode !== releaseConfig.androidVersionCode || versionName !== releaseConfig.androidVersionName) throw new Error('APK version does not match pinned release configuration');
const notes = JSON.parse(fs.readFileSync(path.join(repo, 'release-notes.json'), 'utf8'));
if (notes.version !== version || !/^\d{4}-\d{2}-\d{2}$/.test(notes.publishedAt) || !['zh', 'en'].every(lang => Array.isArray(notes.notes?.[lang]) && notes.notes[lang].every(item => typeof item === 'string' && item.trim()))) throw new Error('Invalid release notes');
const bytes = fs.readFileSync(apk);
const output = path.join(root, 'output/distribution');
fs.mkdirSync(output, {recursive: true});
const filename = `blackstone-${version}-android.apk`;
fs.copyFileSync(apk, path.join(output, filename));
const manifest = {schemaVersion: 1, version, publishedAt: notes.publishedAt, notes: notes.notes, announce: notes.announce === true,
  android: {available: true, versionCode, versionName, minimumOS: '7.0', url: '/downloads/' + filename,
    bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), buildType: 'release'},
  ios: {available: false, minimumOS: '17.0'},
};
const minBuild=releaseConfig.androidUiMinBuild;
if(!Number.isSafeInteger(minBuild)||minBuild<26||minBuild>versionCode||!signature.includes('Signer #1 certificate SHA-256 digest: 55df92f639fa85b8a35bea6925cad0fed01c3513ba3cf5a9d93a486a3ec8f641'))throw new Error('Invalid update compatibility or signer');
manifest.android.uiMinBuild=minBuild;
manifest.android.updateSignature=execFileSync(path.join(env.JAVA_HOME,'bin/java'),[path.join(root,'scripts/SignUpdate.java'),version,String(versionCode),String(minBuild),String(bytes.length),manifest.android.sha256],{encoding:'utf8'}).trim();
fs.writeFileSync(path.join(output, 'app-release.json'), JSON.stringify(manifest, null, 2) + '\n');
fs.writeFileSync(path.join(output, 'android-verification.txt'), signature + '\n' + metadata);
const commit = execFileSync('git', ['rev-parse', 'HEAD'], {cwd: repo, encoding: 'utf8'}).trim();
fs.writeFileSync(path.join(output, 'build-evidence.json'), JSON.stringify({version, commit,
  builtAt: new Date().toISOString(), android: {signatureVerified: true, ...manifest.android},
  ios: {built: false, signed: false}, realDeviceAccepted: false}, null, 2) + '\n');
console.log(`Verified and packaged ${filename} (${bytes.length} bytes). iOS remains unavailable.`);
