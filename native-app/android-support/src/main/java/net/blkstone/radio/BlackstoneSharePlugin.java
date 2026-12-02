package net.blkstone.radio;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

/** Android's image sharing contract. This does not claim WeChat OpenSDK card support. */
@CapacitorPlugin(name = "BlackstoneShare")
public class BlackstoneSharePlugin extends Plugin {
    private byte[] poster(PluginCall call) {
        String png = call.getString("png", "");
        if (png.length() > 4000000) throw new IllegalArgumentException("Poster too large");
        byte[] bytes = Base64.decode(png, Base64.NO_WRAP);
        byte[] signature = {(byte)137, 80, 78, 71, 13, 10, 26, 10};
        if (bytes.length < signature.length) throw new IllegalArgumentException("Invalid PNG");
        for (int i = 0; i < signature.length; i++) if (bytes[i] != signature[i]) throw new IllegalArgumentException("Invalid PNG");
        return bytes;
    }

    @PluginMethod public void copyText(PluginCall call) {
        String text = call.getString("text", "");
        if (!text.startsWith("https://blkstone.net/#radio?channel=") || text.length() > 512) {
            call.reject("Invalid station URL"); return;
        }
        ClipboardManager clipboard = (ClipboardManager)getContext().getSystemService(Context.CLIPBOARD_SERVICE);
        clipboard.setPrimaryClip(ClipData.newPlainText("Blackstone Radio", text));
        call.resolve();
    }

    @PluginMethod public void sharePoster(PluginCall call) {
        try {
            File dir = new File(getContext().getCacheDir(), "station-share");
            if (!dir.isDirectory() && !dir.mkdirs()) throw new IllegalStateException("Cache unavailable");
            File[] oldFiles = dir.listFiles();
            if (oldFiles != null) for (File old : oldFiles) if (System.currentTimeMillis() - old.lastModified() > 86400000L) old.delete();
            File file = File.createTempFile("radio-", ".png", dir);
            try (FileOutputStream stream = new FileOutputStream(file)) { stream.write(poster(call)); }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName()+".fileprovider", file);
            Intent send = new Intent(Intent.ACTION_SEND).setType("image/png");
            send.putExtra(Intent.EXTRA_STREAM, uri);
            send.putExtra(Intent.EXTRA_SUBJECT, call.getString("title", "Blackstone Radio"));
            send.setClipData(ClipData.newRawUri("Blackstone Radio", uri));
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            if (Boolean.TRUE.equals(call.getBoolean("wechat", false))) {
                send.setPackage("com.tencent.mm");
                if (send.resolveActivity(getContext().getPackageManager()) == null) {
                    call.reject("WeChat image sharing unavailable", "WECHAT_UNAVAILABLE"); return;
                }
            }
            getActivity().startActivity(Intent.createChooser(send, "Blackstone Radio"));
            JSObject result = new JSObject(); result.put("opened", true); call.resolve(result);
        } catch (Exception error) { call.reject("Unable to open image sharing", "SHARE_UNAVAILABLE"); }
    }

    @PluginMethod public void savePoster(PluginCall call) {
        Uri pending = null;
        try {
            byte[] png = poster(call);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Images.Media.DISPLAY_NAME, "blackstone-radio-"+System.currentTimeMillis()+".png");
                values.put(MediaStore.Images.Media.MIME_TYPE, "image/png");
                values.put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/Blackstone");
                values.put(MediaStore.Images.Media.IS_PENDING, 1);
                pending = getContext().getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
                if (pending == null) throw new IllegalStateException("No gallery item");
                try (OutputStream stream = getContext().getContentResolver().openOutputStream(pending)) {
                    if (stream == null) throw new IllegalStateException("No output stream");
                    stream.write(png);
                }
                values.clear(); values.put(MediaStore.Images.Media.IS_PENDING, 0);
                getContext().getContentResolver().update(pending, values, null, null);
                JSObject saved = new JSObject(); saved.put("gallery", true); call.resolve(saved); return;
            }
            Intent save = new Intent(Intent.ACTION_CREATE_DOCUMENT).setType("image/png");
            save.addCategory(Intent.CATEGORY_OPENABLE);
            save.putExtra(Intent.EXTRA_TITLE, "blackstone-radio.png");
            startActivityForResult(call, save, "posterSaved");
        } catch (Exception error) {
            if (pending != null) try { getContext().getContentResolver().delete(pending, null, null); } catch (Exception ignored) { /* Preserve the save failure callback. */ }
            call.reject("Unable to save poster", "SAVE_UNAVAILABLE");
        }
    }

    @ActivityCallback private void posterSaved(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.reject("Save cancelled", "CANCELLED"); return;
        }
        try (OutputStream stream = getContext().getContentResolver().openOutputStream(result.getData().getData())) {
            if (stream == null) throw new IllegalStateException("No output stream");
            stream.write(poster(call)); call.resolve();
        } catch (Exception error) { call.reject("Unable to save poster", "SAVE_UNAVAILABLE"); }
    }
}
