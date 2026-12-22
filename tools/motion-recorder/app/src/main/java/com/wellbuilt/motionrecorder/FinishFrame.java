package com.wellbuilt.motionrecorder;

import java.util.*;
import static com.wellbuilt.motionrecorder.SweepPair.*;

/** Local axes anchored to gravity and the held phone. No compass heading. */
final class FinishFrame {
    private static double[] cross(double[] a,double[] b) {
        return new double[]{a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]};
    }
    static double[][] axes(List<double[]> accel,double end,double confirmed) {
        double[] up=new double[3];
        double last=end;
        int count=0;
        for (double[] a:accel) {
            if (a[0]<end || a[0]>confirmed) continue;
            if (a[0]-last>0.08 || a[0]<last) throw new IllegalArgumentException("Finish sensor gap");
            last=a[0];
            for (int i=0;i<3;i++) up[i]+=a[i+1];
            count++;
        }
        double length=norm(up);
        if (count<5 || confirmed-last>0.08 || !(length>8*count && length<12*count))
            throw new IllegalArgumentException("Check finish hold");
        for (int i=0;i<3;i++) up[i]/=length;
        double[] x=cross(new double[]{0,1,0},up);
        if (norm(x)<0.1) x=cross(new double[]{1,0,0},up);
        double scale=norm(x);
        for (int i=0;i<3;i++) x[i]/=scale;
        return new double[][]{x,cross(up,x),up};
    }

    // Least-squares yaw between finish poses, with gravity fixed.
    static double yaw(double[][] ref,double[][] pose) {
        double x=dot(ref[0],pose[0])+dot(ref[1],pose[1]);
        double y=dot(ref[1],pose[0])-dot(ref[0],pose[1]);
        if (Math.hypot(x,y)<0.05) return Double.NaN;
        return Math.atan2(y,x);
    }

    private static double[] rate(List<double[]> gyro,int i,double t) {
        double[] a=gyro.get(i-1), b=gyro.get(i);
        double dt=b[0]-a[0];
        if (dt<=0 || dt>0.08 || t<a[0] || t>b[0]) throw new IllegalArgumentException("Gyro gap");
        double u=(t-a[0])/dt;
        return new double[]{a[1]+u*(b[1]-a[1]),a[2]+u*(b[2]-a[2]),a[3]+u*(b[3]-a[3])};
    }

    // Integrate backwards. Each matrix row rotates by the positive body-rate
    // increment because the matrix multiplies the inverse increment on its right.
    private static void back(double[][] frame,double[] w,double[] next,double dt) {
        double[] d=new double[3];
        for (int i=0;i<3;i++) d[i]=0.5*dt*(w[i]+next[i]);
        double angle=norm(d);
        if (angle<1e-12) return;
        double s=Math.sin(angle)/angle, c=(1-Math.cos(angle))/(angle*angle);
        for (double[] row:frame) {
            double[] a=cross(d,row), b=cross(d,a);
            for (int i=0;i<3;i++) row[i]+=s*a[i]+c*b[i];
        }
    }

    static List<double[]> reconstruct(List<double[]> linear,List<double[]> gyro,
            double[][] axes,double yaw,double from,double end) {
        double c=Math.cos(yaw),s=Math.sin(yaw);
        double[][] frame=new double[3][3];
        for (int i=0;i<3;i++) {
            frame[0][i]=c*axes[0][i]-s*axes[1][i];
            frame[1][i]=s*axes[0][i]+c*axes[1][i];
            frame[2][i]=axes[2][i];
        }
        int j=linear.size()-1, k=gyro.size()-1;
        if (j<1 || k<1) throw new IllegalArgumentException("Missing motion data");
        double anchor=end+0.45;
        while (j>0 && Math.abs(linear.get(j-1)[0]-anchor)<Math.abs(linear.get(j)[0]-anchor)) j--;
        if (Math.abs(linear.get(j)[0]-anchor)>0.08) throw new IllegalArgumentException("Missing hold");
        List<double[]> out=new ArrayList<>();
        double last=0;
        double[] next=null;
        for (;j>=0;j--) {
            double[] v=linear.get(j);
            double t=v[0];
            if (t<from) break;
            while (k>1 && gyro.get(k-1)[0]>t) k--;
            double[] w=rate(gyro,k,t);
            if (next!=null) {
                if (last<=t || last-t>0.08) throw new IllegalArgumentException("Sensor gap");
                back(frame,w,next,last-t);
            }
            next=w; last=t;
            if (t>end) continue;
            double[] a={v[1],v[2],v[3]};
            out.add(new double[]{t,dot(frame[0],a),dot(frame[1],a),dot(frame[2],a)});
        }
        Collections.reverse(out);
        return out;
    }
}
