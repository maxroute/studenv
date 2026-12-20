package online.studenv.app.blocking;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.ActivityManager;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.drawable.Drawable;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.AudioPlaybackConfiguration;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.provider.Browser;
import android.view.Gravity;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import androidx.browser.customtabs.CustomTabsClient;
import androidx.browser.customtabs.CustomTabsServiceConnection;
import androidx.browser.customtabs.CustomTabsSession;
import online.studenv.app.OpeningActivity;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.text.DateFormat;
import java.util.ArrayDeque;
import java.util.Collections;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * While a block lasts, steps out of blocked apps, websites and short videos,
 * behind a "Blocked" card. Puts a pause in front of apps the person chose.
 *
 * It looks at three things only: which apps are on screen, the address bar of a
 * browser, and whether one of four known apps (ShortVideos) is showing its
 * short-video screen. Nothing is kept and nothing leaves the phone.
 */
public class AppBlockerService extends AccessibilityService {
    private static final long CARD_MS = 1500;
    /** With buttons on it, long enough to read and tap one. */
    private static final long CARD_BUTTONS_MS = 5000;
    private static final long LOOK_GAP_MS = 200;
    /** How often to look anyway while a browser or a short-video app is open: not every change is reported. */
    private static final long LOOK_ANYWAY_MS = 600;
    /** The most parts of a screen to go through when looking for one without a name. */
    private static final int MOST_PARTS = 800;
    private static final long RETRY_MS = 1000;
    /** How often to look whether a blocked page has opened, and for how long at least and at most. */
    private static final long OPENING_MS = 300;
    private static final long OPENING_LEAST_MS = 600;
    private static final long OPENING_MOST_MS = 6000;
    /** After a tap, when the blocked thing is already on its way out. */
    private static final long SOON_MS = 250;
    private static final long WARM_MS = 30_000;
    /** Step out by now even if the card hasn't been drawn. */
    private static final long DRAW_LIMIT_MS = 500;
    /** Coming back to an app this soon doesn't pause it again. */
    private static final long PAUSE_AGAIN_MS = 2 * 60_000;

    /** Null while the phone isn't running the service, whatever its settings say. */
    static AppBlockerService running;

    /** What the last look at each app came to, for "Something not blocked?". Kept in memory only, with no addresses in it. */
    static final Map<String, String> LAST_LOOK = new HashMap<>();

    /**
     * Brings the service back where the phone ended it and won't start it again itself. Its
     * permission is still on then and Android still holds its place, so starting it is enough.
     */
    static void revive(Context context) {
        if (running != null || !Phone.watchingAllowed(context) || !new BlockStore(context).wantsWatching()) return;
        try {
            context.startService(new Intent(context, AppBlockerService.class));
        } catch (RuntimeException e) {
            // Not allowed from the background just now: the next time Studenv opens.
        }
    }

    private static void note(String app, String what) {
        LAST_LOOK.put(app, DateFormat.getTimeInstance(DateFormat.MEDIUM).format(new Date()) + ", " + what);
    }

    private final Handler handler = new Handler(Looper.getMainLooper());
    private BlockStore store;
    private WebRules rules;
    private Set<String> blockedApps = Collections.emptySet();
    private Set<String> pausedApps = Collections.emptySet();
    private boolean shorts = false;
    /** A timed block was running at the last refresh. */
    private boolean blockOn = false;
    private boolean busy = false;
    /** Hearing about every change inside pages: only while an app that needs it is on screen. */
    private boolean hearingPages = false;
    private Set<String> adultSites;
    private boolean closingForGood = false;
    private boolean lookDue = false;

    private BlockedScreen card;
    private String cardTitle;
    private long cardSince = 0;
    private long cardFor = CARD_MS;
    /** What a tapped button does, once nothing blocked is left behind the card. */
    private Runnable tapped;
    /** Held while the browser is kept ready; null otherwise. */
    private CustomTabsServiceConnection warm;
    /** Bounds the card covers; null for the whole screen. */
    private Rect cardBounds;

    /** Steps taken against what is on screen now. 0 when nothing blocked is there. */
    private int tries = 0;
    /** A browser we left while its tab still showed a blocked page. */
    private String stuckBrowser;
    /** The blocked page on screen now was met with Back, not found again in a browser we had left. */
    private boolean backFirst = true;
    /** Waiting behind the card for that page to open: see hasOpened. */
    private boolean opening = false;
    private long openingSince = 0;
    /** The title of the last page that wasn't blocked, and whether an address has been typed since. */
    private String pageBefore = "";
    private boolean typed = false;
    private long nextLook = RETRY_MS;
    /** An app we left while it still showed a short video, so it will open there again. */
    private String stuckShorts;

    private PauseScreen pause;
    /** Paused apps that were let through and are still on screen. */
    private Set<String> through = new HashSet<>();
    /** When each of them was last left. */
    private final Map<String, Long> leftAt = new HashMap<>();

    private final Runnable look = this::look;
    private final Runnable lookAnyway = this::look;
    private final Runnable refresh = this::refresh;

    /** What was found on screen, and where. */
    private static final class Found {
        String app;
        String label;
        AccessibilityWindowInfo window;
        boolean site;
        boolean shortVideo;
        /** Blocked by a switch, not by the block that is running: no time left to show. */
        boolean always;
    }

    private static final class Screen {
        /** The first blocked thing, or null. */
        Found blocked;
        final Set<String> apps = new HashSet<>();
        /** An app is there whose pages have to be followed. */
        boolean pages;
    }

    /** Only revive starts it this way. Once Android has connected it, or hasn't, it needn't stay started. */
    @Override
    public int onStartCommand(Intent intent, int flags, int id) {
        handler.postDelayed(this::stopSelf, 5000);
        return START_NOT_STICKY;
    }

    @Override
    protected void onServiceConnected() {
        running = this;
        // Back to where the person was, so they needn't find the way themselves.
        BlockingActivity.comeBack(this);
        store = new BlockStore(this);
        refresh();
    }

    /** Takes in changed choices, and listens for no more than the current block needs. */
    void refresh() {
        handler.removeCallbacks(refresh);
        KeepGoing.apply(this);
        long left = store.left();
        blockOn = left > 0;
        boolean sites = blockOn && store.blocksSites();
        boolean apps = blockOn && store.blocksApps();
        shorts = store.on(BlockStore.SHORTS);
        boolean adult = store.on(BlockStore.ADULT);

        blockedApps = new HashSet<>();
        if (apps) blockedApps.addAll(store.list(BlockStore.LIST_APPS));
        if ((sites || adult) && store.on(BlockStore.OTHER_BROWSERS)) {
            Set<String> unreadable = Phone.browsers(this);
            unreadable.removeAll(Phone.BROWSERS.keySet());
            blockedApps.addAll(unreadable);
        }
        pausedApps = store.pauses() ? store.list(BlockStore.LIST_PAUSED) : new HashSet<>();
        Set<String> open = Phone.alwaysOpen(this);
        blockedApps.removeAll(open);
        pausedApps.removeAll(open);

        if (adult && adultSites == null) adultSites = readAdultSites();
        if (!adult) adultSites = null;
        rules = null;
        if (sites || shorts || adult) {
            Set<String> blockedSites = sites ? store.list(BlockStore.LIST_SITES) : new HashSet<>();
            if (shorts) blockedSites.addAll(ShortVideos.SITES);
            rules = new WebRules(blockedSites, sites ? store.list(BlockStore.LIST_WORDS) : Collections.<String>emptySet(),
                    store.list(BlockStore.LIST_ALLOWED), adult ? adultSites : null);
        }

        busy = apps || rules != null || !blockedApps.isEmpty() || !pausedApps.isEmpty();
        listen(false);
        tries = 0;
        stuckBrowser = null;
        stuckShorts = null;
        if (blockOn) handler.postDelayed(refresh, left + 500);
        if (busy) {
            lookSoon(0);
        } else {
            handler.removeCallbacks(look);
            handler.removeCallbacks(lookAnyway);
            lookDue = false;
            hideCard();
            hidePause();
        }
    }

    private void listen(boolean pages) {
        hearingPages = pages;
        AccessibilityServiceInfo info = getServiceInfo();
        if (info == null) return;
        info.eventTypes = AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED
                | (busy ? AccessibilityEvent.TYPE_WINDOWS_CHANGED : 0)
                | (pages ? AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED : 0);
        // Apps mark parts of their screens "not important", and Android then keeps quiet about
        // them: without that flag, going from YouTube's Home to Shorts can pass unnoticed.
        info.flags = AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS
                | AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS
                | AccessibilityServiceInfo.FLAG_INCLUDE_NOT_IMPORTANT_VIEWS;
        // No delay for apps opening; a little for pages, which change constantly.
        info.notificationTimeout = pages ? 50 : 0;
        setServiceInfo(info);
    }

    private boolean hasPages(String app) {
        return (rules != null && Phone.BROWSERS.containsKey(app)) || (shorts && ShortVideos.APPS.containsKey(app));
    }

    /** Used before opening an app that refuses to run beside this permission. */
    void switchOff() {
        closingForGood = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) disableSelf();
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (store == null || !busy) return;
        int type = event.getEventType();
        if (type == AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED) {
            // Pages change constantly. Only these apps' matter, and a few looks a second are enough.
            if (!hasPages(String.valueOf(event.getPackageName()))) return;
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
        handler.removeCallbacks(lookAnyway);
        lookDue = false;
        if (store == null || !busy) return;
        if (blockOn && !store.active()) {
            refresh();
            return;
        }
        boolean handsOff = onCallOrAlarm();
        Screen screen = handsOff ? new Screen() : read();
        Found found = screen.blocked;
        if (screen.pages != hearingPages) {
            listen(screen.pages);
            // Something may have changed before this took effect.
            if (screen.pages && found == null) lookSoon(LOOK_GAP_MS);
        }
        if (found != null) {
            hidePause();
            tries++;
            nextLook = RETRY_MS;
            if (found.shortVideo) leaveShorts(found);
            else if (found.site) leaveSite(found);
            else leaveApp(found);
            lookSoon(nextLook);
            return;
        }
        // With the screen off there is nothing to see; waking it is reported.
        if (handsOff || (screen.pages && ((PowerManager) getSystemService(POWER_SERVICE)).isInteractive())) {
            handler.postDelayed(lookAnyway, handsOff ? 3 * LOOK_ANYWAY_MS : LOOK_ANYWAY_MS);
        }
        // Still on screen after stepping back, so Back worked. The address can't tell: a new tab has none.
        if (tries > 0 && stuckBrowser != null && screen.apps.contains(stuckBrowser)) stuckBrowser = null;
        tries = 0;
        long rest = cardFor - (SystemClock.uptimeMillis() - cardSince);
        Runnable then = tapped;
        // Looks again on the way, so that a call is never kept waiting behind the card.
        if (then != null && !handsOff) {
            tapped = null;
            then.run();
        } else if (card != null && rest > 0 && !handsOff) {
            lookSoon(Math.min(rest, LOOK_ANYWAY_MS));
        } else {
            hideCard();
        }
        pauseIfNeeded(screen.apps);
    }

    // ---- The pause ----

    private void pauseIfNeeded(Set<String> apps) {
        long now = SystemClock.elapsedRealtime();
        for (String app : through) if (!apps.contains(app)) leftAt.put(app, now);
        String stop = null;
        Set<String> still = new HashSet<>();
        for (String app : apps) {
            if (!pausedApps.contains(app)) continue;
            Long gone = leftAt.get(app);
            if (through.contains(app) || (gone != null && now - gone < PAUSE_AGAIN_MS)) still.add(app);
            else stop = app;
        }
        through = still;
        if (stop == null) {
            hidePause();
        } else if (pause == null || !pause.app.equals(stop)) {
            hidePause();
            String app = stop;
            pause = new PauseScreen(this, app, label(app), () -> {
                through.add(app);
                hidePause();
            }, () -> performGlobalAction(GLOBAL_ACTION_HOME));
            pause.show();
        }
    }

    private void hidePause() {
        if (pause != null) pause.hide();
        pause = null;
    }

    // ---- Stepping out ----

    /** Leaves the short video, not the app: back to where it was opened, or to another tab. */
    private void leaveShorts(Found found) {
        int step = tries;
        showCard(found.app, found.label, found.always, null, () -> {
            if (step == 1 && !found.app.equals(stuckShorts)) {
                // Usually lands on the app's own feed. If that closes the app instead, it
                // will open at the same video again: remember that.
                stuckShorts = found.app;
                performGlobalAction(GLOBAL_ACTION_BACK);
            } else if (step >= 4) {
                performGlobalAction(GLOBAL_ACTION_HOME);
            } else if (!openOtherTab(found, step == 3 ? 1 : 0)) {
                performGlobalAction(step == 3 ? GLOBAL_ACTION_HOME : GLOBAL_ACTION_BACK);
            }
        });
    }

    private boolean openOtherTab(Found found, int which) {
        ShortVideos.App known = ShortVideos.APPS.get(found.app);
        AccessibilityNodeInfo root = found.window.getRoot();
        if (known == null || root == null || which >= known.exits.size()) return false;
        String name = known.exits.get(which);
        for (AccessibilityNodeInfo tab : named(root, found.app, name)) {
            if (!tab.isVisibleToUser()) continue;
            if (name.equals(ShortVideos.YOUTUBE_TABS)) tab = firstClickable(tab, new int[] {60});
            while (tab != null && !tab.isClickable()) tab = tab.getParent();
            if (tab != null && tab.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return true;
        }
        return false;
    }

    private static AccessibilityNodeInfo firstClickable(AccessibilityNodeInfo node, int[] budget) {
        if (node == null || --budget[0] < 0) return null;
        if (node.isClickable()) return node;
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo hit = firstClickable(node.getChild(i), budget);
            if (hit != null) return hit;
        }
        return null;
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
        showCard(found.app, found.label + " is blocked", found.always, step <= 2 ? null : bounds, () -> {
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

    /** Back to the page the person came from. Only when Back can't do that is something else opened in its place. */
    private void leaveSite(Found found) {
        if (tries == 1) {
            backFirst = !found.app.equals(stuckBrowser);
            opening = backFirst;
            openingSince = SystemClock.uptimeMillis();
        }
        if (opening) {
            if (!hasOpened(found)) {
                tries = 1;
                nextLook = OPENING_MS;
                showCard(found.app, found.label, found.always, null, () -> {});
                return;
            }
            opening = false;
            typed = false;
            tries = 2;
        }
        // Two tries with Back: the first can land on a page that only leads on to the blocked one.
        int step = backFirst ? tries - 3 : tries;
        showCard(found.app, found.label, found.always, null, () -> {
            if (step <= 0) {
                // If this closes the browser, the blocked page is still in its tab: remember that.
                stuckBrowser = found.app;
                performGlobalAction(GLOBAL_ACTION_BACK);
            } else if (step == 1) {
                open(found.app, "about:blank");
            } else if (step == 3) {
                // A browser that doesn't take an empty page. This one has to load, so it comes last.
                open(found.app, "https://" + WebRules.HOME + "/blocked.html");
            } else if (step >= 5) {
                performGlobalAction(GLOBAL_ACTION_HOME);
            }
        });
    }

    /**
     * A browser shows a typed address while the page before it is still there. Back would
     * then leave that page, or the browser, instead of the blocked one.
     */
    private boolean hasOpened(Found found) {
        long waited = SystemClock.uptimeMillis() - openingSince;
        if (waited < OPENING_LEAST_MS) return false;
        if (waited >= OPENING_MOST_MS) return true;
        String page = page(found.window.getRoot());
        // Chrome and its relatives show no web page at all on a new tab.
        if (page.isEmpty()) return !"url_bar".equals(Phone.BROWSERS.get(found.app));
        // A link's address only shows once its page is there.
        return !typed || !page.equals(pageBefore);
    }

    /** The title of the web page on screen, only to notice that it has changed; "" when there is no page. */
    private static String page(AccessibilityNodeInfo root) {
        ArrayDeque<AccessibilityNodeInfo> next = new ArrayDeque<>();
        if (root != null) next.add(root);
        for (int seen = 0; seen < MOST_PARTS && !next.isEmpty(); seen++) {
            AccessibilityNodeInfo node = next.remove();
            if ("android.webkit.WebView".contentEquals(String.valueOf(node.getClassName()))) return "page " + node.getText();
            for (int i = 0; i < node.getChildCount(); i++) {
                AccessibilityNodeInfo child = node.getChild(i);
                if (child != null) next.add(child);
            }
        }
        return "";
    }

    /** Puts another page in front, so the browser stays usable instead of being closed again and again. */
    private void open(String browser, String address) {
        Intent page = new Intent(Intent.ACTION_VIEW, Uri.parse(address))
                .setPackage(browser)
                .putExtra(Browser.EXTRA_APPLICATION_ID, getPackageName())
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            startActivity(page);
        } catch (ActivityNotFoundException | SecurityException e) {
            // The next try opens something else, or goes Home.
        }
    }

    /** The apps on screen (full, split, floating or picture-in-picture), and the first blocked thing there. */
    private Screen read() {
        // Never an old picture of the screen.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) clearCache();
        Screen screen = new Screen();
        for (AccessibilityWindowInfo window : getWindows()) {
            if (window.getType() != AccessibilityWindowInfo.TYPE_APPLICATION) continue;
            AccessibilityNodeInfo root = window.getRoot();
            if (root == null || root.getPackageName() == null) continue;
            String app = root.getPackageName().toString();
            screen.apps.add(app);
            if (hasPages(app)) screen.pages = true;
            if (screen.blocked == null) screen.blocked = blocked(window, root, app);
        }
        return screen;
    }

    private Found blocked(AccessibilityWindowInfo window, AccessibilityNodeInfo root, String app) {
        Found found = new Found();
        found.app = app;
        found.window = window;
        if (blockedApps.contains(app)) {
            found.label = label(app);
            return found;
        }
        if (shorts && ShortVideos.APPS.containsKey(app)) {
            if (!showsShortVideo(root, app)) {
                if (app.equals(stuckShorts)) stuckShorts = null;
                return null;
            }
            found.shortVideo = true;
            found.always = true;
            found.label = ShortVideos.APPS.get(app).what + " blocked";
            return found;
        }
        if (rules == null || !Phone.BROWSERS.containsKey(app)) return null;
        String address = address(root, app);
        if (address == null) return null;
        WebRules.Match match = rules.check(address);
        if (match != null) note(app, "site stopped");
        if (match == null) {
            if (app.equals(stuckBrowser)) stuckBrowser = null;
            pageBefore = page(root);
            typed = false;
            return null;
        }
        found.site = true;
        found.always = match.kind == WebRules.Kind.ADULT || (shorts && ShortVideos.SITES.contains(match.what));
        found.label = match.kind == WebRules.Kind.SITE ? match.what + " is blocked"
                : match.kind == WebRules.Kind.WORD ? "Blocked by your word \u201c" + match.what + "\u201d"
                : "This site is blocked";
        return found;
    }

    private static boolean showsShortVideo(AccessibilityNodeInfo root, String app) {
        Rect all = new Rect();
        root.getBoundsInScreen(all);
        Rect part = new Rect();
        StringBuilder parts = new StringBuilder();
        for (String name : ShortVideos.APPS.get(app).players) {
            for (AccessibilityNodeInfo player : named(root, app, name)) {
                player.getBoundsInScreen(part);
                parts.append(' ').append(name).append(player.isVisibleToUser() ? " " : " hidden ")
                        .append(part.width()).append('x').append(part.height()).append(';');
                // Apps keep screens they have left around, unseen.
                if (!player.isVisibleToUser()) continue;
                if (part.intersect(all) && ShortVideos.fills(part.width(), part.height(), all.width(), all.height())) {
                    note(app, "short video stopped");
                    return true;
                }
            }
        }
        note(app, "no short video. Screen " + all.width() + "x" + all.height() + (parts.length() == 0 ? ", no player parts" : ":" + parts));
        if (!app.equals(ShortVideos.FACEBOOK)) return false;
        ArrayDeque<AccessibilityNodeInfo> next = new ArrayDeque<>();
        next.add(root);
        for (int seen = 0; seen < MOST_PARTS && !next.isEmpty(); seen++) {
            AccessibilityNodeInfo node = next.remove();
            node.getBoundsInScreen(part);
            if (node.isVisibleToUser()
                    && ShortVideos.facebookPlayer(node.getContentDescription(), part.width(), part.height(), all.width())) return true;
            for (int i = 0; i < node.getChildCount(); i++) {
                AccessibilityNodeInfo child = node.getChild(i);
                if (child != null) next.add(child);
            }
        }
        return false;
    }

    private static List<AccessibilityNodeInfo> named(AccessibilityNodeInfo root, String app, String name) {
        List<AccessibilityNodeInfo> found = root.findAccessibilityNodeInfosByViewId(app + ":id/" + name);
        return found == null ? Collections.<AccessibilityNodeInfo>emptyList() : found;
    }

    /** What a browser's address bar shows, or null while it is hidden or being typed in. */
    private String address(AccessibilityNodeInfo root, String app) {
        AccessibilityNodeInfo bar = null;
        List<AccessibilityNodeInfo> bars = named(root, app, Phone.BROWSERS.get(app));
        if (!bars.isEmpty()) bar = bars.get(0);
        if (bar == null) bar = barByName(root, new int[] {MOST_PARTS});
        if (bar == null) {
            note(app, "address bar not found");
            return null;
        }
        if (bar.isFocused() || (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && bar.isShowingHintText())) {
            if (bar.isFocused()) typed = true;
            else pageBefore = ""; // A new tab.
            note(app, "address bar empty or being typed in");
            return null;
        }
        CharSequence text = bar.getText() != null ? bar.getText() : bar.getContentDescription();
        if (text == null || text.length() == 0) {
            note(app, "address bar has no text");
            return null;
        }
        // Firefox reads its bar out as "example.com. Search or enter address".
        String shown = bar.getText() != null ? text.toString() : text.toString().split("\\. ")[0];
        note(app, WebRules.looksLikeSite(shown) ? "site address read" : "address bar read, but it shows no site");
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

    /** A phone ringing, someone talking or an alarm sounding, in any app: never in the way of those. */
    private boolean onCallOrAlarm() {
        AudioManager audio = (AudioManager) getSystemService(AUDIO_SERVICE);
        if (audio == null) return false;
        if (audio.getMode() != AudioManager.MODE_NORMAL) return true;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false;
        for (AudioPlaybackConfiguration sound : audio.getActivePlaybackConfigurations()) {
            if (sound.getAudioAttributes().getUsage() == AudioAttributes.USAGE_ALARM) return true;
        }
        return false;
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
    private void showCard(String app, String title, boolean always, Rect bounds, Runnable after) {
        if (card != null && title.equals(cardTitle) && (bounds == null ? cardBounds == null : bounds.equals(cardBounds))) {
            if (tries == 1) cardSince = SystemClock.uptimeMillis();
            after.run();
            return;
        }
        long since = card != null && tries > 1 ? cardSince : SystemClock.uptimeMillis();
        hideCard();
        Drawable icon = null;
        try {
            icon = getPackageManager().getApplicationIcon(app);
        } catch (PackageManager.NameNotFoundException e) {
            // Then Studenv's own.
        }
        // No time to give for what a switch blocks.
        long minutes = always ? 0 : (store.left() + 59_999) / 60_000;
        long focus = (store.focusLeft() + 59_999) / 60_000;
        boolean buttons = (blockOn || focus > 0) && bounds == null;
        if (buttons) warmUp();
        boolean[] done = {false};
        Runnable once = () -> {
            if (done[0] || !busy || (blockOn && !store.active())) return;
            done[0] = true;
            after.run();
        };
        BlockedScreen view = new BlockedScreen(this, title, icon,
                focus > 0 ? minutes(focus) + " left in your focus session" : minutes == 0 ? null : minutes(minutes) + " left", bounds != null, once,
                opensInBlockedApp() ? null : () -> tap(this::openStudenv), focus > 0, buttons ? () -> tap(this::hideCard) : null);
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
        cardTitle = title;
        cardSince = since;
        cardFor = buttons ? CARD_BUTTONS_MS : CARD_MS;
        cardBounds = bounds;
        handler.postDelayed(once, DRAW_LIMIT_MS);
    }

    /** At once, or as soon as the blocked thing has been left: opening Studenv sooner would send Back to it. */
    private void tap(Runnable then) {
        tapped = then;
        if (tries == 0) look();
        else lookSoon(SOON_MS);
    }

    private static String minutes(long many) { return many + (many == 1 ? " minute" : " minutes"); }

    /** Gets the browser Studenv runs in ready while the card is read, so that "Open Studenv" doesn't wait for it. */
    private void warmUp() {
        if (warm != null || opensInBlockedApp()) return;
        String browser = CustomTabsClient.getPackageName(this, null);
        if (browser == null) return;
        CustomTabsServiceConnection connection = new CustomTabsServiceConnection() {
            @Override
            public void onCustomTabsServiceConnected(ComponentName name, CustomTabsClient client) {
                client.warmup(0);
                CustomTabsSession session = client.newSession(null);
                if (session != null) session.mayLaunchUrl(studenv(), null, null);
            }
            @Override
            public void onServiceDisconnected(ComponentName name) {}
        };
        try {
            if (!CustomTabsClient.bindCustomTabsService(this, browser, connection)) return;
        } catch (RuntimeException e) {
            return;
        }
        warm = connection;
        handler.postDelayed(this::coolDown, WARM_MS);
    }

    private void coolDown() {
        if (warm == null) return;
        unbindService(warm);
        warm = null;
    }

    /** The page with the timer during a focus session, otherwise Home. */
    private Uri studenv() {
        return Uri.parse("https://" + WebRules.HOME + (store.focusLeft() > 0 ? "/dashboard/focus" : "/dashboard"));
    }

    private void openStudenv() {
        // The card stays a moment longer, so the Home screen doesn't flash by.
        cardSince = SystemClock.uptimeMillis();
        cardFor = LOOK_ANYWAY_MS;
        lookSoon(LOOK_ANYWAY_MS);
        try {
            // Already open: back to it as it was, with nothing to load.
            for (ActivityManager.AppTask task : ((ActivityManager) getSystemService(ACTIVITY_SERVICE)).getAppTasks()) {
                Intent root = task.getTaskInfo().baseIntent;
                if (root.getComponent() == null || !opensStudenv(root.getComponent().getClassName())) continue;
                task.moveToFront();
                return;
            }
            startActivity(new Intent(Intent.ACTION_VIEW, studenv(), this, OpeningActivity.class)
                    .putExtra(OpeningActivity.AT_ONCE, true).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (RuntimeException e) {
            // The person can still open it from its icon.
        }
    }

    private static boolean opensStudenv(String activity) {
        return activity.equals(OpeningActivity.class.getName()) || activity.equals(OpeningActivity.ICON);
    }

    /** Studenv runs inside the phone's browser, so it can't open while that is blocked. */
    private boolean opensInBlockedApp() {
        ResolveInfo usual = getPackageManager().resolveActivity(
                new Intent(Intent.ACTION_VIEW, Uri.parse("https://example.com")).addCategory(Intent.CATEGORY_BROWSABLE), 0);
        return blockedApps.contains("com.android.chrome")
                || (usual != null && blockedApps.contains(usual.activityInfo.packageName));
    }

    private void hideCard() {
        tapped = null;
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
        hidePause();
    }

    @Override
    public boolean onUnbind(Intent intent) {
        handler.removeCallbacksAndMessages(null);
        coolDown();
        hideCard();
        hidePause();
        if (running == this) running = null;
        stopSelf();
        // Switched off by the phone or in its settings: say so at once.
        if (!closingForGood) BlockWatch.look(this);
        return super.onUnbind(intent);
    }
}
