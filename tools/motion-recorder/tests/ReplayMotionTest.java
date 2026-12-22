package com.wellbuilt.motionrecorder;

import java.io.File;

public final class ReplayMotionTest {
    public static void main(String[] args) throws Exception {
        double[][] path={{0,0,0},{0.4,0.2,0.1},{1,0,0}};
        SweepPair.Stroke ref=new SweepPair.Stroke(path,new double[]{1,0,0},1,false);
        SweepPair.Stroke swing=new SweepPair.Stroke(path,new double[]{1,0,.3},1,false);
        double[] axis={1,0,0};
        String scene=ReplayMotion.scene(new SweepPair(ref,swing,axis,true,true));
        if (!scene.contains("delta:16.6992") || !scene.contains("track:[[0.00000,0.0000,0.0000]")
            || !scene.endsWith("[1.00000,0.0000,0.0000]]}") || scene.contains("NaN"))
            throw new AssertionError(scene);
        for (SweepPair pair:new SweepPair[]{null,new SweepPair(ref,swing,axis),
                new SweepPair(ref,swing,axis,true,false)}) {
            if (!"null".equals(ReplayMotion.scene(pair))) throw new AssertionError("Unsupported reference");
        }
        System.out.println("PASS: virtual replay mapping, normalized trajectory and missing reference");
        for (String arg:args) {
            Direction.Result result=Direction.read(new File(arg));
            if (result.pair==null) continue;
            String replay=ReplayMotion.scene(result.pair);
            if (replay.equals("null") || replay.contains("NaN") || replay.contains("Infinity"))
                throw new AssertionError("Invalid replay "+arg);
            System.out.println(replay);
        }
    }
}
