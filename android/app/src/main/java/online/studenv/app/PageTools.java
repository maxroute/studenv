package online.studenv.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import java.util.Locale;
import java.util.UUID;

/**
 * Two things browsers have and an app's web page doesn't: notifications (a task is due)
 * and reading aloud (Rangan's voice). The page finds them under their usual names.
 *
 * Android shows this object to frames of other sites too, so every call needs the key
 * that only Studenv's own page is given.
 */
final class PageTools {
    static final String NAME = "StudenvTools";
    private static final String CHANNEL = "reminders";
    private static final String ASK = "android.permission.POST_NOTIFICATIONS";

    private static final String PAGE = "(function(key,allowed){if(window.__studenvTools)return;window.__studenvTools=1;var app=window." + NAME + ";if(!app)return;"
            + "if(!('Notification' in window)){var wait=[];var N=function(title,o){o=o||{};app.notify(key,String(title),String(o.body||''),String(o.tag||title))};"
            + "N.prototype.close=function(){};N.prototype.addEventListener=function(){};N.permission=allowed;"
            + "N.requestPermission=function(){return new Promise(function(done){if(N.permission==='granted')return done('granted');wait.push(done);app.askToNotify(key)})};"
            + "N.answer=function(is){N.permission=is;wait.splice(0).forEach(function(done){done(is)})};window.Notification=N}"
            + "if(!window.speechSynthesis){var now=null;window.SpeechSynthesisUtterance=function(t){this.text=t||'';this.lang='';this.rate=1;this.volume=1};"
            + "var end=function(how){var u=now;now=null;if(u&&u[how])u[how]({})};"
            + "var S={getVoices:function(){return []},addEventListener:function(){},removeEventListener:function(){},pause:function(){},resume:function(){},"
            + "cancel:function(){app.hush(key);end('onerror')},ended:function(){end('onend')},"
            + "speak:function(u){if(!u.volume||!u.text.trim()){setTimeout(function(){if(u.onend)u.onend({})},0);return}end('onerror');now=u;app.speak(key,u.text,u.lang||'',u.rate||1)}};"
            + "Object.defineProperty(window,'speechSynthesis',{value:S,configurable:true})}})";

    private final StudenvActivity activity;
    private final WebView web;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final String key = UUID.randomUUID().toString();
    private TextToSpeech voice;
    private boolean closed = false;

    PageTools(StudenvActivity activity, WebView web) {
        this.activity = activity;
        this.web = web;
    }

    /** Puts them in the page; only into the page itself, never into a frame inside it. */
    void join() { web.evaluateJavascript(PAGE + "('" + key + "','" + permission() + "')", null); }

    private boolean allowed() {
        return Build.VERSION.SDK_INT < 33 || activity.checkSelfPermission(ASK) == PackageManager.PERMISSION_GRANTED;
    }

    private String permission() { return allowed() ? "granted" : "default"; }

    void answered() { tell("window.Notification&&Notification.answer&&Notification.answer('" + (allowed() ? "granted" : "denied") + "')"); }

    private void tell(String script) { if (!closed) web.evaluateJavascript(script, null); }

    private void run(String given, Runnable what) {
        if (key.equals(given)) handler.post(() -> { if (!closed) what.run(); });
    }

    @JavascriptInterface
    public void askToNotify(String given) {
        run(given, () -> {
            if (allowed()) answered();
            else activity.requestPermissions(new String[] {ASK}, StudenvActivity.NOTIFICATIONS);
        });
    }

    @JavascriptInterface
    public void notify(String given, String title, String body, String tag) {
        run(given, () -> {
            NotificationManager notes = (NotificationManager) activity.getSystemService(Context.NOTIFICATION_SERVICE);
            Notification.Builder note;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                notes.createNotificationChannel(new NotificationChannel(CHANNEL, "Reminders", NotificationManager.IMPORTANCE_HIGH));
                note = new Notification.Builder(activity, CHANNEL);
            } else {
                note = new Notification.Builder(activity);
            }
            Intent back = new Intent(activity, StudenvActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            notes.notify(tag, 10, note.setSmallIcon(android.R.drawable.ic_popup_reminder).setContentTitle(title).setContentText(body)
                    .setContentIntent(PendingIntent.getActivity(activity, 10, back, PendingIntent.FLAG_IMMUTABLE)).setAutoCancel(true).build());
        });
    }

    @JavascriptInterface
    public void speak(String given, String text, String language, float rate) {
        run(given, () -> {
            if (voice != null) { say(text, language, rate); return; }
            voice = new TextToSpeech(activity.getApplicationContext(), status -> handler.post(() -> {
                if (closed || voice == null) return;
                if (status == TextToSpeech.SUCCESS) {
                    say(text, language, rate);
                } else {
                    voice = null;
                    ended();
                }
            }));
        });
    }

    private void say(String text, String language, float rate) {
        voice.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override public void onStart(String id) {}
            @Override public void onDone(String id) { if (id.equals("last")) ended(); }
            @Override public void onError(String id) { ended(); }
        });
        if (!language.isEmpty()) voice.setLanguage(Locale.forLanguageTag(language.replace('_', '-')));
        voice.setSpeechRate(rate);
        int most = TextToSpeech.getMaxSpeechInputLength() - 1;
        int how = TextToSpeech.QUEUE_FLUSH;
        for (int from = 0; from < text.length(); ) {
            int to = Math.min(text.length(), from + most);
            if (to < text.length() && text.lastIndexOf(' ', to) > from) to = text.lastIndexOf(' ', to);
            voice.speak(text.substring(from, to), how, null, to == text.length() ? "last" : "part");
            how = TextToSpeech.QUEUE_ADD;
            from = to;
        }
    }

    private void ended() { handler.post(() -> tell("window.speechSynthesis&&speechSynthesis.ended&&speechSynthesis.ended()")); }

    @JavascriptInterface
    public void hush(String given) { run(given, () -> { if (voice != null) voice.stop(); }); }

    void close() {
        closed = true;
        if (voice != null) voice.shutdown();
        voice = null;
    }
}
