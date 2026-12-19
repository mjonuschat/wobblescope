//! Shaper response, remaining vibrations, smoothing and `max_accel`, ported from Klipper's
//! `shaper_calibrate.py`.

use std::f64::consts::PI;

use crate::error::CoreError;
use crate::shaper::{Impulses, SHAPER_VIBRATION_REDUCTION};

/// Amplitude of the vibration a shaper lets through at each frequency, relative to none.
///
/// An empty impulse sequence is the identity shaper: the response is 1 everywhere.
pub fn estimate_shaper(imp: &Impulses, damping_ratio: f64, freqs: &[f64]) -> Vec<f64> {
    response(imp, damping_ratio, freqs, None)
}

/// [`estimate_shaper`], leaving 0.0 in every block of [`REANCHOR`] bins that `active` marks
/// unwanted. The wanted bins hold exactly what [`estimate_shaper`] gives. Blocks are only
/// skipped on evenly spaced bins.
fn response(
    imp: &Impulses,
    damping_ratio: f64,
    freqs: &[f64],
    active: Option<&[bool]>,
) -> Vec<f64> {
    if imp.a.is_empty() || imp.a.len() != imp.t.len() {
        return vec![1.0; freqs.len()];
    }
    let inv_d = 1.0 / imp.a.iter().sum::<f64>();
    let t_last = imp.t[imp.t.len() - 1];
    let df = (1.0 - damping_ratio * damping_ratio).sqrt();
    let direct = |f: f64| -> (f64, f64) {
        let omega = 2.0 * PI * f;
        let damping = damping_ratio * omega;
        let omega_d = omega * df;
        let (mut s, mut c) = (0.0, 0.0);
        for (a, t) in imp.a.iter().zip(&imp.t) {
            // At t = 0 the sine is 0 and the cosine 1, and at t = t_last the decay is 1;
            // both are exact, so skipping the libm calls changes no result.
            let w = if *t == t_last {
                *a
            } else {
                a * (-damping * (t_last - t)).exp()
            };
            if *t == 0.0 {
                c += w;
            } else {
                s += w * (omega_d * t).sin();
                c += w * (omega_d * t).cos();
            }
        }
        (s, c)
    };
    let magnitude = |(s, c): (f64, f64)| (s * s + c * c).sqrt() * inv_d;

    let Some(step) = uniform_step(freqs) else {
        return freqs.iter().map(|&f| magnitude(direct(f))).collect();
    };
    // On evenly spaced bins each impulse's term is a * exp(omega * lambda) with
    // lambda = -zeta * (t_last - t) + i * df * t, so the next bin's term is this one's times
    // exp(d_omega * lambda). A direct evaluation every `REANCHOR` bins stops rounding from
    // accumulating.
    let d_omega = 2.0 * PI * step;
    let rotations: Vec<(f64, f64)> = imp
        .t
        .iter()
        .map(|t| {
            let decay = (-damping_ratio * d_omega * (t_last - t)).exp();
            let angle = d_omega * df * t;
            (decay * angle.cos(), decay * angle.sin())
        })
        .collect();
    let mut terms: Vec<(f64, f64)> = vec![(0.0, 0.0); imp.t.len()];
    let mut out = Vec::with_capacity(freqs.len());
    let mut skipping = false;
    for (k, &f) in freqs.iter().enumerate() {
        let anchor = k % REANCHOR == 0;
        if anchor {
            skipping = active.is_some_and(|a| !a[k / REANCHOR]);
        }
        if skipping {
            out.push(0.0);
            continue;
        }
        if anchor {
            let omega = 2.0 * PI * f;
            for ((term, a), t) in terms.iter_mut().zip(&imp.a).zip(&imp.t) {
                let w = a * (-damping_ratio * omega * (t_last - t)).exp();
                let angle = omega * df * t;
                *term = (w * angle.cos(), w * angle.sin());
            }
        } else {
            for (term, (rc, rs)) in terms.iter_mut().zip(&rotations) {
                let (c, s) = *term;
                *term = (c * rc - s * rs, c * rs + s * rc);
            }
        }
        let (c, s) = terms
            .iter()
            .fold((0.0, 0.0), |(c, s), (tc, ts)| (c + tc, s + ts));
        out.push(magnitude((s, c)));
    }
    out
}

/// Bins between direct evaluations of the response in [`estimate_shaper`].
const REANCHOR: usize = 32;

/// The spacing of `freqs` when they are evenly spaced to within rounding, else `None`.
fn uniform_step(freqs: &[f64]) -> Option<f64> {
    if freqs.len() < 2 {
        return None;
    }
    let step = (freqs[freqs.len() - 1] - freqs[0]) / (freqs.len() - 1) as f64;
    let tolerance = step.abs() * 1e-9;
    let even = step > 0.0
        && freqs
            .iter()
            .enumerate()
            .all(|(k, &f)| (f - (freqs[0] + k as f64 * step)).abs() <= tolerance);
    even.then_some(step)
}

/// Power relative to the PSD's peak below which an unshaped bin is not counted as vibration.
const VIBRATION_THRESHOLD: f64 = 1.0 / SHAPER_VIBRATION_REDUCTION;

fn check_psd(psd: &[f64]) -> Result<(), CoreError> {
    if psd.iter().any(|p| !p.is_finite() || *p < 0.0) {
        return Err(CoreError::InvalidParameter(
            "PSD entries must be finite and non-negative".to_owned(),
        ));
    }
    Ok(())
}

fn non_finite_response() -> CoreError {
    CoreError::InvalidParameter(
        "non-finite shaper response or remaining-vibration ratio".to_owned(),
    )
}

/// What [`remaining_vibrations`] needs from a PSD whatever the shaper, worked out once.
#[derive(Debug, Clone)]
pub(crate) struct PsdProfile {
    /// The PSD relative to its largest value.
    relative: Vec<f64>,
    /// The above-threshold vibration with no shaping.
    all: f64,
    /// Per block of [`REANCHOR`] bins, whether any bin is high enough for a shaped response to
    /// be above the threshold.
    active: Vec<bool>,
}

impl PsdProfile {
    /// # Errors
    /// [`CoreError::InvalidParameter`] for PSD entries that are negative or not finite;
    /// [`CoreError::FlatSignal`] when the PSD has no positive power.
    pub(crate) fn new(psd: &[f64]) -> Result<Self, CoreError> {
        check_psd(psd)?;
        let max = psd.iter().copied().fold(0.0, f64::max);
        if max <= 0.0 {
            return Err(CoreError::FlatSignal);
        }
        let relative: Vec<f64> = psd.iter().map(|p| p / max).collect();
        let all: f64 = relative
            .iter()
            .map(|p| (p - VIBRATION_THRESHOLD).max(0.0))
            .sum();
        // A response is at most 1 for non-negative amplitudes, so a bin whose relative power is
        // at or below the threshold adds nothing. The margin covers the rounding of a response
        // that comes out a hair above 1.
        let low = VIBRATION_THRESHOLD * (1.0 - 1e-9);
        let active = relative
            .chunks(REANCHOR)
            .map(|block| block.iter().any(|p| *p > low))
            .collect();
        Ok(Self {
            relative,
            all,
            active,
        })
    }
}

/// [`remaining_vibrations`]' ratio without the per-bin response, for a PSD whose `profile` was
/// made once. It computes the response only where it can matter and gives the same ratio.
///
/// # Errors
/// As [`remaining_vibrations`], except for the PSD checks `profile` already made.
pub(crate) fn remaining_ratio(
    imp: &Impulses,
    damping_ratio: f64,
    freq_bins: &[f64],
    psd: &[f64],
    profile: &PsdProfile,
) -> Result<f64, CoreError> {
    validate_shaper_inputs(imp, damping_ratio, freq_bins, psd)?;
    // The bound that lets low bins be skipped (see `PsdProfile::new`) holds for non-negative
    // amplitudes only.
    let skippable = imp.a.iter().all(|a| *a >= 0.0);
    let vals = response(
        imp,
        damping_ratio,
        freq_bins,
        skippable.then_some(profile.active.as_slice()),
    );
    let remaining: f64 = vals
        .iter()
        .zip(&profile.relative)
        .map(|(v, p)| (v * p - VIBRATION_THRESHOLD).max(0.0))
        .sum();
    let ratio = remaining / profile.all;
    if !ratio.is_finite() || vals.iter().any(|v| !v.is_finite()) {
        return Err(non_finite_response());
    }
    Ok(ratio)
}

/// Fraction of the above-threshold vibration that remains after shaping, and the per-bin
/// response used to compute it.
///
/// # Errors
/// [`CoreError::FlatSignal`] when the PSD has no positive power: the ratio is undefined;
/// [`CoreError::InvalidParameter`] for empty or inconsistent impulses or arrays, a damping ratio
/// outside [0, 1), or PSD entries that are negative or not finite.
pub fn remaining_vibrations(
    imp: &Impulses,
    damping_ratio: f64,
    freq_bins: &[f64],
    psd: &[f64],
) -> Result<(f64, Vec<f64>), CoreError> {
    validate_shaper_inputs(imp, damping_ratio, freq_bins, psd)?;
    let vals = estimate_shaper(imp, damping_ratio, freq_bins);
    check_psd(psd)?;
    let max = psd.iter().copied().fold(0.0, f64::max);
    if max <= 0.0 {
        return Err(CoreError::FlatSignal);
    }
    // The ratio is scale-invariant; working on psd / max keeps the sums from overflowing.
    let threshold = VIBRATION_THRESHOLD;
    let remaining: f64 = vals
        .iter()
        .zip(psd)
        .map(|(v, p)| (v * (p / max) - threshold).max(0.0))
        .sum();
    let all: f64 = psd.iter().map(|p| (p / max - threshold).max(0.0)).sum();
    let ratio = remaining / all;
    if !ratio.is_finite() || vals.iter().any(|v| !v.is_finite()) {
        return Err(non_finite_response());
    }
    Ok((ratio, vals))
}

fn validate_shaper_inputs(
    imp: &Impulses,
    damping_ratio: f64,
    freq_bins: &[f64],
    psd: &[f64],
) -> Result<(), CoreError> {
    if imp.a.is_empty() || imp.a.len() != imp.t.len() || freq_bins.len() != psd.len() {
        return Err(CoreError::InvalidParameter(
            "impulses and frequency/PSD arrays must be non-empty and equal in length".to_owned(),
        ));
    }
    if !(damping_ratio.is_finite() && (0.0..1.0).contains(&damping_ratio)) {
        return Err(CoreError::InvalidParameter(format!(
            "damping ratio {damping_ratio} must be finite and in [0, 1)"
        )));
    }
    Ok(())
}

/// Estimated corner smoothing in mm for the shaper at `accel` with square corner velocity `scv`.
pub fn shaper_smoothing(imp: &Impulses, accel: f64, scv: f64) -> f64 {
    if imp.a.is_empty() || imp.a.len() != imp.t.len() {
        return 0.0;
    }
    let half_accel = accel * 0.5;
    let inv_d = 1.0 / imp.a.iter().sum::<f64>();
    let ts: f64 = imp.a.iter().zip(&imp.t).map(|(a, t)| a * t).sum::<f64>() * inv_d;
    let (mut offset_90, mut offset_180) = (0.0, 0.0);
    for (a, t) in imp.a.iter().zip(&imp.t) {
        if *t >= ts {
            offset_90 += a * (scv + half_accel * (t - ts)) * (t - ts);
        }
        offset_180 += a * half_accel * (t - ts).powi(2);
    }
    offset_90 *= inv_d * 2f64.sqrt();
    offset_180 *= inv_d;
    offset_90.max(offset_180)
}

fn bisect(func: impl Fn(f64) -> bool) -> f64 {
    let (mut left, mut right) = (1.0, 1.0);
    if !func(1e-9) {
        return 0.0;
    }
    while !func(left) {
        right = left;
        left *= 0.5;
        if left < 1e-9 {
            // `func` need not be monotonic; 1e-9 is known to satisfy it.
            left = 1e-9;
            break;
        }
    }
    if right == left {
        while func(right) && right < 1e15 {
            right *= 2.0;
        }
    }
    while right - left > 1e-8 {
        let middle = (left + right) * 0.5;
        if middle <= left || middle >= right {
            break;
        }
        if func(middle) {
            left = middle;
        } else {
            right = middle;
        }
    }
    left
}

/// Largest acceleration at which the shaper's smoothing stays at or below 0.12 mm.
///
/// This is a smoothing-based recommendation, not a machine capability limit: it knows nothing
/// about motors, frame or belts.
pub fn find_max_accel(imp: &Impulses, scv: f64) -> f64 {
    const TARGET_SMOOTHING: f64 = 0.12;
    bisect(|accel| shaper_smoothing(imp, accel, scv) <= TARGET_SMOOTHING)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::shaper::builtin;

    /// The response as Klipper writes it: every term from `exp`, `sin` and `cos`.
    fn reference(imp: &Impulses, damping_ratio: f64, freqs: &[f64]) -> Vec<f64> {
        let inv_d = 1.0 / imp.a.iter().sum::<f64>();
        let t_last = imp.t[imp.t.len() - 1];
        let df = (1.0 - damping_ratio * damping_ratio).sqrt();
        freqs
            .iter()
            .map(|&f| {
                let omega = 2.0 * PI * f;
                let (mut s, mut c) = (0.0, 0.0);
                for (a, t) in imp.a.iter().zip(&imp.t) {
                    let w = a * (-damping_ratio * omega * (t_last - t)).exp();
                    s += w * (omega * df * t).sin();
                    c += w * (omega * df * t).cos();
                }
                (s * s + c * c).sqrt() * inv_d
            })
            .collect()
    }

    fn assert_close(got: &[f64], want: &[f64]) {
        assert_eq!(got.len(), want.len());
        for (g, w) in got.iter().zip(want) {
            assert!((g - w).abs() <= 1e-12, "{g} vs {w}");
        }
    }

    #[test]
    fn evenly_spaced_bins_match_the_direct_formula_for_every_shaper() {
        let freqs: Vec<f64> = (0..1500).map(|k| 0.1 + f64::from(k) * 0.2).collect();
        for name in ["zv", "mzv", "zvd", "ei", "2hump_ei", "3hump_ei"] {
            for damping in [0.0, 0.05, 0.1, 0.15] {
                let imp = builtin(name).unwrap().impulses(52.0, damping).unwrap();
                assert_close(
                    &estimate_shaper(&imp, damping, &freqs),
                    &reference(&imp, damping, &freqs),
                );
            }
        }
    }

    #[test]
    fn unevenly_spaced_bins_still_match_the_direct_formula() {
        let freqs: Vec<f64> = (0..200).map(|k| f64::from(k).powf(1.3)).collect();
        let imp = builtin("ei").unwrap().impulses(40.0, 0.1).unwrap();
        assert_close(
            &estimate_shaper(&imp, 0.1, &freqs),
            &reference(&imp, 0.1, &freqs),
        );
    }

    #[test]
    fn a_single_bin_is_evaluated() {
        let imp = builtin("zv").unwrap().impulses(40.0, 0.1).unwrap();
        assert_close(
            &estimate_shaper(&imp, 0.1, &[33.0]),
            &reference(&imp, 0.1, &[33.0]),
        );
    }

    #[test]
    fn the_ratio_with_skipped_blocks_is_the_ratio_with_every_bin() {
        let freqs: Vec<f64> = (0..1500).map(|k| 0.1 + f64::from(k) * 0.2).collect();
        // Two narrow peaks over a floor well under the threshold: most blocks are skipped.
        let psd: Vec<f64> = freqs
            .iter()
            .map(|f| {
                0.001
                    + (-((f - 60.0) / 3.0).powi(2)).exp()
                    + 0.3 * (-((f - 140.0) / 5.0).powi(2)).exp()
            })
            .collect();
        let profile = PsdProfile::new(&psd).unwrap();
        assert!(profile.active.iter().filter(|a| !**a).count() > 20);
        for name in ["zv", "mzv", "zvd", "ei", "2hump_ei", "3hump_ei"] {
            for freq in [25.0, 52.0, 61.0, 90.0] {
                let imp = builtin(name).unwrap().impulses(freq, 0.1).unwrap();
                let full = remaining_vibrations(&imp, 0.1, &freqs, &psd).unwrap().0;
                let fast = remaining_ratio(&imp, 0.1, &freqs, &psd, &profile).unwrap();
                assert_eq!(full.to_bits(), fast.to_bits(), "{name} at {freq}");
            }
        }
    }
}
