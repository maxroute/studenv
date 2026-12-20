package online.studenv.app.blocking;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

/** What is shown in place of something blocked: what it was, who blocked it and, during a block, a way to Studenv. */
final class BlockedScreen extends LinearLayout {
    private static final int SOFT = Color.rgb(176, 172, 162);
    private final Runnable onDrawn;

    /** small: only the words, for a floating window. onOpen: null for no way to Studenv; onClose: null for no buttons at all. */
    BlockedScreen(Context context, String title, String left, boolean small, Runnable onDrawn, Runnable onOpen, Runnable onClose) {
        super(context);
        this.onDrawn = onDrawn;
        setWillNotDraw(false);
        setOrientation(VERTICAL);
        setGravity(Gravity.CENTER_HORIZONTAL);
        setBackgroundColor(Color.rgb(12, 12, 11));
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
        ImageView logo = new ImageView(context);
        logo.setImageResource(context.getApplicationInfo().icon);
        middle.addView(logo, new LayoutParams(dp(72), dp(72)));
        TextView what = text(title, 24, Color.WHITE, true);
        what.setPadding(0, dp(20), 0, dp(6));
        middle.addView(what);
        if (left != null) middle.addView(text(left, 16, SOFT, false));
        addView(middle, new LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));

        addView(text("Blocked by Studenv", 13, SOFT, false));
        if (onClose == null) return;
        if (onOpen != null) addView(button("Open Studenv", Color.rgb(245, 166, 35), Color.rgb(20, 16, 10), onOpen));
        addView(button("Close", Color.rgb(48, 47, 43), Color.WHITE, onClose));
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
