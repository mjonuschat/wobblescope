//! Per-step PSDs and energies: the first loop of `VibrationsComputation.compute`.

use std::ops::Range;

use crate::error::CoreError;
use crate::numeric::{interp, trapz};
use crate::psd::CalibrationData;
use crate::samples::RawSamples;

use super::cruise::stretch_window;

#[derive(Debug, Clone, PartialEq)]
pub struct StepInput {
    /// Movement angle in degrees.
    pub angle: f64,
    /// Movement speed in mm/s.
    pub speed: f64,
    pub samples: RawSamples,
    /// Sample ranges of the constant-speed stretches to analyse. Empty means the whole recording.
    pub stretches: Vec<Range<usize>>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct StepPsd {
    /// Movement angle in degrees.
    pub angle: f64,
    /// Movement speed in mm/s.
    pub speed: f64,
    /// The summed X, Y and Z PSD interpolated on the target frequencies.
    pub psd: Vec<f64>,
    /// Trapezoid integral of the summed PSD up to the maximum frequency, over the step's own bins.
    pub energy: f64,
    /// Trapezoid integral of the summed PSD above the maximum frequency, up to the highest bin of
    /// the step's own spectrum.
    pub energy_above: f64,
}

/// The spectrum of a step: the whole recording without stretches, else the Welch windows of its
/// stretches at the largest window the shortest one allows.
fn step_spectrum(step: &StepInput) -> Result<CalibrationData, CoreError> {
    let Some(shortest) = step.stretches.iter().map(Range::len).min() else {
        return CalibrationData::from_samples("", &step.samples);
    };
    let span = match (step.samples.t.first(), step.samples.t.last()) {
        (Some(first), Some(last)) => last - first,
        _ => 0.0,
    };
    let fs = step.samples.t.len() as f64 / span;
    let nfft = stretch_window(fs, shortest).ok_or_else(|| {
        CoreError::InvalidParameter(format!(
            "the step at {} degrees and {} mm/s has no constant-speed stretch long enough for a \
             Welch window",
            step.angle, step.speed
        ))
    })?;
    CalibrationData::from_stretches("", &step.samples, &step.stretches, nfft)
}

/// The target frequencies and the spectrum of every step.
///
/// The target frequencies are the bins of the first step up to `max_freq`. A later step with the
/// same angle and speed replaces the earlier one in place, as the dictionary Shake&Tune keeps does.
///
/// # Errors
/// [`CoreError::InvalidParameter`] when there are no steps, and whatever
/// [`CalibrationData::from_samples`] rejects in a recording.
pub fn step_psds(
    steps: &[StepInput],
    max_freq: f64,
) -> Result<(Vec<f64>, Vec<StepPsd>), CoreError> {
    if steps.is_empty() {
        return Err(CoreError::InvalidParameter(
            "the vibrations profile needs at least one step".into(),
        ));
    }
    let mut target_freqs: Vec<f64> = Vec::new();
    let mut out: Vec<StepPsd> = Vec::with_capacity(steps.len());
    for (index, step) in steps.iter().enumerate() {
        let entry = analyze_step(step, index, max_freq, &mut target_freqs)?;
        match out
            .iter_mut()
            .find(|e| e.angle == step.angle && e.speed == step.speed)
        {
            Some(existing) => *existing = entry,
            None => out.push(entry),
        }
    }
    Ok((target_freqs, out))
}

fn analyze_step(
    step: &StepInput,
    index: usize,
    max_freq: f64,
    target_freqs: &mut Vec<f64>,
) -> Result<StepPsd, CoreError> {
    let data = step_spectrum(step)?;
    let keep = data
        .freq_bins
        .iter()
        .take_while(|f| **f <= max_freq)
        .count();
    let freqs = &data.freq_bins[..keep];
    let psd_sum = &data.psd_sum[..keep];
    // The bin at the top of the range closes the integral above it, as it does below.
    let above_from = keep.saturating_sub(1);
    let energy_above = trapz(&data.psd_sum[above_from..], &data.freq_bins[above_from..]);
    if index == 0 {
        *target_freqs = freqs.to_vec();
    }
    let entry = StepPsd {
        angle: step.angle,
        speed: step.speed,
        psd: interp(target_freqs, freqs, psd_sum),
        energy: trapz(psd_sum, freqs),
        energy_above,
    };
    Ok(entry)
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: f64 = 400.0;

    /// A 50 Hz tone of amplitude 1 inside `quiet`, of amplitude 20 elsewhere.
    fn recording(n: usize, quiet: Range<usize>) -> RawSamples {
        let wave = |i: usize| {
            let level = if quiet.contains(&i) { 1.0 } else { 20.0 };
            level * (std::f64::consts::TAU * 50.0 * i as f64 / RATE).sin()
        };
        RawSamples {
            t: (0..n).map(|i| i as f64 / RATE).collect(),
            x: (0..n).map(wave).collect(),
            y: (0..n).map(|i| 0.5 * wave(i)).collect(),
            z: (0..n).map(|i| 0.1 * wave(i)).collect(),
        }
    }

    fn step(samples: RawSamples, stretches: &[Range<usize>]) -> StepInput {
        StepInput {
            angle: 45.0,
            speed: 80.0,
            samples,
            stretches: stretches.to_vec(),
        }
    }

    fn energy(step: StepInput) -> f64 {
        step_psds(&[step], 200.0).unwrap().1[0].energy
    }

    #[test]
    fn a_step_with_stretches_has_the_energy_of_its_stretches() {
        let whole = recording(2400, 600..1800);
        let quiet = RawSamples {
            t: whole.t[600..1800].to_vec(),
            x: whole.x[600..1800].to_vec(),
            y: whole.y[600..1800].to_vec(),
            z: whole.z[600..1800].to_vec(),
        };
        let cut = energy(step(whole.clone(), std::slice::from_ref(&(600..1800))));
        let expected = energy(step(quiet, &[]));
        assert!(
            (cut - expected).abs() <= 1e-9 * expected,
            "{cut} vs {expected}"
        );
        let uncut = energy(step(whole.clone(), &[]));
        assert!(uncut > 10.0 * cut, "{uncut} vs {cut}");
        let two = energy(step(whole, &[600..1200, 1200..1800]));
        assert!(
            (two - expected).abs() <= 0.1 * expected,
            "{two} vs {expected}"
        );
    }

    #[test]
    fn stretches_too_short_for_the_half_window_name_the_step() {
        let err = step_psds(
            &[step(
                recording(2400, 0..2400),
                std::slice::from_ref(&(0..100)),
            )],
            200.0,
        )
        .unwrap_err();
        assert!(matches!(err, CoreError::InvalidParameter(_)), "{err:?}");
        let message = err.to_string();
        assert!(
            message.contains("45") && message.contains("80"),
            "{message}"
        );
    }

    #[test]
    fn a_step_without_stretches_gives_the_whole_recording_psd() {
        let samples = recording(2400, 0..2400);
        let (freqs, steps) = step_psds(&[step(samples.clone(), &[])], 200.0).unwrap();
        let data = CalibrationData::from_samples("", &samples).unwrap();
        assert_eq!(freqs, data.freq_bins[..freqs.len()]);
        assert_eq!(steps[0].psd, data.psd_sum[..freqs.len()]);
    }

    #[test]
    fn a_half_window_is_used_when_the_shortest_stretch_needs_it() {
        let samples = recording(2400, 0..2400);
        let (freqs, _) = step_psds(&[step(samples, &[0..200, 400..800])], 200.0).unwrap();
        // 200 samples hold a window of 128, not the usual 256: bins 400 / 128 = 3.125 Hz apart.
        assert!((freqs[1] - RATE / 128.0).abs() < 0.02, "{freqs:?}");
    }
}
