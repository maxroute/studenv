package online.studenv.app.blocking;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Browser;
import android.view.Gravity;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import android.widget.TextView;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * While a block lasts, steps out of blocked apps and blocked websites, behind a
 * "Blocked" card. It looks at two things only: which apps are on screen, and
 * the address bar of a browser. Nothing is kept and nothing leaves the phone.
 */
public class AppBlockerService extends AccessibilityService {
    private static final long CARD_MS = 1500;
    private static final long LOOK_GAP_MS = 200;
    private static final long RETRY_MS = 1000;
    /** Step out by now even if the card hasn't been drawn. */
    private static final long DRAW_LIMIT_MS = 500;

    /** Null while the phone isn't running the service, whatever its settings say. */
    static AppBlockerService running;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private BlockStore store;
    private WebRules rules;
    private Set<String> blockedApps = Collections.emptySet();
    private Set<String> adultSites;
    private boolean closingForGood = false;
    private boolean lookDue = false;

    private TextView card;
    private long cardSince = 0;
    /** Bounds the card covers; null for the whole screen. */
    private Rect cardBounds;

    /** Steps taken against what is on screen now. 0 when nothing blocked is there. */
    private int tries = 0;
    /** A browser we left while its tab still showed a blocked page. */
    private String stuckBrowser;

    private final Runnable look = this::look;
    private final Runnable refresh = this::refresh;

    /** What was found on screen, and where. */
    private static final class Found {
        String app;
        String label;
        AccessibilityWindowInfo window;
        boolean site;
    }

    @Override
    protected void onServiceConnected() {
        running = this;
        store = new BlockStore(this);
        refresh();
    }

    /** Takes in changed choices, and listens for no more than the current block needs. */
    void refresh() {
        handler.removeCallbacks(refresh);
        long left = store.left();
        boolean sites = left > 0 && store.blocksSites();
        boolean apps = left > 0 && store.blocksApps();

        blockedApps = new HashSet<>();
        if (apps) blockedApps.addAll(store.list(BlockStore.LIST_APPS));
        if (sites && store.on(BlockStore.OTHER_BROWSERS)) {
            Set<String> unreadable = Phone.browsers(this);
            unreadable.removeAll(Phone.BROWSERS.keySet());
            blockedApps.addAll(unreadable);
        }
        blockedApps.removeAll(Phone.alwaysOpen(this));

        if (sites && store.on(BlockStore.ADULT) && adultSites == null) adultSites = readAdultSites();
        if (!sites) adultSites = null;
        rules = sites
                ? new WebRules(store.list(BlockStore.LIST_SITES), store.list(BlockStore.LIST_WORDS),
                        store.list(BlockStore.LIST_ALLOWED), store.on(BlockStore.ADULT) ? adultSites : null)
                : null;

        AccessibilityServiceInfo info = getServiceInfo();
        if (info != null) {
            boolean busy = apps || sites;
            info.eventTypes = AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED
                    | (busy ? AccessibilityEvent.TYPE_WINDOWS_CHANGED : 0)
                    | (sites ? AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED : 0);
            info.flags = (busy ? AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS : 0)
                    | (sites ? AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS : 0);
            // No delay for apps opening; a little for pages, which change constantly.
            info.notificationTimeout = sites ? 50 : 0;
            setServiceInfo(info);
        }
        tries = 0;
        stuckBrowser = null;
        if (left > 0) {
            handler.postDelayed(refresh, left + 500);
            lookSoon(0);
        } else {
            handler.removeCallbacks(look);
            lookDue = false;
            hideCard();
        }
    }

    /** Used before opening an app that refuses to run beside this permission. */
    void switchOff() {
        closingForGood = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) disableSelf();
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (store == null || (blockedApps.isEmpty() && rules == null)) return;
        int type = event.getEventType();
        if (type == AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED) {
            // Pages change constantly. Only a browser's matter, and a few looks a second are enough.
            if (rules == null || !Phone.BROWSERS.containsKey(String.valueOf(event.getPackageName()))) return;
            if (!lookDue) lookSoon(LOOK_GAP_MS);
            return;
        }
        // An app's window can be listed a moment after it says it has opened.
        if (tries == 0) look();
        if (tries == 0) lookSoon(LOOK_GAP_MS);
    }

    private void lookSoon(long delay) {
        handler.removeCallbacks(look);
        handler.postDelayed(look, delay);
        lookDue = true;
    }

    private void look() {
        handler.removeCallbacks(look);
        lookDue = false;
        if (store == null || !store.active()) {
            tries = 0;
            hideCard();
            return;
        }
        Found found = find();
        if (found == null) {
            tries = 0;
            long shown = SystemClock.uptimeMillis() - cardSince;
            if (card != null && shown < CARD_MS) lookSoon(CARD_MS - shown);
            else hideCard();
            return;
        }
        tries++;
        if (found.site) leaveSite(found);
        else leaveApp(found);
        lookSoon(RETRY_MS);
    }

    private void leaveApp(Found found) {
        boolean small = isSmall(found.window);
        Rect bounds = null;
        if (small) {
            bounds = new Rect();
            found.window.getBoundsInScreen(bounds);
        }
        // Back returns to where the app was opened from; Home is for one that keeps coming back.
        // A small window that survives both stays covered until it is closed.
        int step = tries;
        showCard(found.label + " is blocked", step <= 2 ? null : bounds, () -> {
            if (isPictureInPicture(found.window)) {
                AccessibilityNodeInfo root = found.window.getRoot();
                if (root != null) root.performAction(AccessibilityNodeInfo.ACTION_DISMISS);
            } else if (step <= 2) {
                performGlobalAction(GLOBAL_ACTION_BACK);
            } else if (!small || step == 3) {
                performGlobalAction(GLOBAL_ACTION_HOME);
            }
        });
    }

    private void leaveSite(Found found) {
        int step = tries;
        showCard(found.label, null, () -> {
            if (step == 1 && !found.app.equals(stuckBrowser)) {
                // Usually lands on the page the link was on. If that closes the browser
                // instead, the blocked page is still in its tab: remember that.
                stuckBrowser = found.app;
                performGlobalAction(GLOBAL_ACTION_BACK);
            } else if (step <= 2) {
                openBlockedPage(found.app);
            } else if (step >= 4) {
                performGlobalAction(GLOBAL_ACTION_HOME);
            }
        });
    }

    /** A plain Studenv page, so the browser stays usable instead of being closed again and again. */
    private void openBlockedPage(String browser) {
        Intent page = new Intent(Intent.ACTION_VIEW, Uri.parse("https://" + WebRules.HOME + "/blocked.html"))
                .setPackage(browser)
                .putExtra(Browser.EXTRA_APPLICATION_ID, getPackageName())
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            startActivity(page);
        } catch (ActivityNotFoundException | SecurityException e) {
            performGlobalAction(GLOBAL_ACTION_HOME);
        }
    }

    /** The first blocked app or site on screen: full, split, floating or picture-in-picture. */
    private Found find() {
        if (onCall()) return null;
        for (AccessibilityWindowInfo window : getWindows()) {
            if (window.getType() != AccessibilityWindowInfo.TYPE_APPLICATION) continue;
            AccessibilityNodeInfo root = window.getRoot();
            if (root == null || root.getPackageName() == null) continue;
            String app = root.getPackageName().toString();
            Found found = new Found();
            found.app = app;
            found.window = window;
            if (blockedApps.contains(app)) {
                found.label = label(app);
                return found;
            }
            if (rules == null || !Phone.BROWSERS.containsKey(app)) continue;
            String address = address(root, app);
            if (address == null) continue;
            WebRules.Match match = rules.check(address);
            if (match == null) {
                if (app.equals(stuckBrowser)) stuckBrowser = null;
                continue;
            }
            found.site = true;
            found.label = match.kind == WebRules.Kind.SITE ? match.what + " is blocked"
                    : match.kind == WebRules.Kind.WORD ? "Blocked by your word \u201c" + match.what + "\u201d"
                    : "This site is blocked";
            return found;
        }
        return null;
    }

    /** What a browser's address bar shows, or null while it is hidden or being typed in. */
    private String address(AccessibilityNodeInfo root, String app) {
        AccessibilityNodeInfo bar = null;
        List<AccessibilityNodeInfo> named = root.findAccessibilityNodeInfosByViewId(app + ":id/" + Phone.BROWSERS.get(app));
        if (named != null && !named.isEmpty()) bar = named.get(0);
        if (bar == null) bar = barByName(root, new int[] {400});
        if (bar == null || bar.isFocused()) return null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && bar.isShowingHintText()) return null;
        CharSequence text = bar.getText() != null ? bar.getText() : bar.getContentDescription();
        if (text == null || text.length() == 0) return null;
        // Firefox reads its bar out as "example.com. Search or enter address".
        String shown = bar.getText() != null ? text.toString() : text.toString().split("\\. ")[0];
        if (WebRules.looksLikeSite(shown)) store.add(BlockStore.LIST_READ, app);
        return shown;
    }

    /** For a browser that has renamed its bar. Never goes into the page itself. */
    private static AccessibilityNodeInfo barByName(AccessibilityNodeInfo node, int[] budget) {
        if (node == null || --budget[0] < 0 || "android.webkit.WebView".contentEquals(String.valueOf(node.getClassName()))) return null;
        String id = node.getViewIdResourceName();
        if (id != null) {
            String name = id.toLowerCase(java.util.Locale.ROOT);
            boolean bar = name.contains("url") || name.contains("address") || name.contains("omnibox");
            CharSequence text = node.getText() != null ? node.getText() : node.getContentDescription();
            if (bar && text != null && WebRules.looksLikeSite(text.toString().split("\\. ")[0])) return node;
        }
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo hit = barByName(node.getChild(i), budget);
            if (hit != null) return hit;
        }
        return null;
    }

    /** Ringing or talking, in any app: never in the way of a call. */
    private boolean onCall() {
        AudioManager audio = (AudioManager) getSystemService(AUDIO_SERVICE);
        return audio != null && audio.getMode() != AudioManager.MODE_NORMAL;
    }

    private static boolean isPictureInPicture(AccessibilityWindowInfo window) {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && window.isInPictureInPictureMode();
    }

    private boolean isSmall(AccessibilityWindowInfo window) {
        Rect bounds = new Rect();
        window.getBoundsInScreen(bounds);
        long screen = (long) getResources().getDisplayMetrics().widthPixels * getResources().getDisplayMetrics().heightPixels;
        return (long) bounds.width() * bounds.height() < screen * 8 / 10;
    }

    private String label(String app) {
        try {
            PackageManager pm = getPackageManager();
            return String.valueOf(pm.getApplicationLabel(pm.getApplicationInfo(app, 0)));
        } catch (PackageManager.NameNotFoundException e) {
            return "This app";
        }
    }

    private Set<String> readAdultSites() {
        Set<String> all = new HashSet<>(70_000);
        try (BufferedReader in = new BufferedReader(new InputStreamReader(getAssets().open("adult-sites.txt"), StandardCharsets.UTF_8))) {
            for (String line; (line = in.readLine()) != null; ) all.add(line);
        } catch (IOException e) {
            // The names and endings in WebRules still apply.
        }
        return all;
    }

    /**
     * Covers the screen (or a small window), then runs "after". The card has to be
     * drawn first: stepping out sooner shows the app closing, and the card late.
     */
    private void showCard(String title, Rect bounds, Runnable after) {
        if (card != null && (bounds == null ? cardBounds == null : bounds.equals(cardBounds))) {
            after.run();
            return;
        }
        long since = card != null ? cardSince : SystemClock.uptimeMillis();
        hideCard();
        long minutes = Math.max(1, (store.left() + 59_999) / 60_000);
        boolean[] done = {false};
        Runnable once = () -> {
            if (done[0] || !store.active()) return;
            done[0] = true;
            after.run();
        };
        TextView view = new TextView(this) {
            @Override
            protected void onDraw(Canvas canvas) {
                super.onDraw(canvas);
                // One frame later, when this one has reached the screen.
                if (!done[0]) postOnAnimation(() -> handler.post(once));
            }
        };
        view.setText(title + "\n" + minutes + (minutes == 1 ? " minute" : " minutes") + " left");
        view.setTextColor(Color.WHITE);
        view.setTextSize(bounds == null ? 22 : 14);
        view.setGravity(Gravity.CENTER);
        int pad = Math.round(16 * getResources().getDisplayMetrics().density);
        view.setPadding(pad, pad, pad, pad);
        view.setBackgroundColor(Color.rgb(12, 12, 11));
        // Takes touches, so the app behind can't be used, but leaves the phone's own buttons and gestures alone.
        WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                bounds == null ? WindowManager.LayoutParams.MATCH_PARENT : bounds.width(),
                bounds == null ? WindowManager.LayoutParams.MATCH_PARENT : bounds.height(),
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
                        | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
                PixelFormat.OPAQUE);
        if (bounds != null) {
            params.gravity = Gravity.TOP | Gravity.LEFT;
            params.x = bounds.left;
            params.y = bounds.top;
        }
        try {
            ((WindowManager) getSystemService(WINDOW_SERVICE)).addView(view, params);
        } catch (RuntimeException e) {
            once.run();
            return;
        }
        card = view;
        cardSince = since;
        cardBounds = bounds;
        handler.postDelayed(once, DRAW_LIMIT_MS);
    }

    private void hideCard() {
        if (card == null) return;
        try {
            ((WindowManager) getSystemService(WINDOW_SERVICE)).removeView(card);
        } catch (RuntimeException e) {
            // Already gone.
        }
        card = null;
        cardBounds = null;
    }

    @Override
    public void onInterrupt() {
        hideCard();
    }

    @Override
    public boolean onUnbind(Intent intent) {
        handler.removeCallbacksAndMessages(null);
        hideCard();
        if (running == this) running = null;
        // Switched off by the phone or in its settings: say so at once.
        if (!closingForGood) BlockWatch.look(this);
        return super.onUnbind(intent);
    }
}
