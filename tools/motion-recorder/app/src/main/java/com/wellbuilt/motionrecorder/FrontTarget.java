package com.wellbuilt.motionrecorder;

import java.util.*;

/** Both legs share the frame of the stationary phone at the back of the draw.
 * The front hold is the origin. Only velocity, never position, is reset at rest. */
final class FrontTarget {
    private final double[] back;
    private final double[][] axes;
    private final double anchor;
    private final double reach;
    private static final double GAP=.08;
    private final List<double[]> forward=new ArrayList<>();
    private int i,k=1;
    private double[] prev;
    private double last;
    static final class Result {
        final double along,vertical,cross,draw;
        final String trace;
        // Residual in device coordinates at the last stationary finish.
        double[] residual=new double[3];
        boolean first,linked;
        double required, elevation;
        Result(double along,double vertical,double cross,double draw,String trace) {
            this.along=along;this.vertical=vertical;this.cross=cross;this.draw=draw;this.trace=trace;
        }
        String summary() {
            if(first) return String.format(Locale.US,"Target set at first finish\nHorizontal sweep %.0f cm",draw*100);
            if(linked) return String.format(Locale.US,"Draw %.0f cm · To target %.0f cm at %+.0f°\n%.0f cm %s · %.0f cm %s · %.0f cm off axis",
                draw*100,required*100,elevation,Math.abs(along)*100,along<0?"short":"past",
                Math.abs(vertical)*100,vertical<0?"low":"high",Math.abs(cross)*100);
            return String.format(Locale.US,"Draw %.0f cm   ·   Return estimate\n%.0f cm %s   ·   %.0f cm %s   ·   %.0f cm off axis",
                draw*100,Math.abs(along)*100,along<0?"short":"past",
                Math.abs(vertical)*100,vertical<0?"low":"high",Math.abs(cross)*100);
        }
    }

    static Result establish(List<double[]> a,List<double[]> g,double[][] frame,double start,double end,int hand) {
        List<double[]> path=integrate(FinishFrame.reconstruct(a,g,frame,0,start-.15,end),true);
        double[] finish=path.get(path.size()-1);
        double distance=Math.hypot(finish[0],finish[1]);
        if(distance<.05) throw new IllegalArgumentException("Sweep unclear · retry");
        StringBuilder trace=new StringBuilder("{first:true,calibrated:true,saved:true,hand:"+hand+",points:[");
        int step=Math.max(1,path.size()/90);
        for(int j=0;j<path.size();j++) {
            if(j%step!=0 && j!=path.size()-1) continue;
            double[] p=path.get(j);
            double x=(p[0]*finish[0]+p[1]*finish[1])/distance-distance;
            if(j>0) trace.append(',');
            trace.append('[').append(Math.round(x*1000)*.001).append(',')
                 .append(Math.round((p[2]-finish[2])*1000)*.001).append(']');
        }
        Result r=new Result(0,0,0,distance,trace.append("]}").toString());
        r.first=true;
        return r;
    }

    final double draw;
    private final boolean linked;
    FrontTarget(List<double[]> a,List<double[]> g,double drawStart,double drawEnd) {
        this(a,g,drawStart,drawEnd,null);
    }
    FrontTarget(List<double[]> a,List<double[]> g,double drawStart,double drawEnd,double[] residual) {
        axes=FinishFrame.axes(a,drawEnd+.12,drawEnd+.78);
        anchor=drawEnd+.45;
        List<double[]> rows=FinishFrame.reconstruct(a,g,axes,0,drawStart-.16,drawEnd);
        List<double[]> path=integrate(rows,true);
        back=path.get(path.size()-1);
        linked=residual!=null;
        draw=Math.hypot(back[0],back[1]);
        if(residual!=null) {
            // Express the prior miss in the new back-hold frame. Rest can
            // outlast the rolling baseline, so only rotate over the draw.
            double[][] start={axes[0].clone(),axes[1].clone(),axes[2].clone()};
            for(int n=g.size()-1;n>0;n--) {
                double[] b=g.get(n),v=g.get(n-1);
                if(b[0]>anchor) continue;
                if(b[0]<drawStart-.16) break;
                FinishFrame.back(start,new double[]{v[1],v[2],v[3]},new double[]{b[1],b[2],b[3]},b[0]-v[0]);
            }
            for(int n=0;n<3;n++) back[n]+=SweepPair.dot(start[n],residual);
        }
        reach=Math.hypot(back[0],back[1]);
        if (!Double.isFinite(reach) || draw<.05 || reach<.05) throw new IllegalArgumentException("Draw unclear · retry");
    }

    // Trapezoidal integration. A completed leg starts and ends at rest.
    // During motion only the starting rest is known, so the live line is provisional.
    private static List<double[]> integrate(List<double[]> rows,boolean held) {
        if (rows.size()<3) throw new IllegalArgumentException("Motion too short");
        double[] first=rows.get(0),v=new double[3],bias=new double[3];
        double duration=rows.get(rows.size()-1)[0]-first[0];
        if (!(duration>0)) throw new IllegalArgumentException("Timing gap");
        if (held) {
            for(int j=1;j<rows.size();j++) {
                double[] a=rows.get(j-1), b=rows.get(j);
                double dt=b[0]-a[0];
                if (dt<=0 || dt>GAP) throw new IllegalArgumentException("Motion gap");
                for(int d=0;d<3;d++) bias[d]+=.5*dt*(a[d+1]+b[d+1])/duration;
            }
        } else bias[2]=9.81;
        List<double[]> path=new ArrayList<>();
        double[] p=new double[3];
        path.add(p.clone());
        for(int j=1;j<rows.size();j++) {
            double[] a=rows.get(j-1),b=rows.get(j);
            double dt=b[0]-a[0];
            for(int d=0;d<3;d++) {
                double dv=(.5*(a[d+1]+b[d+1])-bias[d])*dt;
                p[d]+=dt*(v[d]+.5*dv);
                v[d]+=dv;
            }
            path.add(p.clone());
        }
        return path;
    }

    Result returnToFront(List<double[]> a,List<double[]> g,double start,double end,int hand,boolean held) {
        if(g.size()<2) throw new IllegalArgumentException("Gyro unavailable");
        for(;i<a.size();i++) {
            double[] row=a.get(i);
            double t=row[0];
            if(t<anchor) continue;
            if(t>end || t>g.get(g.size()-1)[0]) break;
            while(k<g.size()-1 && g.get(k)[0]<t) k++;
            double[] rate=FinishFrame.rate(g,k,t);
            if (prev!=null) {
                if (t<=last || t-last>GAP) throw new IllegalArgumentException("Motion gap");
                FinishFrame.back(axes,prev,rate,last-t);
            }
            prev=rate;last=t;
            if(t<start-.15) continue;
            double[] v={row[1],row[2],row[3]};
            forward.add(new double[]{t,SweepPair.dot(axes[0],v),SweepPair.dot(axes[1],v),SweepPair.dot(axes[2],v)});
        }
        if (held && (last<end-GAP || forward.isEmpty() || forward.get(0)[0]>start))
            throw new IllegalArgumentException("Return incomplete");
        List<double[]> path=integrate(forward,held);
        double along=0,y=0,cross=0;
        StringBuilder trace=new StringBuilder("{calibrated:true,hand:").append(hand)
            .append(",saved:").append(held).append(",points:[");
        int step=Math.max(1,path.size()/90);
        for(int j=0;j<path.size();j++) {
            if(j%step!=0 && j!=path.size()-1) continue;
            double[] p=path.get(j);
            double x=back[0]+p[0],z=back[1]+p[1];
            along=-(x*back[0]+z*back[1])/reach;
            cross=(x*back[1]-z*back[0])/reach;
            y=back[2]+p[2];
            if(j!=0) trace.append(',');
            trace.append('[').append(Math.round(along*1000)*.001).append(',')
                .append(Math.round(y*1000)*.001).append(']');
        }
        Result r=new Result(along,y,cross,draw,trace.append("]}").toString());
        r.linked=linked;
        r.required=reach;
        r.elevation=Math.toDegrees(Math.atan2(-back[2],reach));
        double[] finish=path.get(path.size()-1);
        for(int n=0;n<3;n++) for(int d=0;d<3;d++)
            r.residual[n]+=axes[d][n]*(back[d]+finish[d]);
        return r;
    }
}
