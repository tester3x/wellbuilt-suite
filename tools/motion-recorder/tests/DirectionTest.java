package com.wellbuilt.motionrecorder;

import java.io.File;
import java.util.*;

public final class DirectionTest {
    private static List<double[]> trial(int hz, int axis, int sign, boolean setup) {
        List<double[]> samples = new ArrayList<>();
        for (int i=0; i<9*hz; i++) {
            double t = (double)i/hz;
            double[] a = {t, 0, 0, 0};
            if (setup && t >= 5 && t < 5.5) a[axis] = -sign * 0.07;
            if (t >= 5.5 && t < 6) a[axis] = sign * 0.18;
            if (t >= 6.5 && t < 7) a[axis] = -sign * 0.35;
            samples.add(a);
        }
        return samples;
    }

    private static void check(String expected, List<double[]> samples) {
        String actual = Direction.predict(samples);
        if (!expected.equals(actual)) throw new AssertionError(expected+" vs "+actual);
    }

    public static void main(String[] args) throws Exception {
        for (String file : args) {
            System.out.println(new File(file).getName()+" "+Direction.read(new File(file)));
        }
        if (args.length != 0) return;
        for (int hz : new int[]{50,100,200}) {
            for (boolean setup : new boolean[]{false,true}) {
                check("→ RIGHT",trial(hz,1,1,setup));
                check("← LEFT",trial(hz,1,-1,setup));
                check("↑ UP",trial(hz,2,1,setup));
                check("↓ DOWN",trial(hz,2,-1,setup));
            }
        }
        List<double[]> a = trial(100,1,0,false);
        check(Direction.NONE,a);
        check(Direction.SHORT,a.subList(0,420));
        check("No linear sensor data",Collections.emptyList());
        a.get(500)[1]=Double.NaN;
        check(Direction.BAD,a);
        a.subList(490,510).clear();
        check(Direction.BAD,a);
        System.out.println("PASS: 29 direction checks");
    }
}
