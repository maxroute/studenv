package online.studenv.app.blocking;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.SystemClock;
import android.provider.Settings;
import java.util.Collections;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/** What the person chose, kept on this phone only. Everything starts off. */
final class BlockStore {
    static final String ADULT = "adultOn";
    static final String OTHER_BROWSERS = "otherBrowsersOn";
    static final String SHORTS = "shortsOn";
    static final String PAUSE = "pauseOn";
    static final String NOTIFICATIONS = "notificationsOn";
    static final String TEXTS_THROUGH = "textsThrough";
    static final String WARN = "warnOn";

    /** Stay out of the recent apps while blocking is on. */
    static final String HIDE = "hideFromRecents";

    /** A focus session on the website starts a block too. */
    static final String WITH_FOCUS = "withFocusOn";

    static final String LIST_APPS = "packages";
    static final String LIST_PAUSED = "pausedPackages";
    static final String LIST_SITES = "sites";
    static final String LIST_WORDS = "words";
    static final String LIST_ALLOWED = "allowedSites";

    private final Context context;
    private final SharedPreferences prefs;

    BlockStore(Context context) {
        this.context = context;
        prefs = context.getSharedPreferences("blocking", Context.MODE_PRIVATE);
    }

    boolean on(String key) {
        return prefs.getBoolean(key, TEXTS_THROUGH.equals(key) || (HIDE.equals(key) && KeepGoing.hides(context, this)));
    }
    /** Who made this phone. Only the test on the emulator ever saves another answer. */
    String maker() { return prefs.getString("maker", Build.MANUFACTURER).toLowerCase(Locale.ROOT); }
    void set(String key, boolean on) { prefs.edit().putBoolean(key, on).apply(); }

    Set<String> list(String key) { return new HashSet<>(prefs.getStringSet(key, Collections.<String>emptySet())); }
    void add(String key, String value) { Set<String> all = list(key); if (all.add(value)) prefs.edit().putStringSet(key, all).apply(); }
    void remove(String key, String value) { Set<String> all = list(key); if (all.remove(value)) prefs.edit().putStringSet(key, all).apply(); }

    /** Choosing something is all it takes: the block starts with a tap on its length. */
    boolean blocksApps() { return !list(LIST_APPS).isEmpty(); }
    boolean blocksSites() { return !list(LIST_SITES).isEmpty() || !list(LIST_WORDS).isEmpty(); }
    boolean pauses() { return on(PAUSE) && !list(LIST_PAUSED).isEmpty(); }
    /** What a timed block does that needs the phone's Accessibility permission. */
    boolean needsWatching() { return blocksApps() || blocksSites(); }
    /** What works from the moment its switch is on, with or without a block, and needs it too. */
    boolean allDay() { return pauses() || on(SHORTS) || on(ADULT); }

    /** Something is on that only works while the phone lets Studenv watch. */
    boolean wantsWatching() { return allDay() || (active() && needsWatching()); }

    boolean active() { return left() > 0; }

    /** Milliseconds until the block ends; 0 when there is none. */
    long left() {
        long clockEnd = prefs.getLong("until", 0L);
        if (clockEnd == 0) return 0;
        long start = phoneStart();
        return BlockClock.left(
                start >= 0 && prefs.getLong("phoneStart", -1L) == start,
                SystemClock.elapsedRealtime(), prefs.getLong("runningEnd", 0L),
                System.currentTimeMillis(), clockEnd, prefs.getLong("length", Long.MAX_VALUE));
    }

    /** A block always has an end. */
    void start(int minutes) { start(minutes * 60_000L, false); }

    private void start(long length, boolean byFocus) {
        prefs.edit()
                .putLong("length", length)
                .putBoolean("byFocus", byFocus)
                .putLong("until", System.currentTimeMillis() + length)
                .putLong("runningEnd", SystemClock.elapsedRealtime() + length)
                .putLong("phoneStart", phoneStart())
                .putBoolean("warned", false)
                .apply();
    }
    void stop() { prefs.edit().putLong("until", 0L).apply(); }

    /** The website's focus session: how long it still runs, or 0 when it is paused or over. */
    void focus(long left) {
        prefs.edit().putLong("focusUntil", left > 0 ? System.currentTimeMillis() + left : 0).apply();
        boolean ours = prefs.getBoolean("byFocus", false);
        // A block the person started themselves is never changed from here.
        if (active() && !ours) return;
        if (left > 0 && on(WITH_FOCUS) && needsWatching()) start(left, true);
        else if (left <= 0 && ours) stop();
    }
    /**
     * A block that has run out makes place for the focus session that is still running, if that
     * is to block too. One the person stopped has no end any more ("until" is 0) and stays stopped.
     */
    void handOver() {
        long left = focusLeft();
        if (left > 0 && on(WITH_FOCUS) && needsWatching() && prefs.getLong("until", 0L) > 0 && !active()) start(left, true);
    }

    /** Milliseconds left of the website's focus session; never more than one can last. */
    long focusLeft() {
        long left = prefs.getLong("focusUntil", 0L) - System.currentTimeMillis();
        return left > 0 && left <= 4 * 60 * 60_000L ? left : 0;
    }

    /** True the first time in each block, so a warning is never repeated. */
    boolean firstWarning() {
        if (prefs.getBoolean("warned", false)) return false;
        prefs.edit().putBoolean("warned", true).apply();
        return true;
    }
    void clearWarning() { prefs.edit().putBoolean("warned", false).apply(); }

    /** Which start of the phone this is, or -1 where Android doesn't say (before 7.0). */
    private long phoneStart() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return -1;
        return Settings.Global.getInt(context.getContentResolver(), Settings.Global.BOOT_COUNT, -1);
    }
}
