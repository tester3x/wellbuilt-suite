package com.wellbuilt.motionrecorder;

import android.annotation.SuppressLint;
import android.content.Context;
import android.webkit.*;
import java.io.*;
import java.nio.charset.StandardCharsets;

/** Self-contained WebGL renderer. No JavaScript bridge, disk access or network. */
final class ArenaView extends WebView {
    private String scene="null";
    private boolean loaded;
    private String trace;

    @SuppressLint("SetJavaScriptEnabled")
    ArenaView(Context context) {
        super(context);
        setBackgroundColor(0xff06151e);
        setHorizontalScrollBarEnabled(false);
        setVerticalScrollBarEnabled(false);
        setLongClickable(false);
        WebSettings settings=getSettings();
        settings.setBlockNetworkLoads(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setJavaScriptEnabled(true);
        setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest request) {
                return true;
            }
            @Override public void onPageFinished(WebView view,String url) {
                loaded=true;
                if (trace!=null) preview(trace); else replay();
            }
        });
        try (BufferedReader reader=new BufferedReader(new InputStreamReader(
                context.getAssets().open("arena.html"),StandardCharsets.UTF_8))) {
            StringBuilder html=new StringBuilder();
            String line;
            while ((line=reader.readLine())!=null) html.append(line).append('\n');
            loadDataWithBaseURL("https://arena.invalid/",html.toString(),"text/html","UTF-8",null);
        } catch (IOException e) { setVisibility(GONE); }
    }

    boolean show(SweepPair pair) {
        trace=null;
        scene=ReplayMotion.scene(pair);
        replay();
        return !"null".equals(scene);
    }
    void preview(String value) {
        trace=value;
        if (loaded) evaluateJavascript("window.guide && window.guide("+value+")",null);
    }
    void replay() {
        if (loaded) evaluateJavascript("window.play && window.play("+scene+")",null);
    }
}
