package com.wellbuilt.motionrecorder;

/** All timestamps are sensor elapsed nanoseconds since the recording started. */
final class SweepHold {
    enum Phase { FRONT, DRAW, SETUP, READY, MOVING, HOLDING, DONE }
    final HandGuide guide=new HandGuide();
    volatile Phase phase = Phase.SETUP;
    long cue, start, endpoint, confirmed;
    long front,drawStart,drawEnd;
    private long lastPaint;
    private final java.util.List<double[]> accel=new java.util.ArrayList<>(),gyro=new java.util.ArrayList<>();
    private FrontTarget target;
    private boolean failed;
    volatile String preview;

    String comparison="";
    double[] residual;
    FrontTarget.Drift drift;
    SweepHold() {}
    SweepHold(double[] offset) {
        residual=offset.clone();
        front=1; // The preceding finish is already held at the file boundary.
        phase=Phase.DRAW;
    }
    SweepHold(boolean calibrate) {
        if(calibrate) phase=Phase.FRONT;
    }
    boolean settingUp() {
        return phase==Phase.FRONT || phase==Phase.DRAW || phase==Phase.SETUP;
    }
    void sample(int index,long time,float[] v) {
        if(front==0 || failed || (index!=0 && index!=1)) return;
        java.util.List<double[]> stream=index==0?accel:gyro;
        stream.add(new double[]{time/1e9,v[0],v[1],v[2]});
        if (drawStart==0 && stream.size()>600) stream.subList(0,200).clear();
    }
    void updateFront(long time) {
        if(front==0 && phase!=Phase.FRONT) {
            preview=guide.preview;
        } else if (phase==Phase.FRONT) {
            preview="{hand:0,front:true,points:[]}";
        } else if (phase==Phase.DRAW || phase==Phase.SETUP) {
            preview="{hand:"+guide.hint+",setup:true,points:[]}";
        } else if(!failed) {
            try {
                if(target==null) {
                    target=new FrontTarget(accel,gyro,drawStart/1e9,drawEnd/1e9,residual,drift);
                    preview="{hand:"+guide.hint+",calibrated:true,points:[]}";
                }
                if (phase==Phase.MOVING && time-lastPaint>=40_000_000L) {
                    lastPaint=time;
                    preview=target.returnToFront(accel,gyro,start/1e9,time/1e9,guide.hint,false).trace;
                }
            } catch(IllegalArgumentException e) {
                failed=true;
                preview="{hand:0,failed:true,points:[]}";
            }
        }
    }
    private long lastGyro=-1, lastLinear=-1, window=-1, quiet=-1;
    private int count;
    private double gyro2, spin, energy, x, y, z;

    void gyro(long t, float[] v) {
        lastGyro=t;
        gyro2=power(v);
        spin=Math.max(spin,gyro2);
    }

    private static double power(float[] v) {
        return v[0]*v[0]+v[1]*v[1]+v[2]*v[2];
    }

    private void resetWindow() {
        window=-1; count=0; energy=x=y=z=spin=0;
    }

    void linear(long t, float[] v) {
        if (phase==Phase.DONE) return;
        if (lastLinear>=0 && (t<=lastLinear || t-lastLinear>80_000_000L)) {
            resetWindow(); quiet=-1;
        }
        lastLinear=t;
        if (window<0) window=t;
        energy+=power(v);
        spin=Math.max(spin,gyro2);
        x+=v[0]; y+=v[1]; z+=v[2]; count++;
        if (t-window<120_000_000L) return;
        boolean valid=lastGyro>=0 && Math.abs(lastGyro-t)<=100_000_000L
            && Double.isFinite(energy) && Double.isFinite(spin);
        double rms=Math.sqrt(energy/count);
        double mean=Math.sqrt(x*x+y*y+z*z)/count;
        boolean still=valid && rms<0.38 && spin<0.28*0.28;
        if (!still) quiet=-1;
        else if (quiet<0) quiet=window;

        switch (phase) {
            case FRONT:
                if(still && t-quiet>=1_200_000_000L) {
                    front=t;
                    phase=Phase.DRAW;
                    quiet=-1;
                }
                break;
            case DRAW:
                if(valid && (rms>.5 || mean>.32 || spin>.45*.45)) {
                    drawStart=window;
                    phase=Phase.SETUP;
                    quiet=-1;
                }
                break;
            case SETUP:
                if (still && t-quiet>=1_500_000_000L) {
                    if(front>0) drawEnd=quiet;
                    phase=Phase.READY;
                    cue=t;
                    quiet=-1;
                }
                break;
            case READY:
                // Rotation alone is not a sweep. Ignore queued samples before the cue.
                if (valid && window>=cue && (rms>0.50 || mean>0.32)) {
                    start=window;
                    phase=Phase.MOVING;
                    quiet=-1;
                }
                break;
            case MOVING:
            case HOLDING:
                if (!still) phase=Phase.MOVING;
                else if (t-quiet>=900_000_000L) {
                    endpoint=quiet;
                    confirmed=t;
                    phase=Phase.DONE;
                } else phase=Phase.HOLDING;
                break;
            default: break;
        }
        resetWindow();
    }
}
