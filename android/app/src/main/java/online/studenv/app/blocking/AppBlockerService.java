package online.studenv.app.blocking;

import android.accessibilityservice.AccessibilityService;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.widget.TextView;

/**
 * While a block lasts, a blocked app that comes to the front is covered by a
 * short "Blocked" card and then stepped back out of, so you land where you
 * tapped it (the app drawer, say). It reads only which app is in front, never
 * what is in it.
 */
public class AppBlockerService extends AccessibilityService {
    private static final long CARD_MS = 1800;
    private static final long REPEAT_WINDOW_MS = 2500;

    private BlockStore store;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private TextView card;
    private long lastBlockedAt = 0;
    private int backs = 0;

    @Override
    protected void onServiceConnected() {
        store = new BlockStore(this);
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (store == null || event.getEventType() != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return;
        CharSequence name = event.getPackageName();
        if (name == null || !store.appsOn() || !store.active()) return;
        String pkg = name.toString();
        if (pkg.equals(getPackageName()) || !store.packages().contains(pkg)) return;

        showCard();
        // Back returns to where the app was opened from. An app that keeps
        // coming back after a few tries is sent Home instead.
        long now = System.currentTimeMillis();
        backs = now - lastBlockedAt < REPEAT_WINDOW_MS ? backs + 1 : 1;
        lastBlockedAt = now;
        if (backs >= 3) {
            backs = 0;
            performGlobalAction(GLOBAL_ACTION_HOME);
        } else {
            performGlobalAction(GLOBAL_ACTION_BACK);
        }
    }

    private void showCard() {
        if (card != null) return;
        long minutes = Math.max(1, (store.until() - System.currentTimeMillis() + 59_999) / 60_000);
        TextView view = new TextView(this);
        view.setText("Blocked by Studenv\n" + minutes + (minutes == 1 ? " minute" : " minutes") + " left");
        view.setTextColor(Color.WHITE);
        view.setTextSize(22);
        view.setGravity(Gravity.CENTER);
        view.setBackgroundColor(Color.argb(240, 12, 12, 11));
        WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE,
                PixelFormat.TRANSLUCENT);
        try {
            ((WindowManager) getSystemService(WINDOW_SERVICE)).addView(view, params);
        } catch (RuntimeException e) {
            return;
        }
        card = view;
        handler.postDelayed(this::hideCard, CARD_MS);
    }

    private void hideCard() {
        if (card == null) return;
        try {
            ((WindowManager) getSystemService(WINDOW_SERVICE)).removeView(card);
        } catch (RuntimeException e) {
            // Already gone.
        }
        card = null;
    }

    @Override
    public void onInterrupt() {
        hideCard();
    }

    @Override
    public boolean onUnbind(android.content.Intent intent) {
        hideCard();
        return super.onUnbind(intent);
    }
}
