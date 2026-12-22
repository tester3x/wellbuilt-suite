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
        return trial(hz,distance,miss,rise,delay,f,ref,false,null);
    }
    static Direction.Result trial(int hz,double distance,double miss,double rise,double delay,
                              File f,String ref,boolean first,double[] offset) throws Exception {
        return trial(hz,distance,miss,rise,delay,f,ref,first,offset,null,0);
    }
    static Direction.Result trial(int hz,double distance,double miss,double rise,double delay,
                              File f,String ref,boolean first,double[] offset,FrontTarget.Drift snapshot,double lateral) throws Exception {
        int side=distance<0?-1:1;
        distance=Math.abs(distance);
        SweepHold h=first?new SweepHold():offset==null?new SweepHold(true):new SweepHold(offset);
        String mode=first?"first_finish":"front_v1";
        h.drift=snapshot;
        if(snapshot!=null) mode+="\n"+snapshot.metadata().trim();
        if(offset!=null) {
            mode+="\nresidual_device_m="+offset[0]+","+offset[1]+","+offset[2];
            h.comparison=ref;
        }
        try(Capture c=new Capture(Files.newBufferedWriter(f.toPath()),0,
            "mode=angle_step_v2\nfinish_mode=hold\ncalibration="+mode+"\nreference="+(offset==null?ref:""))) {
            double sweep=6+delay;
            for(int i=0;i<(sweep+4)*hz;i++) {
                long t=i*1000000000L/hz;
                double s=t/1e9;
                boolean out=s<sweep;
                double u=Math.max(0,Math.min(1,s-(out?2:sweep)));
                if(first && out) u=1;
                double b=2*Math.PI*u, angle=side*distance*1.7;
                double theta=angle*((out?0:-1)+(out?-1:1)*(u-Math.sin(b)/(2*Math.PI)));
                double acceleration=2*Math.PI*Math.sin(b);
                double x=side*acceleration*(out?-distance:distance+miss);
                double z=acceleration*(out?-.21:.21+rise);
                double y=out?0:side*lateral*acceleration;
                float[] linear={(float)(x*Math.cos(theta)+y*Math.sin(theta)),(float)(-x*Math.sin(theta)+y*Math.cos(theta)),(float)z};
                float[] a={linear[0],linear[1],linear[2]+9.81f};
                float[] w={0,0,(float)((out?-1:1)*angle*(1-Math.cos(b)))};
                c.record(h,"accel",t,t,3,a,null);
                c.record(h,"gyro",t,t,3,w,null);
                c.record(h,"linear",t,t,3,linear,null);
                h.sample(0,t,a);h.sample(1,t,w);
                h.guide.accel(a,h.phase==SweepHold.Phase.READY);
                h.guide.gyro(t,w,h.phase);h.gyro(t,w);
                h.linear(t,linear);h.guide.linear(t,h);h.updateFront(t);
                if(!first && s>1.6 && s<2) check(h.phase==SweepHold.Phase.DRAW,"Waiting at front");
                if(s>5 && s<sweep) check(h.phase==SweepHold.Phase.READY,"Wait for swing");
                if(!first && s>sweep+.5 && s<sweep+.8) check(h.preview.contains("calibrated:true") &&
                    h.preview.contains("points:[["),"Live preview "+h.preview);
                if(h.phase==SweepHold.Phase.DONE) break;
            }
            check(h.phase==SweepHold.Phase.DONE && (first || (h.front<h.drawStart && h.drawEnd<h.cue)),"Order");
            c.finish("angle_step",h.cue,h);
        }
        Direction.Result result=Direction.read(f);
        check(result.target!=null,result.title);
        near(result.target.draw,distance);
        if(offset!=null || first) return result;
        near(result.target.along,miss);
        near(result.target.cross,0);
        near(result.target.vertical,rise);
        check(result.hand==side,"Wrong side");
        return result;
    }
    public static void main(String[] args) throws Exception {
        StringWriter memory=new StringWriter(),disk=new StringWriter();
        Capture pending=new Capture(memory,0,"test");
        SweepHold next=new SweepHold(new double[3]);
        pending.record(next,"gyro",100,100,3,new float[3],null);
        pending.attach(memory,disk);
        next.drawStart=200;
        pending.record(next,"gyro",220,220,3,new float[3],null);
        pending.finish("test");
        check(disk.toString().contains("gyro,100,") && disk.toString().contains("gyro,220,"),"Baseline transfer");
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
            for(int side:new int[]{1,-1}) {
                Direction.Result baseline=trial(100,.75*side,0,0,0,f,"",true,null);
                check(baseline.target.first && baseline.hand==side,"Initial target");
                Direction.Result shortStop=trial(100,.52*side,-.10,.05,0,swing,"",false,baseline.target.residual);
                near(shortStop.target.along,-.1);
                Direction.Result repeated=trial(100,1.15*side,0,0,0,swing,"",false,shortStop.target.residual);
                near(repeated.target.along,-.1);
                near(repeated.target.vertical,.05);
                near(repeated.target.required,1.25);
                Direction.Result corrected=trial(100,.68*side,.1,-.05,0,swing,f.getName(),false,repeated.target.residual);
                near(corrected.target.along,0);
                near(corrected.target.vertical,0);
                near(corrected.target.cross,0);
                check(corrected.pair!=null,"First finish comparison");
                FrontTarget.PracticeFit fit=new FrontTarget.PracticeFit();
                fit.accept(baseline.target);
                for(double draw:new double[]{.5,1.1,.73}) {
                    Direction.Result sample=trial(100,draw*side,-.06,.08,0,swing,"",false,fit.offset,fit.drift,.04);
                    check(sample.target.drift.count==fit.drift.count,"Saved calibration progress");
                    fit.accept(sample.target);
                }
                check(fit.drift.count==3,"Missing calibration");
                near(fit.drift.bias[0],-.06);
                near(fit.drift.bias[1],.08);
                near(fit.drift.bias[2],.04);
                Direction.Result center=trial(100,.92*side,-.06,.08,0,swing,"",false,fit.offset,fit.drift,.04);
                near(center.target.along,0);
                near(center.target.vertical,0);
                near(center.target.cross,0);
                Direction.Result miss=trial(100,.81*side,-.21,.19,0,swing,f.getName(),false,fit.offset,fit.drift,-.04);
                check(miss.pair!=null,"Scored swing");
                near(miss.target.along,-.15);
                near(miss.target.vertical,.11);
                near(miss.target.cross,-.08);
                check(miss.target.drift.metadata().equals(fit.drift.metadata()),"Frozen fit");
                fit.accept(baseline.target);
                check(fit.drift.count==0,"Reset on new set");
                near(Direction.read(swing).target.along,-.15);
                for(double dx:new double[]{0,.32,0}) {
                    fit.accept(trial(100,.79*side,dx,0,0,swing,"",false,fit.offset,fit.drift,0).target);
                }
                near(fit.drift.bias[0],0);
                check(Math.abs(fit.offset[0])>.10,"Outlier erased");
            }
            System.out.println("PASS: dual-axis calibration, depth, outlier, reset, frozen scored miss and replay on both hands");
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
