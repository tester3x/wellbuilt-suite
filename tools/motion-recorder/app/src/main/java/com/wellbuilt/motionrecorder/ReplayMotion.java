package com.wellbuilt.motionrecorder;

import java.util.Locale;

/** Bounded numeric scene input. The game maps angular error to a virtual cheek. */
final class ReplayMotion {
    private static final int STEPS=40;

    static String scene(SweepPair pair) {
        if (pair==null || !pair.relative || !Double.isFinite(pair.difference)
                || (pair.swing.target==null && !Double.isFinite(pair.finishAngle))) return "null";
        StringBuilder out=new StringBuilder(String.format(Locale.US,
            "{hand:%d,finish:%.4f,delta:%.4f,elevation:%.4f,path:%s,uncertain:%b,track:[",
            pair.swing.hand,Double.isFinite(pair.finishAngle)?pair.finishAngle:0,pair.difference,pair.swing.elevation,
            Double.isFinite(pair.pathAngle)?Double.toString(pair.pathAngle):"null",pair.uncertain()));
        if (pair.swing.target!=null) {
            FrontTarget.Result hit=pair.swing.target;
            out.insert(1,String.format(Locale.US,"front:[%.5f,%.5f,%.5f],",hit.along,hit.vertical,hit.cross));
        }
        double[][] points=pair.swing.path;
        if (points.length<2) return "null";
        double[] distance=new double[points.length];
        for (int i=1;i<points.length;i++) {
            double[] a=points[i-1],b=points[i];
            distance[i]=distance[i-1]+Math.hypot(Math.hypot(b[0]-a[0],b[1]-a[1]),b[2]-a[2]);
        }
        double total=distance[points.length-1];
        if (!(total>0.02 && Double.isFinite(total))) return "null";
        // Trim low-speed settling. Preserve the relative time between samples.
        int lo=0, hi=points.length-1;
        while (lo+1<hi && distance[lo+1]<total*.05) lo++;
        while (hi>lo+1 && distance[hi-1]>total*.95) hi--;
        double span=distance[hi]-distance[lo];
        double[] a=points[lo], b=points[hi];
        double x=b[0]-a[0],y=b[1]-a[1],horizontal=Math.hypot(x,y);
        for (int i=0;i<=STEPS;i++) {
            double pos=lo+(hi-lo)*i/(double)STEPS;
            int k=Math.min(hi-1,(int)pos);
            double t=pos-k;
            double u=(distance[k]+t*(distance[k+1]-distance[k])-distance[lo])/span;
            double[] offset=new double[3];
            for (int j=0;j<3;j++)
                offset[j]=points[k][j]*(1-t)+points[k+1][j]*t-a[j]*(1-u)-b[j]*u;
            double bend=horizontal<.05?0:(offset[1]*x-offset[0]*y)/horizontal;
            if (i!=0) out.append(',');
            out.append(String.format(Locale.US,"[%.5f,%.4f,%.4f]",u,scaled(bend/span),scaled(offset[2]/span)));
        }
        return out.append("]}").toString();
    }

    private static double scaled(double x) { return Math.min(.75,Math.max(-.75,3*x)); }
}
