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
        String actual = Direction.predict(samples).title;
        if (!expected.equals(actual)) throw new AssertionError(expected+" vs "+actual);
    }

    public static void main(String[] args) throws Exception {
        for (String file : args) {
            Direction.Result r = Direction.read(new File(file));
            System.out.println(new File(file).getName()+" "+r.title+"|"+r.speed+"|"+r.intensity);
        }
        if (args.length != 0) return;
        for (int hz : new int[]{50,100,200}) {
            for (int axis : new int[]{1,2}) for (int sign : new int[]{-1,1}) {
                List<double[]> sweep = trial(hz,axis,0,false);
                // Half a second at 2 m/s² followed by equal braking, constant offset,
                // a 3-D peak of 5 m/s², then unrelated motion well after the sweep.
                for (double[] a : sweep) {
                    double t = a[0];
                    a[axis] = sign*(0.02 + (t>=5 && t<5.5 ? 2 : t>=5.5 && t<6 ? -2 : 0));
                    if (t==5.25 || (t>5.24 && t<5.27)) a[3] = Math.sqrt(25-2.02*2.02);
                    if (t>8) a[3] = 20;
                }
                Direction.Result r = Direction.predict(sweep);
                if (!(Math.abs(r.speed-1) <= 1.01/hz && Math.abs(r.intensity-5)<1e-6))
                    throw new AssertionError(r.title+" "+r.speed+" "+r.intensity);
                Direction.Result cut = Direction.predict(sweep.subList(0,6*hz));
                if (!Double.isNaN(cut.speed) || !Double.isNaN(cut.intensity) || !cut.title.equals(r.title))
                    throw new AssertionError("Truncated measurement");
            }
            for (boolean setup : new boolean[]{false,true}) {
                check("→ RIGHT",trial(hz,1,1,setup));
                check("← LEFT",trial(hz,1,-1,setup));
                check("↑ UP",trial(hz,2,1,setup));
                check("↓ DOWN",trial(hz,2,-1,setup));
            }
        }
        List<double[]> a = trial(100,1,0,false);
        check(Direction.NONE,a);
        if (!Double.isNaN(Direction.predict(a).speed) || !Double.isNaN(Direction.predict(a).intensity))
            throw new AssertionError("Stationary metrics");
        check(Direction.SHORT,a.subList(0,420));
        check("No linear sensor data",Collections.emptyList());
        a.get(500)[1]=Double.NaN;
        check(Direction.BAD,a);
        a.subList(490,510).clear();
        check(Direction.BAD,a);
        System.out.println("PASS: 29 direction and 25 measurement checks");
    }
}
