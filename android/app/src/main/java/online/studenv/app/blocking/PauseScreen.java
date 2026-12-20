package online.studenv.app.blocking;

import android.accessibilityservice.AccessibilityService;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

/** A few quiet seconds in front of an app, then a choice: open it or leave. */
final class PauseScreen {
    static final int SECONDS = 10;
    private static final int AMBER = Color.rgb(245, 166, 35);

    final String app;
    private final AccessibilityService service;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final LinearLayout view;
    private final TextView count;
    private final View circle;
    private final Button open;
    private final Button leave;
    private boolean shown = false;
    private int left = SECONDS;

    PauseScreen(AccessibilityService service, String app, String label, Runnable onOpen, Runnable onLeave) {
        this.service = service;
        this.app = app;
        view = new LinearLayout(service);
        view.setOrientation(LinearLayout.VERTICAL);
        view.setGravity(Gravity.CENTER_HORIZONTAL);
        view.setBackgroundColor(Color.rgb(12, 12, 11));
        view.setPadding(dp(28), dp(28), dp(28), dp(56));

        FrameLayout middle = new FrameLayout(service);
        circle = new View(service);
        GradientDrawable round = new GradientDrawable();
        round.setShape(GradientDrawable.OVAL);
        round.setColor(Color.rgb(58, 42, 14));
        circle.setBackground(round);
        middle.addView(circle, new FrameLayout.LayoutParams(dp(150), dp(150), Gravity.CENTER));
        count = text(String.valueOf(left), 34, AMBER, true);
        middle.addView(count, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));
        view.addView(middle, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));

        view.addView(text("Take a slow breath", 24, Color.WHITE, true));
        TextView ask = text("Do you still want to open " + label + "?", 16, Color.rgb(176, 172, 162), false);
        ask.setPadding(0, dp(8), 0, dp(24));
        view.addView(ask);

        leave = button("Not now", AMBER, Color.rgb(20, 16, 10));
        leave.setOnClickListener(v -> {
            // Once is enough; it works again if the app is somehow still here in a moment.
            leave.setEnabled(false);
            handler.postDelayed(() -> leave.setEnabled(true), 1500);
            onLeave.run();
        });
        view.addView(leave);
        open = button("Open " + label, Color.rgb(48, 47, 43), Color.WHITE);
        open.setVisibility(View.INVISIBLE); // Keeps its place, so nothing jumps when it appears.
        open.setOnClickListener(v -> onOpen.run());
        view.addView(open);
    }

    void show() {
        // Takes touches, so the app behind can't be used, but leaves the keys and gestures alone.
        WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
                        | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
                PixelFormat.OPAQUE);
        params.setTitle("Studenv pause");
        AppBlockerService.cover(params);
        try {
            windows().addView(view, params);
        } catch (RuntimeException e) {
            return; // The phone refused: better the app than a dead screen.
        }
        shown = true;
        breathe(true);
        handler.postDelayed(this::tick, 1000);
    }

    void hide() {
        handler.removeCallbacksAndMessages(null);
        circle.animate().cancel();
        if (!shown) return;
        shown = false;
        try {
            windows().removeView(view);
        } catch (RuntimeException e) {
            // Already gone.
        }
    }

    private void tick() {
        left--;
        if (left > 0) {
            count.setText(String.valueOf(left));
            handler.postDelayed(this::tick, 1000);
            return;
        }
        count.setText("");
        open.setVisibility(View.VISIBLE);
    }

    private void breathe(boolean in) {
        if (!shown) return;
        float size = in ? 1.5f : 1f;
        circle.animate().scaleX(size).scaleY(size).setDuration(SECONDS * 500L);
        if (left > 0) handler.postDelayed(() -> breathe(!in), SECONDS * 500L);
    }

    private TextView text(String value, int sp, int color, boolean bold) {
        TextView text = new TextView(service);
        text.setText(value);
        text.setTextSize(sp);
        text.setTextColor(color);
        text.setGravity(Gravity.CENTER);
        if (bold) text.setTypeface(Typeface.DEFAULT_BOLD);
        return text;
    }

    private Button button(String label, int color, int ink) {
        Button button = new Button(service);
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(color);
        shape.setCornerRadius(dp(14));
        button.setBackground(shape);
        button.setStateListAnimator(null);
        button.setAllCaps(false);
        button.setText(label);
        button.setTextSize(16);
        button.setTextColor(ink);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(54));
        lp.setMargins(0, dp(10), 0, 0);
        button.setLayoutParams(lp);
        return button;
    }

    private WindowManager windows() { return (WindowManager) service.getSystemService(AccessibilityService.WINDOW_SERVICE); }
    private int dp(int v) { return Math.round(v * service.getResources().getDisplayMetrics().density); }
}
