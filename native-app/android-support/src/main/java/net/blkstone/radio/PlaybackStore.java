package net.blkstone.radio;

import android.content.Context;
import android.content.SharedPreferences;
import com.getcapacitor.JSObject;
import org.json.JSONObject;

/** Single native authority shared by the service, plugin, alarm receiver and future UI instances. */
final class PlaybackStore {
    private final SharedPreferences prefs;

    PlaybackStore(Context context) {
        this(context.getSharedPreferences("blackstone_native_player_v1", Context.MODE_PRIVATE));
    }

    PlaybackStore(SharedPreferences preferences) {
        prefs = preferences;
    }

    String episodeId() { return prefs.getString("episodeId", null); }
    String title() { return prefs.getString("title", ""); }
    String channel() { return prefs.getString("channel", ""); }
    double position(String id) { return id == null ? 0 : prefs.getLong("positionMs." + id, 0) / 1000.0; }
    double duration(String id) { return id == null ? 0 : prefs.getLong("durationMs." + id, 0) / 1000.0; }
    boolean ended() { return prefs.getBoolean("ended", false); }
    float volume() { return prefs.getFloat("volume", 1); }
    long deadline() { return prefs.getLong("sleepDeadline", 0); }

    /** Snapshot for a cold bridge or a lost binding. It never claims a saved item is loaded. */
    JSObject coldState() {
        String id = episodeId();
        JSObject result = new JSObject();
        result.put("episodeId", id == null ? JSONObject.NULL : id);
        result.put("position", position(id));
        result.put("duration", duration(id));
        result.put("paused", true);
        result.put("ended", id != null && ended());
        result.put("buffering", false);
        result.put("loaded", false);
        result.put("title", id == null ? "" : title());
        result.put("channel", id == null ? "" : channel());
        result.put("volume", volume());
        result.put("sleepDeadline", deadline());
        return result;
    }

    void save(String id, String title, String channel, double position, double duration,
              boolean ended, float volume) {
        SharedPreferences.Editor edit = prefs.edit().putString("episodeId", id)
                .putString("title", title).putString("channel", channel)
                .putBoolean("ended", ended).putFloat("volume", volume);
        if (id != null) {
            edit.putLong("positionMs." + id, Math.round(position * 1000))
                    .putLong("durationMs." + id, Math.round(duration * 1000));
        }
        edit.apply();
    }

    void setDeadline(long deadline) { prefs.edit().putLong("sleepDeadline", deadline).apply(); }
}
