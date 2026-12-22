package com.wellbuilt.motionrecorder;

import android.app.*;
import android.content.*;
import android.hardware.*;
import android.media.AudioManager;
import android.media.ToneGenerator;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.widget.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.*;

public final class MainActivity extends Activity implements SensorEventListener {
    private static final int EXPORT = 1;
    private static final int[] TYPES = {Sensor.TYPE_ACCELEROMETER, Sensor.TYPE_GYROSCOPE,
        Sensor.TYPE_LINEAR_ACCELERATION, Sensor.TYPE_ROTATION_VECTOR,
        Sensor.TYPE_ACCELEROMETER_UNCALIBRATED, Sensor.TYPE_GYROSCOPE_UNCALIBRATED};
    private static final String[] NAMES = {"accel", "gyro", "linear", "rotation", "accel_uncal", "gyro_uncal"};
    private static final String[] UNITS = {"m/s²", "rad/s", "m/s²", "unitless", "m/s²", "rad/s"};
    private SensorManager manager;
    private final Sensor[] sensors = new Sensor[TYPES.length];
    private HandlerThread thread;
    private Handler worker;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private volatile Capture capture; // Only worker accesses contents. UI checks presence.
    private String orientationReading = "Orientation: awaiting rotation-vector event (or unavailable).\n";
    private File activeFile, exportFile;
    private volatile boolean busy, resumed;
    private volatile int graphIndex;
    private volatile String message = "Ready. Start a capture to see live motion.", summary = "";
    private String capabilities;
    private TextView state, readings;
    private Button start, stop, exports, test, replay, compare, swing;
    private TextView angles;
    private ArcView arcs;
    private ArenaView arena;
    private Button play;
    private volatile boolean paired;
    private volatile boolean practiceMode;
    private String setMetadata;
    private StringWriter pendingHeader;
    private int setHand;
    private final FrontTarget.PracticeFit fit=new FrontTarget.PracticeFit();
    private String lastPreview;
    private ToneGenerator tones;
    private volatile SweepHold hold;
    private volatile String reference="";
    private TextView result;
    private volatile Direction.Result direction = new Direction.Result("Ready");
    private Direction.Result displayed;
    private TextView speed, intensity, power;
    private Button profileButton;
    private SwingPower.Profile profile;
    private volatile long guidedStart;
    private final Runnable guidedStop = () -> stopCapture("direction_test");
    private EditText label;
    private Spinner rate;
    private TraceView trace;
    private final Runnable limit = () -> stopCapture("60_second_limit");
    private final Runnable tick = new Runnable() {
        @Override public void run() {
            state.setText(message); readings.setText(summary);
            long since = guidedStart;
            Direction.Result reading = direction;
            String display = reading.title;
            if (reading != displayed) {
                displayed = reading;
                boolean hasReplay=arena.show(reading.pair);
                if (reading.trace!=null) arena.preview(reading.trace);
                play.setVisibility(hasReplay ? View.VISIBLE : View.GONE);
                arcs.show(reading.pair!=null && reading.pair.relative && !Double.isFinite(reading.pair.finishAngle) ? null : reading.pair);
                angles.setVisibility(reading.pair == null ? View.GONE : View.VISIBLE);
                if (reading.pair != null) {
                    SweepPair p = reading.pair;
                    if (p.relative) {
                        angles.setText(String.format(Locale.US,
                            "Practice %+.1f°   ·   Swing %+.1f°\nHorizontal · Finish %s   ·   Path %s",
                            p.practice.elevation,p.swing.elevation,gap(p.finishAngle),gap(p.pathAngle))
                            + (p.uncertain() ? "\nHorizontal direction uncertain" : ""));
                    } else angles.setText(String.format(Locale.US,
                        "Practice %+.1f°   ·   Swing %+.1f°\n3D difference %.1f°   ·   + up / − down",
                        p.practice.elevation, p.swing.elevation, p.separation)
                        + (p.swing.approximate || p.practice.approximate ? "\nApproximate · movement before cue" : ""));
                }
                if (reading.target!=null) {
                    angles.setVisibility(View.VISIBLE);
                    angles.setText(reading.target.summary()+(reading.pair==null?"":String.format(Locale.US,
                        "\nPractice %+.1f°   ·   Swing %+.1f°",reading.pair.practice.elevation,reading.pair.swing.elevation)));
                }
                showPower(reading);
                speed.setText(metric("Est. peak speed", reading.speed, "m/s"));
                intensity.setText(metric("Intensity", reading.intensity, "m/s²"));
            }
            if (since != 0) {
                long elapsed = (SystemClock.elapsedRealtimeNanos()-since)/1000000;
                long remaining = Direction.LEAD_MS - elapsed;
                display = remaining > 0 ? "Hold still · " + ((remaining+999)/1000)
                    : elapsed < Direction.LEAD_MS+2000 ? "MOVE" : "Hold still";
                if (paired) {
                    updateGuide();
                    switch (hold.phase) {
                        case FRONT: display="Hold at target"; break;
                        case DRAW:
                            display=!practiceMode?"Compare · Draw back":
                                hold.drift==null || hold.drift.count<3?"Draw back again":"Calibrated · Draw back";
                            break;
                        case SETUP: display="Hold at the back"; break;
                        case READY: display=hold.front==0?"Swing to set target":"Swing to target"; break;
                        case MOVING: display="Hold at the finish"; break;
                        case HOLDING: display="Keep still"; break;
                        case DONE: display="Saving…"; break;
                    }
                }
            }
            if (!display.contentEquals(result.getText())) result.setText(display);
            profileButton.setEnabled(!busy);
            test.setEnabled(!busy); replay.setEnabled(!busy);
            boolean active = paired && capture != null;
            compare.setEnabled(!busy || active);
            compare.setText(active ? "End set" : "1   Practice");
            stop.setText(active ? "Cancel attempt" : "Stop and save");
            swing.setEnabled(active && practiceMode && hold.phase==SweepHold.Phase.DRAW && hold.drift!=null && hold.drift.count==3);
            start.setEnabled(!busy); stop.setEnabled(capture != null); exports.setEnabled(!busy);
            rate.setEnabled(!busy); label.setEnabled(!busy);
            if (!busy) getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            trace.invalidate();
            ui.postDelayed(this, practiceMode && since!=0 ? 33 : 100);
        }
    };

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        manager = (SensorManager)getSystemService(SENSOR_SERVICE);
        StringBuilder caps = new StringBuilder();
        for (int i=0; i<TYPES.length; i++) {
            sensors[i] = manager.getDefaultSensor(TYPES[i]);
            Sensor s = sensors[i];
            caps.append(NAMES[i]).append(" [").append(UNITS[i]).append("]: ");
            if (s == null) caps.append("unavailable\n");
            else caps.append(s.getName()).append(" / ").append(s.getVendor())
                .append("; version=").append(s.getVersion()).append("; range=").append(s.getMaximumRange())
                .append("; resolution=").append(s.getResolution()).append("; minDelay_us=")
                .append(s.getMinDelay()).append("\n");
        }
        capabilities = caps.toString();
        thread = new HandlerThread("motion-capture"); thread.start(); worker = new Handler(thread.getLooper());
        ScrollView scroll = new ScrollView(this);
        LinearLayout body = new LinearLayout(this); body.setOrientation(LinearLayout.VERTICAL); body.setPadding(24,24,24,24);
        scroll.addView(body); setContentView(scroll);
        scroll.setOnApplyWindowInsetsListener((v,insets) -> {
            v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                         insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets;
        });
        float density=getResources().getDisplayMetrics().density;
        TextView banner=text(body,"WB   /   SLAP     +     TRAINING",15);
        banner.setTextColor(0xff77ffdf);
        banner.setLetterSpacing(.12f);
        banner.setBackgroundColor(0xff071923);
        banner.setGravity(Gravity.CENTER);
        banner.setPadding(0,(int)(10*density),0,(int)(10*density));
        result = text(body,direction.title,30);
        result.setGravity(Gravity.CENTER);
        result.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        result.setBackgroundColor(0xff103646);
        result.setTextColor(0xffffffff);
        result.setPadding(12,28,12,28);
        result.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        arena=new ArenaView(this);
        int height=(int)Math.min(320*density,getResources().getDisplayMetrics().heightPixels*.37);
        body.addView(arena,new LinearLayout.LayoutParams(-1,height));
        play=button(body,"↻   Replay swing   ·   Third person",v -> {
            if (!busy) { scroll.scrollTo(0,0); arena.replay(); }
        });
        play.setBackgroundTintList(android.content.res.ColorStateList.valueOf(0xff12665e));
        play.setTextColor(0xffffffff);
        play.setVisibility(View.GONE);
        angles = text(body,"",16);
        angles.setGravity(Gravity.CENTER);
        angles.setTextColor(0xffffffff);
        angles.setBackgroundColor(0xff103646);
        angles.setVisibility(View.GONE);
        LinearLayout metrics = new LinearLayout(this);
        metrics.setBackgroundColor(0xff164859);
        body.addView(metrics);
        speed = metricView(metrics);
        intensity = metricView(metrics);
        power=text(body,"",17);
        power.setGravity(Gravity.CENTER);
        power.setPadding(6,16,6,16);
        power.setBackgroundColor(0xff0b2936);
        power.setTextColor(0xffffc35e);
        LinearLayout tools=new LinearLayout(this);
        body.addView(tools);
        profileButton=button(tools,"Set height & weight",v -> editProfile());
        profileButton.setLayoutParams(new LinearLayout.LayoutParams(0,-2,1.25f));
        profileButton.setTextSize(14);
        profileButton.setAllCaps(false);
        replay=button(tools,"Saved swings",v -> {scroll.scrollTo(0,0);chooseCapture(true);});
        replay.setLayoutParams(new LinearLayout.LayoutParams(0,-2,1f));
        replay.setTextSize(14);
        replay.setAllCaps(false);
        SharedPreferences prefs=getPreferences(MODE_PRIVATE);
        int inches=prefs.getInt("heightInches",0);
        if (inches>0) {
            try { profile=new SwingPower.Profile(inches/12,inches%12,
                Double.parseDouble(prefs.getString("weightLb",""))); }
            catch (IllegalArgumentException ignored) { profile=null; }
        }
        showPower(direction);
        arcs = new ArcView(this);
        compare = button(body,"1   Practice", v -> { scroll.scrollTo(0,0);
            if (paired && capture!=null) worker.post(() -> stopCapture("user_stop"));
            else begin(true,true); });
        swing = button(body,"2   Compare swing", v -> {
            scroll.scrollTo(0,0);
            worker.post(() -> {
                if(capture!=null && paired && practiceMode && hold.phase==SweepHold.Phase.DRAW && hold.drift!=null && hold.drift.count==3) {
                    practiceMode=false;
                    hold.comparison=reference;
                }
            });
        });
        body.addView(arcs,new LinearLayout.LayoutParams(-1,(int)(240*density)));
        text(body,"Practice · Draw back and hold for the tone. Sweep gently, then hold at the finish until the double beep. That first finish sets the target.",15);
        text(body,"Make 3 more returns to that spot to calibrate height and horizontal drift. Keep the same hand and stance. Continue practicing or tap Compare swing before the final draw to lock calibration. End set resets it.",15);
        test = button(body,"Test direction", v -> { scroll.scrollTo(0,0); begin(true); });
        text(body,"For a single direction test, wait for MOVE, make one gentle sweep, then hold still. The test saves automatically.",16);
        text(body,"Keep a firm grip in clear space. Air gestures only. Speed assumes a still start and finish. Intensity is peak linear acceleration, not impact force.",15);
        label = new EditText(this); label.setHint("Trial label: right sweep, slow, folded…"); label.setSingleLine(true); body.addView(label);
        rate = spinner(body, new String[]{"100 Hz requested", "50 Hz requested", "200 Hz requested"});
        start = button(body,"Start recording", v -> begin(false));
        stop = button(body,"Stop and save", v -> worker.post(() -> stopCapture("user_stop")));
        exports = button(body,"Export a saved CSV…", v -> chooseCapture(false));
        state = text(body,message,16);
        Spinner graph = spinner(body,new String[]{"Acceleration · m/s²", "Gyroscope · rad/s", "Linear acceleration · m/s²", "Rotation vector · unitless", "Uncalibrated acceleration · m/s²", "Uncalibrated gyro · rad/s"});
        graph.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            public void onItemSelected(AdapterView<?> p, View v, int pos, long id) {
                worker.post(() -> { graphIndex = pos; trace.reset(UNITS[pos]); });
            }
            public void onNothingSelected(AdapterView<?> p) {}
        });
        trace = new TraceView(this); body.addView(trace,new LinearLayout.LayoutParams(-1,280));
        readings = text(body,"",14);
        text(body,"Peaks are vector magnitudes in each sensor's units. Rotation-vector magnitude is not an angle. Rate is measured from sensor timestamps; graph refresh is 10 Hz. Manual recording stops after 60 seconds. Leaving this screen ends any attempt.",14);
        text(body,"Sensor capabilities\n" + capabilities,14);
        text(body,"Axes use the device's natural orientation: +X right, +Y top, +Z out of screen. Screen rotation does not remap readings. Keep fold state fixed per trial. Missing/failed streams have no rows, never fabricated zeros.",14);
        if (saved != null) {
            String pending = saved.getString("export");
            if (pending != null && new File(pending).getName().equals(pending)) exportFile = new File(captureDir(),pending);
        }
    }

    private void showPower(Direction.Result reading) {
        profileButton.setText(profile==null?"Set height & weight":"Edit  ·  "+profile.label());
        if (profile==null) {
            power.setText("Add a profile to see virtual power");
            return;
        }
        SwingPower value=reading.ramp==null?null:reading.ramp.estimate(profile);
        if (value==null) {
            power.setText(reading.ramp==null?"Virtual power  —  ·  Energy  —":"Power unavailable · short acceleration");
            return;
        }
        power.setText(String.format(Locale.US,
            "Virtual power  %.1f W    ·    Peak energy  %.1f J\n%.0f cm in %.0f ms before peak speed",
            value.watts,value.joules,100*value.meters,1000*value.seconds));
    }

    private EditText entry(LinearLayout parent,String name,String initial,boolean decimal) {
        EditText field=new EditText(this);
        field.setHint(name);
        field.setContentDescription(name);
        field.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        field.setSingleLine(true);
        field.setInputType(android.text.InputType.TYPE_CLASS_NUMBER |
            (decimal?android.text.InputType.TYPE_NUMBER_FLAG_DECIMAL:0));
        field.setText(initial);
        field.setSelectAllOnFocus(true);
        parent.addView(field,new LinearLayout.LayoutParams(0,-2,1));
        return field;
    }

    private void setProfile(SwingPower.Profile value) {
        SharedPreferences.Editor edit=getPreferences(MODE_PRIVATE).edit();
        if (value==null) edit.remove("heightInches").remove("weightLb");
        else edit.putInt("heightInches",value.inches).putString("weightLb",Double.toString(value.pounds));
        edit.apply();
        profile=value;
        showPower(direction);
    }

    private void editProfile() {
        if (busy) return;
        LinearLayout form=new LinearLayout(this);
        form.setOrientation(LinearLayout.VERTICAL);
        int pad=(int)(20*getResources().getDisplayMetrics().density);
        form.setPadding(pad,0,pad,0);
        LinearLayout units=new LinearLayout(this);
        form.addView(units);
        for (String unit:new String[]{"Feet","Inches","Weight (lb)"}) {
            TextView heading=text(units,unit,15);
            heading.setLayoutParams(new LinearLayout.LayoutParams(0,-2,1));
        }
        LinearLayout fields=new LinearLayout(this);
        form.addView(fields);
        EditText feet=entry(fields,"Feet",profile==null?"":String.valueOf(profile.inches/12),false);
        EditText inches=entry(fields,"Inches",profile==null?"":String.valueOf(profile.inches%12),false);
        EditText pounds=entry(fields,"Pounds",profile==null?"":
            java.math.BigDecimal.valueOf(profile.pounds).stripTrailingZeros().toPlainString(),true);
        TextView error=text(form,"",14);
        error.setTextColor(0xffab2e22);
        error.setVisibility(View.GONE);
        text(form,"Saved on this phone only. Past swings use your current profile.",15);
        text(form,"Game estimate using 5% of weight as moving mass and up to 20% of height as travel before peak speed. Real impact force and muscle power are unknown.",14);
        ScrollView scroll=new ScrollView(this);
        scroll.addView(form);
        AlertDialog.Builder builder=new AlertDialog.Builder(this).setTitle("Player profile")
            .setView(scroll).setNegativeButton("Cancel",null).setPositiveButton("Save",null);
        if (profile!=null) builder.setNeutralButton("Clear",(d,i)->setProfile(null));
        AlertDialog dialog=builder.create();
        dialog.show();
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            try {
                String extra=inches.getText().toString().trim();
                SwingPower.Profile value=new SwingPower.Profile(
                    Integer.parseInt(feet.getText().toString().trim()),extra.isEmpty()?0:Integer.parseInt(extra),
                    Double.parseDouble(pounds.getText().toString().trim().replace(',','.')));
                setProfile(value);
                dialog.dismiss();
            } catch (IllegalArgumentException e) {
                error.setText(e instanceof NumberFormatException?"Enter feet and weight. Inches can be blank.":e.getMessage());
                error.setVisibility(View.VISIBLE);
            }
        });
    }

    private static String metric(String name, double value, String unit) {
        return name + "\n" + (Double.isFinite(value) ? String.format(Locale.US,"%.2f %s",value,unit) : "—");
    }
    private TextView metricView(LinearLayout row) {
        TextView view = text(row,"",17);
        view.setLayoutParams(new LinearLayout.LayoutParams(0,-2,1f));
        view.setGravity(Gravity.CENTER);
        view.setTextColor(0xffe1fffb);
        view.setPadding(4,16,4,18);
        return view;
    }
    private TextView text(LinearLayout parent,String value,int size) {
        TextView t = new TextView(this); t.setText(value); t.setTextSize(size); t.setPadding(0,10,0,10); parent.addView(t); return t;
    }
    private Button button(LinearLayout p,String title,View.OnClickListener action) {
        Button b = new Button(this); b.setText(title); b.setOnClickListener(action); p.addView(b); return b;
    }
    private Spinner spinner(LinearLayout p,String[] choices) {
        Spinner s = new Spinner(this); ArrayAdapter<String> a = new ArrayAdapter<>(this,android.R.layout.simple_spinner_item,choices);
        a.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item); s.setAdapter(a); p.addView(s); return s;
    }
    private File captureDir() { return new File(getNoBackupFilesDir(),"captures"); }

    private static String gap(double degrees) {
        return Double.isFinite(degrees) ? String.format(Locale.US,"%+.1f°",degrees) : "—";
    }

    private void begin(boolean guided) { begin(guided,false); }
    private void begin(boolean guided, boolean pair) {
        if (busy) return;
        int displayRotation = getWindowManager().getDefaultDisplay().getRotation();
        if (pair) {
            if (sensors[0]==null || sensors[1]==null || sensors[2]==null) {
                direction = new Direction.Result("Missing motion sensors"); return;
            }
            try {
                if (tones==null) tones=new ToneGenerator(AudioManager.STREAM_MUSIC,75);
            } catch (RuntimeException e) {
                direction=new Direction.Result("Audio unavailable"); return;
            }

        }
        paired=pair;
        pendingHeader=null;
        practiceMode=pair;
        reference="";
        setHand=0;
        lastPreview=null;
        hold=pair ? new SweepHold() : null;
        direction = new Direction.Result(guided ? "Get ready" : "Recording");
        busy = true; start.setEnabled(false); exports.setEnabled(false);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        int interval = new int[]{10000,20000,5000}[rate.getSelectedItemPosition()];
        String trial = label.getText().toString();
        worker.post(() -> {
            if (!resumed) { busy = false; return; }
            try {
                File dir = captureDir();
                if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Cannot create capture folder");
                long startNs = SystemClock.elapsedRealtimeNanos();
                String stamp = new SimpleDateFormat("yyyyMMdd-HHmmss",Locale.US).format(new Date());
                activeFile = new File(dir,"motion-" + stamp + "-" + UUID.randomUUID() + ".partial.csv");
                StringBuilder registration = new StringBuilder(); int registered = 0;
                for (int i=0;i<sensors.length;i++) {
                    boolean ok = sensors[i] != null && manager.registerListener(this,sensors[i],interval,0,worker);
                    registration.append(NAMES[i]).append("_registered=").append(ok).append('\n');
                    if (pair && !ok && i<=2) throw new IOException("Missing motion sensor: "+NAMES[i]);
                    if (ok) registered++;
                }
                if (registered == 0) throw new IOException("No sensors could be registered");
                android.content.pm.PackageInfo info = getPackageManager().getPackageInfo(getPackageName(),0);
                long version = Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
                String metadata = "package=" + getPackageName() + "; version=" + info.versionName + " (" + version + ")\n"
                    + "manufacturer=" + Build.MANUFACTURER + "; model=" + Build.MODEL + "; sdk=" + Build.VERSION.SDK_INT
                    + "\nlabel=" + trial + "\nstart_wall_ms=" + System.currentTimeMillis() + "; start_elapsed_ns=" + startNs
                    + "\nrequested_interval_us=" + interval + "; display_rotation=" + displayRotation
                    + "\nframe=device_natural; orientation=rotation_vector_east_north_up; Euler=radians"
                    + "\naccel/linear/accel_uncal=m/s^2; gyro/gyro_uncal=rad/s; rotation=unitless"
                    + "\nrotation v3=quaternion_w (if supplied), v4=heading_accuracy_rad (if supplied)"
                    + "\nuncal v3/v4/v5=platform_bias_estimate_xyz; other absent components=empty"
                    + "\n" + capabilities + registration
                    + (pair ? "mode=angle_step_v2\nfinish_mode=hold\nanalysis=relative_hand_v2\n" : "mode=free_axis_v1\n");
                setMetadata=metadata;
                if(pair) metadata+="calibration=first_finish\nreference=\n";
                Writer writer = new BufferedWriter(new OutputStreamWriter(new FileOutputStream(activeFile),StandardCharsets.UTF_8));
                try { capture = new Capture(writer,startNs,metadata); }
                catch (IOException e) { writer.close(); throw e; }
                summary = ""; trace.reset(UNITS[graphIndex]); message = "Recording · " + trial;
                orientationReading = "Orientation: awaiting rotation-vector event (or unavailable).\n";
                message += "\n" + registration;
                if (guided) {
                    guidedStart = startNs;
                    if (!pair) worker.postDelayed(guidedStop,Direction.TEST_MS);
                } else worker.postDelayed(limit,60000);
            } catch (Exception e) { failCapture(e); }
        });
    }

    @Override public void onSensorChanged(SensorEvent event) {
        if (capture == null) return;
        int idx = -1;
        for (int i=0;i<TYPES.length;i++) if (TYPES[i] == event.sensor.getType()) idx = i;
        if (idx < 0) return;
        float[] angles = null;
        if (event.sensor.getType() == Sensor.TYPE_ROTATION_VECTOR) {
            float[] matrix = new float[9]; angles = new float[3];
            SensorManager.getRotationMatrixFromVector(matrix,event.values);
            SensorManager.getOrientation(matrix,angles);
        }
        try {
            if(pendingHeader!=null && hold.drawStart!=0) {
                // Only open a file once a new draw starts. The rolling
                // baseline is still in Capture until this event.
                Writer disk=new BufferedWriter(new OutputStreamWriter(new FileOutputStream(activeFile),StandardCharsets.UTF_8));
                try { capture.attach(pendingHeader,disk); }
                catch(IOException e) { disk.close();throw e; }
                pendingHeader=null;
            }
            if (capture.record(hold,NAMES[idx],event.timestamp,SystemClock.elapsedRealtimeNanos(),event.accuracy,event.values,angles)) {
                if (paired && resumed) {
                    long t=event.timestamp-capture.startNs;
                    if (practiceMode) hold.sample(idx,t,event.values);
                    if (idx==0) hold.guide.accel(event.values,hold.phase==SweepHold.Phase.READY);
                    if (idx==1) {
                        hold.guide.gyro(t,event.values,hold.phase);
                        hold.gyro(t,event.values);
                    }
                    if (idx==2) {
                        SweepHold.Phase before=hold.phase;
                        hold.linear(t,event.values);
                        hold.guide.linear(t,hold);
                        if (practiceMode || hold.settingUp()) hold.updateFront(t);
                        if (before==SweepHold.Phase.SETUP && hold.phase==SweepHold.Phase.READY) {
                            hold.cue=SystemClock.elapsedRealtimeNanos()-capture.startNs;
                            tones.startTone(ToneGenerator.TONE_DTMF_D,500);
                        }
                        if (hold.phase==SweepHold.Phase.DONE) {
                            if(practiceMode) nextPractice();
                            else stopCapture("angle_step");
                            return;
                        }
                    }
                }
                if (idx == graphIndex) trace.add(event.timestamp,event.values);
                if (angles != null) orientationReading = String.format(Locale.US,
                    "Orientation azimuth/pitch/roll: %.3f / %.3f / %.3f rad (t=%.3f s)\n",
                    angles[0],angles[1],angles[2],(event.timestamp-capture.startNs)/1e9);
                // Throttle formatting independently of sensor acquisition.
                if (SystemClock.elapsedRealtime() - lastSummaryMs >= 100) {
                    summary = capture.summary() + orientationReading; lastSummaryMs = SystemClock.elapsedRealtime();
                }
            }
        } catch (IOException e) { failCapture(e); }
    }
    private void updateGuide() {
        if(hold.phase==SweepHold.Phase.DRAW) return;
        String preview=practiceMode || hold.settingUp() ? hold.preview :
            "{hand:"+hold.guide.hint+",compare:true,points:[]}";
        if (preview!=null && !preview.equals(lastPreview)) {
            lastPreview=preview;
            arena.preview(preview);
        }
    }
    private long lastSummaryMs;
    @Override public void onAccuracyChanged(Sensor sensor,int accuracy) { /* Accuracy is retained in each row. */ }

    // Leave sensors registered. The player stays still until the next
    // baseline is recording and the acknowledgement sounds.
    private void nextPractice() throws IOException {
        capture.finish("angle_step",hold.cue,hold);
        capture=null;
        File complete=new File(activeFile.getParentFile(),activeFile.getName().replace(".partial.csv",".csv"));
        if(!activeFile.renameTo(complete)) throw new IOException("Cannot finalize practice");
        showDirection(complete);
        Direction.Result saved=direction;
        if(!resumed || saved.target==null || saved.hand==0 || (setHand!=0 && setHand!=saved.hand)) {
            if(saved.hand==0 && saved.target!=null) direction=new Direction.Result("Hand unclear · start again");
            if(saved.hand!=0 && setHand!=0 && saved.hand!=setHand) direction=new Direction.Result("Hand changed · new set");
            if(resumed && tones!=null) tones.startTone(ToneGenerator.TONE_PROP_NACK,350);
            stopCapture("set_ended");
            return;
        }
        if(reference.isEmpty()) {
            reference=complete.getName();
            setHand=saved.hand;
        }
        fit.accept(saved.target);
        double[] r=fit.offset;
        String stamp=new SimpleDateFormat("yyyyMMdd-HHmmss",Locale.US).format(new Date());
        activeFile=new File(complete.getParentFile(),"motion-"+stamp+"-"+UUID.randomUUID()+".partial.csv");
        long startNs=SystemClock.elapsedRealtimeNanos();
        String metadata=setMetadata.replaceFirst("start_wall_ms=[0-9]+; start_elapsed_ns=[0-9]+",
            "start_wall_ms="+System.currentTimeMillis()+"; start_elapsed_ns="+startNs)
            +"calibration=front_v1\nset_target="+reference+"\nprevious_finish="+complete.getName()
            +"\n"+fit.drift.metadata()+"residual_device_m="+r[0]+","+r[1]+","+r[2]+"\n";
        pendingHeader=new StringWriter();
        capture=new Capture(pendingHeader,startNs,metadata);
        SweepHold next=new SweepHold(r);
        next.drift=fit.drift;
        hold=next;
        guidedStart=startNs;
        message="Saved · "+complete.getName();
        if(tones!=null) tones.startTone(ToneGenerator.TONE_PROP_ACK,350);
    }

    private void stopCapture(String reason) {
        manager.unregisterListener(this); worker.removeCallbacks(limit);
        worker.removeCallbacks(guidedStop);
        guidedStart = 0;
        if(pendingHeader!=null && capture!=null) {
            try { capture.close(); } catch(IOException ignored) {}
            capture=null;
            pendingHeader=null;
            message="Set ended · last practice shown";
        }
        if (capture != null) {
            try {
                summary = capture.summary() + orientationReading; capture.finish(reason,hold==null?0:hold.cue,hold);
                File complete = new File(activeFile.getParentFile(),activeFile.getName().replace(".partial.csv",".csv"));
                if (!activeFile.renameTo(complete)) throw new IOException("Saved data but could not finalize filename");
                message = "Saved · " + reason + "\n" + complete.getName();
                if(!paired || "angle_step".equals(reason) || reference.isEmpty()) showDirection(complete);
                else message="Set ended · last practice shown";
                if ("angle_step".equals(reason) && resumed && tones!=null) {
                    boolean valid=(direction.practice && direction.hand!=0) || direction.pair!=null;
                    tones.startTone(valid ? ToneGenerator.TONE_PROP_ACK : ToneGenerator.TONE_PROP_NACK,350);
                }
            } catch (IOException e) { direction = new Direction.Result("Save incomplete"); message = "Save incomplete: " + e.getMessage() + ". Partial capture remains exportable."; }
            finally { capture = null; }
        }
        busy = false;
    }
    private void failCapture(Exception e) {
        worker.removeCallbacks(guidedStop); guidedStart = 0; direction = new Direction.Result("Capture error");
        manager.unregisterListener(this); worker.removeCallbacks(limit);
        if (capture != null) { try { capture.close(); } catch (IOException ignored) {} capture = null; }
        busy = false; message = "Capture error: " + e.getMessage() + ". Any partial file is available under Export.";
    }

    private void showDirection(File file) {
        direction = new Direction.Result("Checking…");
        try { direction = Direction.read(file); }
        catch (IOException e) { direction = new Direction.Result("Cannot read recording"); }
    }
    private void chooseCapture(boolean check) {
        if (busy) return;
        File[] files = captureDir().listFiles((d,n) -> n.endsWith(".csv"));
        if (files == null || files.length == 0) { message = "No saved captures yet."; return; }
        Arrays.sort(files,Comparator.comparing(File::getName).reversed());
        String[] names = new String[files.length]; for (int i=0;i<files.length;i++) names[i]=files[i].getName();
        new AlertDialog.Builder(this).setTitle("Choose capture (partial = interrupted)").setItems(names,(d,i) -> {
            if (check) {
                busy = true;
                worker.post(() -> {
                    try { message = "Replay · " + files[i].getName(); showDirection(files[i]); }
                    finally { busy = false; }
                });
                return;
            }
            exportFile=files[i];
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT).setType("text/csv")
                .addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_TITLE,files[i].getName());
            try { startActivityForResult(intent,EXPORT); }
            catch (ActivityNotFoundException e) { message = "No document picker available. Local capture is preserved."; }
        }).setNegativeButton("Cancel",null).show();
    }
    @Override protected void onActivityResult(int request,int result,Intent data) {
        super.onActivityResult(request,result,data);
        if (request != EXPORT || result != RESULT_OK || data == null || data.getData() == null || exportFile == null) return;
        Uri destination = data.getData(); File source = exportFile;
        // Keep capture/export mutually exclusive until the background copy finishes.
        busy = true;
        worker.post(() -> {
            try (InputStream in = new FileInputStream(source); OutputStream out = getContentResolver().openOutputStream(destination,"wt")) {
                if (out == null) throw new IOException("Destination could not be opened");
                byte[] buffer = new byte[16384]; int count;
                while ((count=in.read(buffer)) != -1) out.write(buffer,0,count);
                out.flush(); message = "Exported " + source.getName();
            } catch (IOException | SecurityException e) { message = "Export failed: " + e.getMessage() + ". Original preserved; destination may be incomplete."; }
            finally { busy = false; }
        });
    }
    @Override protected void onSaveInstanceState(Bundle b) {
        super.onSaveInstanceState(b); if (exportFile != null) b.putString("export",exportFile.getName());
    }
    @Override protected void onResume() { super.onResume(); arena.onResume(); resumed = true; ui.post(tick); }
    @Override protected void onPause() {
        resumed = false; ui.removeCallbacks(tick); arena.onPause();
        worker.post(() -> stopCapture("screen_left_or_configuration_changed"));
        super.onPause();
    }
    @Override protected void onDestroy() {

        ui.removeCallbacks(tick);
        worker.post(() -> { stopCapture("activity_destroyed"); if (tones!=null) tones.release(); thread.quitSafely(); });
        ((ViewGroup)arena.getParent()).removeView(arena);
        arena.destroy();
        super.onDestroy();
    }
}
