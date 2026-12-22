package com.wellbuilt.motionrecorder;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;

/** Compare the direction of peak velocity in a common gravity-aligned frame. */
final class SweepPair {
    static final String MARK = "# mode=angle_pair_v1";
    static final String STEP = "# mode=angle_step_v2";
    // Wait for a short burst, then leave time to finish and return to rest.
    static final class Onset {
        private double first=-1, energy, x,y,z;
        private int count;
        boolean add(double t,double ax,double ay,double az) {
            if (first<0) first=t;
            count++;
            energy+=ax*ax+ay*ay+az*az;
            x+=ax; y+=ay; z+=az;
            if (t-first<0.24) return false;
            boolean moved=energy/count>0.32*0.32 || Math.sqrt(x*x+y*y+z*z)/count>0.15;
            first=-1; count=0; energy=x=y=z=0;
            return moved;
        }
    }
    static final int PRACTICE = 4, CHANGE = 8, SWING = 14, END = 18;

    static final class Stroke {
        final double[][] path;
        final double[] velocity;
        final double speed, intensity, elevation;
        final boolean approximate;
        int hand;
        SwingPower.Ramp ramp;
        FrontTarget.Result target;
        String trace;
        Stroke(double[][] path, double[] v, double peak, boolean approximate) {
            this.approximate=approximate;
            this.path = path;
            velocity = v;
            speed = norm(v);
            intensity = peak;
            elevation = Math.toDegrees(Math.atan2(v[2], Math.hypot(v[0],v[1])));
        }
    }
    final Stroke practice, swing;
    final double difference, separation;
    final double[] right;
    final boolean relative;
    final double finishAngle, pathAngle;
    private static double heading(double[] v,double min) {
        return Math.hypot(v[0],v[1])<min ? Double.NaN : Math.atan2(v[1],v[0]);
    }
    private static double wrap(double d) {
        return Math.toDegrees(Math.atan2(Math.sin(d),Math.cos(d)));
    }
    boolean uncertain() {
        return !Double.isFinite(finishAngle) || !Double.isFinite(pathAngle)
            || Math.abs(wrap(Math.toRadians(finishAngle-pathAngle)))>10;
    }
    SweepPair(Stroke p, Stroke s, double[] right) {
        this(p,s,right,false,true);
    }
    SweepPair(Stroke p, Stroke s, double[] right,boolean relative,boolean aligned) {
        this.relative=relative;
        double delta=heading(s.velocity,0.05)-heading(p.velocity,0.05);
        finishAngle=relative && aligned ? wrap(delta) : Double.NaN;
        pathAngle=relative ? wrap(delta-heading(s.path[s.path.length-1],0.05)
            +heading(p.path[p.path.length-1],0.05)) : Double.NaN;
        practice = p;
        swing = s;
        this.right = right;
        difference = s.elevation-p.elevation;
        double cosine = dot(p.velocity,s.velocity)/(p.speed*s.speed);
        separation = Math.toDegrees(Math.acos(Math.max(-1, Math.min(1, cosine))));
    }

    static double dot(double[] a, double[] b) {
        return a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
    }
    static double norm(double[] v) { return Math.sqrt(dot(v,v)); }

    // Android rotation vector XYZ and scalar W. Interpolate the short arc at each
    // linear sample, including across a quaternion sign flip.
    static double[] rotate(double[] a, double[] b, double t, double x, double y, double z) {
        double u = (t-a[0])/(b[0]-a[0]);
        double sign = a[1]*b[1]+a[2]*b[2]+a[3]*b[3]+a[4]*b[4] < 0 ? -1 : 1;
        double[] q = new double[4];
        double sum = 0;
        for (int k=0;k<4;k++) {
            q[k]=(1-u)*a[k+1]+sign*u*b[k+1];
            sum+=q[k]*q[k];
        }
        if (!(sum>0.5 && sum<1.5)) throw new IllegalArgumentException("Invalid rotation");
        for (int k=0;k<4;k++) q[k]/=Math.sqrt(sum);
        double i=q[0], j=q[1], k=q[2], w=q[3];
        double tx=2*(j*z-k*y), ty=2*(k*x-i*z), tz=2*(i*y-j*x);
        return new double[]{x+w*tx+j*tz-k*ty, y+w*ty+k*tx-i*tz, z+w*tz+i*ty-j*tx};
    }

    // Screen normal gives a horizontal reference independent of wrist roll.
    // When the screen faces straight up/down, use a projected device edge instead.
    private static double[] horizontal(double[] a,double[] b,double t) {
        double[] normal=rotate(a,b,t,0,0,1);
        double[] x={-normal[1],normal[0],0};
        if (norm(x)<0.3) x=rotate(a,b,t,1,0,0);
        double h=Math.hypot(x[0],x[1]);
        return new double[]{x[0]/h,x[1]/h,0};
    }

    static List<double[]> align(List<double[]> linear,List<double[]> rotation) {
        if (rotation.size()<2) throw new IllegalArgumentException("Missing orientation");
        int r=1;
        while (r<rotation.size()-1 && rotation.get(r)[0]<3.5) r++;
        double[] right=horizontal(rotation.get(r-1),rotation.get(r),rotation.get(r)[0]);
        List<double[]> aligned=new ArrayList<>();
        r=1;
        for (double[] row:linear) {
            double t=row[0];
            if (t<rotation.get(0)[0] || t>rotation.get(rotation.size()-1)[0]) continue;
            while (r<rotation.size()-1 && rotation.get(r)[0]<t) r++;
            double[] a=rotation.get(r-1), b=rotation.get(r);
            if (b[0]<=a[0] || b[0]-a[0]>0.08) throw new IllegalArgumentException("Sensor gap");
            double[] v=rotate(a,b,t,row[1],row[2],row[3]);
            aligned.add(new double[]{t,dot(v,right),v[2],right[0]*v[1]-right[1]*v[0]});
        }
        return aligned;
    }

    // Each stroke starts and finishes at rest. Never integrate through a grip change.
    private static Stroke measure(Samples data, double[] right, String name) {
        return measure(data.linear,data.rotations,data.cue,data.end,right,name);
    }

    static Stroke measure(List<double[]> linear, List<double[]> rotation, double cue, double end,
                          double[] right, String name) {
        List<double[]> velocities = new ArrayList<>();
        List<Double> times = new ArrayList<>();
        double[] previous = null;
        double last=0, peak=0, noise=0;
        int r=0, still=0;
        for (double[] row:linear) {
            double t=row[0];
            if (t<cue-0.5-(rotation==null?1e-9:0) || t>end) continue;
            double[] acc;
            if (rotation==null) {
                acc=new double[]{row[1],row[2],row[3]};
            } else {
                while (r+1<rotation.size() && rotation.get(r+1)[0]<t) r++;
                if (r+1>=rotation.size()) throw new IllegalArgumentException("Missing orientation");
                double[] a=rotation.get(r), b=rotation.get(r+1);
                if (a[0]>t || b[0]-a[0]>0.08 || b[0]<=a[0] ||
                    (previous!=null && (t<=last || t-last>0.08)))
                    throw new IllegalArgumentException("Sensor gap");
                acc=rotate(a,b,t,row[1],row[2],row[3]);
                if (previous==null && right!=null) {
                    System.arraycopy(horizontal(a,b,t),0,right,0,3);
                }
            }
            if (t<cue) { noise+=dot(acc,acc); still++; }
            else peak=Math.max(peak,norm(acc));
            double[] v=new double[3];
            if (previous!=null) {
                double[] old=velocities.get(velocities.size()-1);
                for (int k=0;k<3;k++) v[k]=old[k]+(acc[k]+previous[k])*0.5*(t-last);
            }
            velocities.add(v); times.add(t);
            previous=acc; last=t;
        }
        if (still<3 || times.get(0)>cue-0.4 || last<end-0.1)
            throw new IllegalArgumentException(name+" incomplete");
        double rms=Math.sqrt(noise/still);
        boolean approximate=rms>0.65;
        if (approximate && peak<4*rms) throw new IllegalArgumentException("Settle before "+name);
        // Legacy fixed-clock trials can include setup movement immediately before the cue.
        // For a distinct later burst, start integration at the cue, ignoring prior handling.
        if (approximate) {
            int first=still-1;
            double[] initial=velocities.get(first).clone();
            times=times.subList(first,times.size());
            velocities=velocities.subList(first,velocities.size());
            for (double[] v:velocities) for (int k=0;k<3;k++) v[k]-=initial[k];
        }
        int n=times.size();
        double[][] path=new double[n][3];
        double[] residual=velocities.get(n-1).clone();
        double[] best=new double[3];
        int peakIndex=0;
        double t0=times.get(0);
        for (int j=1;j<n;j++) {
            double[] v=velocities.get(j), before=velocities.get(j-1);
            double t=times.get(j);
            for (int k=0;k<3;k++) {
                v[k]-=residual[k]*(t-t0)/(last-t0);
                path[j][k]=path[j-1][k]+0.5*(v[k]+before[k])*(t-times.get(j-1));
            }
            if (t>=cue && norm(v)>norm(best)) { best=v; peakIndex=j; }
        }
        if (norm(best)<Math.max(0.045,0.28*rms) || peak<0.15)
            throw new IllegalArgumentException("No clear "+name);
        Stroke stroke=new Stroke(path,best,peak,approximate);
        double[] ts=new double[peakIndex+1], speeds=new double[peakIndex+1];
        for (int i=0;i<=peakIndex;i++) {
            ts[i]=times.get(i);
            speeds[i]=norm(velocities.get(i));
        }
        stroke.ramp=new SwingPower.Ramp(ts,speeds);
        return stroke;
    }

    private static final class Samples {
        List<double[]> linear=new ArrayList<>(), rotations=new ArrayList<>();
        String reference="",left="",right="";
        double cue, end;
        double front,drawStart,drawEnd,motionStart;
        boolean calibrated,firstFinish;
        FrontTarget.Drift drift;
        double[] residual;
        List<double[]> gyro=new ArrayList<>(), accel=new ArrayList<>();
        double[][] frame;
        int hand;
        List<double[]> trail=new ArrayList<>();
        Stroke relativeStroke(double yaw,String name) {
            List<double[]> rows=FinishFrame.reconstruct(linear,gyro,frame,yaw,cue-0.5-1e-9,end);
            Stroke stroke=measure(rows,null,cue,end,null,name);
            stroke.hand=hand;
            if(firstFinish) {
                stroke.target=FrontTarget.establish(accel,gyro,frame,motionStart,end,hand);
                stroke.trace=stroke.target.trace;
                return stroke;
            }
            if(calibrated) {
                FrontTarget target=new FrontTarget(accel,gyro,drawStart,drawEnd,residual,drift);
                stroke.target=target.returnToFront(accel,gyro,motionStart,end,hand,true);
                stroke.trace=stroke.target.trace;
                return stroke;
            }
            List<double[]> points=new ArrayList<>();
            int index=0, offset=rows.size()-stroke.path.length;
            for(int i=0;i<trail.size();i++) {
                double[] p=trail.get(i);
                while(index+1<stroke.path.length && rows.get(index+offset+1)[0]<=p[0]) index++;
                if(i%Math.max(1,trail.size()/80)==0 || i==trail.size()-1)
                    points.add(new double[]{p[1],stroke.path[index][2]});
            }
            stroke.trace=HandGuide.trace(hand,points,true);
            return stroke;
        }
    }
    private static Samples load(File file, boolean legacy) throws IOException {
        Samples data=new Samples();
        String last="";
        boolean finished=false, hold=false;
        double start=0,confirmed=0;
        try (BufferedReader in=new BufferedReader(new InputStreamReader(
                new FileInputStream(file),StandardCharsets.UTF_8))) {
            String line;
            while ((line=in.readLine())!=null) {
                last=line;
                if (line.equals(legacy?"# stop_reason=angle_pair":"# stop_reason=angle_step")) finished=true;
                if (line.startsWith("# reference=")) data.reference=line.substring("# reference=".length());
                if (line.startsWith("# practice_left=")) data.left=line.substring("# practice_left=".length());
                if (line.startsWith("# practice_right=")) data.right=line.substring("# practice_right=".length());
                if (line.startsWith("# cue_ns=")) data.cue=Long.parseLong(line.substring("# cue_ns=".length()))/1e9;
                if (line.equals("# finish_mode=hold")) hold=true;
                if(line.equals("# calibration=first_finish")) data.firstFinish=true;
                if(line.startsWith("# drift_v1=")) data.drift=FrontTarget.Drift.parse(line.substring("# drift_v1=".length()));
                if(line.startsWith("# residual_device_m=")) {
                    String[] xyz=line.substring("# residual_device_m=".length()).split(",");
                    if(xyz.length!=3) throw new IllegalArgumentException("Invalid finish offset");
                    data.residual=new double[3];
                    for(int n=0;n<3;n++) {
                        data.residual[n]=Double.parseDouble(xyz[n]);
                        if(!Double.isFinite(data.residual[n])) throw new IllegalArgumentException("Invalid finish offset");
                    }
                }
                if (line.equals("# calibration=front_v1")) data.calibrated=true;
                if (line.startsWith("# front_ns=")) data.front=Long.parseLong(line.substring("# front_ns=".length()))/1e9;
                if (line.startsWith("# draw_start_ns=")) data.drawStart=Long.parseLong(line.substring("# draw_start_ns=".length()))/1e9;
                if (line.startsWith("# draw_end_ns=")) data.drawEnd=Long.parseLong(line.substring("# draw_end_ns=".length()))/1e9;
                if (line.startsWith("# motion_start_ns=")) start=Long.parseLong(line.substring("# motion_start_ns=".length()))/1e9;
                if (line.startsWith("# endpoint_ns=")) data.end=Long.parseLong(line.substring("# endpoint_ns=".length()))/1e9;
                if (line.startsWith("# hold_confirmed_ns=")) confirmed=Long.parseLong(line.substring("# hold_confirmed_ns=".length()))/1e9;
                boolean rot=line.startsWith("rotation,");
                if (hold && rot) continue;
                boolean gyro=hold && line.startsWith("gyro,");
                boolean accel=hold && line.startsWith("accel,");
                if (!rot && !gyro && !accel && !line.startsWith("linear,")) continue;
                String[] f=line.split(",",-1);
                if (f.length!=14) throw new IllegalArgumentException("Invalid sample");
                double[] row=new double[rot?5:4];
                row[0]=Long.parseLong(f[2])/1e9;
                for (int i=1;i<row.length;i++) {
                    row[i]=Double.parseDouble(f[4+i]);
                    if (!Double.isFinite(row[i])) throw new IllegalArgumentException("Invalid sample");
                }
                (rot?data.rotations:gyro?data.gyro:accel?data.accel:data.linear).add(row);
            }
        } catch (NumberFormatException e) { throw new IllegalArgumentException("Missing sensor data"); }
        if (!finished || !last.equals("# complete=true"))
            throw new IllegalArgumentException(legacy?"Pair interrupted":"Step interrupted");
        if (hold && !legacy) {
            if (!(data.cue>0 && start>=data.cue && data.end>start && confirmed-data.end>=0.89))
                throw new IllegalArgumentException("Missing finish hold");
            data.motionStart=start;
            if (data.calibrated && !(data.front>0 && data.drawStart>=data.front && data.drawEnd>data.drawStart
                    && data.cue-data.drawEnd>=1.4)) throw new IllegalArgumentException("Missing front calibration");
            data.frame=FinishFrame.axes(data.accel,data.end,confirmed);
            data.cue=Math.max(data.cue,start-0.15);
            data.hand=HandGuide.detect(data.gyro,data.frame[2],data.cue,data.end,data.trail);
            return data;
        }
        if (!legacy && !(data.cue>=2.5 && data.cue<=30)) throw new IllegalArgumentException("No start cue");
        if (!legacy) {
            Onset detector=new Onset();
            for (double[] row:data.linear) {
                if (row[0]>=data.cue && detector.add(row[0],row[1],row[2],row[3])) {
                    data.cue=Math.max(data.cue,row[0]-0.5);
                    data.end=data.cue+3.5;
                    return data;
                }
            }
            throw new IllegalArgumentException("No clear sweep");
        }
        return data;
    }
    static Direction.Result step(File file) throws IOException {
        Samples current=load(file,false);
        double[] right=new double[3];
        if (current.reference.isEmpty()) {
            Stroke p=current.frame==null ? measure(current,right,"practice") : current.relativeStroke(0,"practice");
            return new Direction.Result(p);
        }
        if (current.frame!=null) {
            if (current.hand==0) return new Direction.Result("Hand unclear · retry",current.relativeStroke(0,"swing"));
            String match=current.hand>0?current.right:current.left;
            if (!match.isEmpty()) current.reference=match;
        }
        if (!current.reference.matches("motion-[0-9]{8}-[0-9]{6}-[a-f0-9-]{36}[.]csv"))
            throw new IllegalArgumentException("Invalid reference");
        File ref=new File(file.getParentFile(),current.reference);
        if (!ref.isFile()) throw new IllegalArgumentException("Practice missing");
        Samples base=load(ref,false);
        if (!base.reference.isEmpty()) throw new IllegalArgumentException("Invalid practice");
        if (current.frame!=null || base.frame!=null) {
            if (base.frame==null || current.frame==null)
                throw new IllegalArgumentException("Record a new practice");
            if (current.hand!=base.hand)
                return new Direction.Result(HandGuide.name(current.hand)+" · practice first",current.relativeStroke(0,"swing"));
            double yaw=FinishFrame.yaw(base.frame,current.frame);
            boolean aligned=Double.isFinite(yaw);
            Stroke p=base.relativeStroke(0,"practice");
            Stroke s=current.relativeStroke(aligned?yaw:0,"swing");
            return new Direction.Result(new SweepPair(p,s,new double[]{1,0,0},true,aligned));
        }
        Stroke p=measure(base,right,"practice");
        Stroke s=measure(current,null,"swing");
        return new Direction.Result(new SweepPair(p,s,right));
    }
    static SweepPair read(File file) throws IOException {
        Samples data=load(file,true);
        double[] right=new double[3];
        Stroke p=measure(data.linear,data.rotations,PRACTICE,PRACTICE+3.5,right,"practice");
        Stroke s=measure(data.linear,data.rotations,SWING,SWING+3.5,null,"swing");
        return new SweepPair(p,s,right);
    }
}
