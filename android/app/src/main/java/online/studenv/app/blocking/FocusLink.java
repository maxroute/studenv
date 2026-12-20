package online.studenv.app.blocking;

import android.app.Activity;
import android.content.Context;
import android.net.Uri;
import android.os.Bundle;

/**
 * The website's focus timer, told to the app: studenv://focus?until=(time in ms), or
 * without a time when it is paused or over. Shows nothing. Used when Studenv is open in a
 * browser; the app's own page is read by StudenvActivity. Any page could send this, so it can
 * only start what the person chose, and only end a block that it started itself.
 */
public class FocusLink extends Activity {
    private static final long LONGEST_MS = 4 * 60 * 60_000L;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Uri link = getIntent().getData();
        long until = 0;
        try {
            String said = link == null ? null : link.getQueryParameter("until");
            if (said != null) until = Long.parseLong(said);
        } catch (NumberFormatException | UnsupportedOperationException e) {
            // Not a time: the same as none.
        }
        tell(this, until);
        finish();
        overridePendingTransition(0, 0);
    }

    /** until: when the session ends, in ms; 0 for none. */
    public static void tell(Context context, long until) {
        BlockStore store = new BlockStore(context);
        store.focus(Math.max(0, Math.min(LONGEST_MS, until - System.currentTimeMillis())));
        if (AppBlockerService.running != null) AppBlockerService.running.refresh();
        BlockWatch.look(context);
        BlockKeeper.match(context, store);
    }
}
