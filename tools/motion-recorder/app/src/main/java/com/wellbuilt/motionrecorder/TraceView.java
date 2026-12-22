package com.wellbuilt.motionrecorder;

import android.content.Context;
import android.graphics.*;
import android.view.View;
import java.util.*;

/** Bounded, timestamp-spaced 3-second trace; UI refresh does not set acquisition rate. */
public final class TraceView extends View {
    private final ArrayDeque<float[]> samples = new ArrayDeque<>();
    private final ArrayDeque<Long> times = new ArrayDeque<>();
    private final Paint pen = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path path = new Path();
    private final int[] colors = {Color.rgb(180,35,35), Color.rgb(0,115,65), Color.rgb(35,80,200)};
    private String unit = "m/s²";
    public TraceView(Context c) { super(c); setContentDescription("Live X red, Y green, Z blue motion trace"); }
    public synchronized void reset(String u) { samples.clear(); times.clear(); unit = u; postInvalidate(); }
    public synchronized void add(long t, float[] v) {
        samples.addLast(Arrays.copyOf(v, 3)); times.addLast(t);
        while (samples.size() > 1200 || (!times.isEmpty() && t - times.peekFirst() > 3_000_000_000L)) {
            samples.removeFirst(); times.removeFirst();
        }
    }
    @Override protected synchronized void onDraw(Canvas c) {
        super.onDraw(c); c.drawColor(Color.rgb(243,246,249));
        float scale = 1;
        for (float[] v : samples) for (float x : v) if (Float.isFinite(x)) scale = Math.max(scale, Math.abs(x));
        float top = 36, bottom = getHeight() - 30, mid = (top + bottom) / 2;
        pen.setColor(Color.GRAY); pen.setStrokeWidth(1);
        c.drawLine(0, mid, getWidth(), mid, pen);
        pen.setTextSize(24);
        c.drawText(String.format(Locale.US, "±%.2f %s · X red / Y green / Z blue", scale, unit), 8, 26, pen);
        c.drawText("−3 s                                              latest", 8, getHeight()-6, pen);
        if (times.isEmpty()) return;
        long end = times.peekLast();
        for (int axis = 0; axis < 3; axis++) {
            Iterator<Long> ts = times.iterator(); path.reset(); boolean first = true;
            for (float[] v : samples) {
                long t = ts.next();
                if (!Float.isFinite(v[axis])) { first = true; continue; }
                float x = (float)(1 - (end-t)/3e9) * getWidth();
                float y = mid - v[axis]/scale * (bottom-top)/2;
                if (first) { path.moveTo(x,y); first = false; } else path.lineTo(x,y);
            }
            pen.setColor(colors[axis]); pen.setStyle(Paint.Style.STROKE); pen.setStrokeWidth(2);
            c.drawPath(path, pen); pen.setStyle(Paint.Style.FILL);
        }
    }
}
