# S24 gesture replay, December 21, 2026

This offline Python 3 and NumPy tool reads Motion Recorder v125 CSVs. From tools/motion-recorder run `python -B gesture_replay.py <capture-folder>` and `python -B -m unittest test_gesture_replay`. Use a folder of completed motion-*.csv files only. Keep personal recordings outside Git. No APK change is required.

## Scope and method

One upright phone, one sweep, screen facing the tester, at least four seconds of lead-in. Direction is in the phone's screen plane. The CSV does not record the chat MOVE cue. The four-second boundary is a protocol assumption. The detector does not use the label, trial order or filename. It requires the platform linear acceleration stream with regular sampling. Read window_end_s as the end of the selected window, not the exact gesture onset.

The old rule subtracted the 1–4 s mean, allowed windows overlapping the lead-in, triggered at a combined XY magnitude above 0.06 m/s² and selected a peak within 0.25 s. The revised rule uses the platform's linear acceleration directly, takes full 0.5 s windows after the lead-in and requires at least one axis to exceed the larger of 0.06 m/s² or 30% of the lead-in RMS vector magnitude. Over the next half second it chooses the strongest absolute mean X or Y and uses its sign for direction. This limits early false starts and avoids choosing the largest braking peak across the whole recording.

## Observed results for the initial revision (24c368e)

| Set | Original | Revised replay |
| --- | --- | --- |
| Controlled, three each direction | 12/12 | 12/12 |
| Blind trials, subsequently confirmed by tester | 10/12 | 12/12 |
| Initial direction before grip slip (down_01) | 1/1 | 1/1 |

Blind trial order, confirmed by tester, was L D D R U L D R U U L D. Original predictions were L D D L L L D R U U L D. Only #4 and #5 changed. The slipped trial is excluded from clean comparisons. The direction scorer does not classify slips.

- #4 had an early near tie at 4.008 s (X −0.051, Y −0.050 m/s²). The revised threshold of 0.077 skipped it and selected X +0.133, Y +0.023 at 6.388 s, right.
- #5 had substantial lead-in motion. At 4.071 s the old rule selected X −0.345. The revised threshold of 0.359 and longer search selected X −0.380, Y +1.223 at 5.241 s, up.
- Of seven earlier functional checks, six were too short and the 60 s capture returned no gesture. These are not labeled directional trials.

The revised parameters were selected after inspecting this dataset. With the same threshold floor and 0.4, 0.5 and 0.6 s windows respectively, the results were 20, 25 and 24 correct out of 25 including the slip direction. The original blind result remains 10/12. Freeze the revised rule before collecting new blind trials, including still and setup-only controls. Generalization to other grips, devices and continuous motion is untested.

## Follow-up after five more blind sweeps

The initial revision scored 4/5 live. Confirmed directions for blind_13 through blind_17 were down, up, left, left, left. In blind_16, a rightward mean of +0.066 m/s² at 5.494 s barely cleared the 0.060 threshold. A stronger leftward mean of −0.113 followed at 5.994 s.

The current scorer allows one extra window (default 0.5 s) only if the initial peak is below 1.5 times the trigger threshold. To replace the first choice, a signed component must dominate for roughly 60 ms at or above both 1.5 times the trigger and 1.25 times the original peak. The earliest qualifying run wins. Otherwise the original choice stands. Window end in the CSV is the selected sample time, which can precede confirmation. This heuristic can still mistake strong braking for a reversal after a weak start.

Replay of all 37 S24 files changed only blind_16. The 12 controlled gestures, the initial direction in the separate grip-slip example and all 17 previously blind gestures matched the trial log. The 60 s stationary check returned none and six brief functional recordings returned short. No recordings were deleted or relabeled. With 0.40, 0.45, 0.50, 0.55 and 0.60 s windows the directional totals were 25, 30, 30, 30 and 28 out of 30. These are development results. The combined historical blind score stays 14/17 and this specific change has no new blind trials yet.
