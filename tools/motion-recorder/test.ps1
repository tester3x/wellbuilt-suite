$ErrorActionPreference = 'Stop'
$project = $PSScriptRoot
$javaBin = Join-Path $env:JAVA_HOME 'bin'
$out = Join-Path $project 'test-output'
New-Item -ItemType Directory -Force -Path $out | Out-Null
$src = Join-Path $project 'app/src/main/java/com/wellbuilt/motionrecorder'
& "$javaBin/javac.exe" -encoding UTF-8 -d $out "$src/Capture.java" "$src/SweepHold.java" "$src/FinishFrame.java" "$src/FrontTarget.java" "$project/tests/FrontTargetTest.java" "$src/SwingPower.java" "$project/tests/SwingPowerTest.java" "$src/HandGuide.java" "$project/tests/HandGuideTest.java" "$src/ReplayMotion.java" "$project/tests/SweepHoldTest.java" "$project/tests/FinishFrameTest.java" "$project/tests/ReplayMotionTest.java" "$src/Direction.java" "$src/SweepPair.java" "$project/tests/CaptureTest.java" "$project/tests/DirectionTest.java" "$project/tests/SweepPairTest.java"
if ($LASTEXITCODE -ne 0) { throw 'Capture test compilation failed' }
& "$javaBin/java.exe" -cp $out com.wellbuilt.motionrecorder.CaptureTest
if ($LASTEXITCODE -ne 0) { throw 'Capture tests failed' }
& "$javaBin/java.exe" -cp $out com.wellbuilt.motionrecorder.DirectionTest
if ($LASTEXITCODE -ne 0) { throw 'Direction tests failed' }
& "$javaBin/java.exe" -cp $out com.wellbuilt.motionrecorder.SweepPairTest
if ($LASTEXITCODE -ne 0) { throw 'Angle comparison tests failed' }
& "$javaBin/java.exe" -cp $out com.wellbuilt.motionrecorder.SweepHoldTest
if ($LASTEXITCODE -ne 0) { throw 'Hold tests failed' }
& "$javaBin/java.exe" -cp $out com.wellbuilt.motionrecorder.FinishFrameTest
if ($LASTEXITCODE -ne 0) { throw 'Relative motion tests failed' }
& "$javaBin/java.exe" -cp $out com.wellbuilt.motionrecorder.ReplayMotionTest
if ($LASTEXITCODE -ne 0) { throw 'Replay tests failed' }
& "$javaBin/java.exe" -cp $out com.wellbuilt.motionrecorder.HandGuideTest
if ($LASTEXITCODE -ne 0) { throw 'Hand tests failed' }
& "$javaBin/java.exe" -cp $out com.wellbuilt.motionrecorder.SwingPowerTest
if ($LASTEXITCODE -ne 0) { throw 'Power tests failed' }
& "$javaBin/java.exe" -cp $out com.wellbuilt.motionrecorder.FrontTargetTest
if ($LASTEXITCODE -ne 0) { throw 'Front target tests failed' }
$androidJar = Join-Path $env:ANDROID_HOME 'platforms/android-36/android.jar'
if (!(Test-Path -LiteralPath $androidJar)) { throw "Android API 36 jar missing: $androidJar" }
$sources = Get-ChildItem -LiteralPath $src -Filter '*.java' | ForEach-Object FullName
& "$javaBin/javac.exe" -encoding UTF-8 -Xlint:all -cp $androidJar -d "$out/android-compile" @sources
if ($LASTEXITCODE -ne 0) { throw 'Android source compilation failed' }
Write-Output 'PASS: Android API 36 source compilation (not an APK build or device test)'
