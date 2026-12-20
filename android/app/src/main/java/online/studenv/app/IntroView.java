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
 * starts with the tap. It waits on its last word until the page underneath is ready,
 * and then folds into the page's logo.
 */
final class IntroView extends View {
    private static final int BLACK = Color.rgb(5, 5, 5);
    private static final int YELLOW = Color.rgb(255, 222, 10);
    private static final long LONGEST_STEP_MS = 50;
    /** Nothing moves before this frame; the app has been black long enough by then. */
    private static final float FIRST = 4;
    private static final float HOLD = 170;
    private static final float END = 228;
    private static final long FADE_MS = 200;
    /** Waiting this long means a slow connection, and is said. */
    private static final long SLOW_MS = 10_000;
    /** The yellow disc's size within the square image of the logo. */
    private static final float DISC = 0.97f;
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
    private final Runnable onOver;
    private float frame = FIRST;
    private long last = 0;
    private long heldSince = 0;
    private boolean over = false;
    /** Where the logo is on the page, in dp, and its width; null until the page is ready. */
    private float[] logo;
    /** Counts on while the rest waits: the arms keep turning. */
    private float turns = FIRST;
    /** The turn after which the arms rest, upright; 0 while waiting. */
    private float rest = 0;

    /** onOver: run once, when it has made way for the page. */
    IntroView(Context context, Runnable onOver) {
        super(context);
        this.onOver = onOver;
        setClickable(true); // The page underneath isn't there to be tapped yet.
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
        turns = frame == HOLD ? ARMS + TURN_FRAMES : frame;
    }

    /** The page is ready: folds into its logo at x and y, or closes in the middle where it has none (size 0). */
    void leave(float x, float y, float size) {
        if (logo != null) return;
        logo = new float[] {x, y, size * DISC};
        invalidate();
    }

    @Override
    protected void onDraw(Canvas canvas) {
        long now = SystemClock.uptimeMillis();
        // A busy moment slows the animation rather than making it jump.
        float step = last > 0 ? Math.min(LONGEST_STEP_MS, now - last) * 60f / 1000 : 0;
        last = now;
        turns += step;
        frame = Math.min(frame + step, logo != null ? END : Math.max(frame, HOLD));
        if (frame >= HOLD && heldSince == 0) heldSince = now;
        canvas.scale(density, density);
        paint(canvas, getWidth() / density, getHeight() / density, heldSince > 0 && logo == null && now - heldSince > SLOW_MS);
        if (frame < END) {
            postInvalidateOnAnimation();
        } else if (!over) {
            over = true;
            // The page's own logo is underneath by now.
            animate().alpha(0).setDuration(FADE_MS).withEndAction(onOver);
        }
    }

    private void paint(Canvas canvas, float width, float height, boolean slow) {
        float at = frame;
        float diagonal = (float) Math.hypot(width, height);
        float resting = Math.min(Math.min(width * 0.7f, height * 0.36f), 320);
        float fold = cubic(segment(at, 180, 226));
        float size = resting + (diagonal * 1.05f - resting) * (1 - cubic(segment(at, 8, 76)));
        float x = width / 2, y = height * 0.4f;
        float top = y + resting / 2 + 28;
        if (fold > 0) {
            boolean marked = logo[2] > 0;
            size = mix(size, logo[2], fold);
            x = mix(x, marked ? logo[0] : x, fold);
            y = mix(y, marked ? logo[1] : y, fold);
        }
        fill.setColor(YELLOW);
        canvas.drawCircle(x, y, mix(diagonal, size / 2, fold), fill);
        if (size <= 0) return;

        // Under the dot: at first the black covers everything.
        int ink = Math.round(255 * (1 - segment(at, 172, 190)));
        if (at > 20 && ink > 0) {
            float em = Math.max(40, Math.min(84, width * 0.075f));
            float shift = cubic(segment(at, 96, 110)) + cubic(segment(at, 122, 136)) + cubic(segment(at, 148, 162));
            if (words[0] != null) {
                canvas.save();
                canvas.clipRect(0, top, width, top + em * 1.3f);
                fill.setColor(Color.argb(ink, 0, 0, 0));
                for (int i = 0; i < words.length; i++) {
                    float away = i - shift;
                    if (Math.abs(away) >= 1) continue;
                    canvas.save();
                    canvas.translate(width / 2 - widths[i] * em / 200, top + (away * 1.3f + 1.011f) * em);
                    canvas.scale(em / 100, em / 100);
                    canvas.drawPath(words[i], fill);
                    canvas.restore();
                }
                canvas.restore();
            }
            float progress = Math.min(logo == null ? 0.99f : 1, cubic(segment(at, 0, 165)));
            small.setAlpha(ink);
            small.setTextAlign(Paint.Align.LEFT);
            canvas.drawText(slow ? "SLOW CONNECTION. STILL OPENING." : "LEARNING LEAVES TRACES.", 28, height - 29, small);
            small.setTextAlign(Paint.Align.RIGHT);
            canvas.drawText(String.format(java.util.Locale.ROOT, "%03d", Math.round(progress * 100)), width - 28, height - 29, small);
            fill.setColor(Color.argb(ink, 0, 0, 0));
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
        // Drawn once; the turn repeats for as long as there is something to wait for.
        float since = (turns - ARMS) / TURN_FRAMES;
        if (since > 0) {
            if (logo != null && rest == 0) rest = (float) Math.ceil(since);
            float turn = rest > 0 && since >= rest ? 0 : since % 1;
            canvas.rotate(360 * turning.getInterpolation(segment(turn, 0.55f, 1)), MIDDLE, MIDDLE);
            float drawn = since >= 1 ? 1 : easeInOut.getInterpolation(segment(since, 0, 0.4f));
            for (int i = 0; i < 2; i++) arm(canvas, arrows[i], heads[i], drawn, since >= 1 ? 1 : segment(since, 0, 0.06f));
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

    private static float mix(float from, float to, float t) { return from * (1 - t) + to * t; }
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
