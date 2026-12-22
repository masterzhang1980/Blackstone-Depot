package net.blkstone.radio;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.FileNotFoundException;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

@CapacitorPlugin(name = "BlackstoneSession")
public class BlackstoneSessionPlugin extends Plugin {
    private static final String ALIAS = "net.blkstone.radio.listener.v1";
    private AtomicFile file() {
        return new AtomicFile(new File(getContext().getNoBackupFilesDir(), "listener.v1"));
    }
    private SecretKey key(boolean create) throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        SecretKey current = (SecretKey)store.getKey(ALIAS, null);
        if (current != null || !create) return current;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256).build());
        return generator.generateKey();
    }
    @PluginMethod public synchronized void read(PluginCall call) {
        try {
            byte[] bytes = file().readFully();
            if (bytes.length != 92) { call.resolve(); return; }
            SecretKey secret = key(false);
            if (secret == null) { call.resolve(); return; }
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, secret, new GCMParameterSpec(128, bytes, 0, 12));
            String value = new String(cipher.doFinal(bytes, 12, bytes.length - 12), StandardCharsets.US_ASCII);
            JSObject result = new JSObject();
            result.put("token", value);
            call.resolve(result);
        } catch (FileNotFoundException absent) { call.resolve(); }
        catch (Exception unavailable) { call.reject("SESSION_STORAGE_UNAVAILABLE"); }
    }
    @PluginMethod public synchronized void save(PluginCall call) {
        String value = call.getString("token");
        if (value == null || !value.matches("[a-f0-9]{64}")) { call.reject("INVALID_SESSION"); return; }
        AtomicFile target = file();
        FileOutputStream out = null;
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key(true));
            byte[] encrypted = cipher.doFinal(value.getBytes(StandardCharsets.US_ASCII));
            if (cipher.getIV().length != 12) { call.reject("SESSION_STORAGE_UNAVAILABLE"); return; }
            out = target.startWrite();
            out.write(cipher.getIV());
            out.write(encrypted);
            target.finishWrite(out);
            call.resolve();
        } catch (Exception unavailable) {
            if (out != null) target.failWrite(out);
            call.reject("SESSION_STORAGE_UNAVAILABLE");
        }
    }
    @PluginMethod public synchronized void clear(PluginCall call) {
        file().delete();
        call.resolve();
    }
}
