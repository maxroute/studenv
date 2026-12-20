package online.studenv.app;

import android.content.ComponentName;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.widget.FrameLayout;
import androidx.browser.customtabs.CustomTabsCallback;
import androidx.browser.customtabs.CustomTabsClient;
import androidx.browser.customtabs.CustomTabsServiceConnection;
import androidx.browser.customtabs.CustomTabsSession;
import com.google.androidbrowserhelper.trusted.LauncherActivity;
import com.google.androidbrowserhelper.trusted.SessionStore;

/**
 * Opens the website in the phone's browser. A browser that isn't running yet shows an
 * empty screen for seconds, so the opening animation plays here first, while the browser
 * starts and fetches the page unseen.
 */
public class OpeningActivity extends LauncherActivity {
    /** Set where the browser is ready already: the animation doesn't hold it up. */
    public static final String AT_ONCE = "online.studenv.app.AT_ONCE";
    /** The name the app's icon points at on every phone it is installed on. It can't change. */
    public static final String ICON = "com.google.androidbrowserhelper.trusted.LauncherActivity";
    /** Never wait longer than this, whatever the animation does. */
    private static final long LONGEST_MS = 4500;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable launch = this::launchWhenSeen;
    private CustomTabsServiceConnection warm;
    private boolean started = false;
    private boolean due = false;
    private boolean launched = false;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (isFinishing() || !plays()) return;
        overridePendingTransition(0, 0);
        FrameLayout screen = new FrameLayout(this);
        screen.setBackgroundColor(Color.rgb(5, 5, 5));
        screen.setFitsSystemWindows(true);
        screen.addView(new IntroView(this, launch));
        setContentView(screen);
        if (getIntent().getBooleanExtra(AT_ONCE, false) || !warmUp()) handler.post(launch);
        else handler.postDelayed(launch, LONGEST_MS);
    }

    /** A link opened while Studenv is already there goes straight to it. */
    private boolean plays() { return isTaskRoot(); }

    @Override
    protected boolean shouldLaunchImmediately() { return !plays(); }

    /** The website then goes on from where this animation ends, instead of playing its own from the start. */
    @Override
    protected Uri getLaunchingUrl() {
        Uri url = super.getLaunchingUrl();
        return plays() && url.isHierarchical() && url.getQueryParameter("from") == null
                ? url.buildUpon().appendQueryParameter("from", "app").build() : url;
    }

    /** Starts the browser out of sight and lets it fetch the page. The same session opens it afterwards. */
    private boolean warmUp() {
        String browser = CustomTabsClient.getPackageName(this, null);
        if (browser == null) return false;
        Uri url = getLaunchingUrl();
        int session = SessionStore.makeSessionId(getTaskId());
        CustomTabsServiceConnection connection = new CustomTabsServiceConnection() {
            @Override
            public void onCustomTabsServiceConnected(ComponentName name, CustomTabsClient client) {
                client.warmup(0);
                CustomTabsSession open = client.newSession(new CustomTabsCallback(), session);
                if (open != null) open.mayLaunchUrl(url, null, null);
            }
            @Override
            public void onServiceDisconnected(ComponentName name) {}
        };
        try {
            if (!CustomTabsClient.bindCustomTabsService(this, browser, connection)) return false;
        } catch (RuntimeException e) {
            return false;
        }
        warm = connection;
        return true;
    }

    /** Android opens nothing for an app that has been left meanwhile: then it waits for the return. */
    private void launchWhenSeen() {
        handler.removeCallbacks(launch);
        if (launched || isFinishing()) return;
        due = true;
        if (!started) return;
        launched = true;
        launchTwa();
    }

    @Override
    protected void onStart() {
        super.onStart();
        started = true;
        if (due) handler.post(launch);
    }

    @Override
    protected void onStop() {
        started = false;
        super.onStop();
    }

    /** The browser takes the animation's place without sliding in. */
    @Override
    public void startActivity(Intent intent, Bundle options) {
        super.startActivity(intent, options);
        if (launched) overridePendingTransition(0, 0);
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        if (warm != null) unbindService(warm);
        warm = null;
        super.onDestroy();
    }
}
