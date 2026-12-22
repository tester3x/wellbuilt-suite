package com.wellbuilt.motionrecorder;

import java.io.*;
import java.util.*;

/** Platform-free stream encoder. Each row is one event, never a resampled/joined row. */
public final class Capture implements Closeable {
    public static final String HEADER = "sensor,timestamp_ns,elapsed_ns,arrival_ns,accuracy,x,y,z,v3,v4,v5,azimuth_rad,pitch_rad,roll_rad\n";
    private Writer out;
    synchronized void attach(StringWriter header,Writer disk) throws IOException {
        if(closed || out!=header) throw new IOException("No pending header");
        disk.write(header.toString());
        out=disk;
    }
    public final long startNs;
    private final Map<String, Stats> stats = new LinkedHashMap<>();
    private boolean closed;
    private int pending;

    public Capture(Writer out, long startNs, String metadata) throws IOException {
        this.out = out;
        this.startNs = startNs;
        out.write("# motion_recorder_schema=1\n# " + metadata.replace("\r", "").replace("\n", "\n# ") + "\n");
        out.write(HEADER);
        out.flush();
    }

    // Keep a short baseline while waiting indefinitely. Android reuses sensor arrays.
    private final Deque<Sample> baseline = new ArrayDeque<>();
    private interface RunnableEvent { void write() throws IOException; }
    private static final class Sample {
        final long timestamp;
        final RunnableEvent event;
        Sample(long timestamp, RunnableEvent event) {
            this.timestamp=timestamp;
            this.event=event;
        }
    }

    boolean record(SweepHold hold, String name, long timestamp, long arrival, int accuracy,
                   float[] values, float[] orientation) throws IOException {
        if (timestamp<startNs) return false;
        if (hold!=null && hold.start==0 && hold.drawStart==0) {
            float[] v=values.clone(), angles=orientation==null ? null : orientation.clone();
            baseline.add(new Sample(timestamp,() -> event(name,timestamp,arrival,accuracy,v,angles)));
            while (timestamp-baseline.getFirst().timestamp>10_000_000_000L) {
                baseline.removeFirst();
            }
            return true;
        }
        flushBaseline();
        return event(name,timestamp,arrival,accuracy,values,orientation);
    }

    private void flushBaseline() throws IOException {
        while (!baseline.isEmpty()) baseline.removeFirst().event.write();
    }

    public synchronized boolean event(String name, long timestamp, long arrival, int accuracy,
                                      float[] values, float[] orientation) throws IOException {
        if (closed) throw new IOException("Capture is closed");
        // Some drivers deliver a cached event from before listener registration.
        if (timestamp < startNs) return false;
        StringBuilder row = new StringBuilder(name).append(',').append(timestamp).append(',')
                .append(timestamp - startNs).append(',').append(arrival).append(',').append(accuracy);
        for (int i = 0; i < 6; i++) row.append(',').append(i < values.length ? finite(values[i]) : "");
        for (int i = 0; i < 3; i++) row.append(',').append(orientation == null ? "" : finite(orientation[i]));
        out.write(row.append('\n').toString());
        stats.computeIfAbsent(name, k -> new Stats()).add(timestamp, values);
        if (++pending >= 100) { out.flush(); pending = 0; }
        return true;
    }

    private static String finite(float v) { return Float.isFinite(v) ? Float.toString(v) : ""; }

    public synchronized String summary() {
        StringBuilder s = new StringBuilder();
        for (Map.Entry<String, Stats> e : stats.entrySet()) {
            Stats v = e.getValue();
            s.append(String.format(Locale.US, "%s: n=%d, %.1f Hz, peak |xyz|=%.3f, max gap=%.1f ms, nonmonotonic=%d\n",
                    e.getKey(), v.count, v.hz(), v.peak, v.maxGap / 1e6, v.nonmonotonic));
        }
        return s.toString();
    }

    public synchronized void finish(String reason) throws IOException {
        finish(reason,0);
    }
    public synchronized void finish(String reason, long cueNs) throws IOException {
        finish(reason,cueNs,null);
    }
    public synchronized void finish(String reason, long cueNs, SweepHold hold) throws IOException {
        if (closed) return;
        try {
            flushBaseline();
            if (cueNs>0) out.write("# cue_ns=" + cueNs + "\n");
            if (hold!=null && hold.phase==SweepHold.Phase.DONE) {
                out.write(hold.guide.setupSummary());
                if(hold.residual!=null) out.write("# reference="+hold.comparison+"\n");
                if(hold.front>0) out.write("# front_ns="+hold.front+"\n# draw_start_ns="+hold.drawStart
                    +"\n# draw_end_ns="+hold.drawEnd+"\n");
                out.write("# motion_start_ns="+hold.start+"\n# endpoint_ns="+hold.endpoint
                    +"\n# hold_confirmed_ns="+hold.confirmed+"\n");
            }
            out.write("# stop_reason=" + reason.replace('\n', ' ').replace('\r', ' ') + "\n");
            for (String line : summary().split("\n")) out.write("# " + line + "\n");
            out.write("# complete=true\n");
        } finally { closed = true; out.close(); }
    }

    /** Close an incomplete/error stream without claiming completeness. */
    @Override public synchronized void close() throws IOException {
        if (!closed) { closed = true; out.close(); }
    }

    public static final class Stats {
        public long count, first, last, maxGap, nonmonotonic;
        private long positiveIntervals, positiveDuration;
        public double peak;
        public void add(long t, float[] v) {
            if (count == 0) first = t;
            else if (t <= last) nonmonotonic++;
            else { long dt = t - last; maxGap = Math.max(maxGap, dt); positiveIntervals++; positiveDuration += dt; }
            last = t;
            count++;
            if (v.length >= 3 && Float.isFinite(v[0]) && Float.isFinite(v[1]) && Float.isFinite(v[2])) {
                double x = v[0], y = v[1], z = v[2];
                peak = Math.max(peak, Math.sqrt(x*x + y*y + z*z));
            }
        }
        public double hz() { return positiveDuration == 0 ? 0 : positiveIntervals * 1e9 / positiveDuration; }
    }
}
