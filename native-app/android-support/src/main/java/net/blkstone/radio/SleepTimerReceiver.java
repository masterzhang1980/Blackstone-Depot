package net.blkstone.radio;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

/** Backup wake-up only. During playback the native main-loop timer is the primary deadline. */
public final class SleepTimerReceiver extends BroadcastReceiver {
    private static final String ACTION = "net.blkstone.radio.SLEEP_TIMER";

    static void schedule(Context context, long deadline) {
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        PendingIntent pending = pending(context);
        if (alarms == null) return;
        alarms.cancel(pending);
        if (deadline == 0) return;
        // No exact-alarm permission or settings flow. A foreground ExoPlayer holds a wake lock.
        if (Build.VERSION.SDK_INT >= 23) {
            alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, deadline, pending);
        } else {
            alarms.set(AlarmManager.RTC_WAKEUP, deadline, pending);
        }
    }

    private static PendingIntent pending(Context context) {
        return PendingIntent.getBroadcast(context, 7319,
                new Intent(context, SleepTimerReceiver.class).setAction(ACTION),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    @Override public void onReceive(Context context, Intent intent) {
        if (!ACTION.equals(intent.getAction())) return;
        PlaybackStore store = new PlaybackStore(context);
        long deadline = store.deadline();
        if (deadline == 0) return;
        if (deadline > System.currentTimeMillis()) {
            schedule(context, deadline); // Clock changed, or an older alarm arrived after replacement.
            return;
        }
        BlackstonePlaybackService running = BlackstonePlaybackService.runningInstance();
        if (running != null) running.expireSleepTimer();
        else {
            // Process recreation never auto-resumes audio; no foreground service is started here.
            store.setDeadline(0);
            schedule(context, 0);
        }
    }
}
