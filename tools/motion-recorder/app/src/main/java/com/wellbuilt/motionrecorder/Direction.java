package com.wellbuilt.motionrecorder;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;

/** Offline single-sweep estimator matching gesture_replay.py, natural portrait axes. */
final class Direction {
    static final int LEAD_MS = 4000;
    static final int TEST_MS = LEAD_MS + 5000;
    static final String SHORT = "Too short", NONE = "No clear sweep", BAD = "Check sensor data";

    static final class Result {
        final String title;
        final double speed, intensity;
        final SweepPair pair;
        final boolean practice;
        SwingPower.Ramp ramp;
        int hand;
        String trace;
        FrontTarget.Result target;
        Result(SweepPair.Stroke p) {
            ramp=p.ramp;
            hand=p.hand; trace=p.trace; target=p.target;
            title=String.format(Locale.US,"%s%+.1f°",trace==null?"Practice ":hand==0?"Unclear ":HandGuide.name(hand)+"   ",p.elevation);
            practice=true;
            pair=null;
            speed=p.speed;
            intensity=p.intensity;
        }
        Result(SweepPair pair) {
            practice=false;
            this.pair = pair;
            ramp=pair.swing.ramp;
            hand=pair.swing.hand;
            target=pair.swing.target;
            double d = pair.difference;
            title = (hand==0?"":HandGuide.name(hand)+" · ")+(Math.abs(d)<0.5 ? "Same elevation" :
                String.format(Locale.US,"%.0f° %s", Math.abs(d), d>0?"higher":"lower"));
            speed = pair.swing.speed;
            intensity = pair.swing.intensity;
        }
        Result(String title,SweepPair.Stroke s) {
            this(title,s.speed,s.intensity);
            ramp=s.ramp;
            hand=s.hand;
        }
        Result(String title) { this(title, Double.NaN, Double.NaN); }
        Result(String title, double speed, double intensity) {
            this.title = title;
            this.pair = null;
            practice=false;
            this.speed = speed;
            this.intensity = intensity;
        }
    }

    static Result read(File file) throws IOException {
        if (file.getName().endsWith(".partial.csv")) return new Result("Incomplete recording");
        List<double[]> rows = new ArrayList<>();
        String last = "";
        boolean free=false;
        List<double[]> rotation=new ArrayList<>();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(
                new FileInputStream(file), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                last = line;
                if (line.equals(SweepPair.STEP)) {
                    try { return SweepPair.step(file); }
                    catch (IllegalArgumentException e) { return new Result(e.getMessage()); }
                }
                if (line.equals(SweepPair.MARK)) {
                    try { return new Result(SweepPair.read(file)); }
                    catch (IllegalArgumentException e) { return new Result(e.getMessage()); }
                }
                if (line.equals("# mode=free_axis_v1") ||
                    (line.startsWith("# requested_interval_us=") && !line.endsWith("display_rotation=0"))) free=true;
                if (free && line.startsWith("rotation,")) {
                    String[] f=line.split(",",-1);
                    if (f.length!=14) return new Result(BAD);
                    rotation.add(new double[]{Long.parseLong(f[2])/1e9,Double.parseDouble(f[5]),
                        Double.parseDouble(f[6]),Double.parseDouble(f[7]),Double.parseDouble(f[8])});
                }
                if (!line.startsWith("linear,")) continue;
                String[] f = line.split(",", -1);
                if (f.length != 14) return new Result(BAD);
                rows.add(new double[]{Long.parseLong(f[2])/1e9, Double.parseDouble(f[5]),
                    Double.parseDouble(f[6]), Double.parseDouble(f[7])});
            }
        } catch (NumberFormatException e) { return new Result(BAD); }
        if (!last.equals("# complete=true")) return new Result("Incomplete recording");
        if (!free) return predict(rows); // Keep historical portrait replays reproducible.
        try { return predict(SweepPair.align(rows,rotation)); }
        catch (IllegalArgumentException e) { return new Result(e.getMessage()); }
    }

    static Result predict(List<double[]> rows) {
        int count = rows.size();
        if (count == 0) return new Result("No linear sensor data");
        if (count < 2) return new Result(SHORT);
        double[] gaps = new double[count - 1];
        double energy = 0;
        int start = 0;
        for (int i = 0; i < count; i++) {
            double[] a = rows.get(i);
            for (double value : a) if (!Double.isFinite(value)) return new Result(BAD);
            if (i == 0 && (a[0] < 0 || a[0] > 0.1)) return new Result(BAD);
            if (i > 0) {
                double dt = a[0] - rows.get(i-1)[0];
                if (dt <= 0 || dt > 0.1) return new Result(BAD);
                gaps[i-1] = dt;
            }
            if (a[0] < LEAD_MS / 1000.0) {
                energy += a[1]*a[1] + a[2]*a[2] + a[3]*a[3];
                start++;
            }
        }
        if (rows.get(count-1)[0] < LEAD_MS / 1000.0 + 0.5) return new Result(SHORT);
        Arrays.sort(gaps);
        double dt = (gaps[(count-2)/2] + gaps[(count-1)/2]) / 2;
        int n = (int)Math.rint(0.5 / dt);
        if (n < 1 || n > count-start) return new Result(SHORT);
        double threshold = Math.max(0.06, 0.30 * Math.sqrt(energy / start));

        // Rolling half-second means. Score the strongest signed axis in each window.
        double[] x = new double[count+1], y = new double[count+1];
        for (int i = 0; i < count; i++) {
            x[i+1] = x[i] + rows.get(i)[1];
            y[i+1] = y[i] + rows.get(i)[2];
        }
        int end = count-n+1, first = -1, best = -1;
        double[] strength = new double[end];
        int[] axis = new int[end];
        for (int i = start; i < end; i++) {
            double dx = (x[i+n]-x[i])/n, dy = (y[i+n]-y[i])/n;
            strength[i] = Math.max(Math.abs(dx), Math.abs(dy));
            axis[i] = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : -1) : (dy > 0 ? 2 : -2);
            if (first < 0 && strength[i] > threshold) first = best = i;
            if (first >= 0 && i < first+n && strength[i] > strength[best]) best = i;
        }
        if (first < 0) return new Result(NONE);
        // Only reconsider weak starts. Require 60 ms of consistent stronger motion.
        if (strength[best] < 1.5 * threshold) {
            double cutoff = Math.max(1.5 * threshold, 1.25 * strength[best]);
            int hold = Math.max(2, (int)Math.rint(0.06/dt)+1);
            int run = 0, peak = 0;
            for (int i = first+n; i < Math.min(end, first+2*n); i++) {
                if (strength[i] < cutoff) { run = 0; continue; }
                if (run == 0 || axis[i] != axis[i-1]) { run = 0; peak = i; }
                if (strength[i] > strength[peak]) peak = i;
                if (++run >= hold) { best = peak; break; }
            }
        }
        return measure(rows, axis[best], best+n-1);
    }

    private static Result measure(List<double[]> rows, int axis, int selected) {
        String title = Math.abs(axis) == 1 ? (axis > 0 ? "→ RIGHT" : "← LEFT")
                                           : (axis > 0 ? "↑ UP" : "↓ DOWN");
        // Bound integration to the detected push and braking, excluding later handling.
        double anchor = rows.get(selected)[0];
        double from = Math.max(LEAD_MS/1000.0, anchor - 0.75);
        int lo = selected, hi = selected;
        while (lo > 0 && rows.get(lo-1)[0] >= from) lo--;
        while (hi+1 < rows.size() && rows.get(hi+1)[0] <= anchor+2) hi++;
        if (rows.get(hi)[0] < anchor+1.9) return new Result(title);
        int component = Math.abs(axis);
        double[] velocity = new double[hi-lo+1];
        double peak = 0;
        for (int i=lo; i<=hi; i++) {
            double[] a = rows.get(i);
            peak = Math.max(peak, Math.sqrt(a[1]*a[1]+a[2]*a[2]+a[3]*a[3]));
            if (i == lo) continue;
            double[] prev = rows.get(i-1);
            velocity[i-lo] = velocity[i-lo-1] + (a[component]+prev[component])*0.5*(a[0]-prev[0]);
        }
        // Assume rest at both ends. Remove constant acceleration bias using residual velocity.
        double t0 = rows.get(lo)[0];
        double bias = velocity[hi-lo] / (rows.get(hi)[0]-t0);
        double speed = 0;
        int peakIndex=0;
        for (int i=lo; i<=hi; i++) {
            double corrected = velocity[i-lo] - bias*(rows.get(i)[0]-t0);
            velocity[i-lo]=Math.max(0,Integer.signum(axis)*corrected);
            if (velocity[i-lo]>speed) { speed=velocity[i-lo]; peakIndex=i-lo; }
        }
        Result result=new Result(title,speed,peak);
        double[] times=new double[peakIndex+1];
        for (int i=0;i<=peakIndex;i++) times[i]=rows.get(i+lo)[0];
        result.ramp=new SwingPower.Ramp(times,java.util.Arrays.copyOf(velocity,times.length));
        return result;
    }
}
