package online.studenv.app.blocking;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/** What is shown in place of something blocked: what it was, who blocked it and, during a block, a way to Studenv. */
final class BlockedScreen extends LinearLayout {
    private static final int BG = Color.rgb(12, 12, 11);
    private static final int AMBER = Color.rgb(245, 166, 35);
    private static final int INK = Color.rgb(20, 16, 10);
    private static final int SOFT = Color.rgb(176, 172, 162);
    private final Runnable onDrawn;

    /** small: only the words, for a floating window. onOpen: null for no way to Studenv; onClose: null for no buttons at all. */
    BlockedScreen(Context context, String title, Drawable icon, String left, boolean small, Runnable onDrawn, Runnable onOpen,
            boolean focusing, Runnable onClose) {
        super(context);
        this.onDrawn = onDrawn;
        setWillNotDraw(false);
        setOrientation(VERTICAL);
        setGravity(Gravity.CENTER_HORIZONTAL);
        setBackgroundColor(BG);
        if (small) {
            setGravity(Gravity.CENTER);
            setPadding(dp(16), dp(16), dp(16), dp(16));
            addView(text(left == null ? title : title + "\n" + left, 14, Color.WHITE, false));
            return;
        }
        setPadding(dp(44), dp(28), dp(44), dp(56));
        LinearLayout middle = new LinearLayout(context);
        middle.setOrientation(VERTICAL);
        middle.setGravity(Gravity.CENTER);
        middle.addView(new Stopped(context, icon == null ? context.getApplicationInfo().loadIcon(context.getPackageManager()) : icon),
                new LayoutParams(dp(92), dp(92)));
        TextView what = text(title, 24, Color.WHITE, true);
        what.setPadding(0, dp(20), 0, dp(6));
        middle.addView(what);
        if (left != null) middle.addView(text(left, 16, SOFT, false));
        addView(middle, new LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));

        addView(text("Blocked by Studenv", 13, SOFT, false));
        if (onClose == null) return;
        if (onOpen != null) addView(button(focusing ? "Back to your focus session" : "Open Studenv", AMBER, INK, onOpen));
        addView(button("Close", Color.rgb(48, 47, 43), Color.WHITE, onClose));
    }

    /** The blocked app's own icon with a "no entry" sign on its corner, so it's plain at a glance what was stopped. */
    private final class Stopped extends View {
        private final Drawable icon;
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);

        Stopped(Context context, Drawable icon) {
            super(context);
            this.icon = icon;
        }

        @Override
        protected void onDraw(Canvas canvas) {
            int edge = dp(8), size = getWidth() - 2 * edge;
            icon.setBounds(edge, edge, edge + size, edge + size);
            icon.draw(canvas);
            float x = getWidth() - dp(17), y = getHeight() - dp(17);
            paint.setStyle(Paint.Style.FILL);
            paint.setColor(BG);
            canvas.drawCircle(x, y, dp(17), paint);
            paint.setColor(AMBER);
            canvas.drawCircle(x, y, dp(13), paint);
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(dp(3));
            paint.setStrokeCap(Paint.Cap.ROUND);
            paint.setColor(INK);
            canvas.drawLine(x - dp(6), y, x + dp(6), y, paint);
        }
    }

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        // One frame later, when this one has reached the screen.
        postOnAnimation(() -> post(onDrawn));
    }

    private TextView text(String value, int sp, int color, boolean bold) {
        TextView text = new TextView(getContext());
        text.setText(value);
        text.setTextSize(sp);
        text.setTextColor(color);
        text.setGravity(Gravity.CENTER);
        if (bold) text.setTypeface(Typeface.DEFAULT_BOLD);
        return text;
    }

    private View button(String label, int color, int ink, Runnable onTap) {
        Button button = new Button(getContext());
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(color);
        shape.setCornerRadius(dp(14));
        button.setBackground(shape);
        button.setStateListAnimator(null);
        button.setAllCaps(false);
        button.setText(label);
        button.setTextSize(16);
        button.setTextColor(ink);
        button.setOnClickListener(v -> onTap.run());
        LayoutParams lp = new LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(54));
        lp.setMargins(0, dp(12), 0, 0);
        button.setLayoutParams(lp);
        return button;
    }

    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }
}
