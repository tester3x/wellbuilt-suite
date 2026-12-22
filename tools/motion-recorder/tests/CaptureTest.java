package com.wellbuilt.motionrecorder;

import java.io.*;
import java.util.Locale;

public final class CaptureTest {
    private static int checks;
    private static void check(boolean condition, String why) {
        checks++; if (!condition) throw new AssertionError(why);
    }
    private static void near(double actual, double expected, String why) {
        check(Math.abs(actual-expected) < 1e-6,why + ": " + actual);
    }
    public static void main(String[] args) throws Exception {
        Locale.setDefault(Locale.GERMANY); // CSV decimals must not follow phone locale.
        StringWriter text = new StringWriter(); long start = 9_000_000_000_000L;
        Capture capture = new Capture(text,start,"trial=test\nmodel=a,b\r\nthird=line");
        check(!capture.event("accel",start-1,start,3,new float[]{9,9,9},null),"Reject stale pre-start events");
        capture.event("accel",start,start+200,3,new float[]{3,4,0},null);
        capture.event("gyro",start+5_000_000,start+5_000_400,2,new float[]{-1.25f,2,3},null);
        capture.event("accel",start+10_000_000,start+10_000_200,3,new float[]{0,0,9.8f},null);
        capture.event("rotation",start+12_000_000,start+12_000_500,1,new float[]{0,0,0,1},new float[]{0,0,0});
        capture.event("gyro_uncal",start+13_000_000,start+13_000_500,0,new float[]{1,2,3,.1f,.2f,.3f},null);
        String summary = capture.summary();
        check(summary.contains("accel: n=2, 100.0 Hz"),"Rates computed per independent stream");
        check(summary.contains("gyro: n=1, 0.0 Hz"),"Single sample does not invent a frequency");
        check(summary.contains("peak |xyz|=9.800"),"Peak uses all samples, not UI frames");
        capture.finish("user_stop"); capture.finish("ignored");
        String csv = text.toString();
        check(csv.contains("# trial=test\n# model=a,b\n# third=line"),"Metadata is comment-prefixed");
        String[] rows = csv.lines().filter(s -> !s.startsWith("#")).toArray(String[]::new);
        check(rows.length == 6,"Header plus five events, no joined or invented rows");
        for (String row : rows) check(row.split(",",-1).length == 14,"Every CSV row has 14 columns");
        String[] gyro = rows[2].split(",",-1);
        check(gyro[1].equals(Long.toString(start+5_000_000)),"Nanosecond timestamp preserves integer precision");
        check(gyro[2].equals("5000000") && gyro[5].equals("-1.25"),"Elapsed ns and locale-independent signed axes");
        check(gyro[8].isEmpty() && gyro[11].isEmpty(),"Unavailable components are blank");
        check(rows[4].endsWith(",1.0,,,0.0,0.0,0.0"),"Quaternion and Euler values retained");
        check(rows[5].contains(",0.1,0.2,0.3,,,"),"Uncalibrated bias vector retained");
        check(csv.endsWith("# complete=true\n"),"Clean stop footer");
        try { capture.event("accel",start,start,3,new float[]{0,0,0},null); throw new AssertionError("Write after close accepted"); }
        catch (IOException expected) { checks++; }
        Capture.Stats stats = new Capture.Stats();
        stats.add(0,new float[]{3,4,0}); stats.add(10_000_000,new float[]{1,0,0});
        stats.add(10_000_000,new float[]{Float.NaN,0,0}); stats.add(5_000_000,new float[]{Float.POSITIVE_INFINITY,0,0});
        stats.add(45_000_000,new float[]{0,0,2});
        check(stats.nonmonotonic == 2,"Duplicate and reversed timestamps reported");
        check(stats.maxGap == 40_000_000,"Long interval reported"); near(stats.hz(),40,"Measured rate excludes invalid intervals");
        near(stats.peak,5,"Nonfinite axes do not poison peak");
        StringWriter interrupted = new StringWriter(); Capture partial = new Capture(interrupted,0,""); partial.close();
        check(!interrupted.toString().contains("complete=true"),"Interrupted stream never claims complete");
        StringWriter finite = new StringWriter(); Capture nf = new Capture(finite,0,"");
        nf.event("linear",0,1,0,new float[]{Float.NaN,Float.POSITIVE_INFINITY,2},null); nf.finish("test");
        check(!finite.toString().contains("NaN") && !finite.toString().contains("Infinity"),"Nonfinite values exported as missing");
        Writer failing = new Writer() {
            int writes;
            public void write(char[] c,int o,int n) throws IOException { if (++writes > 2) throw new IOException("disk full"); }
            public void flush() {} public void close() {}
        };
        Capture disk = new Capture(failing,0,"");
        try { disk.event("accel",0,0,0,new float[]{1,2,3},null); throw new AssertionError("Disk failure swallowed"); }
        catch (IOException expected) { checks++; }
        check(disk.summary().isEmpty(),"Failed writes not counted as stored samples"); disk.close();
        System.out.println("PASS: " + checks + " capture assertions");
    }
}
