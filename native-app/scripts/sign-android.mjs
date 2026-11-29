// Private release identity lives outside the repository and is reused for updates.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const privateRoot = path.join(os.homedir(), '.config/blackstone/android-signing');
fs.mkdirSync(privateRoot, {recursive: true, mode: 0o700});
fs.chmodSync(privateRoot, 0o700);
const key = path.join(privateRoot, 'release.p12'), password = path.join(privateRoot, 'password');
const java = path.join(root, '.toolchain/java/jdk-21.0.13.1+2/Contents/Home');
const env = {...process.env, JAVA_HOME: java};
if (fs.existsSync(key) && !fs.existsSync(password)) throw new Error('Signing password file missing; restore the existing identity.');
if (!fs.existsSync(key)) {
  if (fs.existsSync(password)) throw new Error('Signing key missing; restore the existing identity before continuing.');
  fs.writeFileSync(password, randomBytes(48).toString('base64'), {mode: 0o600});
  execFileSync(path.join(java, 'bin/keytool'), ['-genkeypair', '-keystore', key, '-storetype', 'PKCS12',
    '-storepass:file', password, '-alias', 'blackstone-radio', '-keyalg', 'RSA', '-keysize', '3072',
    '-validity', '10000', '-dname', 'CN=Blackstone Radio, O=Blackstone Radio', '-noprompt'], {env, stdio: 'pipe'});
}
fs.chmodSync(key, 0o600); fs.chmodSync(password, 0o600);
const buildTools = path.join(root, '.toolchain/android-sdk/build-tools/36.0.0');
const output = path.join(root, 'output/signed'); fs.mkdirSync(output, {recursive: true});
const aligned = path.join(output, 'blackstone-aligned.apk');
const signed = path.join(output, 'blackstone-release.apk');
execFileSync(path.join(buildTools, 'zipalign'), ['-f', '-P', '16', '4', path.join(root, 'android/app/build/outputs/apk/release/app-release-unsigned.apk'), aligned], {env, stdio: 'pipe'});
execFileSync(path.join(buildTools, 'apksigner'), ['sign', '--ks', key, '--ks-pass', 'file:' + password, '--ks-key-alias', 'blackstone-radio', '--out', signed, aligned], {env, stdio: 'pipe'});
execFileSync(path.join(buildTools, 'apksigner'), ['verify', '--verbose', signed], {env, stdio: 'pipe'});
execFileSync(path.join(buildTools, 'zipalign'), ['-c', '-P', '16', '4', signed], {env, stdio: 'pipe'});
console.log('Release APK signed and verified. Private signing identity retained outside the repository.');
