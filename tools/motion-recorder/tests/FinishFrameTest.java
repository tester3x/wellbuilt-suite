package com.wellbuilt.motionrecorder;

import java.io.*;
import java.util.*;

public final class FinishFrameTest {
    static void near(double actual,double expected) {
        if (!(Math.abs(actual-expected)<0.02)) throw new AssertionError(actual+" != "+expected);
    }
    static void test(int hz) {
        List<double[]> linear=new ArrayList<>(), accel=new ArrayList<>(), gyro=new ArrayList<>();
        for (int i=0;i<=3*hz;i++) {
            double t=(double)i/hz;
            gyro.add(new double[]{t,0,0,1});
            linear.add(new double[]{t,Math.cos(2.45-t),Math.sin(2.45-t),0});
            accel.add(new double[]{t,0,0,9.81});
        }
        double[][] pose=FinishFrame.axes(accel,2,2.9);
        double[][] turned={{0,-1,0},{1,0,0},{0,0,1}};
        near(Math.toDegrees(FinishFrame.yaw(pose,turned)),-90);
        for (double[][] frame:new double[][][]{pose,turned}) {
            List<double[]> out=FinishFrame.reconstruct(linear,gyro,frame,FinishFrame.yaw(pose,frame),0,2);
            if (out.size()!=2*hz+1) throw new AssertionError("Missing samples");
            for (double[] a:out) { near(a[1],1); near(a[2],0); near(a[3],0); }
        }
        gyro.subList(hz,hz+hz/4).clear();
        try {
            FinishFrame.reconstruct(linear,gyro,pose,0,0,2);
            throw new AssertionError("Accepted gyro gap");
        } catch (IllegalArgumentException expected) { if (!"Gyro gap".equals(expected.getMessage())) throw expected; }
    }
    public static void main(String[] files) throws Exception {
        for (int hz:new int[]{50,100,200}) test(hz);
        SweepPair.Stroke straight=new SweepPair.Stroke(new double[][]{{1,0,0}},new double[]{1,0,0},1,false);
        SweepPair.Stroke curved=new SweepPair.Stroke(new double[][]{{1,1,0}},new double[]{1,0,0},1,false);
        SweepPair pair=new SweepPair(straight,curved,new double[]{1,0,0},true,true);
        near(pair.finishAngle,0);
        near(pair.pathAngle,-45);
        if (!pair.uncertain()) throw new AssertionError("Missed disagreement");
        System.out.println("PASS: backward gyro integration, heading invariance and gap rejection");
        for (String name:files) {
            Direction.Result r=Direction.read(new File(name));
            System.out.printf(Locale.US,"%s %s speed %.3f",new File(name).getName(),r.title,r.speed);
            if (r.pair!=null) {
                SweepPair p=r.pair;
                System.out.printf(Locale.US," elevation %.3f finish %.3f path %.3f uncertain %b",
                    p.swing.elevation,p.finishAngle,p.pathAngle,p.uncertain());
            }
            System.out.println();
        }
    }
}
