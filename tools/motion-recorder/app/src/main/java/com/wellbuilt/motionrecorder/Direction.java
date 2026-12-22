package com.wellbuilt.motionrecorder;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;

/** Offline single-sweep estimator matching gesture_replay.py, natural portrait axes. */
final class Direction {
    static final int LEAD_MS = 4000;
    static final int TEST_MS = LEAD_MS + 5000;
    static final String SHORT = "Too short", NONE = "No clear sweep", BAD = "Check sensor data";

    static String read(File file) throws IOException {
        if (file.getName().endsWith(".partial.csv")) return "Incomplete recording";
        List<double[]> rows = new ArrayList<>();
        String last = "";
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(
                new FileInputStream(file), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                last = line;
                if (line.startsWith("# requested_interval_us=") && !line.endsWith("display_rotation=0"))
                    return "Use upright portrait";
                if (!line.startsWith("linear,")) continue;
                String[] f = line.split(",", -1);
                if (f.length != 14) return BAD;
                rows.add(new double[]{Long.parseLong(f[2])/1e9, Double.parseDouble(f[5]),
                    Double.parseDouble(f[6]), Double.parseDouble(f[7])});
            }
        } catch (NumberFormatException e) { return BAD; }
        if (!last.equals("# complete=true")) return "Incomplete recording";
        return predict(rows);
    }

    static String predict(List<double[]> rows) {
        int count = rows.size();
        if (count == 0) return "No linear sensor data";
        if (count < 2) return SHORT;
        double[] gaps = new double[count - 1];
        double energy = 0;
        int start = 0;
        for (int i = 0; i < count; i++) {
            double[] a = rows.get(i);
            for (double value : a) if (!Double.isFinite(value)) return BAD;
            if (i == 0 && (a[0] < 0 || a[0] > 0.1)) return BAD;
            if (i > 0) {
                double dt = a[0] - rows.get(i-1)[0];
                if (dt <= 0 || dt > 0.1) return BAD;
                gaps[i-1] = dt;
            }
            if (a[0] < LEAD_MS / 1000.0) {
                energy += a[1]*a[1] + a[2]*a[2] + a[3]*a[3];
                start++;
            }
        }
        if (rows.get(count-1)[0] < LEAD_MS / 1000.0 + 0.5) return SHORT;
        Arrays.sort(gaps);
        double dt = (gaps[(count-2)/2] + gaps[(count-1)/2]) / 2;
        int n = (int)Math.rint(0.5 / dt);
        if (n < 1 || n > count-start) return SHORT;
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
        if (first < 0) return NONE;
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
        switch (axis[best]) {
            case 1: return "→ RIGHT";
            case -1: return "← LEFT";
            case 2: return "↑ UP";
            default: return "↓ DOWN";
        }
    }
}
