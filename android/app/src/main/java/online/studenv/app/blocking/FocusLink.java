package online.studenv.app.blocking;

import android.app.Activity;
import android.net.Uri;
import android.os.Bundle;

/**
 * The website's focus timer, told to the app: studenv://focus?until=(time in ms), or
 * without a time when it is paused or over. Shows nothing. Any page could send this, so
 * it can only start what the person chose, and only end a block that it started itself.
 */
public class FocusLink extends Activity {
    private static final long LONGEST_MS = 4 * 60 * 60_000L;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Uri link = getIntent().getData();
        long left = 0;
        try {
            String until = link == null ? null : link.getQueryParameter("until");
            if (until != null) left = Math.min(LONGEST_MS, Long.parseLong(until) - System.currentTimeMillis());
        } catch (NumberFormatException | UnsupportedOperationException e) {
            // Not a time: the same as none.
        }
        BlockStore store = new BlockStore(this);
        store.focus(Math.max(0, left));
        if (AppBlockerService.running != null) AppBlockerService.running.refresh();
        BlockWatch.look(this);
        BlockKeeper.match(this, store);
        finish();
        overridePendingTransition(0, 0);
    }
}
