package online.studenv.app.blocking;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;

/**
 * An ongoing "Blocking is on" notification, only while something is blocked and only
 * on phones that end apps on their own (KeepGoing): they spare an app with one, or
 * start it again. It also says so when the blocking itself hasn't come back.
 */
public class BlockKeeper extends Service {
    private static final String CHANNEL = "keeper";
    private static final int NOTE = 2;
    private static final long CHECK_MS = 15_000;
    /** The phone starts the blocking a moment after the app. */
    private static final long START_MS = 10_000;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final long began = SystemClock.elapsedRealtime();
    private boolean saysStopped = false;
    private final Runnable check = this::check;

    /** Starts or ends it, to match what is on now. */
    static void match(Context context, BlockStore store) {
        Intent keeper = new Intent(context, BlockKeeper.class);
        if (!KeepGoing.endsApps(store) || !store.wantsWatching() || !Phone.watchingAllowed(context)) {
            context.stopService(keeper);
            return;
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(keeper);
            else context.startService(keeper);
        } catch (RuntimeException e) {
            // Not allowed from the background just now: the next time Studenv opens.
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int id) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(NOTE, note(), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            } else {
                startForeground(NOTE, note());
            }
        } catch (RuntimeException e) {
            stopSelf();
            return START_NOT_STICKY;
        }
        AppBlockerService.revive(this);
        handler.removeCallbacks(check);
        handler.postDelayed(check, START_MS + 500);
        return START_STICKY;
    }

    private void check() {
        BlockStore store = new BlockStore(this);
        if (!store.wantsWatching() || !Phone.watchingAllowed(this)) {
            stopSelf();
            return;
        }
        AppBlockerService.revive(this);
        if (stopped() != saysStopped) ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).notify(NOTE, note());
        handler.postDelayed(check, CHECK_MS);
    }

    private boolean stopped() {
        return AppBlockerService.running == null && SystemClock.elapsedRealtime() - began > START_MS;
    }

    private Notification note() {
        saysStopped = stopped();
        Notification.Builder note;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager notes = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            notes.createNotificationChannel(new NotificationChannel(CHANNEL, "Blocking is on", NotificationManager.IMPORTANCE_LOW));
            note = new Notification.Builder(this, CHANNEL);
        } else {
            note = new Notification.Builder(this).setPriority(Notification.PRIORITY_LOW);
        }
        return note.setSmallIcon(saysStopped ? android.R.drawable.stat_sys_warning : android.R.drawable.ic_lock_idle_lock)
                .setContentTitle(saysStopped ? "Blocking has stopped" : "Blocking is on")
                .setContentText(saysStopped ? "Your phone stopped it. Tap to turn it back on." : "Keeps your phone from stopping it.")
                .setContentIntent(PendingIntent.getActivity(this, 1, new Intent(this, BlockingActivity.class), PendingIntent.FLAG_IMMUTABLE))
                .setOngoing(true)
                .setShowWhen(false)
                .build();
    }

    /** Cleared from the recent apps. If the phone now ends Studenv too, this starts it again a second later. */
    @Override
    public void onTaskRemoved(Intent root) {
        if (!new BlockStore(this).wantsWatching()) return;
        PendingIntent again = PendingIntent.getBroadcast(this, 1, new Intent(this, BlockWatch.class), PendingIntent.FLAG_IMMUTABLE);
        ((AlarmManager) getSystemService(ALARM_SERVICE)).setAndAllowWhileIdle(
                AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + 1000, again);
    }

    @Override
    public void onDestroy() { handler.removeCallbacksAndMessages(null); }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}
