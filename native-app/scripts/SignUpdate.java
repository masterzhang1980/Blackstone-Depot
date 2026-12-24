import java.nio.file.*;
import java.security.*;
import java.util.*;
import java.nio.charset.StandardCharsets;

// Sign a domain-separated, fixed-format update ticket with the existing release identity.
class SignUpdate {
    public static void main(String[] args) throws Exception {
        Path home=Path.of(System.getProperty("user.home"),".config/blackstone/android-signing");
        char[] password=Files.readString(home.resolve("password")).strip().toCharArray();
        KeyStore store=KeyStore.getInstance("PKCS12");
        try(var in=Files.newInputStream(home.resolve("release.p12"))){store.load(in,password);}
        String alias="blackstone-radio";
        var cert=store.getCertificate(alias);
        if(!HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(cert.getEncoded())).equals("55df92f639fa85b8a35bea6925cad0fed01c3513ba3cf5a9d93a486a3ec8f641")) throw new SecurityException("Unexpected release signer");
        if(args.length!=5 || !args[0].matches("v[0-9]+\\.[0-9]+") || !args[4].matches("[a-f0-9]{64}"))throw new IllegalArgumentException();
        for(int i=1;i<=3;i++)if(!args[i].matches("[1-9][0-9]{0,8}"))throw new IllegalArgumentException();
        byte[] ticket=("net.blkstone.radio:update:1:"+String.join(":",args)).getBytes(StandardCharsets.US_ASCII);
        Signature sig=Signature.getInstance("SHA256withRSA");
        sig.initSign((PrivateKey)store.getKey(alias,password));Arrays.fill(password,'\0');sig.update(ticket);
        byte[] signature=sig.sign();sig.initVerify(cert);sig.update(ticket);
        if(!sig.verify(signature))throw new SignatureException();
        System.out.print(Base64.getEncoder().encodeToString(signature));
    }
}
