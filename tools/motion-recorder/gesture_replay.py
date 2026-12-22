"""Offline replay for upright S24 single sweeps with four seconds of lead-in."""
import argparse
import csv
from pathlib import Path
import sys

import numpy as np


def predict(samples, window=0.5, floor=0.06, lead=4.0):
    """Return direction, decision window end, X, Y, threshold (seconds and m/s²).

    Input columns are elapsed seconds and linear acceleration XYZ in device axes.
    Inputs contain no label, filename or trial order.
    """
    if len(samples) < 2:
        return "short", None, None, None, None
    t = samples[:, 0]
    dt = np.diff(t)
    if not np.isfinite(samples).all() or t[0] < 0 or np.any(dt <= 0):
        raise ValueError("invalid values or non-increasing sensor time")
    if t[-1] < lead + window:
        return "short", None, None, None, None
    if t[0] > 0.1 or dt.max() > 0.1:
        raise ValueError("missing baseline or large sensor gap")
    # Use measured cadence, since Android may deliver a different rate than requested.
    n = round(window / np.median(dt))
    start = np.searchsorted(t, lead)
    baseline_rms = np.sqrt(np.mean(np.sum(samples[:start, 1:] ** 2, axis=1)))
    threshold = max(floor, 0.30 * baseline_rms)
    # Only complete post-lead windows qualify. Compare individual axes so
    # two weak components cannot combine to trigger a diagonal false start.
    total = np.cumsum(np.vstack(([0., 0.], samples[:, 1:3])), axis=0)
    means = (total[n:] - total[:-n]) / n
    strength = np.max(np.abs(means), axis=1)
    hits = np.flatnonzero(strength[start:] > threshold)
    if not hits.size:
        return "none", None, None, None, threshold
    first = start + hits[0]
    # Give the initial push time to develop. A global peak can be braking.
    best = first + np.argmax(strength[first:first + n])
    # A marginal push can be a setup motion. Allow one extra window, but
    # only switch for a sustained, substantially stronger signed component.
    strong = 1.5 * threshold
    if strength[best] < strong:
        cutoff = max(strong, 1.25 * strength[best])
        later = means[first + n:first + 2*n]
        hold = max(2, round(0.06 / np.median(dt)) + 1)
        if len(later) >= hold:
            runs = np.lib.stride_tricks.sliding_window_view(later, hold, axis=0)
            sustained = (runs.min(axis=2) >= cutoff) | (runs.max(axis=2) <= -cutoff)
            sustained &= (abs(runs) == abs(runs).max(axis=1, keepdims=True)).all(axis=2)
            # Use the peak inside the earliest confirmed run, before braking.
            confirmed = np.flatnonzero(sustained.any(axis=1))
            if confirmed.size:
                begin = first + n + confirmed[0]
                best = begin + np.argmax(strength[begin:begin + hold])
    x, y = means[best]
    if abs(x) > abs(y):
        direction = "right" if x > 0 else "left"
    else:
        direction = "up" if y > 0 else "down"
    return direction, t[best + n - 1], x, y, threshold


def replay(path):
    lines = path.read_text(encoding="utf-8").splitlines()
    if path.name.endswith(".partial.csv") or not lines or lines[-1] != "# complete=true":
        raise ValueError(f"incomplete capture: {path}")
    table = csv.DictReader(line for line in lines if not line.startswith("#"))
    rows = [[int(row["elapsed_ns"]) / 1e9, float(row["x"]), float(row["y"]), float(row["z"])]
            for row in table if row["sensor"] == "linear"]
    if not rows:
        raise ValueError(f"missing linear acceleration: {path}")
    return predict(np.asarray(rows))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    args = parser.parse_args()
    paths = sorted(args.folder.glob("motion-*.csv"))
    if not paths:
        parser.error("no motion CSVs found")
    out = csv.writer(sys.stdout, lineterminator="\n")
    out.writerow(["file", "direction", "window_end_s", "mean_x", "mean_y", "threshold"])
    for path in paths:
        out.writerow([path.name, *replay(path)])
