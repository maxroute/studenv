package online.studenv.app.blocking;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.SystemClock;

/**
 * Looks in every few minutes while a block lasts, and says so if the phone has
 * switched blocking off. A blocker that stops in silence is worse than none.
 */
public class BlockWatch extends BroadcastReceiver {
    private static final String CHANNEL = "blocking";
    private static final int NOTE = 1;
    private static final long EVERY_MS = 5 * 60_000;

    @Override
    public void onReceive(Context context, Intent intent) {
        look(context);
    }

    /** Checks now, and again in a few minutes for as long as the block lasts. */
    static void look(Context context) {
        BlockStore store = new BlockStore(context);
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        PendingIntent again = PendingIntent.getBroadcast(context, 0, new Intent(context, BlockWatch.class), PendingIntent.FLAG_IMMUTABLE);
        NotificationManager notes = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        long left = store.left();
        if (left <= 0) {
            alarms.cancel(again);
            notes.cancel(NOTE);
            return;
        }
        alarms.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP,
                SystemClock.elapsedRealtime() + Math.min(left + 1000, EVERY_MS), again);

        boolean stopped = (store.needsWatching() && !Phone.watchingAllowed(context))
                || (store.on(BlockStore.NOTIFICATIONS) && !Phone.notificationsAllowed(context));
        if (!stopped) {
            store.clearWarning();
            notes.cancel(NOTE);
        } else if (store.on(BlockStore.WARN) && Phone.warningsAllowed(context) && store.firstWarning()) {
            notes.notify(NOTE, warning(context, notes));
        }
    }

    private static Notification warning(Context context, NotificationManager notes) {
        Notification.Builder note;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            notes.createNotificationChannel(new NotificationChannel(CHANNEL, "Blocking", NotificationManager.IMPORTANCE_HIGH));
            note = new Notification.Builder(context, CHANNEL);
        } else {
            note = new Notification.Builder(context);
        }
        return note.setSmallIcon(android.R.drawable.stat_sys_warning)
                .setContentTitle("Blocking has stopped")
                .setContentText("Your phone switched off a permission Studenv needs. Tap to fix it.")
                .setContentIntent(PendingIntent.getActivity(context, 0, new Intent(context, BlockingActivity.class), PendingIntent.FLAG_IMMUTABLE))
                .setAutoCancel(true)
                .build();
    }
}
