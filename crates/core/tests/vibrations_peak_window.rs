//! The speeds-to-avoid peak window is a width in mm/s, so the speed increment of a run only sets
//! the resolution. The reference keeps Shake&Tune's counts of grid points.

use wobblescope_core::RawSamples;
use wobblescope_core::peaks::detect_peaks_relative;
use wobblescope_core::vibrations::{
    Kinematics, StepInput, VibrationsParams, VibrationsResult, analyze_chip,
    analyze_chip_as_reference,
};

const RATE: f64 = 400.0;
const SAMPLES: usize = 1024;
const TONE_HZ: f64 = 50.0;
/// Highest speed of the runs in mm/s.
const HIGHEST: f64 = 160.0;

/// The vibration energy every direction has at `speed`: a floor and four bumps of different
/// widths.
fn energy_at(speed: f64) -> f64 {
    let bump = |centre: f64, width: f64, height: f64| {
        height * (-((speed - centre) / width).powi(2) / 2.0).exp()
    };
    1.0 + bump(40.0, 4.0, 10.0)
        + bump(75.0, 2.5, 6.0)
        + bump(110.0, 6.0, 12.0)
        + bump(112.0, 1.5, 1.5)
        + bump(150.0, 3.0, 8.0)
        + bump(20.0, 10.0, 3.0)
        + bump(95.0, 12.0, 4.0)
}

/// A recording whose PSD energy follows `energy`: a tone whose power is the energy.
fn recording(energy: f64) -> RawSamples {
    let amplitude = energy.sqrt();
    let wave = |i: usize| amplitude * (std::f64::consts::TAU * TONE_HZ * i as f64 / RATE).sin();
    RawSamples {
        t: (0..SAMPLES).map(|i| i as f64 / RATE).collect(),
        x: (0..SAMPLES).map(wave).collect(),
        y: vec![0.0; SAMPLES],
        z: vec![0.0; SAMPLES],
    }
}

/// The steps of a cartesian run over `speeds` with the same energy curve at every increment.
fn steps(speeds: &[f64]) -> Vec<StepInput> {
    [0.0, 90.0]
        .into_iter()
        .flat_map(|angle| {
            speeds.iter().map(move |speed| StepInput {
                angle,
                speed: *speed,
                samples: recording(energy_at(*speed)),
                stretches: Vec::new(),
            })
        })
        .collect()
}

fn run_speeds(increment: f64, highest: f64) -> Vec<f64> {
    let count = (highest / increment).round() as usize;
    (1..=count).map(|i| i as f64 * increment).collect()
}

fn params() -> VibrationsParams {
    VibrationsParams {
        max_freq: 200.0,
        kinematics: Kinematics::Cartesian,
    }
}

fn app(speeds: &[f64]) -> VibrationsResult {
    analyze_chip(&steps(speeds), &params()).unwrap()
}

fn reference(speeds: &[f64]) -> VibrationsResult {
    analyze_chip_as_reference(&steps(speeds), &params()).unwrap()
}

fn peaks_with(result: &VibrationsResult, window: usize) -> Vec<usize> {
    let max = result
        .vibration_metric
        .iter()
        .copied()
        .fold(f64::NEG_INFINITY, f64::max);
    detect_peaks_relative(&result.vibration_metric, 0.05 * max, 0.04, window, window)
}

#[test]
fn the_default_increment_keeps_shaketunes_ten_point_window() {
    let speeds = run_speeds(2.0, HIGHEST);
    let got = app(&speeds);
    assert_eq!(got.speeds.len(), 6 * speeds.len());
    assert_eq!(got.peaks, peaks_with(&got, 10));
    let want = reference(&speeds);
    assert_eq!(got.peaks.len(), want.peaks.len());
    for (g, w) in got.peak_speeds.iter().zip(&want.peak_speeds) {
        assert!((g - w).abs() <= 1.0, "app {g} mm/s, reference {w} mm/s");
    }
    assert!(
        got.peaks.len() >= 4,
        "the fixture has its bumps: {:?}",
        got.peak_speeds
    );
}

#[test]
fn the_bad_speeds_do_not_depend_on_the_speed_increment() {
    let coarse = app(&run_speeds(2.0, HIGHEST));
    let fine = app(&run_speeds(1.0, HIGHEST));
    assert_eq!(
        coarse.peak_speeds.len(),
        fine.peak_speeds.len(),
        "{:?} {:?}",
        coarse.peak_speeds,
        fine.peak_speeds
    );
    for (c, f) in coarse.peak_speeds.iter().zip(&fine.peak_speeds) {
        assert!((c - f).abs() <= 2.0, "coarse {c} mm/s, fine {f} mm/s");
    }
}

#[test]
fn the_window_is_ten_points_at_the_default_increment_and_twenty_at_half_of_it() {
    let fine_speeds = run_speeds(1.0, HIGHEST);
    let coarse_speeds = run_speeds(2.0, HIGHEST);
    let (fine, coarse) = (app(&fine_speeds), app(&coarse_speeds));
    assert_eq!(fine.peaks, peaks_with(&fine, 20));
    assert_eq!(coarse.peaks, peaks_with(&coarse, 10));
    assert_ne!(
        peaks_with(&fine, 10),
        peaks_with(&fine, 20),
        "the fixture must react to the window size"
    );
    let (fine, coarse) = (reference(&fine_speeds), reference(&coarse_speeds));
    assert_eq!(fine.peaks, peaks_with(&fine, 10));
    assert_eq!(coarse.peaks, peaks_with(&coarse, 10));
}

#[test]
fn the_window_and_vicinity_are_at_least_one_point_on_a_very_coarse_grid() {
    // 24 points over 158 mm/s: a step of about 6.9 mm/s, so the width rounds to 0 points.
    let got = app(&[2.0, 40.0, 110.0, 160.0]);
    assert_eq!(got.speeds.len(), 24);
    assert!(got.vibration_metric.iter().all(|m| m.is_finite()));
    // Without the lower bound the window would be 0 points, which the peak detection rejects.
    assert_eq!(got.peaks, peaks_with(&got, 1));
}
