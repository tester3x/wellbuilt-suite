package com.wellbuilt.motionrecorder;

import java.util.Locale;

/** Game estimate for an accelerating virtual mass. No collision model. */
final class SwingPower {
    static final class Profile {
        final int inches;
        final double pounds;
        Profile(int feet,int extra,double lb) {
            if (feet<1 || feet>9 || extra<0 || extra>11)
                throw new IllegalArgumentException("Enter feet from 1 to 9 and inches from 0 to 11.");
            if (!Double.isFinite(lb) || lb<=0 || lb>2000)
                throw new IllegalArgumentException("Enter a weight above 0 and up to 2000 lb.");
            inches=feet*12+extra;
            pounds=lb;
        }
        String label() {
            return String.format(Locale.US,"%d′ %d″  ·  %s lb",inches/12,inches%12,
                java.math.BigDecimal.valueOf(pounds).stripTrailingZeros().toPlainString());
        }
    }

    // Only samples up to peak speed are needed. Keep the result independent
    // of the profile so saved swings can be evaluated without editing CSVs.
    static final class Ramp {
        private final double[] times,speeds;
        Ramp(double[] times,double[] speeds) {
            if (times.length!=speeds.length) throw new IllegalArgumentException("Mismatched samples");
            this.times=times;
            this.speeds=speeds;
        }

        SwingPower estimate(Profile profile) {
            int peak=speeds.length-1;
            if (profile==null || peak<1 || !(speeds[peak]>0) || !Double.isFinite(speeds[peak])) return null;
            double mass=.05*profile.pounds*.45359237;
            double limit=.20*profile.inches*.0254;
            double floor=.10*speeds[peak], seconds=0, distance=0;
            double start=speeds[peak];
            for (int i=peak;i>0;i--) {
                double dt=times[i]-times[i-1],v=speeds[i],u=speeds[i-1];
                if (!(dt>0 && dt<=.101 && u>=0 && Double.isFinite(u))) return null;
                // Integrate backwards to the first of the speed or distance cutoffs.
                double f=u<floor?(v-floor)/(v-u):1;
                if (distance+dt*f*(v+(u-v)*f*.5)>limit) {
                    double remaining=(limit-distance)/dt;
                    f=2*remaining/(v+Math.sqrt(Math.max(0,v*v+2*(u-v)*remaining)));
                }
                start=v+(u-v)*f;
                distance+=dt*f*(v+start)*.5;
                seconds+=dt*f;
                if (f<1 || u<=floor || distance>=limit-1e-10) break;
            }
            if (!(seconds>=.05) || start>=speeds[peak]) return null;
            double joules=.5*mass*speeds[peak]*speeds[peak];
            return new SwingPower(joules,(joules-.5*mass*start*start)/seconds,distance,seconds);
        }
    }

    final double joules, watts, meters, seconds;
    private SwingPower(double energy,double power,double length,double duration) {
        joules=energy;watts=power;meters=length;seconds=duration;
    }
}
