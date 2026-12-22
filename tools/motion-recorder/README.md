# Motion Recorder prototype

Independent native Android application: `com.wellbuilt.motionrecorder`. No production-app integration, account, server, analytics, network permission or automatic upload. Minimum Android 8 / API 26. Android source is Java; the only build dependency is the Android Gradle plugin. iOS is researched, not implemented.

Standalone test version **1.6 / code 140**. [RECEIPT.md](RECEIPT.md) covers the earlier v125 build.

## Player profile and virtual power

Use **Set height & weight** to enter feet, inches and pounds. Leave inches blank for zero. The profile stays in private preferences and can be edited or cleared. The CSV never contains these fields. Opening a saved swing uses the current profile, so changing it recalculates old results without altering the files.

A game mass of 5% of entered weight in kg determines peak kinetic energy (0.5 × mass × peak speed squared). From peak speed, the app walks backwards along the estimated path for up to 20% of height or until speed falls to 10% of peak. Virtual watts are the kinetic energy gained in that window divided by its duration. The app shows the window distance and time. It omits estimates for missing profiles, invalid data and windows shorter than 50 ms. Practice and comparison use 3D speed. The single direction diagnostic uses speed along its measured axis.

These model constants are game settings. The estimates cannot measure a person's strength, transferred energy, actual impact, injury or knockout tolerance. Neither peak acceleration nor an abrupt stop earns a separate bonus. Accuracy and power are independent. A swing that reaches speed early can have high energy with modest power over its final acceleration window.

## Cheek target and third-person replay

The S24 display stays in portrait. The phone can move freely. The local WebGL scene uses original 3D models, requires WebGL in Android System WebView and makes no network requests. Each set places the mint target at the first practice finish. That practice remains the reference for comparing swing angles. **Compare swing** plays a third-person reconstruction, then holds a close-up. Tap **Replay swing** to repeat. **Saved swings** also supports previous hold-mode comparisons.

The gold marker estimates where you finished relative to the first practice finish. Both views use two model units per meter and a 0.25 unit target radius. The replay curves the marker around the cheek. More than 12.5 cm perpendicular to the horizontal draw line flags uncertain depth. These are game settings. The replay uses normalized recorded progress and curvature with a mirrored arm and constant playback time. Historical recordings without a front marker retain their original comparison and trace scales.

## Practice finish calibration

A set starts at the back hold. The first finish sets the intended target, with no accuracy score. Repeat three times to calibrate. The app estimates the horizontal return, vertical and sideways components of each draw plus return in a common back-hold frame, correcting velocity separately on each leg. The first three returns report local changes only.

Each subsequent attempt uses a snapshot from the preceding three practice returns. The estimate limits each sample to within 3 cm of the component median before averaging, with a maximum 20 cm correction per component. The starting position is estimated relative to the recent practice center using drift-corrected increments with weights 1/3, 2/3 and 1 from oldest to newest. This assumes repeated practice aims for the original target. Repeated real misses can shift the estimate. These are prototype settings, not measured sensor specifications.

After calibration, Compare swing freezes the current snapshot. A scored return never trains the fit. Files store drift_v1 (count and biases in metres along, up and sideways) and residual_device_m, so replay needs no current session state. Older files retain their original calculations. The preview applies the correction by approximate progress and the saved trace uses the final measured duration.

Draw measures the horizontal move from the previous finish. The live trace is provisional. Changes in grip, slow starts, body motion and accumulated inertial drift can bias results. Stay in place and start a new set after a break. The phone cannot verify the physical location of the first finish.

A question mark indicates a tentative estimate based on the draw-back or movement so far. A positive swing around gravity indicates a conventional right-handed sweep, mirrored for left. A confirmed arc needs at least 18° and at least 52% net rotation relative to angular travel. A weak or reversing signal can trigger a retry. A backhand or deliberate wrist turn may mislead the detector. The comparison references the first practice in the set. Setup yaw and tentative hand are stored in completed hold files.

## Practice and swing at your own pace

Use media sound, a secure grip and clear space. Make controlled air gestures without contact or abrupt stops.

1. Tap **Practice**. Draw back, hold for about 1.5 seconds until the tone, sweep gently and hold your finish for about a second until the double beep.
2. Draw back from there to practice again without tapping. Vary your draw and aim for the same finish. After three returns, tap **Compare swing** while still at the finish before the final draw, or tap **End set** to stop.
3. Neither step has a deadline. A rolling baseline covers the wait. The first CSV uses first_finish. Later files store the original target, previous finish and residual_device_m for replay. In these files front_ns=1 denotes a carried hold. Earlier front_v1 captures without offsets use their own front hold.
4. The headline compares elevation. Positive angles rise from horizontal. On legacy comparisons horizontal differences are positive counterclockwise as seen from above. Finish compares peak directions after aligning the held phones. Path compares the angle between peak velocity and net displacement in each trial. The app flags missing estimates or disagreement over 10° as uncertain. This is an experimental threshold. Speed and intensity refer to the most recent step. Drag the path view to rotate or tap to reset. **Saved swings** can reopen a comparison. A swing references its own original practice file by name. Preserve both CSVs.
5. v128 single-file comparisons still replay with their original fixed cue times. When setup was moving, a distinct later burst (peak at least four times the pre-cue RMS) can yield an approximate result excluding pre-cue integration.

This measures the direction of estimated peak 3D phone velocity, not a palm angle or physical contact point. Hold-mode analysis ends at the marked finish and includes a half-second baseline before the motion anchor. Older steps retain their 3.5-second analysis window. For v132 and newer holds, the app estimates up from the held accelerometer and integrates gyro readings backwards from 450 ms into the hold. This avoids compass heading. A different grip can bias finish alignment, and a curved path can change the second estimate. Neither establishes true torso heading or a hit location. Use a hold-mode practice for hold-mode swings. Older timed pairs still use Android rotation vectors. Velocity is integrated separately with a zero-velocity assumption at each endpoint. Paths are integrated estimates from a shared origin on the same scale, with hold-mode paths aligned using the finishing poses. Changes in grip outside the windows are excluded. Tilt estimation errors, magnetic interference, wrist rotation about a pivot, motion at the boundaries or several strokes can distort results. No camera or external service is used.

## Test a direction

Use any comfortable grip. Tap **Test direction**, stay still for four seconds, then make one gentle air sweep when **MOVE** appears. Hold still at the end. After nine seconds the recording saves automatically and the top panel shows the estimated direction. No contact, force or distance target is needed.

**Saved swings** analyzes a local recording without modifying it. Manual recording also shows a result after saving. Use the same four-second still start for both. A short recording, missing data or no clear sweep can yield no direction. The estimator assumes one cardinal sweep and can mistake handling for motion. It does not recognize grip slips. See [replay notes](GESTURE-REPLAY.md) for test limits.

## Speed and intensity

After a guided test, manual capture or saved replay, the two readings below the arrow describe the same sweep. Raw CSVs stay unchanged. A dash means the measurement is unavailable, including when a capture ends too early to observe braking.

- Estimated peak speed (m/s) is the largest forward velocity along the selected axis in solo mode or the estimated 3D speed in paired mode. Trapezoidal integration uses actual event timestamps. A linear velocity correction assumes zero speed at both ends of the measurement interval. Hold still before and after one sweep. Tilt, sensor filtering, drift and repeated gestures can distort the estimate. Physical speed has not been calibrated against a reference instrument.
- Intensity (m/s²) is the largest gravity-compensated XYZ acceleration magnitude in that interval, including braking. It is not force or a score.

New solo recordings use gravity for vertical and the screen-facing direction near 3.5 seconds as a heading reference. A flat screen uses its X edge instead. The app cannot know the player’s facing direction from the phone alone. Previous portrait recordings retain their original results.

For solo tests the interval starts 0.75 s before the selected direction window ends, no earlier than the four-second cue, and extends 2 s beyond that window. At least 1.9 s of follow-up is required. The sensor summaries below the graph still describe the full recording.

## Manual capture

1. Start on the Galaxy S24 after a separately authorized installation. Open **Motion Recorder**. Read the sensor capability list; do not assume all streams exist. Save the build receipt with the trial results.
2. Keep a firm grip in clear space. Use gentle, controlled air gestures only, with no contact with a person or object. Avoid speed/strength contests. For Z Fold comparisons, record the fold state and grip and keep them fixed throughout a trial.
3. Enter a trial label, choose 50, 100 or 200 Hz requested rate, then **Start recording**. Begin with 3 seconds still, perform one small gesture, then remain still for 3 seconds. **Stop and save**. Capture also stops on leaving the screen or after 60 seconds.
4. Choose a stream above the graph to see X/red, Y/green, Z/blue over the latest three seconds. Graph scaling is automatic and labeled; compare numeric peaks, not graph height across trials. Acquisition is independent of the 10 Hz UI refresh. Peaks/rates are per stream for the whole current capture. Orientation has its own last-event timestamp.
5. **Export a saved CSV…** lists retained recordings, newest first. Choose a capture, then a local destination such as Downloads in the Android document picker. The app never uploads automatically; a cloud document-provider destination selected by the user can upload the exported file. Use a local destination to keep captures on the phone.

Captures remain in private no-backup app storage across app restarts. Android 12+ extraction rules also exclude cloud backup and device transfer. Export is a copy and never removes the original. There is no automatic deletion. A `.partial.csv` indicates interrupted/error finalization; export it for diagnosis but exclude it from controlled comparisons. A process kill can lose the last buffered data. Each 100 accepted events flushes the writer (not an fsync guarantee); clean stops flush and close. Missing `# complete=true`, a partial filename, malformed trailing rows, or an error message means the capture requires inspection. Do not clear app data to troubleshoot.

## Data contract

CSV is UTF-8. Lines beginning with `#` are metadata/summary comments; skip these when reading the table (for example, `pandas.read_csv(path, comment='#')`). The 14-column header describes every event row:

| Columns | Meaning |
| --- | --- |
| `sensor` | `accel`, `gyro`, `linear`, `rotation`, `accel_uncal`, `gyro_uncal` |
| `timestamp_ns` | Original sensor monotonic timestamp; preserve as integer/int64, not spreadsheet floating point |
| `elapsed_ns` | Sensor timestamp minus capture start on the same elapsed-realtime clock |
| `arrival_ns` | Elapsed-realtime clock at callback processing; useful for delivery-latency diagnostics |
| `accuracy` | Android event accuracy integer, retained without reinterpretation |
| `x,y,z` | Original sensor axes; acceleration m/s², gyro rad/s, rotation vector unitless |
| `v3,v4,v5` | Uncalibrated-stream bias estimates; rotation scalar quaternion component and optional heading accuracy; absent components blank |
| `azimuth_rad,pitch_rad,roll_rad` | Derived with Android SensorManager only on rotation-vector events |

`accel` and `gyro` are unmodified Android default sensor events, which may already include platform calibration; they are not raw ADC counts. Additional `*_uncal` streams retain uncalibrated readings and supplied bias estimates when available. `linear` is platform gravity-compensated acceleration; there is no homemade fallback. Rotation-vector XYZ is not Euler angles; Euler values are separate columns. Sensor name, vendor, version, range, resolution, minimum delay, registration success, requested period, device model, API level, label and time anchors are in the header. Units for range/resolution follow the stream. The graph never supplies or interpolates CSV values.

Each sensor has its own event timing. Rows can interleave and are not a synchronized multi-sensor frame. Missing or failed sensors have no rows; blanks mean unavailable components, not zero motion. Metadata records availability/registration separately. Compare `n`, effective Hz, maximum inter-event gap and nonmonotonic timestamp counts in the footer. Effective Hz uses positive timestamp intervals only; investigate any nonmonotonic count before analysis. A requested frequency is not a guarantee. Peak is the largest Euclidean XYZ magnitude of accepted finite samples, with no baseline correction; raw acceleration includes gravity. Rotation-vector magnitude is not a meaningful impact or rotation-angle score.

## Validation

From this registered repository, run `./tools/motion-recorder/test.ps1` with the installed `JAVA_HOME` and `ANDROID_HOME`. It runs platform-free capture tests and compiles all Java sources against Android API 36. This checks CSV encoding, independent streams, timestamps, rate/peak calculation, interrupted captures and write failures. It does **not** package an APK, run Android lint, or verify physical sensors/UI.

Pending device acceptance, after build and installation authorization:

- S24: confirm start/stop, all available streams, latest orientation, changing graph/peaks, 50/100/200 Hz requested versus observed rates, and metadata range/resolution values.
- Start still, perform a small right/left/up/down gesture (separate labeled trials), stop still. Repeat each direction five times. Keep grip, phone orientation and rate fixed. Use the protocol in [RESEARCH.md](RESEARCH.md).
- Export and reopen CSV locally: header has 14 columns, nonzero timestamps retain integer precision, each present stream has rows, and complete captures have a footer. Verify missing optional streams produce no invented data.
- Test stop immediately, 60-second timeout, Home/background, screen rotation/fold reconfiguration, export cancellation, restart and re-export of an older recording. Confirm no unintended recording resumes and previous files survive. Do not kill the app until at least one normal capture has been exported.
- Controlled failure checks on a disposable test environment: no sensors, registration failure, unavailable document provider and storage failure. Inspect partial capture/error behavior. Do not fill or clear Mike's phone storage for a test.
- Only after S24 acceptance, repeat on Z Fold with a separate labeled fold/grip condition. This packet does not authorize installation on either phone.

## Building under the workspace policy

The included Gradle 8.14.3 wrapper was copied from this registered project's existing Android wrapper. The prototype has its own settings and app module; running it must not build the production module. The normal packaging command from this folder is `./gradlew.bat :app:assembleDebug`. Do not run it until the policy gates below are satisfied.

Reclaim/check the actual-session lease, fetch relevant remote branches/tags, reconcile any motion-recorder changes from both machines, inspect the scoped delta, run checks, commit/push and verify exact clean source. Do not merge unrelated production changes as part of this packet. Check the new package's version/signing history and reserve an unused version with an immutable GitHub reservation under the repository's release convention. Use the existing debug signer at the user's `.android/debug.keystore`; the build fails if it is absent rather than generating a replacement. Never modify production signing configuration. Record package, source, version, signing certificate SHA256, APK SHA256 and build method durably on GitHub. Re-fetch just before the build. Preserve unpushed-other-machine uncertainty. No EAS/cloud build, store publication or device install is authorized here.

Build output is `app/build/outputs/apk/debug/app-debug.apk` (ignored). The receipt records whether that artifact exists and its verified hash. Keep APKs/signing files outside Git. The wrapper JAR is a build-tool dependency, not an APK. Gradle caches and verification logs may be placed in ignored `test-output/` when sandbox permissions require it.
