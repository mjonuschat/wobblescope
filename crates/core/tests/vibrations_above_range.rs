//! The share of the vibration energy above the analysed frequency range.

use std::f64::consts::TAU;

use wobblescope_core::RawSamples;
use wobblescope_core::vibrations::{Kinematics, StepInput, VibrationsParams, analyze_chip};

const RATE: f64 = 3200.0;

/// A one-second recording of a sine at `frequency` of amplitude `level`, plus a quiet 40 Hz tone.
fn tone(frequency: f64, level: f64) -> RawSamples {
    let t: Vec<f64> = (0..3200).map(|i| f64::from(i) / RATE).collect();
    RawSamples {
        x: t.iter()
            .map(|t| (t * frequency * TAU).sin() * level)
            .collect(),
        y: t.iter().map(|t| (t * 40.0 * TAU).sin() * 0.01).collect(),
        z: vec![0.0; t.len()],
        t,
    }
}

fn run(frequency: f64, max_freq: f64) -> f64 {
    let mut steps = Vec::new();
    for angle in [0.0, 90.0] {
        for speed in [20.0, 30.0, 40.0] {
            steps.push(StepInput {
                angle,
                speed,
                samples: tone(frequency, speed),
                stretches: Vec::new(),
            });
        }
    }
    let params = VibrationsParams {
        max_freq,
        kinematics: Kinematics::Cartesian,
    };
    analyze_chip(&steps, &params).unwrap().above_range_share
}

#[test]
fn a_tone_above_the_range_is_almost_all_of_the_energy_above_it() {
    let share = run(350.0, 200.0);
    assert!(share > 0.95, "{share}");
}

#[test]
fn a_tone_inside_the_range_leaves_almost_none_above_it() {
    let share = run(150.0, 200.0);
    assert!(share < 0.05, "{share}");
}

#[test]
fn widening_the_range_to_hold_the_tone_takes_it_from_the_share() {
    assert!(run(350.0, 1000.0) < 0.05);
}
