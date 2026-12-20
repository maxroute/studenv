package online.studenv.app.blocking;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.Drawable;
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
import online.studenv.app.StudenvActivity;

/**
 * Where blocking is set up and started. A switch works from the moment it is on;
 * apps and websites are blocked for as long as the person taps. The phone's
 * permission is asked for when the first of them needs it. While a block lasts
 * the choices are locked; stopping it unlocks them.
 */
public class BlockingActivity extends Activity {
    private static final int BG = Color.rgb(12, 12, 11);
    private static final int CARD = Color.rgb(24, 24, 22);
    private static final int AMBER = Color.rgb(245, 166, 35);
    private static final int RED = Color.rgb(240, 110, 112);
    private static final int SOFT = Color.rgb(176, 172, 162);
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
    private static final String WEBSITES = "websites";
    private static final String MORE = "more";
    private static final String SETUP = "setup";
    /** Set while the person is in the phone's settings to allow blocking. */
    private static boolean awaited = false;
    /** The length of a block to start once blocking is allowed; 0 for none. */
    private static int startAfter = 0;
    /** The screen shown: a list of apps (a BlockStore key), WEBSITES, MORE, SETUP, or null for the main one. */
    private String choosing = null;
    private String appSearch = "";
    private long openedAt = 0;
    private boolean triedAutostart = false;
    /** The person went to allow blocking and came back without. */
    private static boolean refused = false;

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
        // The strips behind the phone's clock and buttons, in the same colour.
        getWindow().setBackgroundDrawable(new ColorDrawable(BG));
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);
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
        handler.removeCallbacks(whenAllowed);
        if (Phone.watchingAllowed(this)) {
            awaited = false;
            refused = false;
            if (startAfter > 0 && store.needsWatching()) {
                store.start(startAfter);
                if (AppBlockerService.running != null) AppBlockerService.running.refresh();
            }
            startAfter = 0;
        } else if (awaited) {
            // Back without it: the next screen says what to do about it, instead of asking the same again.
            awaited = false;
            refused = true;
            choosing = SETUP;
        }
        BlockWatch.look(this);
        if (SETUP.equals(choosing) && SetupStep.left(this).isEmpty()) finishSetup();
        build();
        // The phone starts the service a moment after it is allowed.
        handler.postDelayed(rebuild, 3500);
    }

    /** Called when the phone has just allowed blocking: returns to this screen if it was asked from here. */
    static void comeBack(Context context) {
        if (!awaited) return;
        awaited = false;
        try {
            context.startActivity(new Intent(context, BlockingActivity.class)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP));
        } catch (RuntimeException e) {
            // Then the person goes back on their own.
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        handler.removeCallbacks(rebuild);
    }

    @Override
    public void onBackPressed() {
        if (choosing == null) { leave(); return; }
        if (choosing.equals(SETUP)) startAfter = 0;
        choosing = null;
        appSearch = "";
        build();
    }

    /** Back to Studenv, also when this screen was opened on its own. */
    private void leave() {
        if (isTaskRoot()) startActivity(new Intent(this, StudenvActivity.class));
        finish();
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        super.onRequestPermissionsResult(code, names, results);
        build();
    }

    private void build() {
        handler.removeCallbacks(rebuild);
        root.removeAllViews();
        if (choosing == null) buildMain();
        else if (choosing.equals(WEBSITES)) buildWebsites();
        else if (choosing.equals(MORE)) buildMore();
        else if (choosing.equals(SETUP)) buildSetup();
        else buildApps();
    }

    private void changed() {
        apply();
        build();
    }

    private void apply() {
        if (AppBlockerService.running != null) AppBlockerService.running.refresh();
        BlockWatch.look(this);
        KeepGoing.apply(this);
    }

    // ---- The main screen ----

    private void buildMain() {
        boolean active = store.active();
        head("Block distractions");
        problems();

        LinearLayout always = card();
        text(always, "Always on", 13, AMBER, true);
        toggle(always, "Block Shorts and Reels", "The rest of YouTube, Instagram, Facebook and Snapchat keeps working.", BlockStore.SHORTS, true);
        toggle(always, "Block adult sites", "In your phone's browsers.", BlockStore.ADULT, true);
        toggle(always, "Pause before opening", "A " + PauseScreen.SECONDS + "-second breath before apps you choose.", BlockStore.PAUSE, true);
        if (store.on(BlockStore.PAUSE)) always.addView(button(count(store.list(BlockStore.LIST_PAUSED).size(), "app", "Choose apps"), false, v -> go(BlockStore.LIST_PAUSED)));

        LinearLayout now = card();
        text(now, "For a while", 13, AMBER, true);
        if (active) {
            String end = DateFormat.getTimeInstance(DateFormat.SHORT).format(new Date(System.currentTimeMillis() + store.left()));
            text(now, "Blocking until " + end, 19, Color.WHITE, true);
            text(now, "Calls, alarms and your phone's settings always work. Stop the block to change your choices.", 13, SOFT, false);
        } else {
            text(now, "Block apps and websites", 18, Color.WHITE, true);
            text(now, "Choose them once, then tap how long.", 13, SOFT, false);
        }
        LinearLayout choose = new LinearLayout(this);
        // Lined up by their text, a label on two lines would be cut off.
        choose.setBaselineAligned(false);
        share(choose, button(count(store.list(BlockStore.LIST_APPS).size(), "app", "Choose apps"), false, v -> go(BlockStore.LIST_APPS)));
        share(choose, button(count(store.list(BlockStore.LIST_SITES).size() + store.list(BlockStore.LIST_WORDS).size(), "website", "Choose sites"), false, v -> go(WEBSITES)));
        now.addView(choose);
        if (active) {
            now.addView(button("Stop blocking", true, v -> { store.stop(); changed(); }));
            handler.postDelayed(rebuild, store.left() + 1000);
        } else {
            LinearLayout row = new LinearLayout(this);
            for (int minutes : new int[] {25, 50, 90}) share(row, button(minutes + " min", true, v -> begin(minutes)));
            now.addView(row);
        }

        if (!store.list(BlockStore.LIST_APPS).isEmpty() || store.blocksSites()) {
            toggle(now, "Also in focus sessions", "Starts with your Studenv focus timer and ends with it.", BlockStore.WITH_FOCUS, false);
        }

        root.addView(button("More options", false, v -> go(MORE)));
        root.addView(button("Something not blocked? Send a report", false, v -> sendReport()));
    }

    /** The way back and the name of the screen, on one line. */
    private void head(String title) {
        LinearLayout row = new LinearLayout(this);
        row.setGravity(Gravity.CENTER_VERTICAL);
        TextView back = text(row, "\u2190", 26, Color.WHITE, false);
        back.setContentDescription("Back");
        back.setGravity(Gravity.CENTER);
        back.setPadding(0, 0, 0, 0);
        back.setLayoutParams(new LinearLayout.LayoutParams(dp(44), dp(48)));
        back.setOnClickListener(v -> onBackPressed());
        text(row, title, 24, Color.WHITE, true);
        root.addView(row);
    }

    private static String count(int many, String what, String none) {
        return many == 0 ? none : many + " " + what + (many == 1 ? "" : "s");
    }

    /** Buttons side by side, equally wide. */
    private static void share(LinearLayout row, Button button) {
        LinearLayout.LayoutParams lp = (LinearLayout.LayoutParams) button.getLayoutParams();
        lp.width = 0;
        lp.weight = 1;
        row.addView(button);
    }

    private void go(String where) {
        choosing = where;
        scroll.scrollTo(0, 0);
        build();
    }

    /** The one thing that stops blocking from working right now, with a button that fixes it. */
    private void problems() {
        boolean wanted = startAfter > 0 || store.wantsWatching();
        if (wanted && Phone.watchingAllowed(this) && AppBlockerService.running == null && System.currentTimeMillis() - openedAt > 3000) {
            problem(card(), "Blocking is off right now: your phone stopped it. On the next screen, switch Studenv off, then on again.", "Turn it back on", v -> openAccessibility());
            // Gone by itself if the phone does bring it back.
            handler.postDelayed(rebuild, 3000);
        }
        List<SetupStep> left = SetupStep.left(this);
        if (wanted && !left.isEmpty()) {
            boolean works = Phone.watchingAllowed(this);
            String steps = left.size() == 1 ? "One step left" : left.size() + " steps left";
            problem(card(), steps + (works ? ", so your phone doesn't stop blocking." : " before Studenv can block."), "Finish setup", v -> setUp());
        }
        if (store.on(BlockStore.NOTIFICATIONS) && !Phone.notificationsAllowed(this)) {
            problem(card(), "Allow Studenv to hold notifications.", "Allow",
                    v -> open(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)));
        }
    }

    private void begin(int minutes) {
        if (!store.needsWatching() && !store.on(BlockStore.NOTIFICATIONS)) {
            say("Choose what to block first.");
            go(BlockStore.LIST_APPS);
            return;
        }
        if (store.needsWatching() && !Phone.watchingAllowed(this)) {
            // Starts by itself once Studenv is allowed.
            startAfter = minutes;
            setUp();
            return;
        }
        store.start(minutes);
        changed();
        scroll.smoothScrollTo(0, 0);
    }

    // ---- Websites ----

    private void buildWebsites() {
        boolean active = store.active();
        head("Websites to block");
        text(root, active ? "Locked until the block ends." : "Type a name, like reddit, or an address, like reddit.com.", 13, SOFT, false);
        LinearLayout names = column();
        Runnable show = () -> {
            names.removeAllViews();
            chips(names, BlockStore.LIST_SITES, active);
            chips(names, BlockStore.LIST_WORDS, active);
        };
        if (!active) addBox(root, "reddit", this::addBlocked, show);
        root.addView(names);
        show.run();

        LinearLayout allowed = card();
        text(allowed, "Never block", 16, Color.WHITE, true);
        text(allowed, "Only if a site you need gets blocked by mistake.", 13, SOFT, false);
        LinearLayout never = column();
        Runnable showNever = () -> {
            never.removeAllViews();
            chips(never, BlockStore.LIST_ALLOWED, active);
        };
        if (!active) addBox(allowed, "wikipedia.org", this::addAllowed, showNever);
        allowed.addView(never);
        showNever.run();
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

    // ---- More options ----

    private void buildMore() {
        head("More options");

        LinearLayout notes = card();
        toggle(notes, "Hold notifications", Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? "While a block lasts. They come back when it was due to end."
                : "Removes them while a block lasts.", BlockStore.NOTIFICATIONS, false);
        if (store.on(BlockStore.NOTIFICATIONS)) {
            toggle(notes, "Let text messages through", "So login codes from your bank still arrive.", BlockStore.TEXTS_THROUGH, false);
        }

        LinearLayout warn = card();
        toggle(warn, "Warn me if blocking stops", "Some phones switch blockers off on their own.", BlockStore.WARN, false);
        if (store.on(BlockStore.WARN) && !Phone.warningsAllowed(this)) {
            problem(warn, "Your phone isn't letting Studenv show notifications.", "Open settings", v -> appSettings());
        }

        toggle(card(), "Hide from recent apps", "While blocking is on. Some phones stop blocking when Studenv is cleared from that list.", BlockStore.HIDE, false);

        Set<String> other = new TreeSet<>();
        for (String app : Phone.browsers(this)) if (!Phone.BROWSERS.containsKey(app)) other.add(label(app));
        if (!other.isEmpty()) {
            toggle(card(), "Close browsers Studenv can't check", join(other), BlockStore.OTHER_BROWSERS, false);
        }

        if (Phone.watchingAllowed(this) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            LinearLayout bank = card();
            text(bank, "Bank or payment app won't open?", 16, Color.WHITE, true);
            text(bank, "Some refuse to run beside a blocker. Switch Studenv off, use your bank app, then come back here.", 13, SOFT, false);
            bank.addView(button("Switch it off for now", false, v -> {
                AppBlockerService service = AppBlockerService.running;
                if (service == null) { openAccessibility(); return; }
                service.switchOff();
                handler.postDelayed(rebuild, 600);
            }));
        }

        LinearLayout limits = card();
        text(limits, "Good to know", 16, Color.WHITE, true);
        text(limits, "Facebook Reels are recognised only in English. TikTok is all short videos, so choose it as an app. Links opened inside other apps aren't checked.", 13, SOFT, false);
    }

    // ---- Reports ----

    private void sendReport() {
        Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain")
                .putExtra(Intent.EXTRA_SUBJECT, "Studenv blocking report")
                .putExtra(Intent.EXTRA_TEXT, report());
        open(Intent.createChooser(send, "Send the report"));
    }

    /** What is on, and what the last look at each app came to. No addresses, and nothing the person chose. */
    private String report() {
        StringBuilder all = new StringBuilder("Studenv ");
        try {
            all.append(getPackageManager().getPackageInfo(getPackageName(), 0).versionName);
        } catch (PackageManager.NameNotFoundException e) {
            all.append("unknown version");
        }
        all.append(", Android ").append(Build.VERSION.RELEASE).append(", ").append(Build.MANUFACTURER).append(' ').append(Build.MODEL)
                .append("\nBlock ").append(store.active() ? "on" : "off")
                .append(", Shorts ").append(store.on(BlockStore.SHORTS) ? "on" : "off")
                .append(", websites ").append(store.blocksSites() ? "chosen" : "none")
                .append(", allowed ").append(Phone.watchingAllowed(this) ? "yes" : "no")
                .append(", watching ").append(AppBlockerService.running != null ? "yes" : "no")
                .append(", hidden from recents ").append(store.on(BlockStore.HIDE) ? "yes" : "no");
        for (SetupStep step : SetupStep.needed(this)) {
            Boolean allowed = step.allowed(this);
            all.append(", ").append(step.title.toLowerCase(Locale.ROOT)).append(' ').append(allowed == null ? "unknown" : allowed ? "yes" : "no");
        }
        all.append(KeepGoing.endings(this));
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
        return all.toString();
    }

    // ---- Choosing apps ----

    private void buildApps() {
        boolean active = store.active();
        String list = choosing;
        head(list.equals(BlockStore.LIST_PAUSED) ? "Apps to pause" : "Apps to block");
        text(root, active ? "Locked until the block ends." : "Your phone app, Settings and Home screen always work, so they aren't here.", 13, SOFT, false);

        final List<String[]> items = new ArrayList<>();
        PackageManager pm = getPackageManager();
        Set<String> open = Phone.alwaysOpen(this);
        Intent launcher = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
        for (ResolveInfo info : pm.queryIntentActivities(launcher, 0)) {
            String app = info.activityInfo.packageName;
            if (open.add(app)) items.add(new String[] {name(info.loadLabel(pm)), app});
        }
        Set<String> chosen = store.list(list);
        Collections.sort(items, (a, b) -> {
            boolean first = chosen.contains(a[1]);
            return first != chosen.contains(b[1]) ? (first ? -1 : 1) : a[0].compareToIgnoreCase(b[0]);
        });

        LinearLayout rows = column();
        List<CheckBox> boxes = new ArrayList<>();
        TextView first = chosen.isEmpty() ? null : text(rows, "Chosen", 13, AMBER, true);
        TextView rest = null;
        for (String[] item : items) {
            if (rest == null && !chosen.contains(item[1])) rest = text(rows, first == null ? "All apps" : "Other apps", 13, AMBER, true);
            CheckBox box = new CheckBox(this);
            box.setText(item[0]);
            box.setTextSize(16);
            box.setTextColor(Color.WHITE);
            box.setMinHeight(dp(56));
            box.setPadding(dp(10), 0, 0, 0);
            box.setCompoundDrawablePadding(dp(12));
            box.setCompoundDrawables(sized(new ColorDrawable(Color.TRANSPARENT)), null, null, null);
            box.setChecked(chosen.contains(item[1]));
            box.setEnabled(!active);
            box.setOnCheckedChangeListener((b, on) -> {
                if (on) store.add(list, item[1]); else store.remove(list, item[1]);
                if (AppBlockerService.running != null) AppBlockerService.running.refresh();
            });
            boxes.add(box);
            rows.addView(box);
        }
        View[] heads = {first, rest};
        EditText search = field("Search apps");
        search.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) {}
            @Override public void onTextChanged(CharSequence s, int a, int b, int c) {}
            @Override public void afterTextChanged(Editable s) {
                appSearch = s.toString().trim().toLowerCase(Locale.getDefault());
                for (View head : heads) if (head != null) head.setVisibility(appSearch.isEmpty() ? View.VISIBLE : View.GONE);
                for (int i = 0; i < boxes.size(); i++) {
                    boolean fits = items.get(i)[0].toLowerCase(Locale.getDefault()).contains(appSearch);
                    boxes.get(i).setVisibility(fits ? View.VISIBLE : View.GONE);
                }
            }
        });
        search.setText(appSearch);
        root.addView(search);
        root.addView(rows);
        // Reading a hundred icons takes a while, so they follow the names.
        new Thread(() -> {
            for (int i = 0; i < boxes.size(); i++) {
                CheckBox box = boxes.get(i);
                try {
                    Drawable icon = pm.getApplicationIcon(items.get(i)[1]);
                    handler.post(() -> box.setCompoundDrawables(sized(icon), null, null, null));
                } catch (PackageManager.NameNotFoundException | RuntimeException e) {
                    // Its name alone.
                }
            }
        }).start();
    }

    private Drawable sized(Drawable icon) {
        icon.setBounds(0, 0, dp(36), dp(36));
        return icon;
    }

    /** Some apps have spaces around their name, also ones that "trim" leaves, which put them in the wrong place in the list. */
    private static String name(CharSequence label) { return String.valueOf(label).replaceAll("^[\\s\\p{Z}\\p{Cf}]+|[\\s\\p{Z}\\p{Cf}]+$", ""); }

    // ---- Setting up ----

    /** The step the person has been sent to the phone's settings for. */
    private SetupStep waitingFor;
    private long waitUntil = 0;
    /** Brings the person back the moment they have switched it on. Accessibility does that itself, through comeBack. */
    private final Runnable whenAllowed = new Runnable() {
        @Override
        public void run() {
            if (waitingFor == null || System.currentTimeMillis() > waitUntil) return;
            if (Boolean.TRUE.equals(waitingFor.allowed(BlockingActivity.this))) {
                awaited = true;
                comeBack(BlockingActivity.this);
            } else {
                handler.postDelayed(this, 500);
            }
        }
    };

    private void setUp() { go(SETUP); }

    private void buildSetup() {
        head("Set up blocking");
        List<SetupStep> all = SetupStep.needed(this);
        text(root, all.size() == 1 ? "One switch in your phone's settings. Once is enough."
                : "Your phone stops apps on its own, so it needs a few switches. Once is enough.", 14, SOFT, false);
        boolean next = true;
        for (int i = 0; i < all.size(); i++) {
            SetupStep step = all.get(i);
            boolean done = step.done(this);
            // Only the next one is open, so there is never a choice to make and its button is on the screen.
            if (done || !next) {
                text(root, (done ? "\u2713  " : (i + 1) + ".  ") + step.title, 16, SOFT, false).setPadding(dp(16), dp(14), dp(16), 0);
                continue;
            }
            next = false;
            LinearLayout into = card();
            if (all.size() > 1) text(into, "Step " + (i + 1) + " of " + all.size(), 13, AMBER, true);
            if (step == SetupStep.ACCESSIBILITY && refused && Build.VERSION.SDK_INT >= 33) {
                heldBack(into);
                continue;
            }
            text(into, step.title, 18, Color.WHITE, true);
            text(into, step.why, 13, SOFT, false);
            text(into, step.how, 15, Color.WHITE, false);
            if (step == SetupStep.AUTOSTART && triedAutostart) {
                text(into, "Still off. If that list didn't open: open your phone's Security app, tap Permissions, then Autostart, and switch Studenv on.", 14, AMBER, false);
            }
            LinearLayout row = new LinearLayout(this);
            row.addView(button(step == SetupStep.AUTOSTART ? "Open Autostart" : "Allow", true, v -> allow(step)));
            into.addView(row);
            if (step != SetupStep.ACCESSIBILITY) {
                row.addView(button("Skip", false, v -> {
                    store.set(step.seen(), true);
                    if (SetupStep.left(this).isEmpty()) finishSetup();
                    build();
                }));
            }
        }
    }

    /**
     * Since Android 13 the switch is grey for an app that didn't come from a store, and the phone
     * only says "restricted". The way out is a menu that appears on the app's page after trying once.
     */
    private void heldBack(LinearLayout into) {
        text(into, "Was the switch grey?", 18, Color.WHITE, true);
        text(into, "Android does that to every app installed from a file. You can allow it once:", 13, SOFT, false);
        text(into, "1.  Tap \u201cOpen app info\u201d below.", 15, Color.WHITE, false);
        text(into, "2.  Tap \u22ee at the top right, then \u201cAllow restricted settings\u201d.", 15, Color.WHITE, false);
        text(into, "3.  Come back here and tap \u201cTry again\u201d.", 15, Color.WHITE, false);
        LinearLayout row = new LinearLayout(this);
        row.addView(button("Open app info", true, v -> appSettings()));
        row.addView(button("Try again", false, v -> openAccessibility()));
        into.addView(row);
        text(into, "No \u22ee there? Tap Try again, tap the grey Studenv switch once, then come back.", 13, SOFT, false);
    }

    private void allow(SetupStep step) {
        if (step == SetupStep.ACCESSIBILITY) { openAccessibility(); return; }
        // A phone that doesn't say whether it is on: being there has to count.
        // Neither does a Xiaomi with its battery limits: it has its own, which it keeps to itself.
        if (step.allowed(this) == null || (step == SetupStep.BATTERY && KeepGoing.xiaomi(store))) store.set(step.seen(), true);
        waitingFor = step;
        waitUntil = System.currentTimeMillis() + 3 * 60_000;
        handler.postDelayed(whenAllowed, 500);
        if (step == SetupStep.BATTERY) {
            Intent limits = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.fromParts("package", getPackageName(), null));
            try {
                // By name: some phones have a second app for this, and then ask which one to use.
                startActivity(new Intent(limits).setPackage("com.android.settings"));
            } catch (ActivityNotFoundException | SecurityException e) {
                open(limits);
            }
        } else if (step == SetupStep.POPUP) {
            try {
                startActivity(new Intent("miui.intent.action.APP_PERM_EDITOR").setPackage("com.miui.securitycenter").putExtra("extra_pkgname", getPackageName()));
            } catch (ActivityNotFoundException | SecurityException e) {
                appSettings();
            }
        } else {
            triedAutostart = true;
            openAutostart();
        }
    }

    /** Xiaomi's list of apps that may start by themselves. Newer phones no longer have the switch on the app's own page. */
    private void openAutostart() {
        Intent[] ways = {
                new Intent().setClassName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"),
                new Intent("miui.intent.action.OP_AUTO_START").addCategory(Intent.CATEGORY_DEFAULT),
        };
        for (Intent way : ways) {
            try {
                startActivity(way);
                Toast.makeText(this, "Scroll down to Studenv and switch it on.", Toast.LENGTH_LONG).show();
                return;
            } catch (RuntimeException e) {
                // Not on this version: the next one.
            }
        }
        appSettings();
    }

    private void finishSetup() {
        choosing = null;
        say("All set.");
    }

    // ---- Permissions ----

    private void openAccessibility() {
        awaited = true;
        // Many phones scroll to the named service and light it up; the others ignore this.
        String ours = new ComponentName(this, AppBlockerService.class).flattenToString();
        Bundle show = new Bundle();
        show.putString(":settings:fragment_args_key", ours);
        open(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)
                .putExtra(":settings:fragment_args_key", ours).putExtra(":settings:show_fragment_args", show));
    }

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
        // A session that is running already counts from now on; the website only tells of it once.
        if (on && key.equals(BlockStore.WITH_FOCUS)) store.focus(store.focusLeft());
        startAfter = 0;
        changed();
        if (!on) return;
        boolean watches = key.equals(BlockStore.SHORTS) || key.equals(BlockStore.ADULT) || key.equals(BlockStore.PAUSE);
        if (key.equals(BlockStore.PAUSE) && store.list(BlockStore.LIST_PAUSED).isEmpty()) {
            go(BlockStore.LIST_PAUSED);
        } else if (watches && !Phone.watchingAllowed(this)) {
            setUp();
        } else if (key.equals(BlockStore.NOTIFICATIONS) && !Phone.notificationsAllowed(this)) {
            open(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS));
        } else if (key.equals(BlockStore.WARN) && !Phone.warningsAllowed(this) && Build.VERSION.SDK_INT >= 33) {
            requestPermissions(new String[] {"android.permission.POST_NOTIFICATIONS"}, 1);
        }
    }

    // ---- Pieces ----

    private interface Adder { boolean add(String typed); }

    /** show: draws the list again. The box itself stays, so the keyboard does too and the next name can follow. */
    private void addBox(LinearLayout into, String hint, Adder adder, Runnable show) {
        LinearLayout row = new LinearLayout(this);
        row.setGravity(Gravity.CENTER_VERTICAL);
        EditText field = field(hint);
        field.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        Runnable submit = () -> {
            String typed = field.getText().toString().trim();
            if (typed.isEmpty() || !adder.add(typed)) return;
            field.setText("");
            apply();
            show.run();
        };
        field.setImeOptions(EditorInfo.IME_ACTION_DONE);
        field.setOnEditorActionListener((v, action, event) -> { submit.run(); return true; });
        row.addView(field);
        Button add = button("Add", true, v -> submit.run());
        ((LinearLayout.LayoutParams) add.getLayoutParams()).setMargins(dp(8), 0, 0, 0);
        row.addView(add);
        into.addView(row);
    }

    private void chips(LinearLayout into, String list, boolean locked) {
        for (String value : new TreeSet<>(store.list(list))) {
            LinearLayout row = new LinearLayout(this);
            row.setGravity(Gravity.CENTER_VERTICAL);
            TextView name = text(row, value, 15, Color.WHITE, false);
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
        // A block locks what is on; blocking more is always allowed.
        s.setEnabled(!store.active() || key.equals(BlockStore.WARN) || key.equals(BlockStore.HIDE)
                || (!store.on(key) && (key.equals(BlockStore.SHORTS) || key.equals(BlockStore.ADULT) || key.equals(BlockStore.WITH_FOCUS))));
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
