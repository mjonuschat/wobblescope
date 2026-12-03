//! Health checks on the sample values, which need no counters from the chip.

use crate::samples::RawSamples;

/// Standard gravity in mm/s², the unit of Klipper's accelerometer samples.
pub const GRAVITY: f64 = 9806.65;

/// The mean acceleration's magnitude must lie within this share of [`GRAVITY`], either way.
const GRAVITY_TOLERANCE: f64 = 0.25;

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

/// Problems in the sample values, one note each: an axis that never changes, an axis whose
/// extremes repeat as if clipped at the chip's full scale, or a mean acceleration far from
/// gravity, which points to wrong units or scaling. Empty for a recording under 100 samples.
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
        notes.push(format!(
            "the mean acceleration is {:.2} m/s², not near gravity (9.81 m/s²); the samples may \
             have wrong units or scaling",
            magnitude / 1000.0
        ));
    }
    notes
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
