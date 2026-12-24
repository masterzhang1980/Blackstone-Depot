package net.blkstone.radio;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.zip.*;

/** No URL, path or executable supplied by a feed can be used before verification. */
final class UpdateTicket {
    final String version, digest;
    final int build, minimum, size;
    UpdateTicket(String version, int build, int minimum, int size, String digest, byte[] signature, PublicKey key) throws Exception {
        if (!version.matches("v[0-9]{1,6}\\.[0-9]{1,6}") || minimum < 26 || minimum > build || size <= 0 || size > 64*1024*1024 || !digest.matches("[0-9a-f]{64}")) throw new SecurityException();
        Signature verifier = Signature.getInstance("SHA256withRSA");
        verifier.initVerify(key);
        String ticket="net.blkstone.radio:update:1:"+version+":"+build+":"+minimum+":"+size+":"+digest;
        verifier.update(ticket.getBytes(StandardCharsets.US_ASCII));
        if (!verifier.verify(signature)) throw new SignatureException();
        this.version=version; this.digest=digest; this.build=build; this.minimum=minimum; this.size=size;
    }
    boolean verify(File file) throws Exception {
        if (!file.isFile() || file.length()!=size) return false;
        MessageDigest hash=MessageDigest.getInstance("SHA-256");
        try(InputStream in=new BufferedInputStream(new FileInputStream(file))) {
            byte[] b=new byte[32768]; for(int n;(n=in.read(b))!=-1;) hash.update(b,0,n);
        }
        StringBuilder hex=new StringBuilder();
        for(byte b:hash.digest()) hex.append(Character.forDigit((b&255)>>>4,16)).append(Character.forDigit(b&15,16));
        return digest.contentEquals(hex);
    }
    // The APK is only a signed transport. Never load dex, libraries or native plugins from it.
    void extract(File file, File dest) throws Exception {
        if (!verify(file) || !dest.mkdir()) throw new IOException("Invalid interface package");
        final String prefix="assets/public/";
        byte[] buf=new byte[32768]; int count=0,total=0;
        try(ZipFile z=new ZipFile(file)) {
            var entries=z.entries();
            while(entries.hasMoreElements()) {
                ZipEntry entry=entries.nextElement(); String name=entry.getName();
                if (!name.startsWith(prefix) || entry.isDirectory()) continue;
                String path=name.substring(prefix.length());
                File target=new File(dest,path);
                if (++count>1024 || !path.matches("(?:[A-Za-z0-9_-]+/)*[A-Za-z0-9_.-]+\\.(?:html|js|css|png|jpe?g|webp|svg|ico|avif|txt)") || !target.getCanonicalPath().startsWith(dest.getCanonicalPath()+File.separator)) throw new IOException("Invalid UI asset");
                target.getParentFile().mkdirs(); if(!target.createNewFile()) throw new IOException("Duplicate UI asset");
                try(InputStream in=z.getInputStream(entry); OutputStream out=new FileOutputStream(target)) {
                    for(int n;(n=in.read(buf))!=-1;) {
                        if ((total+=n)>96*1024*1024) throw new IOException("Oversized UI");
                        out.write(buf,0,n);
                    }
                }
            }
        }
        for(String path:new String[]{"index.html","app.js","styles.css","native-runtime.js","app-updates.js"}) if(new File(dest,path).length()==0) throw new IOException("Incomplete UI");
    }
}
