# Motion Recorder prototype

Independent native Android application: `com.wellbuilt.motionrecorder`. No production-app integration, account, server, analytics, network permission or automatic upload. Minimum Android 8 / API 26. Android source is Java; the only build dependency is the Android Gradle plugin. iOS is researched, not implemented.

Standalone test version **0.7 / code 131**. [RECEIPT.md](RECEIPT.md) covers the earlier v125 build.

## Practice and swing at your own pace

Use media sound, a secure grip and clear space. Make controlled air gestures without contact or abrupt stops.

1. Tap **Practice**. Use any comfortable grip. Hold still until the long tone, then make one practice sweep and hold still until the completion sound. Review your estimated angle. Repeat as often as desired. A successful practice replaces the reference for future swings.
2. Take as much time as you like. Tap **Compare swing** when ready. Keep or adjust your grip and settle into the starting position. The app waits at least five seconds for setup, then checks for 0.6 seconds of low motion. Wait for the long tone. Repeat your sweep, then hold still until the completion sound.
3. Once armed, each step has a 30-second setup timeout and up to 20 seconds after the tone to begin moving. Motion detection starts the final 3.7 seconds of recording. There is no timer between steps. Retrying a swing keeps the last successful practice, including after restarting. Keep facing the same direction.
4. The headline compares elevation. Positive angles rise from horizontal. The 3D difference also includes changes of heading, with 0° indicating aligned directions and 180° opposite. Speed and intensity refer to the most recent step. Drag the path view to rotate or tap to reset. **Check saved motion** can reopen a comparison. A swing references its own original practice file by name. Preserve both CSVs.
5. v128 single-file comparisons still replay with their original fixed cue times. When setup was moving, a distinct later burst (peak at least four times the pre-cue RMS) can yield an approximate result excluding pre-cue integration.

This measures the direction of estimated peak 3D phone velocity, not a palm angle or physical contact point. Analysis spans 0.5 seconds before to 3.5 seconds after the motion anchor, set to half a second before detection but no earlier than the cue. Linear acceleration samples are rotated into Android's east/north/up frame with time-aligned, normalized quaternion interpolation. Velocity is integrated separately with a zero-velocity assumption at each endpoint. Paths are integrated estimates from a shared origin on the same scale, with view heading based on the practice screen normal (phone edge for a flat screen). Changes in grip outside the windows are excluded. Tilt estimation errors, magnetic interference, wrist rotation about a pivot, motion at the boundaries or several strokes can distort results. No camera or external service is used.

## Test a direction

Use any comfortable grip. Tap **Test direction**, stay still for four seconds, then make one gentle air sweep when **MOVE** appears. Hold still at the end. After nine seconds the recording saves automatically and the top panel shows the estimated direction. No contact, force or distance target is needed.

**Check saved motion** analyzes a local recording without modifying it. Manual recording also shows a result after saving. Use the same four-second still start for both. A short recording, missing data or no clear sweep can yield no direction. The estimator assumes one cardinal sweep and can mistake handling for motion. It does not recognize grip slips. See [replay notes](GESTURE-REPLAY.md) for test limits.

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
