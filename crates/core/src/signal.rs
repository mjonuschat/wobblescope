//! Health checks on the sample values, which need no counters from the chip.

use crate::samples::RawSamples;

/// Standard gravity in mm/s², the unit of Klipper's accelerometer samples.
pub const GRAVITY: f64 = 9806.65;

/// The mean acceleration's magnitude must lie within this share of [`GRAVITY`], either way.
const GRAVITY_TOLERANCE: f64 = 0.20;

/// Fewer samples than this are not judged: the mean and the extremes mean nothing.
const MIN_SAMPLES: usize = 100;

/// An axis needs more distinct values than this before a repeated extreme counts as clipping.
/// A still sensor takes only a few values, and its extremes repeat without being clipped.
const MIN_DISTINCT_FOR_CLIPPING: usize = 20;

/// Clipping is only reported for an extreme at least this many times gravity in magnitude.
/// Chips clip at their full scale, and the smallest range in use is +-2 g; a recording that
/// rests at a smaller extreme is a quiet signal with a one-sided transient, not a clipped one.
const MIN_CLIP_LEVEL: f64 = 1.5 * GRAVITY;

/// At least this share of an axis's samples sitting exactly on its maximum or exactly on its
/// minimum counts as clipping.
const CLIPPED_SHARE: f64 = 0.01;

/// Window (s) over which the reading is averaged to judge how steady the sensor's gain is.
/// Real motion and vibration average out over it, a slow drift of the reading does not.
const DRIFT_WINDOW_S: f64 = 0.5;

/// Shortest recording (s) judged for drift: it must hold several averaging windows.
const MIN_DRIFT_SPAN_S: f64 = 2.0;

/// The averaged reading's magnitude may vary by at most this share of its mean. Healthy
/// ADXL345 and LIS2DW recordings stay under 0.25%; a sensor whose gain wandered by 3% did not.
const MAX_DRIFT_SHARE: f64 = 0.01;

/// Problems in the sample values, one note each: an axis that never changes, an axis whose
/// extremes repeat as if clipped at the chip's full scale, a mean acceleration far from
/// gravity, which points to wrong units or scaling, or a reading of gravity that wanders over
/// seconds, which points to an unstable supply. Empty for a recording under 100 samples.
#[must_use]
pub fn value_problems(samples: &RawSamples) -> Vec<String> {
    let n = samples.len();
    if n < MIN_SAMPLES {
        return Vec::new();
    }
    let mut notes = Vec::new();
    let mut means = [0.0; 3];
    for (k, (name, column)) in [("x", &samples.x), ("y", &samples.y), ("z", &samples.z)]
        .into_iter()
        .enumerate()
    {
        means[k] = inspect_axis(name, column, n, &mut notes);
    }
    let magnitude = means.iter().map(|m| m * m).sum::<f64>().sqrt();
    if magnitude.is_finite() && ((magnitude - GRAVITY).abs() > GRAVITY * GRAVITY_TOLERANCE) {
        notes.push(gravity_note(magnitude));
    }
    notes.extend(drift_note(samples));
    notes
}

/// The note for a sensor whose reading of gravity, in mm/s², is far from the real one. The
/// capture health and the Shake&Tune reading of the axes-map detection quality both use it.
pub(crate) fn gravity_note(magnitude: f64) -> String {
    format!(
        "At rest the sensor measures gravity as {:.1} m/s², but it should be about 9.8. Check \
         that the chip type in your Klipper config matches the board",
        magnitude / 1000.0
    )
}

/// A note when the magnitude of the reading, averaged over half a second, varies by more than
/// 1% of its mean. A still or moving sensor reads a steady gravity there; a sensor whose gain
/// or supply wanders does not, and integrating its readings gives velocities that are wrong
/// by as much as the motion itself.
fn drift_note(samples: &RawSamples) -> Option<String> {
    let span = samples.t.last()? - samples.t.first()?;
    if !span.is_finite() || span < MIN_DRIFT_SPAN_S {
        return None;
    }
    let width = ((samples.len() as f64 / span * DRIFT_WINDOW_S) as usize).max(1);
    let (x, y, z) = (
        windowed_means(&samples.x, samples.len(), width)?,
        windowed_means(&samples.y, samples.len(), width)?,
        windowed_means(&samples.z, samples.len(), width)?,
    );
    let magnitude: Vec<f64> = (0..x.len())
        .map(|i| (x[i] * x[i] + y[i] * y[i] + z[i] * z[i]).sqrt())
        .collect();
    let share = spread_share(&magnitude)?;
    (share > MAX_DRIFT_SHARE).then(|| {
        format!(
            "The sensor's readings drift by about {:.0}% every few seconds. Check its cable and \
             power, or replace it",
            share * 100.0
        )
    })
}

/// The mean of every run of `width` consecutive values of `column`, or `None` when the column
/// does not hold `n` finite values.
fn windowed_means(column: &[f64], n: usize, width: usize) -> Option<Vec<f64>> {
    if column.len() != n || column.iter().any(|v| !v.is_finite()) {
        return None;
    }
    let mut sums = Vec::with_capacity(n + 1);
    sums.push(0.0);
    let mut total = 0.0;
    for v in column {
        total += v;
        sums.push(total);
    }
    Some(
        (width..=n)
            .map(|hi| (sums[hi] - sums[hi - width]) / width as f64)
            .collect(),
    )
}

/// The standard deviation of `values` as a share of their mean, or `None` for a mean that is
/// not positive.
fn spread_share(values: &[f64]) -> Option<f64> {
    let mean = values.iter().sum::<f64>() / values.len() as f64;
    if mean <= 0.0 {
        return None;
    }
    let variance = values.iter().map(|v| (v - mean).powi(2)).sum::<f64>() / values.len() as f64;
    Some(variance.sqrt() / mean)
}

/// A note when the signal sits at its extremes often enough to look clipped.
fn clipping_note(name: &str, column: &[f64], (min, max): (f64, f64)) -> Option<String> {
    let n = column.len();
    let mut distinct: Vec<f64> = column.to_vec();
    distinct.sort_by(f64::total_cmp);
    distinct.dedup();
    if distinct.len() <= MIN_DISTINCT_FOR_CLIPPING {
        return None;
    }
    let at = |edge: f64| column.iter().filter(|&&v| v == edge).count();
    let low = if min.abs() >= MIN_CLIP_LEVEL {
        at(min)
    } else {
        0
    };
    let high = if max.abs() >= MIN_CLIP_LEVEL {
        at(max)
    } else {
        0
    };
    let extreme = low.max(high);
    (extreme as f64 >= CLIPPED_SHARE * n as f64).then(|| {
        format!(
            "the {name} axis sits at its extreme {extreme} times out of {n}; the signal may be \
             clipped at the chip's full scale"
        )
    })
}

fn inspect_axis(name: &str, column: &[f64], n: usize, notes: &mut Vec<String>) -> f64 {
    if column.len() != n || column.iter().any(|v| !v.is_finite()) {
        return 0.0;
    }
    let mean = column.iter().sum::<f64>() / n as f64;
    let (min, max) = column
        .iter()
        .fold((f64::INFINITY, f64::NEG_INFINITY), |(lo, hi), &v| {
            (lo.min(v), hi.max(v))
        });
    if min == max {
        notes.push(format!(
            "the {name} axis never changes from {min:.1}; the sensor may be disconnected"
        ));
        return mean;
    }
    notes.extend(clipping_note(name, column, (min, max)));
    mean
}
