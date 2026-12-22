package com.wellbuilt.motionrecorder;

import java.io.*;
import java.nio.file.Files;

public final class SweepHoldTest {
    static void check(boolean ok,String note) {
        if (!ok) throw new AssertionError(note);
    }
    static void trial(int hz) throws Exception {
        SweepHold h=new SweepHold();
        File f=File.createTempFile("hold-",".csv",new File("test-output"));
        try {
            try (Capture c=new Capture(Files.newBufferedWriter(f.toPath()),0,
                    "mode=angle_step_v2\nfinish_mode=hold\nreference=")) {
                float[] v=new float[3], q={0.70710678f,0,0,0.70710678f};
                for (int i=0;i<70*hz;i++) {
                    long t=i*1000000000L/hz;
                    double s=t/1e9;
                    v[0]=s<35 || (s>=55 && s<56) || (s>=66.5 && s<67)?1:0;
                    h.gyro(t,v);
                    c.record(h,"gyro",t,t,3,v,null);
                    c.record(h,"accel",t,t,3,new float[]{0,9.81f,0},null);
                    c.record(h,"rotation",t,t,3,q,null);
                    v[0]=s<61?0:s<63.5?1:s<66?-1:0;
                    c.record(h,"linear",t,t,3,v,null);
                    h.linear(t,v);
                    if (s<36) check(h.phase==SweepHold.Phase.SETUP,"setup");
                    if (s>=37 && s<61) check(h.phase==SweepHold.Phase.READY,"wait");
                    if (s<67.9) check(h.phase!=SweepHold.Phase.DONE,"premature finish");
                    if (h.phase==SweepHold.Phase.DONE) break;
                }
                check(h.endpoint>=67000000000L && h.endpoint<67200000000L,"hold reset");
                check(h.confirmed-h.endpoint>=900000000L,"confirmed");
                c.finish("angle_step",h.cue,h);
            }
            String csv=Files.readString(f.toPath());
            check(csv.contains("# endpoint_ns="+h.endpoint) && !csv.contains("linear,0,"),"buffer");
            Direction.Result r=Direction.read(f);
            check(r.practice,r.title);
        } finally { Files.delete(f.toPath()); }
    }
    public static void main(String[] args) throws Exception {
        for (int hz:new int[]{50,100,200}) trial(hz);
        System.out.println("PASS: extended setup, delayed sweep, rotation, interrupted hold, endpoint and replay at 50/100/200 Hz");
        for (String arg:args) {
            SweepHold h=new SweepHold();
            // Use the original cue since the player responded to that specific tone.
            java.util.List<String> lines=Files.readAllLines(new File(arg).toPath());
            for (String line:lines) if (line.startsWith("# cue_ns="))
                h.cue=Long.parseLong(line.substring("# cue_ns=".length()));
            h.phase=SweepHold.Phase.READY;
            for (String line:lines) {
                if (!line.startsWith("linear,") && !line.startsWith("gyro,")) continue;
                String[] r=line.split(",");
                long t=Long.parseLong(r[2]);
                float[] v={Float.parseFloat(r[5]),Float.parseFloat(r[6]),Float.parseFloat(r[7])};
                if (r[0].equals("gyro")) h.gyro(t,v); else h.linear(t,v);
                if (h.phase==SweepHold.Phase.DONE) break;
            }
            System.out.printf("%s %s cue %.2f start %.2f endpoint %.2f confirmed %.2f%n",
                new File(arg).getName(),h.phase,h.cue/1e9,h.start/1e9,h.endpoint/1e9,h.confirmed/1e9);
        }
    }
}
