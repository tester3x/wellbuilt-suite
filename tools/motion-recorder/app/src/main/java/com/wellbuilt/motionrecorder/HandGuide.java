package com.wellbuilt.motionrecorder;

import java.util.*;

/** Estimate the side of a conventional sweep from rotation about gravity.
 * Positive is a right-to-left arc. A backswing has the opposite sign. */
final class HandGuide {
    static int classify(double degrees,double travel) {
        if (!Double.isFinite(degrees) || Math.abs(degrees)<18 || Math.abs(degrees)<travel*.52) return 0;
        return degrees>0?1:-1;
    }
    static String name(int hand) { return hand>0?"Right":hand<0?"Left":"Unknown"; }

    // Reconstruct yaw in reverse from the held gravity vector. Works without
    // magnetic north and for old hold-mode files with no setup recording.
    static int detect(List<double[]> gyro,double[] up,double from,double end,List<double[]> trail) {
        double[][] axes={up.clone()};
        double sum=0,travel=0;
        for(int i=gyro.size()-1;i>0;i--) {
            double[] a=gyro.get(i-1), b=gyro.get(i);
            if (b[0]>end+.45) continue;
            if (b[0]<from) break;
            double dt=b[0]-a[0];
            if (dt<=0 || dt>.08) return 0;
            double[] w={a[1],a[2],a[3]},v={b[1],b[2],b[3]};
            double before=SweepPair.dot(axes[0],v);
            FinishFrame.back(axes,w,v,dt);
            if (b[0]<=end) {
                double angle=Math.toDegrees(.5*dt*(before+SweepPair.dot(axes[0],w)));
                sum+=angle;travel+=Math.abs(angle);
                trail.add(new double[]{a[0],sum});
            }
        }
        Collections.reverse(trail);
        for(double[] p:trail) p[1]=sum-p[1];
        return classify(sum,travel);
    }

    private final double[][] axes={{0,0,0}};
    private long previous=-1,linearTime=-1,pointTime=-1;
    private double[] prev;
    private double rawVertical;
    private double setup,setupTravel,turn,travel,rise,velocity;
    private boolean gravity,armed;
    private final ArrayDeque<double[]> recent=new ArrayDeque<>();
    private final List<double[]> points=new ArrayList<>();
    volatile int hint;
    volatile String preview;

    void accel(float[] a,boolean stationary) {
        double[] up=axes[0];
        double len=Math.sqrt(a[0]*a[0]+a[1]*a[1]+a[2]*a[2]);
        rawVertical=a[0]*up[0]+a[1]*up[1]+a[2]*up[2]-9.81;
        if (!(len>8 && len<12)) return;
        double gain=!gravity?1:stationary?.08:.006;
        for(int j=0;j<3;j++) up[j]+=(a[j]/len-up[j])*gain;
        len=SweepPair.norm(up);
        if (len<.1) return;
        for(int j=0;j<3;j++) up[j]/=len;
        gravity=true;
    }

    void gyro(long t,float[] a, SweepHold.Phase phase) {
        double[] w={a[0],a[1],a[2]};
        double dt=(t-previous)*1e-9;
        if (gravity && previous>=0 && dt>0 && dt<=.08) {
            double before=SweepPair.dot(axes[0],prev);
            FinishFrame.back(axes,prev,w,-dt);
            double d=Math.toDegrees((before+SweepPair.dot(axes[0],w))*dt*.5);
            if (phase==SweepHold.Phase.SETUP || phase==SweepHold.Phase.DRAW) {
                if (Math.abs(d)>dt*6) { setup+=d;setupTravel+=Math.abs(d); }
                hint=classify(-setup,setupTravel);
            } else if (phase==SweepHold.Phase.READY || phase==SweepHold.Phase.MOVING) {
                turn+=d; travel+=Math.abs(d);
            }
        }
        prev=w;previous=t;
    }

    void linear(long t,SweepHold hold) {
        if (!gravity || hold.phase==SweepHold.Phase.FRONT || hold.phase==SweepHold.Phase.DRAW) return;
        if (hold.phase==SweepHold.Phase.SETUP) {
            preview="{hand:"+hint+",setup:true,points:[]}";
            return;
        }
        double vertical=rawVertical;
        if (!armed) {
            recent.add(new double[]{t,turn,travel,vertical});
            while (t-recent.getFirst()[0]>250_000_000) recent.removeFirst();
            if (hold.start==0) {
                preview="{hand:"+hint+",points:[]}";
                return;
            }
            double[] base=recent.getFirst();
            turn-=base[1]; travel-=base[2];
            for(double[] row:recent) integrate((long)row[0],row[3]);
            armed=true;
        } else if (hold.phase==SweepHold.Phase.MOVING) integrate(t,vertical);
        else { linearTime=t;return; }
        if (pointTime>=0 && t-pointTime<30_000_000) return;
        pointTime=t;
        int hand=classify(turn,travel);
        if (hand!=0) hint=hand;
        if (points.size()>=128) for(int i=126;i>0;i-=2) points.remove(i);
        points.add(new double[]{turn,rise});
        preview=trace(hint,points,false);
    }

    private void integrate(long t,double a) {
        double dt=(t-linearTime)*1e-9;
        if (linearTime>=0 && dt>0 && dt<.08) {
            rise+=dt*(velocity+.5*a*dt);
            velocity+=dt*a;
        }
        linearTime=t;
    }
    static String trace(int hand,List<double[]> points,boolean saved) {
        StringBuilder s=new StringBuilder("{hand:").append(hand).append(",saved:").append(saved).append(",points:[[0,0]");
        for(double[] p:points) if (Double.isFinite(p[0]) && Double.isFinite(p[1]))
            s.append(",[").append(Math.round(p[0]*10)/10.0).append(',').append(Math.round(p[1]*1000)/1000.0).append(']');
        return s.append("]}").toString();
    }
    String setupSummary() {
        return "# setup_yaw_deg="+setup+"\n# setup_hand="+name(classify(-setup,setupTravel))+"\n";
    }
}
