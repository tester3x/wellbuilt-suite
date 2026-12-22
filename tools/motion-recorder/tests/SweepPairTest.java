package com.wellbuilt.motionrecorder;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;

public final class SweepPairTest {
    private static int checks;
    private static void near(double actual,double expected) {
        if (!(Math.abs(actual-expected)<0.01)) throw new AssertionError(actual+" vs "+expected);
        checks++;
    }
    // Synthesize a portrait X rotation followed by an arbitrary wrist rotation
    // around the screen normal. Invert the pose to supply device-frame readings.
    static void sample(Capture c, double t, boolean rot, double slope, double grip, boolean still) throws Exception {
        sample(c,t,rot,slope,grip,still,0);
    }
    static void sample(Capture c, double t, boolean rot, double slope, double grip, boolean still, double tilt) throws Exception {
        boolean second=t>=9;
        double u=t-(second?14:4);
        double twist=second ? Math.toRadians(grip)+Math.sin(4*u) : Math.toRadians(tilt);
        double angle=Math.toRadians(second?slope:15);
        double push=still?0:(u>=0.25 && u<0.75?1:u>=0.75 && u<1.25?-1:0);
        double x=push*Math.cos(angle),y=push*Math.sin(angle);
        if (t>8.1 && t<12) x=8; // large handling motion excluded
        double sign=((int)(t*4)%2==0?1:-1)/Math.sqrt(2);
        float a=(float)(sign*Math.cos(twist/2)), b=(float)(sign*Math.sin(twist/2));
        float[] values=rot?new float[]{a,-b,b,a}:new float[]{
            (float)(x*Math.cos(twist)+y*Math.sin(twist)),
            (float)(y*Math.cos(twist)-x*Math.sin(twist)),0};
        long ns=Math.round(t*1e9);
        c.event(rot?"rotation":"linear",ns,ns,3,values,null);
    }
    static Direction.Result fixture(int hz,double slope,double grip,boolean still,boolean gap,String stop) throws Exception {
        File file=File.createTempFile("pair-",".csv",new File("test-output"));
        try {
            try (Capture c=new Capture(new OutputStreamWriter(new FileOutputStream(file),StandardCharsets.UTF_8),
                    0,"mode=angle_pair_v1")) {
                for (int i=0;i<18*hz;i++) {
                    double t=(double)i/hz;
                    if (!gap || t<14.5 || t>14.8) sample(c,t,true,slope,grip,still);
                    sample(c,t+0.002,false,slope,grip,still);
                }
                c.finish(stop);
            }
            return Direction.read(file);
        } finally { if (!file.delete()) throw new IOException("Cannot remove test fixture"); }
    }
    private static void separateSteps(double tilt) throws Exception {
        File root=new File("test-output");
        File practice=new File(root,"motion-20261222-000000-"+UUID.randomUUID()+".csv");
        File swing=File.createTempFile("compare-",".csv",root);
        try {
            for (File file:new File[]{practice,swing}) {
                if (file==practice && !file.createNewFile()) throw new IOException("Collision");
                String meta="requested_interval_us=10000; display_rotation=1\nmode=angle_step_v2\nreference="+(file==practice?"":practice.getName());
                try (Capture c=new Capture(new OutputStreamWriter(new FileOutputStream(file),StandardCharsets.UTF_8),0,meta)) {
                    for (int i=0;i<1800;i++) {
                        double t=i/100.;
                        sample(c,t,true,35,120,false,tilt);
                        sample(c,t+0.002,false,35,120,false,tilt);
                    }
                    c.finish("angle_step",file==practice?3500000000L:12700000000L);
                }
            }
            if (!Direction.read(practice).practice) throw new AssertionError("Practice missing");
            near(Direction.read(swing).pair.difference,20);
            SweepPair.Onset detector=new SweepPair.Onset();
            for (int i=0;i<1500;i++) if (detector.add(i/100.,0,0,0))
                throw new AssertionError("Triggered during wait");
            boolean moved=false;
            for (int i=1500;i<1550;i++) moved |= detector.add(i/100.,0.5,0,0);
            if (!moved) throw new AssertionError("Late sweep missed");
        } finally { practice.delete(); swing.delete(); }
    }
    public static void main(String[] args) throws Exception {
        for (double tilt:new double[]{0,45,90,-90,150,180}) {
            List<double[]> lin=new ArrayList<>(),rot=new ArrayList<>();
            for (int i=0;i<900;i++) {
                double t=i/100., twist=Math.toRadians(tilt)+Math.sin(5*t);
                double a=Math.cos(twist/2)/Math.sqrt(2),b=Math.sin(twist/2)/Math.sqrt(2);
                double accel=(t>=5 && t<5.5)?1:0;
                lin.add(new double[]{t,accel*Math.cos(twist),-accel*Math.sin(twist),0});
                rot.add(new double[]{t,a,-b,b,a});
            }
            if (!Direction.predict(SweepPair.align(lin,rot)).title.equals("→ RIGHT"))
                throw new AssertionError("Rolled direction "+tilt);
        }
        for (double tilt:new double[]{0,45,90,-90,150}) separateSteps(tilt);
        for (int rate:new int[]{50,100,200}) for (double grip:new double[]{0,90,165}) {
            for (double angle:new double[]{15,-10,35,165}) {
                Direction.Result r=fixture(rate,angle,grip,false,false,"angle_pair");
                if (r.pair==null) throw new AssertionError(r.title);
                near(r.pair.practice.elevation,15);
                near(r.pair.difference,(angle==165?15:angle)-15);
                near(r.pair.separation,Math.abs(angle-15));
                // Trapezoids across the abrupt sign change lose half a sample.
                near(r.speed,0.5-0.5/rate);
            }
        }
        if (fixture(100,15,90,true,false,"angle_pair").pair!=null ||
            fixture(100,15,90,false,true,"angle_pair").pair!=null ||
            fixture(100,15,90,false,false,"user_stop").pair!=null)
            throw new AssertionError("Invalid pair scored");
        System.out.println("PASS: "+checks+" numeric angle/speed checks plus still, gap and interruption");
    }
}
