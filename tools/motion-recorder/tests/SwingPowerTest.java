package com.wellbuilt.motionrecorder;

import java.io.File;
import java.util.Locale;

public final class SwingPowerTest {
    static void near(double a,double b) {
        if (!(Math.abs(a-b)<1e-6)) throw new AssertionError(a+" vs "+b);
    }
    static void check(boolean ok) { if (!ok) throw new AssertionError(); }
    static SwingPower.Ramp constant(int hz,double acceleration) {
        double[] t=new double[hz+1],v=new double[hz+1];
        for(int i=0;i<=hz;i++) {
            t[i]=i/(double)hz;
            v[i]=acceleration*t[i];
        }
        return new SwingPower.Ramp(t,v);
    }
    public static void main(String[] files) throws Exception {
        SwingPower.Profile a=new SwingPower.Profile(5,10,180);
        double mass=.05*180*.45359237;
        for (int hz:new int[]{50,100,200}) {
            SwingPower.Ramp ramp=constant(hz,3);
            SwingPower p=ramp.estimate(a);
            double length=.20*70*.0254;
            near(p.joules,4.5*mass);
            near(p.meters,length);
            near(p.seconds,1-Math.sqrt(1-2*length/3));
            near(p.watts*p.seconds,mass*3*length);
            near(ramp.estimate(new SwingPower.Profile(5,10,90)).watts,p.watts*.5);
            check(ramp.estimate(new SwingPower.Profile(6,5,180)).meters>p.meters);
            near(constant(hz,.5).estimate(a).seconds,.9);
            check(ramp.estimate(null)==null);
        }
        check(new SwingPower.Ramp(new double[]{0,.01},new double[]{0,1}).estimate(a)==null);
        check(new SwingPower.Ramp(new double[]{0,.2},new double[]{0,1}).estimate(a)==null);
        for (double lb:new double[]{0,-1,Double.NaN,Double.POSITIVE_INFINITY}) {
            try {new SwingPower.Profile(6,0,lb);throw new AssertionError();}
            catch (IllegalArgumentException expected) {}
        }
        try {new SwingPower.Profile(5,12,150);throw new AssertionError();}
        catch (IllegalArgumentException expected) {}
        System.out.println("PASS: virtual energy, distance interpolation, gain per second, sampling rates and validation");
        for(String file:files) {
            Direction.Result r=Direction.read(new File(file));
            SwingPower p=r.ramp.estimate(a);
            check(p!=null && p.watts>0);
            near(p.joules,.5*mass*r.speed*r.speed);
            System.out.printf(Locale.US,"%s %.3f m/s %.2f W %.2f J %.3f m %.3f s%n",
                new File(file).getName().substring(16,22),r.speed,p.watts,p.joules,p.meters,p.seconds);
        }
    }
}
