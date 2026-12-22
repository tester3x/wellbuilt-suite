package com.wellbuilt.motionrecorder;

import java.io.*;
import java.nio.file.*;
import java.util.*;

public final class FrontTargetTest {
    static void check(boolean ok,String why) {
        if (!ok) throw new AssertionError(why);
    }
    static void near(double actual,double expected) {
        check(Math.abs(actual-expected)<.025,actual+" vs "+expected);
    }
    static Direction.Result trial(int hz,double distance,double miss,double rise,double delay,
                                  File f,String ref) throws Exception {
        int side=distance<0?-1:1;
        distance=Math.abs(distance);
        SweepHold h=new SweepHold(true);
        try(Capture c=new Capture(Files.newBufferedWriter(f.toPath()),0,
            "mode=angle_step_v2\nfinish_mode=hold\ncalibration=front_v1\nreference="+ref)) {
            double sweep=6+delay;
            for(int i=0;i<(sweep+4)*hz;i++) {
                long t=i*1000000000L/hz;
                double s=t/1e9;
                boolean out=s<sweep;
                double u=Math.max(0,Math.min(1,s-(out?2:sweep)));
                double b=2*Math.PI*u, angle=side*distance*1.7;
                double theta=angle*((out?0:-1)+(out?-1:1)*(u-Math.sin(b)/(2*Math.PI)));
                double acceleration=2*Math.PI*Math.sin(b);
                double x=side*acceleration*(out?-distance:distance+miss);
                double z=acceleration*(out?-.21:.21+rise);
                float[] linear={(float)(x*Math.cos(theta)),(float)(-x*Math.sin(theta)),(float)z};
                float[] a={linear[0],linear[1],linear[2]+9.81f};
                float[] w={0,0,(float)((out?-1:1)*angle*(1-Math.cos(b)))};
                c.record(h,"accel",t,t,3,a,null);
                c.record(h,"gyro",t,t,3,w,null);
                c.record(h,"linear",t,t,3,linear,null);
                h.sample(0,t,a);h.sample(1,t,w);
                h.guide.accel(a,h.phase==SweepHold.Phase.READY);
                h.guide.gyro(t,w,h.phase);h.gyro(t,w);
                h.linear(t,linear);h.guide.linear(t,h);h.updateFront(t);
                if(s>1.6 && s<2) check(h.phase==SweepHold.Phase.DRAW,"Waiting at front");
                if(s>5 && s<sweep) check(h.phase==SweepHold.Phase.READY,"Wait for swing");
                if(s>sweep+.5 && s<sweep+.8) check(h.preview.contains("calibrated:true") &&
                    h.preview.contains("points:[["),"Live preview "+h.preview);
                if(h.phase==SweepHold.Phase.DONE) break;
            }
            check(h.phase==SweepHold.Phase.DONE && h.front<h.drawStart && h.drawEnd<h.cue,"Order");
            c.finish("angle_step",h.cue,h);
        }
        Direction.Result result=Direction.read(f);
        check(result.target!=null,result.title);
        near(result.target.draw,distance);
        near(result.target.along,miss);
        near(result.target.cross,0);
        near(result.target.vertical,rise);
        check(result.hand==side,"Wrong side");
        return result;
    }
    public static void main(String[] args) throws Exception {
        SweepHold stationary=new SweepHold(true);
        for(long t=0;t<15000000000L;t+=10000000L) {
            stationary.gyro(t,new float[3]);stationary.linear(t,new float[3]);
        }
        check(stationary.phase==SweepHold.Phase.DRAW && stationary.cue==0,"Armed without draw");
        Path dir=Files.createTempDirectory(Paths.get("test-output"),"front-");
        File f=dir.resolve("motion-20261222-000000-"+UUID.randomUUID()+".csv").toFile();
        File swing=dir.resolve("match.csv").toFile();
        try {
            for(int hz:new int[]{50,100,200}) for(double d:new double[]{.30,.72,1.2,-.30,-.72,-1.2}) {
                Direction.Result r=trial(hz,d,0,0,d==.72?15:0,f,"");
                check(r.trace.contains("calibrated:true"),"Missing trace");
            }
            trial(100,.8,-.18,.1,0,f,"");
            Direction.Result pair=trial(100,.6,.11,-.09,0,swing,f.getName());
            check(ReplayMotion.scene(pair.pair).contains("front:["),"Missing calibrated replay");
            if(args.length>0) {
                System.out.println(Direction.read(f).trace);
                System.out.println(ReplayMotion.scene(pair.pair));
            }
            System.out.println("PASS: front hold, delayed sweep, varying draw, short/past/high/low, live guide and replay");
        } finally {
            Files.deleteIfExists(swing.toPath()); Files.deleteIfExists(f.toPath()); Files.delete(dir);
        }
    }
}
