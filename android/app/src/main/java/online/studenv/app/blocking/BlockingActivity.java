package online.studenv.app.blocking;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Color;
import android.os.Bundle;
import android.provider.Settings;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;
import java.text.DateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Date;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Where blocking is turned on and started. Each kind has its own switch, and
 * the phone's permission screen opens only when that switch is flipped.
 */
public class BlockingActivity extends Activity {
    private static final int BG = Color.rgb(12, 12, 11);
    private static final int AMBER = Color.rgb(245, 166, 35);
    private BlockStore store;
    private LinearLayout root;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        store = new BlockStore(this);
        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(BG);
        root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        int pad = dp(20);
        root.setPadding(pad, dp(48), pad, dp(40));
        scroll.addView(root);
        setContentView(scroll);
    }

    @Override
    protected void onResume() {
        super.onResume();
        build();
    }

    private void build() {
        root.removeAllViews();
        text("Block distractions", 26, Color.WHITE, true);

        if (store.active()) {
            text("Blocking until " + DateFormat.getTimeInstance(DateFormat.SHORT).format(new Date(store.until())), 16, AMBER, true);
            Button stop = button("Stop blocking");
            stop.setOnClickListener(v -> { store.stop(); build(); });
            root.addView(stop);
        }

        // Apps: needs the accessibility service.
        Switch apps = toggle("Block apps", "Sends you back to Home when you open a chosen app.", store.appsOn());
        apps.setOnCheckedChangeListener((b, on) -> {
            store.setAppsOn(on);
            if (on && !accessibilityEnabled()) {
                Toast.makeText(this, "Find Studenv in the list and switch it on.", Toast.LENGTH_LONG).show();
                startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS));
            }
            build();
        });
        if (store.appsOn()) {
            if (!accessibilityEnabled()) text("Not allowed yet: switch Studenv on in Accessibility settings. It only sees which app is in front.", 13, Color.rgb(229, 72, 77), false);
            appList();
        }

        // Notifications: needs notification access.
        Switch notes = toggle("Hide notifications", "Removes other apps' notifications while a block lasts.", store.notificationsOn());
        notes.setOnCheckedChangeListener((b, on) -> {
            store.setNotificationsOn(on);
            if (on && !notificationAccessEnabled()) startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS));
            build();
        });
        if (store.notificationsOn() && !notificationAccessEnabled()) {
            text("Not allowed yet: switch Studenv on in Notification access.", 13, Color.rgb(229, 72, 77), false);
        }

        if (!store.active()) {
            text("Block now for", 16, Color.WHITE, true);
            LinearLayout row = new LinearLayout(this);
            for (int minutes : new int[] {25, 50, 90}) {
                Button go = button(minutes + " min");
                go.setOnClickListener(v -> begin(minutes));
                row.addView(go);
            }
            root.addView(row);
        }
    }

    private void begin(int minutes) {
        boolean apps = store.appsOn() && !store.packages().isEmpty();
        boolean notes = store.notificationsOn();
        if (!apps && !notes) {
            Toast.makeText(this, "Switch on apps or notifications, and choose apps, first.", Toast.LENGTH_LONG).show();
            return;
        }
        store.start(minutes);
        build();
    }

    private void appList() {
        PackageManager pm = getPackageManager();
        Intent launcher = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> found = pm.queryIntentActivities(launcher, 0);
        final List<String[]> items = new ArrayList<>();
        for (ResolveInfo info : found) {
            String pkg = info.activityInfo.packageName;
            if (pkg.equals(getPackageName())) continue;
            items.add(new String[] {String.valueOf(info.loadLabel(pm)), pkg});
        }
        Collections.sort(items, (a, b) -> a[0].compareToIgnoreCase(b[0]));
        Set<String> chosen = store.packages();
        for (String[] item : items) {
            CheckBox box = new CheckBox(this);
            box.setText(item[0]);
            box.setTextColor(Color.WHITE);
            box.setChecked(chosen.contains(item[1]));
            box.setEnabled(!store.active());
            box.setOnCheckedChangeListener((b, on) -> {
                Set<String> next = store.packages();
                if (on) next.add(item[1]); else next.remove(item[1]);
                store.setPackages(new HashSet<>(next));
            });
            root.addView(box);
        }
    }

    private boolean accessibilityEnabled() {
        String enabled = Settings.Secure.getString(getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
        return enabled != null && enabled.contains(new ComponentName(this, AppBlockerService.class).flattenToString());
    }

    private boolean notificationAccessEnabled() {
        String enabled = Settings.Secure.getString(getContentResolver(), "enabled_notification_listeners");
        return !TextUtils.isEmpty(enabled) && enabled.contains(getPackageName());
    }

    private TextView text(String value, int sp, int color, boolean bold) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextSize(sp);
        view.setTextColor(color);
        if (bold) view.setTypeface(view.getTypeface(), android.graphics.Typeface.BOLD);
        view.setPadding(0, dp(12), 0, dp(4));
        root.addView(view);
        return view;
    }

    private Switch toggle(String title, String detail, boolean on) {
        text(title, 17, Color.WHITE, true);
        text(detail, 13, Color.LTGRAY, false);
        Switch s = new Switch(this);
        s.setChecked(on);
        s.setGravity(Gravity.START);
        root.addView(s);
        return s;
    }

    private Button button(String label) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setBackgroundColor(AMBER);
        b.setTextColor(Color.rgb(20, 16, 10));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.setMargins(0, dp(8), dp(8), 0);
        b.setLayoutParams(lp);
        return b;
    }

    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }
}
