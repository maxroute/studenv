package online.studenv.app.blocking;

import android.app.Activity;
import android.app.ActivityManager;
import android.app.Application;
import android.app.ApplicationExitInfo;
import android.content.Context;
import android.os.Build;
import android.os.Bundle;
import java.text.DateFormat;
import java.util.Arrays;
import java.util.Date;
import java.util.HashSet;
import java.util.Set;

/**
 * Some phones end an app completely when it is cleared from the recent apps, and
 * don't start it again: blocking is over, although its permission still shows as
 * on. While blocking is on, Studenv stays out of that list there.
 */
public class KeepGoing extends Application {
    private static final Set<String> MAKERS = new HashSet<>(Arrays.asList("xiaomi", "redmi", "poco", "oppo", "realme",
            "oneplus", "vivo", "iqoo", "huawei", "honor", "infinix", "tecno", "itel"));

    @Override
    public void onCreate() {
        super.onCreate();
        // Every time Studenv opens, it opens as a new entry in the list.
        registerActivityLifecycleCallbacks(new ActivityLifecycleCallbacks() {
            @Override public void onActivityCreated(Activity activity, Bundle state) { apply(activity); }
            @Override public void onActivityStarted(Activity activity) {}
            @Override public void onActivityResumed(Activity activity) { apply(activity); }
            @Override public void onActivityPaused(Activity activity) {}
            @Override public void onActivityStopped(Activity activity) {}
            @Override public void onActivitySaveInstanceState(Activity activity, Bundle state) {}
            @Override public void onActivityDestroyed(Activity activity) {}
        });
    }

    /** Whether this phone's maker is known for ending cleared apps. */
    static boolean endsApps(BlockStore store) { return MAKERS.contains(store.maker()); }

    /**
     * Whether Studenv is better kept out of the recent apps here. It has a price: Android throws away
     * the window of an app outside that list as soon as another one opens, so every return starts
     * from nothing. A phone that says it may start Studenv again (Xiaomi's Autostart) doesn't need it.
     */
    static boolean hides(Context context, BlockStore store) {
        return endsApps(store) && !(xiaomi(store) && Boolean.TRUE.equals(SetupStep.AUTOSTART.allowed(context)));
    }

    static boolean xiaomi(BlockStore store) { return Arrays.asList("xiaomi", "redmi", "poco").contains(store.maker()); }

    /** Takes Studenv out of the recent apps, or puts it back, to match what is on now. */
    static void apply(Context context) {
        BlockStore store = new BlockStore(context);
        BlockKeeper.match(context, store);
        AppBlockerService.revive(context);
        boolean hide = store.on(BlockStore.HIDE) && store.wantsWatching();
        try {
            ActivityManager manager = (ActivityManager) context.getSystemService(ACTIVITY_SERVICE);
            for (ActivityManager.AppTask task : manager.getAppTasks()) task.setExcludeFromRecents(hide);
        } catch (RuntimeException e) {
            // It stays in the list.
        }
    }

    /** Why the phone last ended Studenv, for "Something not blocked?". */
    static String endings(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return "";
        StringBuilder all = new StringBuilder();
        ActivityManager manager = (ActivityManager) context.getSystemService(ACTIVITY_SERVICE);
        for (ApplicationExitInfo end : manager.getHistoricalProcessExitReasons(null, 0, 3)) {
            all.append("\nEnded ").append(DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.MEDIUM).format(new Date(end.getTimestamp())))
                    .append(": reason ").append(end.getReason()).append(", ").append(end.getDescription());
        }
        return all.toString();
    }
}
