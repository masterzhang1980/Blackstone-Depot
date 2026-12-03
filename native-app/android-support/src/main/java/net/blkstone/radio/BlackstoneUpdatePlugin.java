package net.blkstone.radio;

import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "BlackstoneUpdate")
public class BlackstoneUpdatePlugin extends Plugin {
    @PluginMethod public void openDownload(PluginCall call) {
        String url = call.getString("url", "");
        if (!url.matches("https://blkstone\\.net/downloads/blackstone-v[0-9]+\\.[0-9]+-android\\.apk")) { call.reject("Invalid official download URL"); return; }
        try { getActivity().startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); call.resolve(); }
        catch (Exception error) { call.reject("Unable to open the download browser"); }
    }
}
