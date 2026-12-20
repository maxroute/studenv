package online.studenv.app;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PathMeasure;
import android.os.Build;
import android.os.SystemClock;
import android.view.View;
import android.view.animation.PathInterpolator;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The website's yellow opening (lib/client/intro.ts), drawn by the app so that it
 * starts with the tap instead of after the browser. It plays up to the frame where the
 * website's own version waits for its data; the website takes over from that frame.
 */
final class IntroView extends View {
    private static final int BLACK = Color.rgb(5, 5, 5);
    private static final int YELLOW = Color.rgb(255, 222, 10);
    private static final long LONGEST_STEP_MS = 50;
    /** Nothing moves before this frame; the app has been black long enough by then. */
    private static final float FIRST = 4;
    private static final float HOLD = 170;
    private static final float ARMS = 64;
    /** The mark's own grid: its width, its middle and its centre dot. */
    private static final float GRID = 242;
    private static final float MIDDLE = 141;
    private static final float DOT = 17;
    /** One draw and one turn of the arms, as in components/ui/page-loader.module.css. */
    private static final float TURN_FRAMES = 2.2f * 60;
    private static final String[] ARROWS = {
            "M111.5 142.5C84.4 133.7 76 98.2 94.4 74.6C107.6 57.6 128.6 51.6 151 54",
            "M170.5 139.5C197.6 148.3 206 183.8 187.6 207.4C174.4 224.4 153.4 230.4 131 228"};
    private static final String[] HEADS = {"M146.5 40.5L164.5 55.2L149.2 72.1", "M135.5 241.5L117.5 226.8L132.8 209.9"};

    private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint line = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint small = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final PathMeasure[] arrows = new PathMeasure[2];
    private final Path[] heads = new Path[2];
    private final Path[] words = new Path[4];
    private final float[] widths = new float[4];
    private final PathInterpolator easeInOut = new PathInterpolator(0.42f, 0, 0.58f, 1);
    private final PathInterpolator turning = new PathInterpolator(0.65f, 0, 0.25f, 1);
    private final Path part = new Path();
    private final Matrix ride = new Matrix();
    private final float density;
    private final Runnable onHold;
    private float frame = FIRST;
    private long last = 0;
    private boolean held = false;

    /** onHold: run once, when the animation has got as far as it goes on its own. */
    IntroView(Context context, Runnable onHold) {
        super(context);
        this.onHold = onHold;
        density = getResources().getDisplayMetrics().density;
        setContentDescription("Opening Studenv");
        line.setStyle(Paint.Style.STROKE);
        line.setStrokeWidth(13);
        line.setStrokeCap(Paint.Cap.ROUND);
        line.setStrokeJoin(Paint.Join.ROUND);
        line.setColor(BLACK);
        small.setColor(Color.BLACK);
        small.setTextSize(11);
        small.setLetterSpacing(0.16f);
        small.setTypeface(android.graphics.Typeface.create("sans-serif-medium", android.graphics.Typeface.NORMAL));
        for (int i = 0; i < 2; i++) {
            arrows[i] = new PathMeasure(path(ARROWS[i]), false);
            heads[i] = path(HEADS[i]);
        }
        // The words as outlines, in the website's own lettering, 100 units tall.
        try (BufferedReader in = new BufferedReader(new InputStreamReader(context.getAssets().open("intro-words.txt")))) {
            for (int i = 0; i < words.length; i++) {
                String[] word = in.readLine().split(" ", 2);
                widths[i] = Float.parseFloat(word[0]);
                words[i] = path(word[1]);
            }
        } catch (IOException | RuntimeException e) {
            words[0] = null; // The mark alone will do.
        }
        if (Build.VERSION.SDK_INT >= 26 && !ValueAnimator.areAnimatorsEnabled()) frame = HOLD;
    }

    @Override
    protected void onDraw(Canvas canvas) {
        long now = SystemClock.uptimeMillis();
        // A busy moment slows the animation rather than making it jump.
        if (last > 0) frame += Math.min(LONGEST_STEP_MS, now - last) * 60f / 1000;
        last = now;
        canvas.scale(density, density);
        paint(canvas, getWidth() / density, getHeight() / density);
        if (frame >= HOLD && !held) {
            held = true;
            post(onHold);
        }
        if (frame < ARMS + TURN_FRAMES) postInvalidateOnAnimation();
    }

    private void paint(Canvas canvas, float width, float height) {
        float at = Math.min(frame, HOLD);
        float diagonal = (float) Math.hypot(width, height);
        float resting = Math.min(Math.min(width * 0.7f, height * 0.36f), 320);
        float x = width / 2, y = height * 0.4f;
        float size = resting + (diagonal * 1.05f - resting) * (1 - cubic(segment(at, 8, 76)));
        canvas.drawColor(YELLOW);

        // Under the dot: at first the black covers everything.
        if (at > 20) {
            float top = y + resting / 2 + 28;
            float em = Math.max(40, Math.min(84, width * 0.075f));
            float shift = cubic(segment(at, 96, 110)) + cubic(segment(at, 122, 136)) + cubic(segment(at, 148, 162));
            if (words[0] != null) {
                canvas.save();
                canvas.clipRect(0, top, width, top + em * 1.3f);
                fill.setColor(Color.BLACK);
                for (int i = 0; i < words.length; i++) {
                    float away = i - shift;
                    if (Math.abs(away) >= 1) continue;
                    canvas.save();
                    canvas.translate(x - widths[i] * em / 200, top + (away * 1.3f + 1.011f) * em);
                    canvas.scale(em / 100, em / 100);
                    canvas.drawPath(words[i], fill);
                    canvas.restore();
                }
                canvas.restore();
            }
            float progress = Math.min(0.99f, cubic(segment(at, 0, 165)));
            small.setTextAlign(Paint.Align.LEFT);
            canvas.drawText("LEARNING LEAVES TRACES.", 28, height - 29, small);
            small.setTextAlign(Paint.Align.RIGHT);
            canvas.drawText(String.format(java.util.Locale.ROOT, "%03d", Math.round(progress * 100)), width - 28, height - 29, small);
            fill.setColor(Color.BLACK);
            canvas.drawRect(0, height - 4, width * progress, height, fill);
        }

        canvas.save();
        canvas.translate(x, y);
        canvas.scale(size / GRID, size / GRID);
        canvas.translate(-MIDDLE, -MIDDLE);
        float covering = (float) Math.hypot(Math.max(x, width - x), Math.max(y, height - y)) * 1.04f * GRID / size;
        float closing = 1 - quad(segment(at, 4, 60));
        fill.setColor(BLACK);
        canvas.drawCircle(MIDDLE, MIDDLE, DOT + (covering - DOT) * closing, fill);
        float turn = segment(frame, ARMS, ARMS + TURN_FRAMES);
        if (turn > 0) {
            canvas.rotate(360 * turning.getInterpolation(segment(turn, 0.55f, 1)), MIDDLE, MIDDLE);
            float drawn = easeInOut.getInterpolation(segment(turn, 0, 0.4f));
            for (int i = 0; i < 2; i++) arm(canvas, arrows[i], heads[i], drawn, segment(turn, 0, 0.06f));
        }
        canvas.restore();
    }

    /** The head rides on the tip of its arm and turns with the curve. */
    private void arm(Canvas canvas, PathMeasure arm, Path head, float drawn, float shown) {
        float length = arm.getLength();
        part.rewind();
        arm.getSegment(0, length * drawn, part, true);
        line.setAlpha(255);
        if (drawn > 0) canvas.drawPath(part, line);
        float[] end = new float[2], endWay = new float[2], tip = new float[2], way = new float[2];
        arm.getPosTan(length, end, endWay);
        arm.getPosTan(length * drawn, tip, way);
        ride.setTranslate(-end[0], -end[1]);
        ride.postRotate((float) Math.toDegrees(Math.atan2(way[1], way[0]) - Math.atan2(endWay[1], endWay[0])));
        ride.postTranslate(tip[0], tip[1]);
        head.transform(ride, part);
        line.setAlpha(Math.round(255 * shown));
        canvas.drawPath(part, line);
    }

    private static float segment(float u, float from, float to) { return Math.max(0, Math.min(1, (u - from) / (to - from))); }
    private static float quad(float t) { return t < 0.5f ? 2 * t * t : 1 - (float) Math.pow(-2 * t + 2, 2) / 2; }
    private static float cubic(float t) { return t < 0.5f ? 4 * t * t * t : 1 - (float) Math.pow(-2 * t + 2, 3) / 2; }

    private static final Pattern STEP = Pattern.compile("([MLQCZ])([^MLQCZ]*)");

    /** Only what the outlines here use: M, L, Q, C and Z with absolute numbers. */
    private static Path path(String data) {
        Path path = new Path();
        Matcher step = STEP.matcher(data);
        while (step.find()) {
            String numbers = step.group(2).trim();
            float[] n = new float[6];
            if (!numbers.isEmpty()) {
                String[] parts = numbers.split(" +");
                for (int i = 0; i < parts.length; i++) n[i] = Float.parseFloat(parts[i]);
            }
            switch (step.group(1).charAt(0)) {
                case 'M': path.moveTo(n[0], n[1]); break;
                case 'L': path.lineTo(n[0], n[1]); break;
                case 'Q': path.quadTo(n[0], n[1], n[2], n[3]); break;
                case 'C': path.cubicTo(n[0], n[1], n[2], n[3], n[4], n[5]); break;
                default: path.close();
            }
        }
        return path;
    }
}
