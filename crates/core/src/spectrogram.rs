//! The time-frequency map Shake&Tune draws under its shaper graph (`compute_spectrogram`, at the
//! commit pinned in `docs/specs/shaketune-deviations.md`).
//!
//! Each segment of the recording gets the same window length as the PSD and 50% overlap. Its
//! mean is removed, a Kaiser window applied, and the power spectra of the three axes are added.
//! The result is the raw PSD of each segment. It is not divided by frequency and has no
//! low-frequency suppression, unlike the normalised PSD of the shaper graph.

use std::sync::Arc;

use realfft::num_complex::Complex;
use realfft::{RealFftPlanner, RealToComplex};
use serde::{Deserialize, Serialize};

use crate::eligibility::DatasetInput;
use crate::error::CoreError;
use crate::numeric::{percentile_sorted, strictly_increasing};
use crate::psd::{WINDOW_T_SEC, kaiser};
use crate::samples::RawSamples;

/// Percent of the matrix below the colour floor.
const FLOOR_PERCENT: f64 = 5.0;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct Spectrogram {
    /// Frequency of each column in Hz, from 0 up to the requested maximum.
    pub freq_bins: Vec<f64>,
    /// Time of each row in seconds from the start of the recording.
    pub times: Vec<f64>,
    /// One row per entry of `times`, one value per entry of `freq_bins`.
    pub power: Vec<Vec<f64>>,
    /// The lower end of the colour scale, from the whole matrix including the frequencies not
    /// returned.
    pub floor: f64,
    pub max: f64,
}

/// `percent` of `values` the way numpy computes it, interpolating linearly between ranks. `None`
/// for no values.
pub fn percentile(values: &[f64], percent: f64) -> Option<f64> {
    if values.is_empty() {
        return None;
    }
    let mut sorted = values.to_vec();
    sorted.sort_by(f64::total_cmp);
    Some(percentile_sorted(&sorted, percent))
}

/// Shake&Tune's spectrogram of `samples`, keeping the frequencies up to `max_freq`.
///
/// # Errors
/// The checks of [`crate::CalibrationData::from_samples`] (mismatched columns, bad timestamps,
/// non-finite samples), [`CoreError::TooFewSamples`] for a recording shorter than one segment and
/// [`CoreError::FlatSignal`] for one with no power at all.
pub fn spectrogram(samples: &RawSamples, max_freq: f64) -> Result<Spectrogram, CoreError> {
    let (fs, nperseg) = spectrogram_window(samples)?;
    let (matrix, step, bins) = spectrogram_matrix(samples, fs, nperseg);
    let (floor, max) = colour_limits(&matrix)?;
    let width = 1.0 / (nperseg as f64 * (1.0 / fs));
    let freq_bins: Vec<f64> = (0..bins)
        .map(|k| k as f64 * width)
        .take_while(|f| *f <= max_freq)
        .collect();
    let times = (0..matrix.len())
        .map(|i| (i * step) as f64 / fs + nperseg as f64 / (2.0 * fs))
        .collect();
    let power = matrix
        .into_iter()
        .map(|mut row| {
            row.truncate(freq_bins.len());
            row
        })
        .collect();
    Ok(Spectrogram {
        freq_bins,
        times,
        power,
        floor,
        max,
    })
}

fn spectrogram_window(samples: &RawSamples) -> Result<(f64, usize), CoreError> {
    let n = samples.t.len();
    if [&samples.x, &samples.y, &samples.z]
        .iter()
        .any(|c| c.len() != n)
    {
        return Err(CoreError::MismatchedColumns);
    }
    if n == 0 {
        return Err(CoreError::TooFewSamples { have: 0, need: 1 });
    }
    if !strictly_increasing(&samples.t) || n < 2 {
        return Err(CoreError::InvalidTimestamps);
    }
    if [&samples.x, &samples.y, &samples.z]
        .iter()
        .any(|c| c.iter().any(|v| !v.is_finite()))
    {
        return Err(CoreError::NonFiniteSample);
    }
    let span = samples.t[n - 1] - samples.t[0];
    let fs = n as f64 / span;
    let target = fs * WINDOW_T_SEC - 1.0;
    if !(span.is_finite() && fs.is_finite() && fs > 0.0) || target < 1.0 {
        return Err(CoreError::InvalidTimestamps);
    }
    let bit_length = (usize::BITS - (target as usize).leading_zeros()) as usize;
    let nperseg = 1usize << bit_length;
    if n < nperseg {
        return Err(CoreError::TooFewSamples {
            have: n,
            need: nperseg,
        });
    }
    Ok((fs, nperseg))
}

/// The windowed FFT of one segment, with its buffers kept between calls.
struct SegmentTransform {
    fft: Arc<dyn RealToComplex<f64>>,
    window: Vec<f64>,
    scale: f64,
    input: Vec<f64>,
    output: Vec<Complex<f64>>,
    scratch: Vec<Complex<f64>>,
}

impl SegmentTransform {
    fn new(nperseg: usize, fs: f64) -> Self {
        let window = kaiser(nperseg, 6.0);
        let scale = 1.0 / (fs * window.iter().map(|w| w * w).sum::<f64>());
        let fft = RealFftPlanner::<f64>::new().plan_fft_forward(nperseg);
        Self {
            input: fft.make_input_vec(),
            output: fft.make_output_vec(),
            scratch: fft.make_scratch_vec(),
            fft,
            window,
            scale,
        }
    }

    /// Adds the one-sided power of the mean-removed `segment` to `row`.
    fn add_power(&mut self, segment: &[f64], row: &mut [f64]) {
        let mean = segment.iter().sum::<f64>() / segment.len() as f64;
        for (k, v) in self.input.iter_mut().enumerate() {
            *v = self.window[k] * (segment[k] - mean);
        }
        self.fft
            .process_with_scratch(&mut self.input, &mut self.output, &mut self.scratch)
            .expect("buffers are sized by the planner");
        let last = row.len() - 1;
        for (k, c) in self.output.iter().enumerate() {
            let mut power = c.norm_sqr() * self.scale;
            if k != 0 && k != last {
                power *= 2.0;
            }
            row[k] += power;
        }
    }
}

fn spectrogram_matrix(
    samples: &RawSamples,
    fs: f64,
    nperseg: usize,
) -> (Vec<Vec<f64>>, usize, usize) {
    let n = samples.t.len();
    let step = nperseg - nperseg / 2;
    let segments = 1 + (n - nperseg) / step;
    let bins = nperseg / 2 + 1;
    let mut transform = SegmentTransform::new(nperseg, fs);

    let mut matrix: Vec<Vec<f64>> = Vec::with_capacity(segments);
    for i in 0..segments {
        let mut row = vec![0.0; bins];
        for axis in [&samples.x, &samples.y, &samples.z] {
            transform.add_power(&axis[i * step..i * step + nperseg], &mut row);
        }
        matrix.push(row);
    }

    (matrix, step, bins)
}

fn colour_limits(matrix: &[Vec<f64>]) -> Result<(f64, f64), CoreError> {
    let all: Vec<f64> = matrix.iter().flatten().copied().collect();
    let max = all.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    if max.is_nan() || max <= 0.0 {
        return Err(CoreError::FlatSignal);
    }
    let mut floor = percentile(&all, FLOOR_PERCENT).expect("a matrix has values");
    if floor <= 0.0 {
        // Shake&Tune's log colour scale fails for a floor of zero, so it has none to match.
        floor = all
            .iter()
            .copied()
            .filter(|v| *v > 0.0)
            .fold(f64::INFINITY, f64::min);
    }
    Ok((floor, max))
}

/// The spectrogram of one dataset. Its samples are cut to its time window, as `analyze` cuts them.
///
/// # Errors
/// The input's own load error as [`CoreError::InvalidParameter`], a window with no samples, and
/// the errors of [`spectrogram`].
pub fn spectrogram_of(input: &DatasetInput, max_freq: f64) -> Result<Spectrogram, CoreError> {
    if let Some(message) = &input.load_error {
        return Err(CoreError::InvalidParameter(message.clone()));
    }
    match &input.window {
        Some(window) => {
            let kept = input.samples.window(window.clone())?;
            spectrogram(&input.samples.slice(kept), max_freq)
        }
        None => spectrogram(&input.samples, max_freq),
    }
}
