package online.studenv.app;

import android.Manifest;
import android.app.Activity;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.MimeTypeMap;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import androidx.browser.customtabs.CustomTabsIntent;
import java.util.ArrayList;
import java.util.List;
import online.studenv.app.blocking.BlockingActivity;
import online.studenv.app.blocking.FocusLink;

/**
 * Studenv itself: the website in the app's own window. No browser has to start
 * first, there is no address bar, and leaving it keeps it ready. One opening
 * animation covers the window from the tap until the page answers to touch.
 */
public class StudenvActivity extends Activity {
    private static final String TAG = "Studenv";
    private static final int FILES = 1;
    private static final int DEVICES = 2;
    static final int NOTIFICATIONS = 3;
    private static final long LOOK_MS = 120;
    /** Once the page answers to touch, its data is waited for no longer than this: the page shows the rest of the wait itself. */
    private static final long DATA_MS = 1500;
    private static final long FOCUS_MS = 3000;
    /** A page that is there but still doesn't answer to touch by now is loaded once more. */
    private static final long STUCK_MS = 12_000;
    /** Not a word from the website for this long: a request got lost on the way, as happens on a shaky Wi-Fi. It is asked again. */
    private static final long SILENT_MS = 8000;
    /** How far a page counts as loaded, in percent, while nothing of it has arrived yet. */
    private static final int NOTHING_YET = 10;
    /** No page at all by now: the student is told, and can try again. */
    private static final long NOTHING_MS = 30_000;

    /**
     * "" until the page can be used, then "data,x,y,width": whether its data is still on the
     * way, and where its logo is. A page drawn by the server ignores taps until React has taken
     * it over, which shows as React's own marks on its buttons.
     */
    private static final String READY = "(function(){var d=document;if(!d.body||d.readyState==='loading'||location.protocol==='about:')return '';"
            + "if(window.__next_f){var e=d.querySelector('button,input,a');if(!e||!Object.keys(e).some(function(k){return k.indexOf('__react')===0}))return ''}"
            + "else if(d.readyState!=='complete')return '';"
            + "var at='0,0,0',all=d.querySelectorAll('.shell-brand .brand-mark');"
            + "for(var i=0;i<all.length;i++){var b=all[i].getBoundingClientRect(),p=all[i].closest('.shell-brand').getBoundingClientRect();"
            + "if(b.width>0&&p.width>=b.width){at=[b.left+b.width/2,b.top+b.height/2,b.width].join();break}}"
            + "return (d.querySelector('svg[viewBox=\"0 0 282 282\"]')?1:0)+','+at})()";
    /** The app has played the opening, so the page's own stays out of sight. */
    private static final String ONE_OPENING = "(function(){if(document.getElementById('studenv-app'))return;var s=document.createElement('style');s.id='studenv-app';"
            + "s.textContent='[role=status][aria-label=\"Opening Studenv\"]{display:none!important}';document.documentElement.appendChild(s)})()";
    /** When the focus session on the page ends; 0 with none, in a break or while it is paused. */
    private static final String FOCUS = "(function(){try{var s=JSON.parse(localStorage.getItem('studenv-focus-timer')||'{}').activeSession;"
            + "return s&&s.type==='focus'&&s.pausedAt===null?String(s.expectedEndAt):'0'}catch(e){return '0'}})()";

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final long began = SystemClock.uptimeMillis();
    private String home;
    private FrameLayout screen;
    private WebView web;
    private PageTools tools;
    /** On top until the page can be used; null afterwards. */
    private IntroView intro;
    private View offline;
    private boolean failed = false;
    private long usableSince = 0;
    /** When this try at loading the page began, and when its page first appeared (0 until then). */
    private long tryBegan = 0;
    private long shownSince = 0;
    private boolean triedAgain = false;
    /** The address that is being opened, and when it was last asked for. */
    private String wanted;
    private long askedAt = 0;

    private View fullscreen;
    private WebChromeClient.CustomViewCallback fullscreenOver;
    private ValueCallback<Uri[]> choosing;
    private PermissionRequest asking;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        home = getString(R.string.start_url);
        if (elsewhere()) return;
        overridePendingTransition(0, 0);
        screen = new FrameLayout(this);
        screen.setBackgroundColor(Color.rgb(5, 5, 5));
        screen.setFitsSystemWindows(true);
        intro = new IntroView(this, this::opened);
        screen.addView(intro);
        setContentView(screen);
        String from = state == null ? null : state.getString("url");
        String url = from != null ? from : address(getIntent());
        // The phone's web engine takes a moment to load. That happens beside the animation, not before it.
        Context app = getApplicationContext();
        new Thread(() -> {
            try {
                WebSettings.getDefaultUserAgent(app);
            } catch (RuntimeException e) {
                // Then it is loaded when the page is made.
            }
            handler.post(() -> load(url));
        }).start();
    }

    /** Opened inside another app's window, from a link: continues in Studenv's own instead of as a second copy. */
    private boolean elsewhere() {
        if (isTaskRoot()) return false;
        Intent intent = getIntent();
        if (Intent.ACTION_VIEW.equals(intent.getAction()) && intent.getData() != null && (intent.getFlags() & Intent.FLAG_ACTIVITY_CLEAR_TOP) == 0) {
            // Closed first: over the blocking screen, the link would otherwise come back to this very copy and go with it.
            finish();
            startActivity(new Intent(Intent.ACTION_VIEW, intent.getData(), this, StudenvActivity.class)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP));
            return true;
        }
        return false;
    }

    private String address(Intent intent) {
        Uri url = intent == null ? null : intent.getData();
        return url != null && ours(url) ? url.toString() : home;
    }

    private boolean ours(Uri url) {
        return "https".equals(url.getScheme()) && Uri.parse(home).getHost().equals(url.getHost());
    }

    private boolean onOurPage() {
        return web != null && web.getUrl() != null && ours(Uri.parse(web.getUrl()));
    }

    // ---- The page ----

    private void load(String url) {
        if (isFinishing() || isDestroyed() || web != null) return;
        try {
            web = new WebView(this);
        } catch (RuntimeException e) {
            // No web engine, or it is being updated this very moment.
            Log.w(TAG, "no web engine", e);
            fail();
            return;
        }
        web.setBackgroundColor(Color.rgb(5, 5, 5));
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setUseWideViewPort(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        settings.setTextZoom(100);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        // How the website knows it is in the app (lib/client/installed-app.ts).
        settings.setUserAgentString(settings.getUserAgentString() + " StudenvApp/" + version());
        // Only on an emulator, for the test: lets it read the page's address.
        WebView.setWebContentsDebuggingEnabled(!"user".equals(Build.TYPE));
        tools = new PageTools(this, web);
        web.addJavascriptInterface(tools, PageTools.NAME);
        web.setWebViewClient(new Pages());
        web.setWebChromeClient(new Window());
        web.setDownloadListener((address, agent, disposition, type, length) -> save(address, agent, disposition, type));
        screen.addView(web, 0, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        ask(url);
        look();
        handler.post(focus);
    }

    private String version() {
        try {
            return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (PackageManager.NameNotFoundException e) {
            return "0";
        }
    }

    private void ask(String url) {
        wanted = url;
        askedAt = SystemClock.uptimeMillis();
        web.loadUrl(url);
    }

    /** Starts looking whether the page can be used, for the page that is being loaded now. */
    private void look() {
        tryBegan = SystemClock.uptimeMillis();
        shownSince = 0;
        usableSince = 0;
        handler.removeCallbacks(whenReady);
        handler.post(whenReady);
    }

    private final Runnable whenReady = new Runnable() {
        @Override
        public void run() {
            if (intro == null || web == null || failed) return;
            // Asks again by the clock, never from the answer: a question that is under way while
            // one page makes place for the next gets no answer, and the opening would never end.
            handler.postDelayed(this, LOOK_MS);
            web.evaluateJavascript(ONE_OPENING, null);
            web.evaluateJavascript(READY, StudenvActivity.this::answered);
            long now = SystemClock.uptimeMillis();
            if (usableSince > 0) {
                if (now - usableSince > DATA_MS + 1000) leave(0, 0, 0);
            } else if (shownSince > 0 && now - shownSince > STUCK_MS) {
                Log.w(TAG, "page doesn't answer; " + (triedAgain ? "showing it" : "loading it again"));
                if (triedAgain) {
                    leave(0, 0, 0);
                } else {
                    triedAgain = true;
                    askedAt = now;
                    web.reload();
                    look();
                }
            } else if (shownSince == 0 && now - tryBegan > NOTHING_MS) {
                Log.w(TAG, "no page");
                web.stopLoading();
                fail();
            } else if (shownSince == 0 && now - askedAt > SILENT_MS && web.getProgress() <= NOTHING_YET) {
                Log.w(TAG, "no answer; asking again");
                web.stopLoading();
                ask(wanted);
            }
        }
    };

    private void answered(String answer) {
        if (intro == null || failed || !onOurPage()) return;
        String[] said = String.valueOf(answer).replace("\"", "").split(",");
        if (said.length != 4) return;
        long now = SystemClock.uptimeMillis();
        if (usableSince == 0) {
            usableSince = now;
            Log.i(TAG, "page usable after " + (now - began) + " ms");
        }
        if (said[0].equals("0") || now - usableSince > DATA_MS) leave(Float.parseFloat(said[1]), Float.parseFloat(said[2]), Float.parseFloat(said[3]));
    }

    private void leave(float x, float y, float size) {
        handler.removeCallbacks(whenReady);
        intro.leave(x, y, size);
    }

    /** The animation has folded into the page's logo. */
    private void opened() {
        if (intro == null) return;
        Log.i(TAG, "opened after " + (SystemClock.uptimeMillis() - began) + " ms");
        screen.removeView(intro);
        intro = null;
    }

    /** Goes to a page of the website without loading everything again, if it is there already. */
    private void go(Uri url) {
        if (web == null) return;
        if (!onOurPage() || intro != null || failed) {
            retry(url.toString());
            return;
        }
        String path = url.getEncodedPath() + (url.getEncodedQuery() == null ? "" : "?" + url.getEncodedQuery());
        web.evaluateJavascript("(function(p){if(location.pathname+location.search===p)return;var r=window.next&&window.next.router;"
                + "if(r&&r.push)r.push(p);else location.assign(p)})(" + org.json.JSONObject.quote(path) + ")", null);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent.getData() != null && ours(intent.getData())) go(intent.getData());
    }

    private final class Pages extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return leads(request.getUrl(), request.isForMainFrame());
        }

        @Override
        @SuppressWarnings("deprecation") // The only one before Android 7.
        public boolean shouldOverrideUrlLoading(WebView view, String url) { return leads(Uri.parse(url), true); }

        @Override
        public void onPageStarted(WebView view, String url, Bitmap icon) { tools.join(); }

        @Override
        public void onPageCommitVisible(WebView view, String url) {
            tools.join();
            if (shownSince == 0) shownSince = SystemClock.uptimeMillis();
            // Also for a page that comes after the app's own opening has gone.
            view.evaluateJavascript(ONE_OPENING, null);
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            tools.join();
            if (!failed) hideOffline();
        }

        @Override
        public void doUpdateVisitedHistory(WebView view, String url, boolean reload) {
            // The website's page about blocking only leads to the app's own screen: straight there.
            if ("/dashboard/block".equals(Uri.parse(url).getPath()) && ours(Uri.parse(url))) {
                openBlocking();
                if (view.canGoBack()) view.goBack();
                else view.loadUrl(home);
            }
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (!request.isForMainFrame()) return;
            Log.w(TAG, "page failed: " + error.getErrorCode());
            fail();
        }

        /** Android has ended the page to free memory, or it crashed: a fresh one, in the same place. */
        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            recreate();
            return true;
        }
    }

    /** Where a link leads. True when it isn't a page for this window. */
    private boolean leads(Uri url, boolean page) {
        String scheme = String.valueOf(url.getScheme());
        if (ours(url) || scheme.equals("about") || scheme.equals("blob") || scheme.equals("data")) return false;
        if (!page) return !scheme.startsWith("http");
        if (scheme.equals("studenv") || scheme.equals("intent")) {
            if (!onOurPage()) return true;
            if ("block".equals(url.getHost())) openBlocking();
            else if ("focus".equals(url.getHost())) handler.post(focus);
            return true;
        }
        outside(url, scheme.startsWith("http"));
        return true;
    }

    private void openBlocking() { startActivity(new Intent(this, BlockingActivity.class)); }

    /** Another website: in the app made for it, such as YouTube, or in a browser tab on top of Studenv. */
    private void outside(Uri url, boolean site) {
        Intent view = new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE);
        try {
            if (!site) {
                startActivity(view);
                return;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                try {
                    startActivity(view.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REQUIRE_NON_BROWSER));
                    return;
                } catch (ActivityNotFoundException e) {
                    // No app of its own.
                }
            }
            new CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(this, url);
        } catch (RuntimeException e) {
            say("Your phone has no app for that link.");
        }
    }

    // ---- No connection ----

    private void fail() {
        failed = true;
        if (offline == null) {
            LinearLayout words = new LinearLayout(this);
            words.setOrientation(LinearLayout.VERTICAL);
            words.setGravity(Gravity.CENTER);
            words.setBackgroundColor(Color.rgb(12, 12, 11));
            words.setPadding(dp(36), 0, dp(36), 0);
            words.setClickable(true);
            TextView title = text("Studenv can't connect", 22, Color.WHITE);
            title.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
            words.addView(title);
            words.addView(text("Check your internet connection. Anything you blocked stays blocked.", 15, Color.rgb(176, 172, 162)));
            Button again = new Button(this);
            again.setText("Try again");
            again.setAllCaps(false);
            again.setTextSize(16);
            again.setTextColor(Color.rgb(20, 16, 10));
            again.setStateListAnimator(null);
            android.graphics.drawable.GradientDrawable shape = new android.graphics.drawable.GradientDrawable();
            shape.setColor(Color.rgb(245, 166, 35));
            shape.setCornerRadius(dp(14));
            again.setBackground(shape);
            again.setOnClickListener(v -> retry(null));
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(54));
            lp.setMargins(0, dp(20), 0, 0);
            words.addView(again, lp);
            offline = words;
            screen.addView(offline, web == null ? 0 : 1, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        }
        if (intro != null) intro.leave(0, 0, 0);
    }

    private void retry(String url) {
        failed = false;
        triedAgain = false;
        if (intro != null) look();
        if (web == null) {
            load(url == null ? address(getIntent()) : url);
        } else {
            String now = web.getUrl();
            ask(url != null ? url : now != null && ours(Uri.parse(now)) ? now : address(getIntent()));
        }
    }

    private void hideOffline() {
        if (offline != null) screen.removeView(offline);
        offline = null;
    }

    private TextView text(String value, int sp, int color) {
        TextView text = new TextView(this);
        text.setText(value);
        text.setTextSize(sp);
        text.setTextColor(color);
        text.setGravity(Gravity.CENTER);
        text.setPadding(0, dp(6), 0, dp(6));
        return text;
    }

    // ---- What the page asks the phone for ----

    private final class Window extends WebChromeClient {
        @Override
        public void onShowCustomView(View view, CustomViewCallback over) {
            if (fullscreen != null) { over.onCustomViewHidden(); return; }
            fullscreen = view;
            fullscreenOver = over;
            view.setBackgroundColor(Color.BLACK);
            ((ViewGroup) getWindow().getDecorView()).addView(view, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            bars(false);
        }

        @Override
        public void onHideCustomView() {
            if (fullscreen == null) return;
            ((ViewGroup) getWindow().getDecorView()).removeView(fullscreen);
            fullscreen = null;
            fullscreenOver = null;
            bars(true);
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> chosen, FileChooserParams params) {
            if (choosing != null) choosing.onReceiveValue(null);
            choosing = chosen;
            List<String> types = new ArrayList<>();
            for (String accepted : params.getAcceptTypes()) for (String one : accepted.split(",")) {
                String type = one.trim();
                if (type.startsWith(".")) type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(type.substring(1).toLowerCase(java.util.Locale.ROOT));
                // A kind the phone doesn't know by name: better every file than not the right one.
                if (type == null) { types.clear(); break; }
                if (!type.isEmpty()) types.add(type);
            }
            Intent pick = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(types.size() == 1 ? types.get(0) : "*/*")
                    .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() != FileChooserParams.MODE_OPEN);
            if (types.size() > 1) pick.putExtra(Intent.EXTRA_MIME_TYPES, types.toArray(new String[0]));
            try {
                startActivityForResult(pick, FILES);
            } catch (ActivityNotFoundException e) {
                choosing = null;
                return false;
            }
            return true;
        }

        @Override
        public void onPermissionRequest(PermissionRequest request) {
            List<String> ask = new ArrayList<>();
            if (ours(request.getOrigin())) for (String what : request.getResources()) if (device(what) != null) ask.add(device(what));
            if (ask.isEmpty()) { request.deny(); return; }
            asking = request;
            List<String> missing = new ArrayList<>();
            for (String one : ask) if (checkSelfPermission(one) != PackageManager.PERMISSION_GRANTED) missing.add(one);
            if (missing.isEmpty()) grant();
            else requestPermissions(missing.toArray(new String[0]), DEVICES);
        }

        @Override
        public void onPermissionRequestCanceled(PermissionRequest request) { if (request == asking) asking = null; }
    }

    private static String device(String what) {
        return PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(what) ? Manifest.permission.RECORD_AUDIO
                : PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(what) ? Manifest.permission.CAMERA : null;
    }

    private void grant() {
        if (asking == null) return;
        List<String> given = new ArrayList<>();
        for (String what : asking.getResources()) {
            if (device(what) != null && checkSelfPermission(device(what)) == PackageManager.PERMISSION_GRANTED) given.add(what);
        }
        if (given.isEmpty()) asking.deny();
        else asking.grant(given.toArray(new String[0]));
        asking = null;
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        super.onRequestPermissionsResult(code, names, results);
        if (code == DEVICES) grant();
        else if (code == NOTIFICATIONS && tools != null) tools.answered();
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code != FILES || choosing == null) return;
        List<Uri> files = new ArrayList<>();
        if (result == RESULT_OK && data != null) {
            ClipData many = data.getClipData();
            if (many != null) for (int i = 0; i < many.getItemCount(); i++) files.add(many.getItemAt(i).getUri());
            else if (data.getData() != null) files.add(data.getData());
        }
        choosing.onReceiveValue(files.isEmpty() ? null : files.toArray(new Uri[0]));
        choosing = null;
    }

    private void save(String url, String agent, String disposition, String type) {
        Uri from = Uri.parse(url);
        if (!"https".equals(from.getScheme())) { say("That file can't be saved from here."); return; }
        String name = URLUtil.guessFileName(url, disposition, type);
        try {
            DownloadManager.Request get = new DownloadManager.Request(from).setTitle(name).setMimeType(type)
                    .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            if (ours(from)) get.addRequestHeader("Cookie", CookieManager.getInstance().getCookie(url)).addRequestHeader("User-Agent", agent);
            // Before Android 10 the shared folder needs a permission; the notification opens the file either way.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) get.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
            else get.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, name);
            ((DownloadManager) getSystemService(DOWNLOAD_SERVICE)).enqueue(get);
            say("Saving " + name + " to Downloads");
        } catch (RuntimeException e) {
            say("The file couldn't be saved.");
        }
    }

    // ---- The focus session ----

    private long told = -1;

    /** Lets blocking know when a session runs: it can start with it, and the blocked screen then leads back to it. */
    private final Runnable focus = new Runnable() {
        @Override
        public void run() {
            handler.removeCallbacks(this);
            handler.postDelayed(this, FOCUS_MS);
            readFocus();
        }
    };

    private void readFocus() {
        if (!onOurPage()) return;
        web.evaluateJavascript(FOCUS, answer -> {
            long until;
            try {
                until = Long.parseLong(String.valueOf(answer).replace("\"", ""));
            } catch (NumberFormatException e) {
                return;
            }
            if (until == told) return;
            told = until;
            FocusLink.tell(this, until);
        });
    }

    // ---- The window ----

    private void bars(boolean shown) {
        getWindow().getDecorView().setSystemUiVisibility(shown ? View.SYSTEM_UI_FLAG_VISIBLE
                : View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
    }

    @Override
    public void onBackPressed() {
        if (fullscreenOver != null) fullscreenOver.onCustomViewHidden();
        else if (intro == null && !failed && web != null && web.canGoBack()) web.goBack();
        // Kept, not closed: the next opening is then immediate.
        else moveTaskToBack(true);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (failed && web != null) retry(null);
        if (web != null) focus.run();
    }

    @Override
    protected void onPause() {
        super.onPause();
        handler.removeCallbacks(focus);
        readFocus();
        // So that the sign-in survives the phone ending the app.
        CookieManager.getInstance().flush();
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        if (onOurPage()) state.putString("url", web.getUrl());
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        if (tools != null) tools.close();
        if (web != null) {
            screen.removeView(web);
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    private void say(String message) { Toast.makeText(this, message, Toast.LENGTH_LONG).show(); }

    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }
}
