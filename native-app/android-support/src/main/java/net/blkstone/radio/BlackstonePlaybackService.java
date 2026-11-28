package net.blkstone.radio;

import android.annotation.SuppressLint;
import android.app.PendingIntent;
import android.content.Intent;
import android.os.Binder;
import android.os.IBinder;
import android.os.Handler;
import android.os.Looper;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.ProgressiveMediaSource;
import androidx.media3.session.DefaultMediaNotificationProvider;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;
import androidx.media3.session.SessionCommands;
import com.getcapacitor.JSObject;
import org.json.JSONObject;
import java.util.LinkedHashSet;
import java.util.Set;

/** All methods and player access run on Android's main looper, including Capacitor requests. */
@SuppressLint("UnsafeOptInUsageError")
public final class BlackstonePlaybackService extends MediaSessionService {
    static final String BIND_ACTION = "net.blkstone.radio.BIND_PLAYER";
    private static BlackstonePlaybackService instance;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Set<StateListener> listeners = new LinkedHashSet<>();
    private final IBinder localBinder = new LocalBinder();
    private ExoPlayer player;
    private MediaSession session;
    private PlaybackStore store;
    private String episodeId;
    private String title = "";
    private String channel = "";
    private String serviceError;
    private double savedPosition;
    private double savedDuration;
    private boolean savedEnded;
    private boolean loaded;
    private boolean mutating;
    private boolean destroying;
    private long lastSave;

    interface StateListener { void onState(JSObject state); }
    final class LocalBinder extends Binder {
        BlackstonePlaybackService getService() { return BlackstonePlaybackService.this; }
    }
    static BlackstonePlaybackService runningInstance() { return instance; }

    @Override public void onCreate() {
        super.onCreate();
        instance = this;
        store = new PlaybackStore(this);
        episodeId = store.episodeId();
        title = store.title();
        channel = store.channel();
        savedPosition = store.position(episodeId);
        savedDuration = store.duration(episodeId);
        savedEnded = store.ended();
        player = new ExoPlayer.Builder(this).setAudioAttributes(
                new AudioAttributes.Builder().setUsage(C.USAGE_MEDIA)
                        .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(), true)
                .setHandleAudioBecomingNoisy(true).setWakeMode(C.WAKE_MODE_NETWORK).build();
        player.setVolume(store.volume());
        player.addListener(new Player.Listener() {
            @Override public void onEvents(Player ignored, Player.Events events) {
                if (!mutating && !destroying) {
                    // Expired timers also gate playback initiated by Bluetooth/lock-screen controls.
                    checkSleepTimer();
                    persist();
                    emit();
                }
            }
        });
        DefaultMediaNotificationProvider notification =
                new DefaultMediaNotificationProvider.Builder(this)
                        .setNotificationId(7318).setChannelId("blackstone_playback")
                        .setChannelName(R.string.blackstone_playback_channel).build();
        notification.setSmallIcon(R.drawable.ic_blackstone_audio);
        setMediaNotificationProvider(notification);
        setListener(new MediaSessionService.Listener() {
            @Override public void onForegroundServiceStartNotAllowedException() {
                serviceError = "foreground_start_not_allowed";
                player.pause();
                persist();
                emit();
            }
        });
        MediaSession.Builder builder = new MediaSession.Builder(this, player)
                .setCallback(new MediaSession.Callback() {
                    @Override public MediaSession.ConnectionResult onConnect(
                            MediaSession mediaSession, MediaSession.ControllerInfo controller) {
                        if (!getPackageName().equals(controller.getPackageName()) && !controller.isTrusted()) {
                            return MediaSession.ConnectionResult.reject();
                        }
                        // System controllers can transport/seek but can never supply media URIs.
                        Player.Commands commands = new Player.Commands.Builder()
                                .add(Player.COMMAND_PLAY_PAUSE).add(Player.COMMAND_PREPARE)
                                .add(Player.COMMAND_STOP).add(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM)
                                .add(Player.COMMAND_SEEK_BACK).add(Player.COMMAND_SEEK_FORWARD)
                                .add(Player.COMMAND_GET_CURRENT_MEDIA_ITEM).add(Player.COMMAND_GET_TIMELINE)
                                .add(Player.COMMAND_GET_METADATA).add(Player.COMMAND_GET_VOLUME)
                                .build();
                        return MediaSession.ConnectionResult.accept(SessionCommands.EMPTY, commands);
                    }
                });
        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (launch != null) {
            builder.setSessionActivity(PendingIntent.getActivity(this, 7318, launch,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        }
        session = builder.build();
        addSession(session);
        checkSleepTimer();
        SleepTimerReceiver.schedule(this, store.deadline());
        main.post(ticker);
    }

    @Override public IBinder onBind(Intent intent) {
        IBinder mediaBinder = super.onBind(intent);
        return intent != null && BIND_ACTION.equals(intent.getAction()) ? localBinder : mediaBinder;
    }

    @Override public MediaSession onGetSession(MediaSession.ControllerInfo controller) { return session; }

    // Media3 starts/stops its own foreground lifecycle and notification when playback changes.
    // START_NOT_STICKY avoids attempting tokenless resumption after the OS kills this process.
    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        super.onStartCommand(intent, flags, startId);
        return START_NOT_STICKY;
    }

    void addStateListener(StateListener listener) { listeners.add(listener); listener.onState(state()); }
    void removeStateListener(StateListener listener) { listeners.remove(listener); }

    void loadEpisode(PlaybackRequest request) {
        persist(); // Keep the previous episode's bookmark before replacing its state.
        mutating = true;
        try {
            player.pause();
            player.stop();
            player.clearMediaItems();
            loaded = false;
            episodeId = request.episodeId;
            title = request.title;
            channel = request.channel;
            serviceError = null;
            savedPosition = request.position != null ? request.position : store.position(episodeId);
            savedDuration = 0; // Never show the previous episode's duration during prepare.
            savedEnded = false;
            player.setVolume(request.volume);
            MediaItem item = new MediaItem.Builder().setMediaId(episodeId).setUri(request.url)
                    .setMediaMetadata(new MediaMetadata.Builder().setTitle(title).setArtist(channel)
                            .setAlbumTitle("黑石电台").setIsPlayable(true).build()).build();
            ProgressiveMediaSource source = new ProgressiveMediaSource.Factory(
                    () -> new RestrictedAudioDataSource(request)).createMediaSource(item);
            player.setMediaSource(source, toMillis(savedPosition));
            loaded = true;
            player.prepare();
            player.setPlayWhenReady(false); // Loading must never autoplay, including a same-ID reload.
        } finally {
            mutating = false;
        }
        checkSleepTimer();
        persist();
        emit();
    }

    void playAudio() {
        requireLoaded();
        if (checkSleepTimer()) { emit(); return; }
        serviceError = null;
        if (player.getPlaybackState() == Player.STATE_ENDED) player.seekTo(0);
        if (player.getPlaybackState() == Player.STATE_IDLE || player.getPlayerError() != null) player.prepare();
        player.play();
        persist();
        emit();
    }

    void pauseAudio() { player.pause(); persist(); emit(); }

    void seekAudio(double position) {
        requireLoaded();
        long target = toMillis(PlaybackRequest.requirePosition(position));
        long duration = player.getDuration();
        if (duration != C.TIME_UNSET && duration >= 0) target = Math.min(target, duration);
        if (player.getPlaybackState() == Player.STATE_ENDED) player.pause();
        player.seekTo(target);
        persist();
        emit();
    }

    void changeVolume(double volume) { player.setVolume(PlaybackRequest.requireVolume(volume)); persist(); emit(); }

    void stopAudio() {
        persist();
        mutating = true;
        try {
            player.pause();
            player.stop();
            player.clearMediaItems();
            loaded = false;
            episodeId = null;
            title = "";
            channel = "";
            savedPosition = 0;
            savedDuration = 0;
            savedEnded = false;
            serviceError = null;
            store.setDeadline(0);
            SleepTimerReceiver.schedule(this, 0);
        } finally { mutating = false; }
        pauseAllPlayersAndStopSelf();
        persist();
        emit();
    }

    void setSleepTimer(long deadline) {
        store.setDeadline(deadline);
        SleepTimerReceiver.schedule(this, deadline);
        checkSleepTimer();
        emit();
    }

    void expireSleepTimer() {
        store.setDeadline(0);
        SleepTimerReceiver.schedule(this, 0);
        player.pause(); // Releases focus; keeps current position and metadata for explicit resumption.
        persist();
        emit();
    }

    private boolean checkSleepTimer() {
        long deadline = store.deadline();
        if (deadline != 0 && System.currentTimeMillis() >= deadline) {
            expireSleepTimer();
            return true;
        }
        return false;
    }

    JSObject currentState() {
        checkSleepTimer();
        return state();
    }

    private JSObject state() {
        if (loaded) {
            savedPosition = Math.max(0, player.getCurrentPosition()) / 1000.0;
            long duration = player.getDuration();
            savedDuration = duration == C.TIME_UNSET || duration < 0 ? 0 : duration / 1000.0;
            savedEnded = player.getPlaybackState() == Player.STATE_ENDED;
        }
        String error = serviceError;
        if (loaded && player.getPlayerError() != null) error = safeError(player.getPlayerError());
        boolean paused = !loaded || !player.getPlayWhenReady() || savedEnded || error != null
                || player.getPlaybackState() == Player.STATE_IDLE
                || player.getPlaybackSuppressionReason() != Player.PLAYBACK_SUPPRESSION_REASON_NONE;
        JSObject result = new JSObject();
        result.put("episodeId", episodeId == null ? JSONObject.NULL : episodeId);
        result.put("position", savedPosition);
        result.put("duration", savedDuration);
        result.put("paused", paused);
        result.put("ended", savedEnded);
        result.put("buffering", loaded && player.getPlaybackState() == Player.STATE_BUFFERING);
        if (error != null) result.put("error", error);
        result.put("loaded", loaded);
        result.put("title", title);
        result.put("channel", channel);
        result.put("volume", player.getVolume());
        result.put("sleepDeadline", store.deadline());
        return result;
    }

    private void persist() {
        state();
        store.save(episodeId, title, channel, savedPosition, savedDuration, savedEnded, player.getVolume());
        lastSave = android.os.SystemClock.elapsedRealtime();
    }

    private void emit() {
        if (destroying) return;
        for (StateListener listener : new LinkedHashSet<>(listeners)) listener.onState(state());
    }

    private final Runnable ticker = new Runnable() {
        @Override public void run() {
            if (destroying) return;
            checkSleepTimer();
            if (android.os.SystemClock.elapsedRealtime() - lastSave >= 5000) persist();
            if (!listeners.isEmpty()) emit();
            main.postDelayed(this, 1000);
        }
    };

    private void requireLoaded() {
        if (!loaded) throw new IllegalStateException("Load an episode with fresh authorization before playback");
    }

    private static long toMillis(double seconds) { return (long) (PlaybackRequest.requirePosition(seconds) * 1000); }

    private static String safeError(PlaybackException error) {
        Throwable cause = error;
        for (int i = 0; cause != null && i < 12; i++, cause = cause.getCause()) {
            String message = cause.getMessage();
            if (message != null && message.matches("audio_[a-z0-9_]+")) return message;
        }
        return error.getErrorCodeName();
    }

    @Override public void onTaskRemoved(Intent rootIntent) {
        persist();
        super.onTaskRemoved(rootIntent); // Continues playback when actively playing/buffering.
    }

    @Override public void onDestroy() {
        destroying = true;
        main.removeCallbacksAndMessages(null);
        if (player != null) {
            persist();
            player.pause();
        }
        listeners.clear();
        if (session != null) { removeSession(session); session.release(); session = null; }
        if (player != null) { player.release(); player = null; }
        if (instance == this) instance = null;
        super.onDestroy();
    }
}
