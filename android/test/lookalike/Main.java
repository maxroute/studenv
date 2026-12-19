package lookalike;

import android.app.Activity;
import android.graphics.Color;
import android.os.Bundle;
import android.util.Log;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * "page reels" opens the short videos; "stubborn true" makes Back leave the app from there.
 * Its screens are marked "not important for accessibility", as parts of real apps are:
 * Android then reports their changes only to services that ask for them.
 */
public class Main extends Activity {
    private String page = "home";

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        String asked = getIntent().getStringExtra("page");
        show(asked == null ? "home" : asked);
    }

    private void show(String next) {
        page = next;
        Log.i("Lookalike", "page " + page);
        boolean reels = page.equals("reels");
        LinearLayout all = new LinearLayout(this);
        all.setOrientation(LinearLayout.VERTICAL);
        all.setImportantForAccessibility(android.view.View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        // Home has a small preview with the player's name, which must not count.
        add(all, reels ? "A REEL" : "a small preview", com.instagram.android.R.id.clips_viewer_view_pager, reels ? 1 : 0, 120, null);
        if (!reels) add(all, "HOME FEED", 0, 1, 0, null);
        add(all, "Home", com.instagram.android.R.id.feed_tab, 0, 60, "home");
        add(all, "Reels", com.instagram.android.R.id.clips_tab, 0, 60, "reels");
        setContentView(all);
    }

    private void add(LinearLayout into, String words, int id, int weight, int height, String opens) {
        TextView view = new TextView(this);
        view.setText(words);
        view.setTextSize(24);
        view.setBackgroundColor(weight == 1 ? Color.rgb(60, 60, 160) : Color.LTGRAY);
        if (id != 0) view.setId(id);
        if (opens != null) view.setOnClickListener(v -> show(opens));
        into.addView(view, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, weight == 1 ? 0 : height, weight));
    }

    @Override
    public void onBackPressed() {
        if (page.equals("home")) super.onBackPressed();
        else if (getIntent().getBooleanExtra("stubborn", false)) moveTaskToBack(true);
        else show("home");
    }
}
