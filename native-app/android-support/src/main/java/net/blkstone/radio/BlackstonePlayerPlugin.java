package net.blkstone.radio;

import android.annotation.SuppressLint;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import com.getcapacitor.JSObject;
import com.getcapacitor.CapConfig;
import com.getcapacitor.Logger;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayDeque;
import java.util.Deque;
import org.json.JSONObject;

@SuppressLint("UnsafeOptInUsageError")
@CapacitorPlugin(name = "BlackstonePlayer")
public final class BlackstonePlayerPlugin extends Plugin {
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Deque<PendingCall> pending = new ArrayDeque<>();
    private Context application;
    private BlackstonePlaybackService service;
    private boolean bound;
    private boolean destroyed;
    private final BlackstonePlaybackService.StateListener stateListener =
            state -> notifyListeners("playbackState", state);

    @Override public void load() {
        application = getContext().getApplicationContext();
        // Capacitor logs complete plugin methodData BEFORE invoking load(PluginCall).
        // Disable its shared logger at plugin registration, before any token-bearing JS call.
        // This changes Logger's config only; it does not replace the Bridge's networking config.
        Logger.init(new CapConfig.Builder(application).setLoggingEnabled(false).create());
        // Lazy binding in the first API call avoids starting audio infrastructure for unrelated UI.
    }

    @PluginMethod public void load(PluginCall call) {
        try {
            PlaybackRequest request = new PlaybackRequest(string(call, "url", true),
                    string(call, "episodeId", true), string(call, "title", false),
                    string(call, "channel", false), optionalNumber(call, "position"),
                    number(call, "volume", 1d), string(call, "authorization", false));
            run(call, target -> target.loadEpisode(request));
        } catch (IllegalArgumentException exception) { call.reject(exception.getMessage(), "INVALID_ARGUMENT"); }
    }

    @PluginMethod public void play(PluginCall call) { run(call, BlackstonePlaybackService::playAudio); }
    @PluginMethod public void pause(PluginCall call) { run(call, BlackstonePlaybackService::pauseAudio); }
    @PluginMethod public void stop(PluginCall call) { run(call, BlackstonePlaybackService::stopAudio); }
    @PluginMethod public void getState(PluginCall call) {
        main.post(() -> {
            if (destroyed) { call.reject("Player bridge was destroyed", "BRIDGE_DESTROYED"); return; }
            // Do not create ExoPlayer just to read a cold bookmark. Pending load/commands still
            // stay in FIFO order; a live service is bound so subsequent native events are observed.
            if (service == null && !bound && pending.isEmpty()
                    && BlackstonePlaybackService.runningInstance() == null) {
                PlaybackStore store = new PlaybackStore(application);
                long deadline = store.deadline();
                if (deadline != 0 && deadline <= System.currentTimeMillis()) {
                    store.setDeadline(0);
                    SleepTimerReceiver.schedule(application, 0);
                }
                call.resolve(store.coldState());
            } else {
                enqueue(call, target -> { });
            }
        });
    }

    @PluginMethod public void seek(PluginCall call) {
        try {
            double position = PlaybackRequest.requirePosition(requiredNumber(call, "position"));
            run(call, target -> target.seekAudio(position));
        } catch (IllegalArgumentException exception) { call.reject(exception.getMessage(), "INVALID_ARGUMENT"); }
    }

    @PluginMethod public void setVolume(PluginCall call) {
        try {
            double volume = PlaybackRequest.requireVolume(requiredNumber(call, "volume"));
            run(call, target -> target.changeVolume(volume));
        } catch (IllegalArgumentException exception) { call.reject(exception.getMessage(), "INVALID_ARGUMENT"); }
    }

    @PluginMethod public void setSleepTimer(PluginCall call) {
        try {
            long deadline = PlaybackRequest.requireDeadline(requiredNumber(call, "deadline"));
            run(call, target -> target.setSleepTimer(deadline));
        } catch (IllegalArgumentException exception) { call.reject(exception.getMessage(), "INVALID_ARGUMENT"); }
    }

    private interface Operation { void apply(BlackstonePlaybackService target); }
    private static final class PendingCall {
        final PluginCall call;
        final Operation operation;
        PendingCall(PluginCall call, Operation operation) { this.call = call; this.operation = operation; }
    }

    private void run(PluginCall call, Operation operation) {
        main.post(() -> enqueue(call, operation));
    }

    private void enqueue(PluginCall call, Operation operation) {
        if (destroyed) { call.reject("Player bridge was destroyed", "BRIDGE_DESTROYED"); return; }
        PendingCall item = new PendingCall(call, operation);
        if (service != null) { execute(item); return; }
        if (pending.size() >= 64) { call.reject("Player is not yet connected", "PLAYER_BUSY"); return; }
        pending.addLast(item);
        if (!bound) bind();
    }

    private void execute(PendingCall item) {
        try {
            item.operation.apply(service);
            item.call.resolve(service.currentState());
        } catch (IllegalArgumentException exception) {
            item.call.reject(exception.getMessage(), "INVALID_ARGUMENT");
        } catch (IllegalStateException exception) {
            // Do not attach Java causes: upstream exceptions can include HTTP request information.
            item.call.reject("Player unavailable; load the episode before playback", "PLAYER_NOT_READY");
        } catch (RuntimeException exception) {
            item.call.reject("Native player operation failed", "PLAYER_ERROR");
        }
    }

    private void bind() {
        try {
            bound = application.bindService(new Intent(application, BlackstonePlaybackService.class)
                    .setAction(BlackstonePlaybackService.BIND_ACTION), connection, Context.BIND_AUTO_CREATE);
            if (!bound) rejectPending("Could not bind native player");
            else main.postDelayed(bindTimeout, 10000);
        } catch (RuntimeException exception) { rejectPending("Could not bind native player"); }
    }

    private final Runnable bindTimeout = () -> {
        if (service == null && bound) {
            unbind();
            rejectPending("Timed out connecting native player");
        }
    };

    private final ServiceConnection connection = new ServiceConnection() {
        @Override public void onServiceConnected(ComponentName name, IBinder binder) {
            main.removeCallbacks(bindTimeout);
            if (destroyed) { unbind(); return; }
            if (!(binder instanceof BlackstonePlaybackService.LocalBinder)) {
                unbind(); rejectPending("Unexpected native player binding"); return;
            }
            service = ((BlackstonePlaybackService.LocalBinder) binder).getService();
            service.addStateListener(stateListener);
            while (!pending.isEmpty() && service != null) execute(pending.removeFirst());
        }
        @Override public void onServiceDisconnected(ComponentName name) { lostConnection(); }
        @Override public void onBindingDied(ComponentName name) { lostConnection(); }
        @Override public void onNullBinding(ComponentName name) { lostConnection(); }
    };

    private void lostConnection() {
        if (service != null) service.removeStateListener(stateListener);
        service = null;
        unbind();
        rejectPending("Native player disconnected; retry the request");
        JSObject state = new PlaybackStore(application).coldState();
        state.put("error", "player_disconnected");
        notifyListeners("playbackState", state);
    }

    private void unbind() {
        if (bound) {
            try { application.unbindService(connection); } catch (IllegalArgumentException ignored) { }
            bound = false;
        }
    }

    private void rejectPending(String message) {
        main.removeCallbacks(bindTimeout);
        while (!pending.isEmpty()) pending.removeFirst().call.reject(message, "PLAYER_UNAVAILABLE");
    }

    @Override protected void handleOnDestroy() {
        main.post(() -> {
            destroyed = true;
            main.removeCallbacks(bindTimeout);
            if (service != null) service.removeStateListener(stateListener);
            service = null;
            unbind(); // A playing MediaSessionService owns its foreground lifecycle independently.
            rejectPending("Player bridge was destroyed");
        });
    }

    private static String string(PluginCall call, String key, boolean required) {
        Object value = call.getData().opt(key);
        if (value == null || value == JSONObject.NULL) {
            if (required) throw new IllegalArgumentException(key + " is required");
            return null;
        }
        if (!(value instanceof String)) throw new IllegalArgumentException(key + " must be a string");
        return (String) value;
    }

    private static Double optionalNumber(PluginCall call, String key) {
        Object value = call.getData().opt(key);
        if (value == null) return null;
        if (!(value instanceof Number)) throw new IllegalArgumentException(key + " must be a number");
        return ((Number) value).doubleValue();
    }

    private static double number(PluginCall call, String key, double fallback) {
        Double value = optionalNumber(call, key);
        return value == null ? fallback : value;
    }

    private static double requiredNumber(PluginCall call, String key) {
        Double value = optionalNumber(call, key);
        if (value == null) throw new IllegalArgumentException(key + " is required");
        return value;
    }
}
