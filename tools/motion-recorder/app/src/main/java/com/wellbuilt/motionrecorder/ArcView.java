package com.wellbuilt.motionrecorder;

import android.content.Context;
import android.graphics.*;
import android.view.*;

/** Two reconstructed phone paths with one shared origin and scale. */
final class ArcView extends View {
    private final Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG);
    private final float dp=getResources().getDisplayMetrics().density;
    private SweepPair pair;
    private double yaw=0.35, pitch=0.30, scale;
    private float px,py;
    private static final int MINT=0xff5de5cf, GOLD=0xffffbd60;
    ArcView(Context c) {
        super(c);
        setBackgroundColor(0xff0b2936);
        setVisibility(GONE);
        paint.setStrokeCap(Paint.Cap.ROUND);
        setContentDescription("Estimated 3D paths. Drag to rotate. Tap to reset.");
    }
    void show(SweepPair value) {
        pair=value;
        setVisibility(value==null?GONE:VISIBLE);
        if (value==null) return;
        yaw=0.35; pitch=0.30;
        double extent=0.001;
        for (SweepPair.Stroke stroke:new SweepPair.Stroke[]{value.practice,value.swing})
            for (double[] p:stroke.path) extent=Math.max(extent,SweepPair.norm(p));
        scale=1/extent;
        invalidate();
    }
    private void project(double x,double y,double z) {
        double side=x*Math.cos(yaw)-y*Math.sin(yaw);
        double depth=x*Math.sin(yaw)+y*Math.cos(yaw);
        double height=z*Math.cos(pitch)+depth*Math.sin(pitch);
        double size=Math.min(getWidth(),getHeight()-60*dp)*0.44;
        px=(float)(getWidth()/2.0+side*size);
        py=(float)(getHeight()/2.0-height*size);
    }
    private void grid(Canvas c,double x,double y,double u,double v) {
        project(x,y,0);
        float a=px,b=py;
        project(u,v,0);
        c.drawLine(a,b,px,py,paint);
    }
    private void drawPath(Canvas c,SweepPair.Stroke stroke,int color) {
        double[] r=pair.right;
        float a=getWidth()/2f,b=getHeight()/2f;
        paint.setStrokeWidth(2.5f*dp); paint.setColor(color);
        for (double[] p:stroke.path) {
            project(SweepPair.dot(r,p)*scale,(r[0]*p[1]-r[1]*p[0])*scale,p[2]*scale);
            c.drawLine(a,b,px,py,paint);
            a=px; b=py;
        }
        c.drawCircle(a,b,4*dp,paint);
    }
    @Override protected void onDraw(Canvas c) {
        if (pair==null) return;
        paint.setStrokeWidth(dp); paint.setColor(0xff315363);
        for (int i=-4;i<=4;i++) {
            grid(c,-1,i/4.0,1,i/4.0); grid(c,i/4.0,-1,i/4.0,1);
        }
        drawPath(c,pair.practice,MINT); drawPath(c,pair.swing,GOLD);
        paint.setColor(Color.WHITE); c.drawCircle(getWidth()/2f,getHeight()/2f,3*dp,paint);
        paint.setTextSize(14*dp); paint.setTextAlign(Paint.Align.CENTER);
        paint.setColor(MINT); c.drawText("● Practice",getWidth()*0.26f,21*dp,paint);
        paint.setColor(GOLD); c.drawText("● Swing",getWidth()*0.74f,21*dp,paint);
        paint.setColor(0xffc1d7dd); paint.setTextSize(12*dp);
        c.drawText("Estimated paths · drag to rotate",getWidth()/2f,getHeight()-10*dp,paint);
    }
    private float x,y,travel;
    @Override public boolean onTouchEvent(MotionEvent e) {
        switch (e.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                getParent().requestDisallowInterceptTouchEvent(true);
                x=e.getX(); y=e.getY(); travel=0; break;
            case MotionEvent.ACTION_MOVE:
                travel+=Math.abs(e.getX()-x)+Math.abs(e.getY()-y);
                yaw+=(e.getX()-x)*Math.PI/getWidth();
                pitch=Math.max(-Math.PI/2,Math.min(Math.PI/2,pitch+(e.getY()-y)*Math.PI/getHeight()));
                x=e.getX(); y=e.getY(); invalidate(); break;
            case MotionEvent.ACTION_UP:
                if (travel<5*dp) performClick();
                break;
            default: break;
        }
        return true;
    }
    @Override public boolean performClick() {
        super.performClick(); yaw=0.35; pitch=0.30; invalidate(); return true;
    }
}
