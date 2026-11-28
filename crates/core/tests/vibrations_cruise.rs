//! The constant-speed stretches of real vibrations steps (whole step windows of a CoreXY printer,
//! ADXL345 at 3200 Hz, acceleration 3000, size 100, maximum velocity 400).

mod common;

use common::{parse_csv, unzstd};
use wobblescope_core::samples::RawSamples;
use wobblescope_core::vibrations::{MoveProfile, constant_speed_stretches, full_window_seconds};

const ACCEL: f64 = 3000.0;
const TOLERANCE_S: f64 = 0.1;
/// The least RMS of the last stretch against the idle level for a step with a clear cruise.
const QUIET_RATIO: f64 = 2.5;
/// Time after the deceleration that the tail check leaves for the vibration to settle.
const SETTLE_S: f64 = 0.05;

/// RMS of the mean-removed three-axis magnitude over a sample range.
fn rms(samples: &RawSamples, from: usize, to: usize) -> f64 {
    let n = (to - from) as f64;
    let mean = |axis: &[f64]| axis[from..to].iter().sum::<f64>() / n;
    let (mx, my, mz) = (mean(&samples.x), mean(&samples.y), mean(&samples.z));
    let power: f64 = (from..to)
        .map(|i| {
            (samples.x[i] - mx).powi(2) + (samples.y[i] - my).powi(2) + (samples.z[i] - mz).powi(2)
        })
        .sum();
    (power / n).sqrt()
}

/// What the half second before the first stretch is expected to be, against the stretch itself.
#[derive(Clone, Copy)]
enum Before {
    /// Quieter: the stretch starts after the ramp of the first stroke.
    Quieter,
    /// Louder: the cruise is quieter than the positioning move that ends where the stretch starts
    /// (speed 2).
    Louder,
}

/// `min_ratio` is the least RMS of the last stretch against the idle level.
fn check(name: &str, bytes: &[u8], profile: MoveProfile, min_ratio: f64, before_it: Before) {
    let samples = parse_csv(&unzstd(bytes));
    let rate = (samples.len() - 1) as f64 / (samples.t[samples.len() - 1] - samples.t[0]);
    let n = samples.len();
    let ranges = constant_speed_stretches(&samples, &profile).unwrap();
    assert_eq!(ranges.len() as u32, profile.moves, "{name}: stretches");
    for range in &ranges {
        let seconds = range.len() as f64 / rate;
        common::log(&format!(
            "{name}: stretch {seconds:.3} s against cruise {:.3} s",
            profile.cruise_s
        ));
        assert!(
            (seconds - profile.cruise_s).abs() <= TOLERANCE_S,
            "{name}: stretch {seconds} s, cruise {} s",
            profile.cruise_s
        );
    }

    let at = |seconds: f64| (seconds * rate).round() as usize;
    let idle = rms(&samples, n - at(0.3) + at(0.05), n);
    let first = ranges.first().unwrap();
    let last = ranges.last().unwrap();

    let ratio = rms(&samples, last.start, last.end) / idle;
    common::log(&format!("{name}: last stretch is {ratio:.2} times idle"));
    assert!(ratio > min_ratio, "{name}: last stretch {ratio} times idle");

    let settled = last.end + at(profile.ramp_s + SETTLE_S);
    let tail = rms(&samples, settled, n) / idle;
    assert!(tail <= 1.5, "{name}: tail is {tail} times idle");

    let before = rms(&samples, first.start.saturating_sub(at(0.5)), first.start);
    let inside = rms(&samples, first.start, first.end);
    common::log(&format!(
        "{name}: first stretch starts at {:.3} s, 0.5 s before it {before:.1}, inside {inside:.1}",
        first.start as f64 / rate
    ));
    match before_it {
        Before::Quieter => assert!(before <= inside, "{name}: before {before}, inside {inside}"),
        Before::Louder => assert!(before > inside, "{name}: before {before}, inside {inside}"),
    }
}

#[test]
fn speed_2_holds_its_long_positioning_move_apart() {
    check(
        "v2",
        include_bytes!("data/real/vib_a0_v2.csv.zst"),
        MoveProfile {
            moves: 2,
            ramp_s: 2.0 / ACCEL,
            cruise_s: (21.6 - 4.0 / ACCEL) / 2.0,
            pause_s: 0.3,
        },
        1.5,
        Before::Louder,
    );
}

#[test]
fn speed_20_finds_both_strokes() {
    check(
        "v20",
        include_bytes!("data/real/vib_a0_v20.csv.zst"),
        MoveProfile {
            moves: 2,
            ramp_s: 20.0 / ACCEL,
            cruise_s: (36.0 - 400.0 / ACCEL) / 20.0,
            pause_s: 0.3,
        },
        QUIET_RATIO,
        Before::Quieter,
    );
}

#[test]
fn speed_100_finds_both_strokes() {
    check(
        "v100",
        include_bytes!("data/real/vib_a0_v100.csv.zst"),
        MoveProfile {
            moves: 2,
            ramp_s: 1.0 / 30.0,
            cruise_s: (100.0 - 10000.0 / ACCEL) / 100.0,
            pause_s: 0.3,
        },
        QUIET_RATIO,
        Before::Quieter,
    );
}

#[test]
fn speed_200_finds_all_four_strokes() {
    check(
        "v200",
        include_bytes!("data/real/vib_a0_v200.csv.zst"),
        MoveProfile {
            moves: 4,
            ramp_s: 200.0 / ACCEL,
            cruise_s: (100.0 - 40000.0 / ACCEL) / 200.0,
            pause_s: 0.3,
        },
        QUIET_RATIO,
        Before::Quieter,
    );
}

#[test]
fn full_window_seconds_is_the_usual_window_over_the_rate() {
    assert_eq!(full_window_seconds(3200.0), Some(2048.0 / 3200.0));
    assert_eq!(full_window_seconds(1600.0), Some(1024.0 / 1600.0));
    assert_eq!(full_window_seconds(1.0), None);
}
