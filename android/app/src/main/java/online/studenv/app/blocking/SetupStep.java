package online.studenv.app.blocking;

import android.content.Context;
import android.os.PowerManager;
import java.util.ArrayList;
import java.util.List;

/**
 * What the phone has to allow before blocking works and keeps working. Most phones
 * need one thing; those that end apps on their own need more. Usage access and
 * "display over other apps" are not here: Accessibility already covers both.
 */
enum SetupStep {
    /** First, because without it a Xiaomi phone won't let Studenv bring the person back from the other steps. */
    POPUP("Open from the background", "So Studenv can bring you back here, and open from the blocked screen.",
            "Switch on \u201cDisplay pop-up windows while running in the background\u201d."),
    ACCESSIBILITY("Let Studenv see what opens", "Studenv sees which app is open, your browser's address bar, and whether a short video is playing. "
            + "Never your messages, photos or passwords. Nothing is saved, and nothing leaves your phone.",
            "Find Studenv in the list (on some phones under \u201cDownloaded apps\u201d) and switch it on. You'll come straight back."),
    AUTOSTART("Autostart", "Without it, clearing your recent apps switches blocking off.",
            "In the list that opens, scroll down to Studenv and switch it on. You'll come straight back here."),
    BATTERY("No battery limits", "So your phone doesn't switch blocking off to save battery.", "Tap \u201cAllow\u201d, or choose \u201cNo restrictions\u201d.");

    private static final int XIAOMI_AUTOSTART = 10008;
    private static final int XIAOMI_POPUP = 10021;

    final String title;
    final String why;
    final String how;

    SetupStep(String title, String why, String how) {
        this.title = title;
        this.why = why;
        this.how = how;
    }

    /** Where "Skip" is remembered, or that the person has been there on a phone that doesn't say what it allows. */
    String seen() { return "setup-" + name(); }

    static List<SetupStep> needed(Context context) {
        List<SetupStep> all = new ArrayList<>();
        BlockStore store = new BlockStore(context);
        if (KeepGoing.xiaomi(store)) all.add(POPUP);
        all.add(ACCESSIBILITY);
        if (KeepGoing.xiaomi(store)) all.add(AUTOSTART);
        if (KeepGoing.endsApps(store)) all.add(BATTERY);
        return all;
    }

    static List<SetupStep> left(Context context) {
        List<SetupStep> left = new ArrayList<>();
        for (SetupStep step : needed(context)) if (!step.done(context)) left.add(step);
        return left;
    }

    /** TRUE or FALSE, or null where the phone doesn't say. */
    Boolean allowed(Context context) {
        switch (this) {
            case ACCESSIBILITY: return Phone.watchingAllowed(context);
            case BATTERY:
                PowerManager power = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
                return power.isIgnoringBatteryOptimizations(context.getPackageName());
            case AUTOSTART: return xiaomi(context, XIAOMI_AUTOSTART);
            default: return xiaomi(context, XIAOMI_POPUP);
        }
    }

    /** Allowed, skipped, or visited where the phone doesn't say. Accessibility can't be skipped: nothing works without it. */
    boolean done(Context context) {
        return Boolean.TRUE.equals(allowed(context)) || (this != ACCESSIBILITY && new BlockStore(context).on(seen()));
    }

    /** Xiaomi keeps its own permissions under numbers Android doesn't know. */
    private static Boolean xiaomi(Context context, int permission) {
        try {
            Object mode = android.app.AppOpsManager.class.getMethod("checkOpNoThrow", int.class, int.class, String.class)
                    .invoke(context.getSystemService(Context.APP_OPS_SERVICE), permission, context.getApplicationInfo().uid, context.getPackageName());
            return mode instanceof Integer ? (Integer) mode == 0 : null;
        } catch (ReflectiveOperationException | RuntimeException | LinkageError e) {
            return null;
        }
    }
}
