package online.studenv.app.blocking;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;
import java.text.DateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.TreeSet;

/**
 * Where blocking is set up and started. Each kind has its own switch, and the
 * phone's permission screen opens only when that switch is flipped. While a
 * block lasts the choices are locked; stopping it unlocks them.
 */
public class BlockingActivity extends Activity {
    private static final int BG = Color.rgb(12, 12, 11);
    private static final int CARD = Color.rgb(24, 24, 22);
    private static final int AMBER = Color.rgb(245, 166, 35);
    private static final int RED = Color.rgb(240, 110, 112);
    private static final int SOFT = Color.rgb(176, 172, 162);
    private static final String PRIVACY =
            "Studenv looks only at what your choices need: which apps are on your screen, the address bar of your browser, and whether YouTube, Instagram, Facebook or Snapchat is showing a short video.\n\n"
            + "It never looks at messages, photos, passwords or anything else. Nothing is saved, and nothing leaves your phone.\n\n"
            + "On the next screen, find Studenv and switch it on.";

    private final Handler handler = new Handler(Looper.getMainLooper());
    /** A refresh by timer, which must not wipe what is being typed. */
    private final Runnable rebuild = () -> {
        View focus = getCurrentFocus();
        if (focus instanceof EditText && ((EditText) focus).getText().length() > 0) return;
        build();
    };
    private BlockStore store;
    private ScrollView scroll;
    private LinearLayout root;
    /** The list of apps being chosen (a BlockStore key), or null on the main screen. */
    private String choosing = null;
    private String appSearch = "";
    private long openedAt = 0;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        store = new BlockStore(this);
        choosing = state == null ? null : state.getString("choosing");
        scroll = new ScrollView(this);
        scroll.setBackgroundColor(BG);
        scroll.setFitsSystemWindows(true);
        root = column();
        root.setPadding(dp(18), dp(20), dp(18), dp(40));
        scroll.addView(root);
        setContentView(scroll);
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        state.putString("choosing", choosing);
    }

    @Override
    protected void onResume() {
        super.onResume();
        openedAt = System.currentTimeMillis();
        BlockWatch.look(this);
        build();
        // The phone starts the service a moment after it is allowed.
        handler.postDelayed(rebuild, 3500);
    }

    @Override
    protected void onPause() {
        super.onPause();
        handler.removeCallbacks(rebuild);
    }

    @Override
    public void onBackPressed() {
        if (choosing == null) { super.onBackPressed(); return; }
        choosing = null;
        appSearch = "";
        build();
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        super.onRequestPermissionsResult(code, names, results);
        build();
    }

    private void build() {
        handler.removeCallbacks(rebuild);
        root.removeAllViews();
        if (choosing != null) buildApps(); else buildMain();
    }

    private void changed() {
        if (AppBlockerService.running != null) AppBlockerService.running.refresh();
        BlockWatch.look(this);
        build();
    }

    // ---- The main screen ----

    private void buildMain() {
        boolean active = store.active();
        text(root, "Block distractions", 26, Color.WHITE, true);

        LinearLayout now = card();
        if (active) {
            String end = DateFormat.getTimeInstance(DateFormat.SHORT).format(new Date(System.currentTimeMillis() + store.left()));
            text(now, "Blocking until " + end, 19, AMBER, true);
            text(now, "Calls, alarms and your phone's settings always work. To change anything below, stop blocking first.", 13, SOFT, false);
            now.addView(button("Stop blocking", false, v -> { store.stop(); changed(); }));
            handler.postDelayed(rebuild, store.left() + 1000);
        } else {
            text(now, "Block now for", 17, Color.WHITE, true);
            LinearLayout row = new LinearLayout(this);
            for (int minutes : new int[] {25, 50, 90}) {
                Button go = button(minutes + " min", true, v -> begin(minutes));
                ((LinearLayout.LayoutParams) go.getLayoutParams()).weight = 1;
                go.getLayoutParams().width = 0;
                row.addView(go);
            }
            now.addView(row);
        }
        problems(now);

        LinearLayout apps = card();
        toggle(apps, "Apps", "Closes the apps you choose and takes you back to where you were.", BlockStore.APPS, true);
        if (store.on(BlockStore.APPS)) chooseButton(apps, BlockStore.LIST_APPS);

        LinearLayout shorts = card();
        toggle(shorts, "Shorts and Reels", "Closes only the short videos. The rest of the app keeps working.", BlockStore.SHORTS, true);
        if (store.on(BlockStore.SHORTS)) buildShorts(shorts);

        LinearLayout sites = card();
        toggle(sites, "Websites and words", "Works in your phone's browsers.", BlockStore.SITES, true);
        if (store.on(BlockStore.SITES)) buildSites(sites, active);

        LinearLayout pause = card();
        toggle(pause, "Pause before opening", "A " + PauseScreen.SECONDS + "-second breath before the apps you choose, then you decide. Works all the time, not only during a block.", BlockStore.PAUSE, true);
        if (store.on(BlockStore.PAUSE)) {
            chooseButton(pause, BlockStore.LIST_PAUSED);
            text(pause, "Coming back within 2 minutes doesn't pause again.", 13, SOFT, false);
        }

        LinearLayout notes = card();
        toggle(notes, "Notifications", Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? "Holds them until the block was due to end, then shows them. Calls and alarms come through."
                : "Removes them while a block lasts. Calls and alarms come through.", BlockStore.NOTIFICATIONS, false);
        if (store.on(BlockStore.NOTIFICATIONS)) {
            toggle(notes, "Let text messages through", "So login codes from your bank still arrive.", BlockStore.TEXTS_THROUGH, false);
        }

        LinearLayout warn = card();
        toggle(warn, "Warn me if blocking stops", "Some phones switch blockers off on their own. This tells you when that happens.", BlockStore.WARN, false);
        if (store.on(BlockStore.WARN) && !Phone.warningsAllowed(this)) {
            problem(warn, "Your phone isn't letting Studenv show notifications.", "Open settings", v -> appSettings());
        }

        if (Phone.watchingAllowed(this) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            LinearLayout bank = card();
            text(bank, "Bank or payment app won't open?", 16, Color.WHITE, true);
            text(bank, "Some refuse to run while any app has the Accessibility permission. Switch Studenv's off here, use your bank app, then switch it back on.", 13, SOFT, false);
            bank.addView(button("Switch it off for now", false, v -> {
                AppBlockerService service = AppBlockerService.running;
                if (service == null) { openAccessibility(); return; }
                service.switchOff();
                handler.postDelayed(rebuild, 600);
            }));
        }
        buildReport();
    }

    private void chooseButton(LinearLayout into, String list) {
        int count = store.list(list).size();
        into.addView(button(count == 0 ? "Choose apps" : count + (count == 1 ? " app chosen" : " apps chosen"), false,
                v -> { choosing = list; scroll.scrollTo(0, 0); build(); }));
    }

    private void buildShorts(LinearLayout into) {
        toggle(into, "All the time", "Not only while a block lasts.", BlockStore.SHORTS_ALWAYS, false);
        if (!store.active() && !store.on(BlockStore.SHORTS_ALWAYS)) {
            text(into, "Off right now. Start a block above, or switch on All the time.", 13, AMBER, false);
        }
        Set<String> seen = new TreeSet<>();
        Set<String> waiting = new TreeSet<>();
        Set<String> worked = store.list(BlockStore.LIST_SHORTS_SEEN);
        for (String app : ShortVideos.APPS.keySet()) {
            if (installed(app)) (worked.contains(app) ? seen : waiting).add(label(app));
        }
        if (!seen.isEmpty()) text(into, "Working: " + join(seen), 13, SOFT, false);
        if (!waiting.isEmpty()) text(into, "Not seen working yet: " + join(waiting) + ". Open a short video there to check.", 13, SOFT, false);
        if (installed(ShortVideos.FACEBOOK)) text(into, "Facebook works only when it is in English.", 13, SOFT, false);
        text(into, "Also works in your phone's browsers. The TikTok app is all short videos, so choose it under Apps.", 13, SOFT, false);
    }

    /** For a screenshot when something gets past: what was on, and what the last look at each app came to. */
    private void buildReport() {
        LinearLayout into = card();
        text(into, "Something not blocked?", 16, Color.WHITE, true);
        text(into, "Open it during a block, come back here and send us a screenshot of this box. It shows no addresses or names.", 13, SOFT, false);
        StringBuilder all = new StringBuilder();
        try {
            all.append("Version ").append(getPackageManager().getPackageInfo(getPackageName(), 0).versionName);
        } catch (PackageManager.NameNotFoundException e) {
            all.append("Version unknown");
        }
        all.append(", Android ").append(Build.VERSION.RELEASE).append(", ").append(Build.MANUFACTURER).append(' ').append(Build.MODEL)
                .append("\nBlock ").append(store.active() ? "on" : "off")
                .append(", Shorts ").append(!store.on(BlockStore.SHORTS) ? "off" : store.on(BlockStore.SHORTS_ALWAYS) ? "all the time" : "on")
                .append(", websites ").append(store.blocksSites() ? "on" : "off")
                .append(", watching ").append(AppBlockerService.running != null ? "yes" : "no");
        Set<String> apps = new TreeSet<>(ShortVideos.APPS.keySet());
        apps.addAll(Phone.BROWSERS.keySet());
        for (String app : apps) {
            if (!installed(app)) continue;
            String look = AppBlockerService.LAST_LOOK.get(app);
            all.append("\n").append(label(app)).append(": ").append(look == null ? "not looked at yet" : look);
        }
        for (String app : new TreeSet<>(Phone.browsers(this))) {
            if (!Phone.BROWSERS.containsKey(app)) all.append("\n").append(label(app)).append(": a browser Studenv can't read");
        }
        text(into, all.toString(), 12, SOFT, false);
    }

    /** What stops blocking from working right now, with a way to fix each. */
    private void problems(LinearLayout into) {
        boolean wanted = needsWatching(BlockStore.APPS) || needsWatching(BlockStore.SITES)
                || needsWatching(BlockStore.SHORTS) || needsWatching(BlockStore.PAUSE);
        if (wanted && !Phone.watchingAllowed(this)) {
            problem(into, "Nothing can be blocked or paused yet: Studenv is off in your phone's Accessibility settings.", "Switch it on", v -> askAccessibility());
            if (Build.VERSION.SDK_INT >= 33) {
                TextView help = text(into, "Greyed out there? Open Studenv's app info, tap \u22ee, then \u201cAllow restricted settings\u201d.", 13, AMBER, false);
                help.setOnClickListener(v -> appSettings());
            }
        } else if (wanted && AppBlockerService.running == null && System.currentTimeMillis() - openedAt > 3000) {
            problem(into, "Your phone says Studenv is on but isn't running it. Switch it off and on again in Accessibility settings.", "Open settings", v -> openAccessibility());
        }
        if (store.on(BlockStore.NOTIFICATIONS) && !Phone.notificationsAllowed(this)) {
            problem(into, "Notifications can't be held yet: Studenv is off in Notification access.", "Switch it on",
                    v -> open(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)));
        }
    }

    private void buildSites(LinearLayout into, boolean active) {
        toggle(into, "Adult sites", "A list of 47,000 sites kept on your phone, plus other copies of the best-known ones.", BlockStore.ADULT, false);

        text(into, "Block these", 16, Color.WHITE, true);
        text(into, "A site (reddit.com), part of one (youtube.com/shorts), or a word. The word \u201creddit\u201d stops every ending, such as .com or .in, and searches for it.", 13, SOFT, false);
        if (!active) addBox(into, "Site or word", this::addBlocked);
        chips(into, BlockStore.LIST_SITES, "", active);
        chips(into, BlockStore.LIST_WORDS, "word: ", active);

        text(into, "Never block these", 16, Color.WHITE, true);
        text(into, "For a site a word or the adult list stops by mistake.", 13, SOFT, false);
        if (!active) addBox(into, "Site to keep open", this::addAllowed);
        chips(into, BlockStore.LIST_ALLOWED, "", active);

        Set<String> checked = new TreeSet<>();
        Set<String> waiting = new TreeSet<>();
        Set<String> other = new TreeSet<>();
        Set<String> read = store.list(BlockStore.LIST_READ);
        for (String app : Phone.browsers(this)) {
            (Phone.BROWSERS.containsKey(app) ? read.contains(app) ? checked : waiting : other).add(label(app));
        }
        text(into, "Your browsers", 16, Color.WHITE, true);
        if (!checked.isEmpty()) text(into, "Working: " + join(checked), 13, SOFT, false);
        if (!waiting.isEmpty()) text(into, "Not seen working yet: " + join(waiting) + ". Open a page there during a block to check.", 13, SOFT, false);
        if (!other.isEmpty()) {
            toggle(into, "Close browsers Studenv can't check", join(other), BlockStore.OTHER_BROWSERS, false);
        }
        text(into, "Pages opened inside other apps, such as a link in Instagram, aren't checked.", 13, SOFT, false);
    }

    private boolean addBlocked(String typed) {
        if (WebRules.looksLikeSite(typed)) {
            String site = WebRules.cleanSite(typed);
            if (site == null || site.equals(WebRules.HOME)) return say("Studenv itself can't be blocked.");
            store.add(BlockStore.LIST_SITES, site);
            return true;
        }
        String word = WebRules.cleanWord(typed);
        if (word == null) return say("Use a longer word. Very short ones would block things you didn't mean.");
        store.add(BlockStore.LIST_WORDS, word);
        return true;
    }

    private boolean addAllowed(String typed) {
        String site = WebRules.cleanSite(typed);
        if (site == null) return say("Type a site, such as wikipedia.org.");
        store.add(BlockStore.LIST_ALLOWED, site);
        return true;
    }

    private void begin(int minutes) {
        if (!store.needsWatching() && !store.on(BlockStore.NOTIFICATIONS)) {
            say(store.on(BlockStore.PAUSE) ? "The pause already works without this. To block, switch something else on below." : "First switch something on below and choose what to block.");
            return;
        }
        boolean ready = (store.needsWatching() && Phone.watchingAllowed(this))
                || (store.on(BlockStore.NOTIFICATIONS) && Phone.notificationsAllowed(this));
        if (!ready) {
            say("Give Studenv the permission shown in red first. Nothing would be blocked without it.");
            return;
        }
        store.start(minutes);
        changed();
        scroll.smoothScrollTo(0, 0);
    }

    // ---- Choosing apps ----

    private void buildApps() {
        boolean active = store.active();
        root.addView(button("\u2190 Back", false, v -> onBackPressed()));
        String list = choosing;
        text(root, list.equals(BlockStore.LIST_PAUSED) ? "Apps to pause" : "Apps to block", 26, Color.WHITE, true);
        text(root, active ? "Locked until the block ends." : "Your phone app, Settings and Home screen always work, so they aren't here.", 13, SOFT, false);
        text(root, "Studenv itself opens inside your browser, so choosing that browser affects Studenv too.", 13, SOFT, false);

        final List<String[]> items = new ArrayList<>();
        PackageManager pm = getPackageManager();
        Set<String> open = Phone.alwaysOpen(this);
        Intent launcher = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
        for (ResolveInfo info : pm.queryIntentActivities(launcher, 0)) {
            String app = info.activityInfo.packageName;
            if (open.add(app)) items.add(new String[] {String.valueOf(info.loadLabel(pm)), app});
        }
        Set<String> chosen = store.list(list);
        Collections.sort(items, (a, b) -> {
            boolean first = chosen.contains(a[1]);
            return first != chosen.contains(b[1]) ? (first ? -1 : 1) : a[0].compareToIgnoreCase(b[0]);
        });

        LinearLayout rows = column();
        EditText search = field("Search apps");
        search.setText(appSearch);
        search.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) {}
            @Override public void onTextChanged(CharSequence s, int a, int b, int c) {}
            @Override public void afterTextChanged(Editable s) {
                appSearch = s.toString().trim().toLowerCase(Locale.getDefault());
                for (int i = 0; i < rows.getChildCount(); i++) {
                    boolean fits = items.get(i)[0].toLowerCase(Locale.getDefault()).contains(appSearch);
                    rows.getChildAt(i).setVisibility(fits ? View.VISIBLE : View.GONE);
                }
            }
        });
        root.addView(search);
        for (String[] item : items) {
            CheckBox box = new CheckBox(this);
            box.setText(item[0]);
            box.setTextSize(16);
            box.setTextColor(Color.WHITE);
            box.setMinHeight(dp(48));
            box.setPadding(dp(10), 0, 0, 0);
            box.setChecked(chosen.contains(item[1]));
            box.setEnabled(!active);
            box.setOnCheckedChangeListener((b, on) -> {
                if (on) store.add(list, item[1]); else store.remove(list, item[1]);
                if (AppBlockerService.running != null) AppBlockerService.running.refresh();
            });
            rows.addView(box);
        }
        root.addView(rows);
    }

    // ---- Permissions ----

    private void askAccessibility() {
        new AlertDialog.Builder(this)
                .setTitle("What Studenv can see")
                .setMessage(PRIVACY)
                .setPositiveButton("Continue", (d, w) -> openAccessibility())
                .setNegativeButton("Not now", null)
                .show();
    }

    private void openAccessibility() { open(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)); }

    private void appSettings() {
        open(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getPackageName(), null)));
    }

    private void open(Intent intent) {
        try {
            startActivity(intent);
        } catch (RuntimeException e) {
            say("Your phone couldn't open that screen. Look for it in Settings.");
        }
    }

    private void switched(String key, boolean on) {
        store.set(key, on);
        changed();
        if (!on) return;
        if (needsWatching(key) && !Phone.watchingAllowed(this)) {
            askAccessibility();
        } else if (key.equals(BlockStore.NOTIFICATIONS) && !Phone.notificationsAllowed(this)) {
            open(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS));
        } else if (key.equals(BlockStore.WARN) && !Phone.warningsAllowed(this) && Build.VERSION.SDK_INT >= 33) {
            requestPermissions(new String[] {"android.permission.POST_NOTIFICATIONS"}, 1);
        }
    }

    /** True for a switch that is on and works through the Accessibility permission. */
    private boolean needsWatching(String key) {
        return store.on(key) && (key.equals(BlockStore.APPS) || key.equals(BlockStore.SITES)
                || key.equals(BlockStore.SHORTS) || key.equals(BlockStore.PAUSE));
    }

    // ---- Pieces ----

    private interface Adder { boolean add(String typed); }

    private void addBox(LinearLayout into, String hint, Adder adder) {
        LinearLayout row = new LinearLayout(this);
        row.setGravity(Gravity.CENTER_VERTICAL);
        EditText field = field(hint);
        field.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        Runnable submit = () -> {
            String typed = field.getText().toString().trim();
            if (typed.isEmpty() || !adder.add(typed)) return;
            field.setText("");
            changed();
        };
        field.setImeOptions(EditorInfo.IME_ACTION_DONE);
        field.setOnEditorActionListener((v, action, event) -> { submit.run(); return true; });
        row.addView(field);
        Button add = button("Add", true, v -> submit.run());
        ((LinearLayout.LayoutParams) add.getLayoutParams()).setMargins(dp(8), 0, 0, 0);
        row.addView(add);
        into.addView(row);
    }

    private void chips(LinearLayout into, String list, String before, boolean locked) {
        for (String value : new TreeSet<>(store.list(list))) {
            LinearLayout row = new LinearLayout(this);
            row.setGravity(Gravity.CENTER_VERTICAL);
            TextView name = text(row, before + value, 15, Color.WHITE, false);
            name.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
            if (!locked) {
                TextView remove = text(row, "Remove", 14, AMBER, false);
                remove.setContentDescription("Remove " + value);
                remove.setPadding(dp(12), dp(12), dp(4), dp(12));
                remove.setOnClickListener(v -> { store.remove(list, value); changed(); });
            }
            into.addView(row);
        }
    }

    private void toggle(LinearLayout into, String title, String detail, String key, boolean big) {
        LinearLayout row = new LinearLayout(this);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setMinimumHeight(dp(52));
        LinearLayout words = column();
        words.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        text(words, title, big ? 18 : 16, Color.WHITE, true);
        text(words, detail, 13, SOFT, false);
        row.addView(words);
        Switch s = new Switch(this);
        s.setChecked(store.on(key));
        s.setEnabled(!store.active() || key.equals(BlockStore.WARN));
        s.setContentDescription(title);
        int[][] states = {{android.R.attr.state_checked}, {}};
        s.setThumbTintList(new ColorStateList(states, new int[] {AMBER, Color.LTGRAY}));
        s.setTrackTintList(new ColorStateList(states, new int[] {AMBER, Color.GRAY}));
        s.setPadding(dp(12), dp(10), 0, dp(10));
        s.setOnCheckedChangeListener((b, on) -> switched(key, on));
        row.addView(s);
        into.addView(row);
    }

    private void problem(LinearLayout into, String what, String fix, View.OnClickListener go) {
        text(into, what, 14, RED, false);
        into.addView(button(fix, true, go));
    }

    private LinearLayout card() {
        LinearLayout view = column();
        view.setBackground(round(CARD, 16));
        view.setPadding(dp(16), dp(10), dp(16), dp(14));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.setMargins(0, dp(14), 0, 0);
        view.setLayoutParams(lp);
        root.addView(view);
        return view;
    }

    private LinearLayout column() {
        LinearLayout view = new LinearLayout(this);
        view.setOrientation(LinearLayout.VERTICAL);
        return view;
    }

    private TextView text(LinearLayout into, String value, int sp, int color, boolean bold) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextSize(sp);
        view.setTextColor(color);
        if (bold) view.setTypeface(Typeface.DEFAULT_BOLD);
        view.setPadding(0, dp(bold ? 6 : 2), 0, dp(4));
        into.addView(view);
        return view;
    }

    private EditText field(String hint) {
        EditText view = new EditText(this);
        view.setHint(hint);
        view.setHintTextColor(Color.rgb(140, 136, 128));
        view.setTextColor(Color.WHITE);
        view.setTextSize(16);
        view.setSingleLine(true);
        view.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        view.setBackground(round(Color.rgb(40, 40, 37), 10));
        view.setPadding(dp(12), dp(12), dp(12), dp(12));
        return view;
    }

    private Button button(String label, boolean strong, View.OnClickListener go) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextSize(15);
        b.setStateListAnimator(null);
        b.setBackground(round(strong ? AMBER : Color.rgb(48, 47, 43), 10));
        b.setTextColor(strong ? Color.rgb(20, 16, 10) : Color.WHITE);
        b.setPadding(dp(14), 0, dp(14), 0);
        b.setOnClickListener(go);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.setMargins(0, dp(8), dp(8), 0);
        b.setLayoutParams(lp);
        return b;
    }

    private GradientDrawable round(int color, int radius) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(color);
        shape.setCornerRadius(dp(radius));
        return shape;
    }

    private String label(String app) {
        try {
            PackageManager pm = getPackageManager();
            return String.valueOf(pm.getApplicationLabel(pm.getApplicationInfo(app, 0)));
        } catch (PackageManager.NameNotFoundException e) {
            return app;
        }
    }

    private boolean installed(String app) {
        return getPackageManager().getLaunchIntentForPackage(app) != null;
    }

    private static String join(Set<String> names) {
        StringBuilder out = new StringBuilder();
        for (String name : names) out.append(out.length() == 0 ? "" : ", ").append(name);
        return out.toString();
    }

    private boolean say(String message) {
        Toast.makeText(this, message, Toast.LENGTH_LONG).show();
        return false;
    }

    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }
}
