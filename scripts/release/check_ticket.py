from pathlib import Path as P
import tempfile, subprocess as sp, json
app=P('native-app'); dist=app/'output/distribution'; java=app/'.toolchain/java/jdk-21.0.13.1+2/Contents/Home/bin'
manifest=json.loads((dist/'app-release.json').read_bytes()); row=manifest['android'];apk=dist/P(row['url']).name
with tempfile.TemporaryDirectory() as temp:
    out=P(temp)/'ui'
    sp.run([java/'javac','-d',temp,'scripts/release/CheckTicket.java',app/'android-support/src/main/java/net/blkstone/radio/UpdateTicket.java'],check=True)
    cert=sp.check_output([java/'keytool','-exportcert','-keystore',P.home()/'.config/blackstone/android-signing/release.p12','-alias','blackstone-radio','-storepass:file',P.home()/'.config/blackstone/android-signing/password'])
    sp.run([java/'java','-cp',temp,'net.blkstone.radio.CheckTicket',manifest['version'],*[str(row[k]) for k in ['versionCode','uiMinBuild','bytes','sha256','updateSignature']],apk,out],input=cert,check=True)
    for f in (app/'www').rglob('*'):
        if f.is_file() and f.read_bytes()!=(out/f.relative_to(app/'www')).read_bytes():raise ValueError(f)
