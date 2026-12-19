package online.studenv.app.blocking;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.SystemClock;
import android.provider.Settings;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

/** What the person chose, kept on this phone only. Everything starts off. */
final class BlockStore {
    static final String APPS = "appsOn";
    static final String SITES = "sitesOn";
    static final String ADULT = "adultOn";
    static final String OTHER_BROWSERS = "otherBrowsersOn";
    static final String SHORTS = "shortsOn";
    static final String SHORTS_ALWAYS = "shortsAlways";
    static final String PAUSE = "pauseOn";
    static final String NOTIFICATIONS = "notificationsOn";
    static final String TEXTS_THROUGH = "textsThrough";
    static final String WARN = "warnOn";

    static final String LIST_APPS = "packages";
    static final String LIST_PAUSED = "pausedPackages";
    static final String LIST_SITES = "sites";
    static final String LIST_WORDS = "words";
    static final String LIST_ALLOWED = "allowedSites";
    /** Browsers whose address bar has been read at least once on this phone. */
    static final String LIST_READ = "readBrowsers";
    /** Apps where a short video has been recognised at least once on this phone. */
    static final String LIST_SHORTS_SEEN = "shortsSeen";

    private final Context context;
    private final SharedPreferences prefs;

    BlockStore(Context context) {
        this.context = context;
        prefs = context.getSharedPreferences("blocking", Context.MODE_PRIVATE);
    }

    boolean on(String key) { return prefs.getBoolean(key, TEXTS_THROUGH.equals(key)); }
    void set(String key, boolean on) { prefs.edit().putBoolean(key, on).apply(); }

    Set<String> list(String key) { return new HashSet<>(prefs.getStringSet(key, Collections.<String>emptySet())); }
    void add(String key, String value) { Set<String> all = list(key); if (all.add(value)) prefs.edit().putStringSet(key, all).apply(); }
    void remove(String key, String value) { Set<String> all = list(key); if (all.remove(value)) prefs.edit().putStringSet(key, all).apply(); }

    boolean blocksApps() { return on(APPS) && !list(LIST_APPS).isEmpty(); }
    boolean blocksSites() { return on(SITES) && (on(ADULT) || !list(LIST_SITES).isEmpty() || !list(LIST_WORDS).isEmpty()); }
    boolean pauses() { return on(PAUSE) && !list(LIST_PAUSED).isEmpty(); }
    /** What a timed block does that needs the phone's Accessibility permission. */
    boolean needsWatching() { return blocksApps() || blocksSites() || on(SHORTS); }
    /** What needs it even without a block. */
    boolean allDay() { return pauses() || (on(SHORTS) && on(SHORTS_ALWAYS)); }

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
    void start(int minutes) {
        long length = minutes * 60_000L;
        prefs.edit()
                .putLong("length", length)
                .putLong("until", System.currentTimeMillis() + length)
                .putLong("runningEnd", SystemClock.elapsedRealtime() + length)
                .putLong("phoneStart", phoneStart())
                .putBoolean("warned", false)
                .apply();
    }
    void stop() { prefs.edit().putLong("until", 0L).apply(); }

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
