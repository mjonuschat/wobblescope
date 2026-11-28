//! The speed curves are smoothed over a width in mm/s, so the speed increment of a run only sets
//! the resolution. The reference keeps Shake&Tune's 15 grid points.

use wobblescope_core::RawSamples;
use wobblescope_core::vibrations::{
    Grid, Kinematics, StepInput, VibrationsParams, VibrationsResult, analyze_chip,
    analyze_chip_as_reference, speed_powers, speed_powers_as_reference,
};

const RATE: f64 = 400.0;
const SAMPLES: usize = 1024;
const TONE_HZ: f64 = 50.0;
const HIGHEST: f64 = 160.0;

/// The vibration energy every direction has at `speed`: a floor and three bumps.
fn energy_at(speed: f64) -> f64 {
    let bump = |centre: f64, width: f64, height: f64| {
        height * (-((speed - centre) / width).powi(2) / 2.0).exp()
    };
    1.0 + bump(40.0, 4.0, 10.0) + bump(110.0, 6.0, 12.0) + bump(150.0, 3.0, 8.0)
}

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

fn run_speeds(increment: f64) -> Vec<f64> {
    let count = (HIGHEST / increment).round() as usize;
    (1..=count).map(|i| i as f64 * increment).collect()
}

fn params() -> VibrationsParams {
    VibrationsParams {
        max_freq: 200.0,
        kinematics: Kinematics::Cartesian,
    }
}

fn app(increment: f64) -> VibrationsResult {
    analyze_chip(&steps(&run_speeds(increment)), &params()).unwrap()
}

fn reference(increment: f64) -> VibrationsResult {
    analyze_chip_as_reference(&steps(&run_speeds(increment)), &params()).unwrap()
}

/// The largest relative gap between two runs' smoothed maximum curves, read at the speeds of
/// the coarser run.
fn gap(coarse: &VibrationsResult, fine: &VibrationsResult) -> f64 {
    let at = |r: &VibrationsResult, speed: f64| {
        let nearest = r
            .speeds
            .iter()
            .enumerate()
            .min_by(|a, b| (a.1 - speed).abs().total_cmp(&(b.1 - speed).abs()))
            .unwrap()
            .0;
        r.speed_max[nearest]
    };
    coarse
        .speeds
        .iter()
        .enumerate()
        .skip(8)
        .take(coarse.speeds.len() - 16)
        .map(|(i, s)| {
            let (c, f) = (coarse.speed_max[i], at(fine, *s));
            (c - f).abs() / c.max(f)
        })
        .fold(0.0, f64::max)
}

fn grid_of(speeds: usize, lowest: f64, highest: f64) -> Grid {
    let count = 6 * speeds;
    let speeds: Vec<f64> = (0..count)
        .map(|i| lowest + (highest - lowest) * i as f64 / (count - 1) as f64)
        .collect();
    let data = (0..4)
        .map(|a| {
            speeds
                .iter()
                .map(|s| 1.0 + (a as f64 + 1.0) * (s / 20.0).sin().abs())
                .collect()
        })
        .collect();
    Grid {
        angles: vec![0.0, 90.0, 180.0, 270.0],
        speeds,
        data,
    }
}

#[test]
fn the_default_grid_keeps_shaketunes_fifteen_point_average() {
    let grid = grid_of(100, 2.0, 200.0);
    assert_eq!(speed_powers(&grid), speed_powers_as_reference(&grid));
}

#[test]
fn the_smoothed_curves_do_not_depend_on_the_speed_increment() {
    let (coarse, fine) = (app(2.0), app(1.0));
    let (reference_coarse, reference_fine) = (reference(2.0), reference(1.0));
    let ours = gap(&coarse, &fine);
    let theirs = gap(&reference_coarse, &reference_fine);
    assert!(ours < 0.05, "app gap {ours}");
    assert!(
        theirs > 2.0 * ours,
        "reference gap {theirs}, app gap {ours}"
    );
}

#[test]
fn a_very_coarse_grid_still_smooths_over_at_least_one_point() {
    let grid = grid_of(3, 2.0, 200.0);
    let curves = speed_powers(&grid);
    assert_eq!(curves.max.len(), grid.speeds.len());
    assert!(curves.metric.iter().all(|m| m.is_finite()));
}
