//! Welch power spectral density, matching Klipper's `shaper_calibrate`.

use std::ops::Range;

use realfft::RealFftPlanner;
use serde::{Deserialize, Serialize};

use crate::error::CoreError;
use crate::numeric::strictly_increasing;
use crate::samples::RawSamples;

/// Lowest frequency of interest; low-frequency suppression is relative to it.
pub const MIN_FREQ: f64 = 5.0;
/// Default upper analysis frequency.
pub const MAX_FREQ: f64 = 200.0;
/// Welch window length in seconds, rounded up to a power-of-two sample count.
pub const WINDOW_T_SEC: f64 = 0.5;

/// Power spectral densities of one recording.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct CalibrationData {
    /// Source name (for display).
    pub name: String,
    /// Frequency of each bin in Hz.
    pub freq_bins: Vec<f64>,
    /// X-axis PSD.
    pub psd_x: Vec<f64>,
    /// Y-axis PSD.
    pub psd_y: Vec<f64>,
    /// Z-axis PSD.
    pub psd_z: Vec<f64>,
    /// X+Y+Z PSD.
    pub psd_sum: Vec<f64>,
    pub(crate) normalized: bool,
}

/// Modified Bessel function of the first kind, order 0, by its power series.
fn bessel_i0(x: f64) -> f64 {
    let q = x * x / 4.0;
    let mut term = 1.0;
    let mut sum = 1.0;
    let mut k = 1.0;
    while term > sum * 1e-17 {
        term *= q / (k * k);
        sum += term;
        k += 1.0;
    }
    sum
}

/// Kaiser window of length `n` with shape parameter `beta`.
pub(crate) fn kaiser(n: usize, beta: f64) -> Vec<f64> {
    let half = (n as f64 - 1.0) / 2.0;
    let denom = bessel_i0(beta);
    (0..n)
        .map(|i| {
            let r = (i as f64 - half) / half;
            bessel_i0(beta * (1.0 - r * r).max(0.0).sqrt()) / denom
        })
        .collect()
}

/// Hann window of length `n`, periodic so that 50% overlapped segments sum to a constant.
pub(crate) fn hann(n: usize) -> Vec<f64> {
    (0..n)
        .map(|i| 0.5 - 0.5 * (2.0 * std::f64::consts::PI * i as f64 / n as f64).cos())
        .collect()
}

/// Number of `nfft`-sample windows with 50% overlap in `len` samples (`len >= nfft`).
fn window_count(len: usize, nfft: usize) -> usize {
    let overlap = nfft / 2;
    (len - overlap) / (nfft - overlap)
}

/// Sum of the one-sided window spectra of one axis, each of length `nfft / 2 + 1`, and the
/// number of windows summed.
pub(crate) fn welch_sum(x: &[f64], fs: f64, nfft: usize, window: &[f64]) -> (Vec<f64>, usize) {
    let scale = 1.0 / window.iter().map(|w| w * w).sum::<f64>();
    let step = nfft - nfft / 2;
    let n_windows = window_count(x.len(), nfft);

    let mut planner = RealFftPlanner::<f64>::new();
    let fft = planner.plan_fft_forward(nfft);
    let mut input = fft.make_input_vec();
    let mut output = fft.make_output_vec();
    let mut scratch = fft.make_scratch_vec();
    let bins = nfft / 2 + 1;
    let mut acc = vec![0.0; bins];

    for w in 0..n_windows {
        let seg = &x[w * step..w * step + nfft];
        let mean = seg.iter().sum::<f64>() / nfft as f64;
        for (i, v) in input.iter_mut().enumerate() {
            *v = window[i] * (seg[i] - mean);
        }
        fft.process_with_scratch(&mut input, &mut output, &mut scratch)
            .expect("buffers are sized by the planner");
        for (k, c) in output.iter().enumerate() {
            let mut p = c.norm_sqr() * (scale / fs);
            if k != 0 && k != bins - 1 {
                p *= 2.0;
            }
            acc[k] += p;
        }
    }
    (acc, n_windows)
}

/// Welch PSD of one axis; returns one-sided PSD of length `nfft / 2 + 1`.
pub(crate) fn welch(x: &[f64], fs: f64, nfft: usize, window: &[f64]) -> Vec<f64> {
    let (acc, n_windows) = welch_sum(x, fs, nfft, window);
    acc.iter().map(|v| v / n_windows as f64).collect()
}

/// The usual Welch window length: the power of two above `fs * WINDOW_T_SEC - 1`.
///
/// `target` is that value, already checked to be at least 1.
fn usual_window_from_target(target: f64) -> usize {
    let bit_length = (usize::BITS - (target as usize).leading_zeros()) as usize;
    1usize << bit_length
}

/// The usual Welch window length for sample rate `fs`, or `None` when the rate is too low.
pub(crate) fn usual_window(fs: f64) -> Option<usize> {
    let target = fs * WINDOW_T_SEC - 1.0;
    (target >= 1.0).then(|| usual_window_from_target(target))
}

/// The most, in Hz, that a sweep may move inside one Welch window of the damping estimate. A
/// longer window sharpens the peak only while the sweep stays still enough: at 1.28 Hz of sweep
/// per window a synthetic resonator was read well, at 2.56 Hz the reading broke down.
pub const MAX_SWEEP_SMEAR_HZ: f64 = 1.3;

/// The Welch window length of the damping estimate: twice the usual one, when a sweep at
/// `sweep_rate` Hz/s moves no more than [`MAX_SWEEP_SMEAR_HZ`] inside it. `None` for an unknown
/// or unusable rate and for a window the sweep would blur.
pub(crate) fn damping_window(fs: f64, sweep_rate: Option<f64>) -> Option<usize> {
    let rate = sweep_rate.filter(|r| r.is_finite() && *r > 0.0)?;
    let window = usual_window(fs)? * 2;
    (window as f64 / fs * rate <= MAX_SWEEP_SMEAR_HZ).then_some(window)
}

/// Checks that the columns agree and the values are usable; returns the sample rate `n / span`.
fn validated_rate(s: &RawSamples) -> Result<f64, CoreError> {
    let n = s.t.len();
    if s.x.len() != n || s.y.len() != n || s.z.len() != n {
        return Err(CoreError::MismatchedColumns);
    }
    if n == 0 {
        return Err(CoreError::TooFewSamples { have: 0, need: 1 });
    }
    if !strictly_increasing(&s.t) || n < 2 {
        return Err(CoreError::InvalidTimestamps);
    }
    if [&s.x, &s.y, &s.z]
        .iter()
        .any(|c| c.iter().any(|v| !v.is_finite()))
    {
        return Err(CoreError::NonFiniteSample);
    }

    let span = s.t[n - 1] - s.t[0];
    let fs = n as f64 / span;
    if !(span.is_finite() && fs.is_finite() && fs > 0.0) {
        return Err(CoreError::InvalidTimestamps);
    }
    Ok(fs)
}

fn sum_stretches(
    s: &RawSamples,
    stretches: &[Range<usize>],
    nfft: usize,
    fs: f64,
    window: &[f64],
) -> Result<([Vec<f64>; 3], usize), CoreError> {
    let bins = nfft / 2 + 1;
    let n = s.t.len();
    let mut sums = [vec![0.0; bins], vec![0.0; bins], vec![0.0; bins]];
    let mut total = 0usize;
    for r in stretches {
        let mut stretch_windows = 0usize;
        if r.start > r.end || r.end > n {
            return Err(CoreError::InvalidParameter(format!(
                "stretch {}..{} is outside the {n} samples",
                r.start, r.end
            )));
        }
        if r.len() < nfft {
            return Err(CoreError::TooFewSamples {
                have: r.len(),
                need: nfft,
            });
        }
        for (sum, col) in sums.iter_mut().zip([&s.x, &s.y, &s.z]) {
            let (acc, windows) = welch_sum(&col[r.clone()], fs, nfft, window);
            stretch_windows = windows;
            for (a, b) in sum.iter_mut().zip(&acc) {
                *a += b;
            }
        }
        total += stretch_windows;
    }
    Ok((sums, total))
}

fn sample_window(n: usize, fs: f64) -> Result<usize, CoreError> {
    let target = fs * WINDOW_T_SEC - 1.0;
    if target < 1.0 {
        return Err(CoreError::InvalidTimestamps);
    }
    if target >= n as f64 {
        return Err(CoreError::TooFewSamples {
            have: n,
            need: n + 1,
        });
    }
    let m = usual_window_from_target(target);
    if n <= m {
        return Err(CoreError::TooFewSamples {
            have: n,
            need: m + 1,
        });
    }

    Ok(m)
}

impl CalibrationData {
    /// Computes the PSD of a recording as Klipper's `calc_freq_response` does.
    ///
    /// # Errors
    /// Mismatched columns, fewer samples than one window, non-finite or non-increasing
    /// timestamps, and non-finite samples are rejected.
    pub fn from_samples(name: &str, s: &RawSamples) -> Result<Self, CoreError> {
        let fs = validated_rate(s)?;
        let m = sample_window(s.t.len(), fs)?;

        let window = kaiser(m, 6.0);
        let psd_x = welch(&s.x, fs, m, &window);
        let psd_y = welch(&s.y, fs, m, &window);
        let psd_z = welch(&s.z, fs, m, &window);
        let psd_sum = (0..psd_x.len())
            .map(|i| psd_x[i] + psd_y[i] + psd_z[i])
            .collect();

        let val = 1.0 / (m as f64 * (1.0 / fs));
        let freq_bins = (0..psd_x.len()).map(|k| k as f64 * val).collect();
        Ok(Self {
            name: name.to_owned(),
            freq_bins,
            psd_x,
            psd_y,
            psd_z,
            psd_sum,
            normalized: false,
        })
    }

    /// The normalised PSD the damping ratio is estimated from: the whole recording with the
    /// window of [`damping_window`]. `None` when the sweep rate does not allow a longer window, or
    /// the recording is too short or unusable for it.
    pub(crate) fn damping_spectrum(
        name: &str,
        s: &RawSamples,
        sweep_rate: Option<f64>,
    ) -> Option<Self> {
        let nfft = damping_window(validated_rate(s).ok()?, sweep_rate)?;
        let whole = 0..s.t.len();
        let mut data = Self::from_stretches(name, s, std::slice::from_ref(&whole), nfft).ok()?;
        data.normalize_to_frequencies();
        Some(data)
    }

    /// Computes the PSD from the Welch windows of several stretches of a recording, averaged
    /// over all windows. The sample rate is `n / span` of the whole recording.
    ///
    /// # Errors
    /// An empty `stretches` list, an `nfft` that is not a power of two, or a stretch outside
    /// the recording is `InvalidParameter`; a stretch shorter than `nfft` is `TooFewSamples`.
    /// The recording is validated as in [`from_samples`](Self::from_samples).
    pub fn from_stretches(
        name: &str,
        s: &RawSamples,
        stretches: &[Range<usize>],
        nfft: usize,
    ) -> Result<Self, CoreError> {
        if stretches.is_empty() {
            return Err(CoreError::InvalidParameter("no stretches given".to_owned()));
        }
        if !nfft.is_power_of_two() || nfft < 2 {
            return Err(CoreError::InvalidParameter(format!(
                "window length {nfft} is not a power of two"
            )));
        }
        let fs = validated_rate(s)?;
        let window = kaiser(nfft, 6.0);
        let bins = nfft / 2 + 1;
        let (sums, total) = sum_stretches(s, stretches, nfft, fs, &window)?;
        let [psd_x, psd_y, psd_z] =
            sums.map(|v| v.iter().map(|p| p / total as f64).collect::<Vec<f64>>());
        let psd_sum = (0..bins).map(|i| psd_x[i] + psd_y[i] + psd_z[i]).collect();
        let val = 1.0 / (nfft as f64 * (1.0 / fs));
        let freq_bins = (0..bins).map(|k| k as f64 * val).collect();
        Ok(Self {
            name: name.to_owned(),
            freq_bins,
            psd_x,
            psd_y,
            psd_z,
            psd_sum,
            normalized: false,
        })
    }

    /// Whether [`normalize_to_frequencies`](Self::normalize_to_frequencies) has been applied.
    pub fn is_normalized(&self) -> bool {
        self.normalized
    }

    /// Divides each PSD by frequency and suppresses low-frequency noise (Klipper's
    /// `normalize_to_frequencies`). Applying it again has no effect.
    pub fn normalize_to_frequencies(&mut self) {
        if self.normalized {
            return;
        }
        for psd in [
            &mut self.psd_sum,
            &mut self.psd_x,
            &mut self.psd_y,
            &mut self.psd_z,
        ] {
            for (p, &f) in psd.iter_mut().zip(&self.freq_bins) {
                *p /= f + 0.1;
                if f < 2.0 * MIN_FREQ {
                    *p *= (-((2.0 * MIN_FREQ / (f + 0.1)).powi(2)) + 1.0).exp();
                }
            }
        }
        self.normalized = true;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_damping_window_is_twice_the_usual_one_for_a_slow_enough_sweep() {
        assert_eq!(damping_window(3200.0, Some(1.0)), Some(4096));
        assert_eq!(damping_window(1600.0, Some(1.0)), Some(2048));
        assert_eq!(damping_window(400.0, Some(1.0)), Some(512));
        assert_eq!(damping_window(3200.0, Some(0.5)), Some(4096));
        assert_eq!(damping_window(3200.0, Some(2.0)), None);
        assert_eq!(damping_window(3200.0, None), None);
        assert_eq!(damping_window(3200.0, Some(0.0)), None);
        assert_eq!(damping_window(3200.0, Some(f64::NAN)), None);
        // A rate whose usual window is 0.8 s doubles to 1.6 s, which a 1 Hz/s sweep blurs.
        assert_eq!(damping_window(2500.0, Some(1.0)), None);
        assert_eq!(damping_window(3.0, Some(1.0)), None);
    }

    const RATE: f64 = 400.0;
    const NFFT: usize = 256;

    /// A recording of `n` samples at `RATE` whose amplitude is `amp(i)`.
    fn recording(n: usize, amp: impl Fn(usize) -> f64) -> RawSamples {
        let wave =
            |i: usize, f: f64| amp(i) * (2.0 * std::f64::consts::PI * f * i as f64 / RATE).sin();
        RawSamples {
            t: (0..n).map(|i| i as f64 / RATE).collect(),
            x: (0..n).map(|i| wave(i, 37.0)).collect(),
            y: (0..n).map(|i| wave(i, 61.0)).collect(),
            z: (0..n).map(|i| wave(i, 83.0)).collect(),
        }
    }

    fn assert_close(a: &[f64], b: &[f64]) {
        assert_eq!(a.len(), b.len());
        for (p, q) in a.iter().zip(b) {
            assert!(
                (p - q).abs() <= 1e-12 * p.abs().max(q.abs()).max(1e-300),
                "{p} vs {q}"
            );
        }
    }

    #[test]
    fn one_stretch_equals_the_whole_recording_psd() {
        let s = recording(3 * NFFT, |i| 1.0 + (i % 7) as f64);
        let whole = CalibrationData::from_samples("w", &s).unwrap();
        let one =
            CalibrationData::from_stretches("w", &s, std::slice::from_ref(&(0..s.len())), NFFT)
                .unwrap();
        assert_close(&whole.psd_sum, &one.psd_sum);
        assert_close(&whole.psd_x, &one.psd_x);
        assert_close(&whole.freq_bins, &one.freq_bins);
    }

    #[test]
    fn two_stretches_average_their_windows() {
        let s = recording(1200, |i| if i < 600 { 1.0 } else { 4.0 });
        let a = 0..600;
        let b = 600..1200;
        let windows = |r: &Range<usize>| window_count(r.len(), NFFT);
        let (wa, wb) = (windows(&a) as f64, windows(&b) as f64);
        let pa = CalibrationData::from_stretches("a", &s, std::slice::from_ref(&a), NFFT).unwrap();
        let pb = CalibrationData::from_stretches("b", &s, std::slice::from_ref(&b), NFFT).unwrap();
        let both = CalibrationData::from_stretches("ab", &s, &[a, b], NFFT).unwrap();
        let expected: Vec<f64> = pa
            .psd_sum
            .iter()
            .zip(&pb.psd_sum)
            .map(|(x, y)| (x * wa + y * wb) / (wa + wb))
            .collect();
        assert_close(&expected, &both.psd_sum);
    }

    #[test]
    fn a_short_stretch_is_an_error() {
        let s = recording(1200, |_| 1.0);
        let err = CalibrationData::from_stretches("s", &s, &[0..600, 700..700 + NFFT - 1], NFFT)
            .unwrap_err();
        assert!(matches!(err, CoreError::TooFewSamples { .. }), "{err:?}");
    }

    #[test]
    fn a_stretch_outside_the_recording_is_invalid() {
        let s = recording(1200, |_| 1.0);
        let err = CalibrationData::from_stretches("s", &s, std::slice::from_ref(&(0..2000)), NFFT)
            .unwrap_err();
        assert!(matches!(err, CoreError::InvalidParameter(_)), "{err:?}");
    }

    #[test]
    fn an_empty_list_or_odd_nfft_is_invalid() {
        let s = recording(1200, |_| 1.0);
        assert!(matches!(
            CalibrationData::from_stretches("s", &s, &[], NFFT),
            Err(CoreError::InvalidParameter(_))
        ));
        assert!(matches!(
            CalibrationData::from_stretches("s", &s, std::slice::from_ref(&(0..600)), 300),
            Err(CoreError::InvalidParameter(_))
        ));
    }
}
