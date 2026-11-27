//! The constant-speed stretches of real vibrations steps (whole step windows of a CoreXY printer,
//! ADXL345 at 3200 Hz, acceleration 3000, size 100, maximum velocity 400).

mod common;

use common::{parse_csv, unzstd};
use wobblescope_core::vibrations::{MoveProfile, constant_speed_stretches};

const ACCEL: f64 = 3000.0;
const TOLERANCE_S: f64 = 0.1;

fn check(name: &str, bytes: &[u8], profile: MoveProfile) {
    let samples = parse_csv(&unzstd(bytes));
    let rate = (samples.len() - 1) as f64 / (samples.t[samples.len() - 1] - samples.t[0]);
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
        },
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
        },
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
        },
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
        },
    );
}
