# LC-MOTION-RECORDER-20261221 execution receipt

Status: **standalone Android debug APK built and artifact-verified; installation and physical-device acceptance remain with Mike**. No cloud build, app installation, APK publication, production data change, queue mutation or extra checkout occurred. DC records queue disposition.

## Source and ownership

- Checkout: `C:/dev/TicketTimeExpo/tmp/suite-equipment-entry-20261012`.
- Origin: `https://github.com/tester3x/wellbuilt-suite.git`.
- Branch: `codex/suite-equipment-entry-20261012`.
- Actual session: `01a29b41-1ab5-7f23-90bd-a724c51b30d5`; existing lease and hooks verified and preserved.
- Initial HEAD: `3269e5c94ed30b0b0b11eb7e4a499419723c5b40`; accepted ancestor retained.
- Exact clean, committed, pushed APK source: `7c607f72a7482729835ffcf8d328e9d3b1c20bbe`.
- Changes are entirely inside `tools/motion-recorder/`. Suite versions and production app files are unchanged. Initial working tree was clean apart from this thread's previously preserved recorder work.
- This receipt and `release-build-v125.json` are a documentation-only follow-up to the APK source. The final checkout/evidence commit is therefore distinct from the immutable APK source commit. The final external return and guard completion record give the final HEAD and lease disposition.

## Delivered artifact

- Package: `com.wellbuilt.motionrecorder`; display name **Motion Recorder**.
- Version: **0.1 / versionCode 125**; debug build, Android API 26 minimum / API 36 target.
- Immutable reservation: `android-release-v125`, tag object `f8e41099fcce61a8efbaa5893050a894ecb36039`, verified on GitHub against the exact APK source before building.
- Local retained APK: `C:/dev/TicketTimeExpo/tmp/suite-equipment-entry-20261012/tools/motion-recorder/test-output/motion-recorder-v125.apk`.
- Gradle output: `tools/motion-recorder/app/build/outputs/apk/debug/app-debug.apk`, identical SHA256.
- APK size: **26,936 bytes**.
- APK SHA256: `80c94573c5ef78d2f40ea5443798b3d15d1328bc206e5d5bf58cad803704421b`.
- Existing debug signer certificate SHA256: `fcbe5de33e950d8722e7ceac7955206696c22a3fbc45a1fcdcd81b093cdf3775`. Existing key remained outside Git and was not replaced or copied.

Build method: local installed JDK 21, Android SDK, Gradle 8.14.3 wrapper and Android Gradle plugin 8.10.1, in this registered home. `assembleDebug` and `lintDebug` completed successfully in 17 seconds (43 tasks: 24 executed, 19 up-to-date). Scoped Git/network/build operations used platform automatic approval review after the earlier execution-helper failure was resolved. Guard and hooks were not bypassed.

The repository's highest previous reservation was 123. The initial new-package candidate reserved and built 124; its lint review prompted an Android 12+ backup-policy correction before delivery. Both reservations are preserved. The retained v124 candidate is `test-output/motion-recorder-v124.apk`, SHA256 `64de491af4d1df8822d62493aca08c823fb3c0f557d9f1f956fd059d6065b884`, source `1c9f1056b8839548ebfddad29986259f6f022a3c`; it is superseded by v125. Do not use v124 for the requested test.

## Checks and boundaries

- **27 capture assertions passed**: independent streams, precise timestamps, locale-safe CSV, per-stream rate/peak calculations, missing/nonfinite values, orientation/bias columns, interrupted capture handling and injected storage failure.
- All Java sources compile against API 36; six compatibility deprecation warnings remain.
- Android lint: **0 errors, 2 advisory warnings** (newer Gradle available; legacy fullBackupContent hint). Legacy `allowBackup=false`, capture storage under `getNoBackupFilesDir()` and explicit Android 12+ cloud/device-transfer exclusions cover the intended local-storage policy. Existing SDK XML-schema/Gradle deprecation notices did not prevent the build.
- `aapt`: correct package/version, minimum/target SDK, app label/icon, debuggable state and packaged backup exclusions. No permissions requested.
- `apksigner`: APK verifies with v2 signing, exactly one signer, matching the existing debug certificate.
- `zipalign -c -P 16 4`: passed.
- Clean source remained at the exact build commit throughout packaging. Source SHA256 inventory passed. Full delta from the initial baseline contains only the recorder directory.
- Fresh origin fetches preceded both builds; desktop branch `origin/integration/wbs-loads-and-yard-20260924` stayed at `1330f8a42023f57360eaf133af91fbe232797fbd`. Its sole unique Suite type-check commit has no recorder files. No relevant other-machine recorder changes existed to integrate. See `release-source-review.json`. Unpushed or unreported other-machine work remains unobservable.

The standalone recorder includes timestamped acceleration/gyro, available uncalibrated readings and bias estimates, platform gravity-compensated acceleration, orientation, sensor range/resolution metadata, observed rates and peaks, a live three-axis graph and local CSV export. Captures survive ordinary app restarts; interrupted files remain exportable. Android/iOS research is in `RESEARCH.md` and operation/data schema/test protocol is in `README.md`.

No physical-device or emulator execution, rendered UI inspection, actual phone sensor accuracy test, or Android document-picker export verification was performed. Those are explicitly pending and are not inferred from compilation or signature checks. Mike should install **v125 on S24 first**, perform the README's gentle controlled air-gesture tests and export a CSV, then consider Z Fold after S24 acceptance. No contact tests or impact-force measurements are part of this prototype.

APKs, build caches and logs remain ignored local artifacts. Only source, tests, research and non-secret evidence are committed/pushed. The evidence commit is verified remotely before supported guard completion; DC owns external packet and queue updates.
