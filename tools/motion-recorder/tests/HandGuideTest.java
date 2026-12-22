package com.wellbuilt.motionrecorder;

import java.nio.file.*;
import java.util.*;

public final class HandGuideTest {
    static void check(boolean ok,String message) {
        if (!ok) throw new AssertionError(message);
    }
    static void synthetic(int sign,int hz) {
        SweepHold h=new SweepHold();
        HandGuide live=h.guide;
        List<double[]> gyro=new ArrayList<>();
        float[] upright={0,9.81f,0};
        for(int i=0;i<4*hz;i++) {
            long t=i*1000000000L/hz;
            double s=t/1e9;
            float[] w={0,s<1?-sign:s>=2 && s<3?sign:0,0};
            gyro.add(new double[]{s,0,w[1],0});
            if(i==hz) {
                check(live.hint==sign,"Backswing");
                h.phase=SweepHold.Phase.READY;
            }
            if(i==2*hz) { h.phase=SweepHold.Phase.MOVING; h.start=t; }
            live.accel(upright,true);
            live.gyro(t,w,h.phase);live.linear(t,h);
        }
        check(live.hint==sign && live.preview.contains("hand:"+sign),"Live hand");
        int saved=HandGuide.detect(gyro,new double[]{0,1,0},2,3,new ArrayList<>());
        check(saved==sign,"Confirmed hand");
    }
    public static void main(String[] args) throws Exception {
        for(int hz:new int[]{50,100,200}) for(int side:new int[]{1,-1}) synthetic(side,hz);
        check(HandGuide.classify(9,12)==0 && HandGuide.classify(-30,90)==0,"Ambiguity");
        System.out.println("PASS: setup, live and saved hand both ways, weak and reversing arcs");
        for(String file:args) {
            List<String> lines=Files.readAllLines(Paths.get(file));
            SweepHold hold=new SweepHold();
            long cue=0;
            for(String line:lines) if(line.startsWith("# cue_ns=")) cue=Long.parseLong(line.substring(9));
            for(String line:lines) {
                if(!(line.startsWith("gyro,")||line.startsWith("accel,")||line.startsWith("linear,"))) continue;
                String[] f=line.split(",");
                long t=Long.parseLong(f[2]);
                if(t>=cue && hold.phase==SweepHold.Phase.SETUP) {hold.phase=SweepHold.Phase.READY;hold.cue=cue;}
                float[] v={Float.parseFloat(f[5]),Float.parseFloat(f[6]),Float.parseFloat(f[7])};
                if(f[0].equals("gyro")) {hold.guide.gyro(t,v,hold.phase);hold.gyro(t,v);}
                if(f[0].equals("accel")) hold.guide.accel(v,hold.phase==SweepHold.Phase.READY);
                if(f[0].equals("linear")) {
                    hold.linear(t,v);hold.guide.linear(t,hold);
                }
            }
            Direction.Result result=Direction.read(Paths.get(file).toFile());
            System.out.println(result.title+" live "+hold.guide.preview);
            System.out.println(result.trace!=null?result.trace:ReplayMotion.scene(result.pair));
        }
    }
}
