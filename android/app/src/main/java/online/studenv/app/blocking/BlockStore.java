package online.studenv.app.blocking;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.HashSet;
import java.util.Set;

/** What the person chose, kept on this phone only. Everything starts off. */
final class BlockStore {
    private final SharedPreferences prefs;

    BlockStore(Context context) {
        prefs = context.getSharedPreferences("blocking", Context.MODE_PRIVATE);
    }

    boolean appsOn() { return prefs.getBoolean("appsOn", false); }
    boolean notificationsOn() { return prefs.getBoolean("notificationsOn", false); }
    void setAppsOn(boolean on) { prefs.edit().putBoolean("appsOn", on).apply(); }
    void setNotificationsOn(boolean on) { prefs.edit().putBoolean("notificationsOn", on).apply(); }

    Set<String> packages() { return new HashSet<>(prefs.getStringSet("packages", new HashSet<>())); }
    void setPackages(Set<String> value) { prefs.edit().putStringSet("packages", new HashSet<>(value)).apply(); }

    long until() { return prefs.getLong("until", 0L); }
    boolean active() { return until() > System.currentTimeMillis(); }
    /** A block always has an end. */
    void start(int minutes) { prefs.edit().putLong("until", System.currentTimeMillis() + minutes * 60_000L).apply(); }
    void stop() { prefs.edit().putLong("until", 0L).apply(); }
}
