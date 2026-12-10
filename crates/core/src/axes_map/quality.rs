//! Quality assessment of an axes-map result: a port of Shake&Tune's `_validate_results`.

use super::{NoiseVerdict, Quality, QualityStatus};

/// Lowest acceptable mean detection confidence.
const MIN_CONFIDENCE: f64 = 0.5;
/// Largest acceptable angle error (degrees).
const MAX_ANGLE_ERROR: f64 = 15.0;
/// Standard gravity in mm/s^2.
const EXPECTED_GRAVITY: f64 = 9810.0;
/// Allowed relative deviation from `EXPECTED_GRAVITY`.
const GRAVITY_TOLERANCE: f64 = 0.20;
/// Noise level (mm/s^2) up to which Shake&Tune's verdict is `Fine`.
const NOISE_FINE_MAX: f64 = 350.0;
/// Noise level (mm/s^2) up to which Shake&Tune's verdict is `High`.
const NOISE_HIGH_MAX: f64 = 700.0;
/// Share of the test acceleration the noise may reach before it is a warning and the verdict is
/// `High`.
const NOISE_WARNING_SHARE: f64 = 0.3;
/// Share of the test acceleration the noise may reach before the verdict is `TooHigh`.
const NOISE_TOO_HIGH_SHARE: f64 = 0.6;

/// Index of the largest absolute component; the first wins ties, like numpy's `argmax`.
pub(crate) fn dominant_index(v: &[f64; 3]) -> usize {
    let mut best = 0;
    for k in 1..3 {
        if v[k].abs() > v[best].abs() {
            best = k;
        }
    }
    best
}

/// The parts of a validation the reference and the app read differently.
#[derive(Debug, Default, Clone, Copy)]
pub(crate) struct Checks {
    /// An axis worked out from the other two, left out of the confidence average.
    pub unmeasured: Option<usize>,
    /// The measured directions are mirrored, which the reference silently corrects.
    pub mirrored: bool,
    /// The chip's capture health already judges the reading of gravity, so this check leaves it
    /// out. The reference has no such health check and always judges it here.
    pub gravity_judged_elsewhere: bool,
}

fn gravity_warning(gravity: f64) -> Option<String> {
    let low = EXPECTED_GRAVITY * (1.0 - GRAVITY_TOLERANCE);
    let high = EXPECTED_GRAVITY * (1.0 + GRAVITY_TOLERANCE);
    // Written as a negated range so a NaN reading warns.
    (!(low <= gravity && gravity <= high)).then(|| crate::signal::gravity_note(gravity))
}

/// Check the detection against the reference's thresholds.
///
/// `gravity` and `noise` are in mm/s^2, `accel` is the commanded acceleration in mm/s^2.
/// Shake&Tune counts an unmeasured axis in the confidence average as zero and stays
/// silent about a mirrored chip.
pub(crate) fn validate(
    directions: &[[f64; 3]; 3],
    confidences: [f64; 3],
    angle_errors: [f64; 3],
    noise: f64,
    gravity: f64,
    accel: f64,
    checks: Checks,
) -> Quality {
    let mut messages = Vec::new();
    let mut status = QualityStatus::Ok;

    validate_direction_quality(
        directions,
        confidences,
        angle_errors,
        checks,
        &mut status,
        &mut messages,
    );

    if !checks.gravity_judged_elsewhere
        && let Some(message) = gravity_warning(gravity)
    {
        warn(&mut status);
        messages.push(message);
    }

    if accel != 0.0 && noise > accel * NOISE_WARNING_SHARE {
        warn(&mut status);
        messages.push(format!("The readings are very noisy ({noise:.0} mm/s²). Check that the sensor is mounted firmly"));
    }

    if status == QualityStatus::Ok {
        messages.push("Detection quality: GOOD".to_owned());
    }
    Quality { status, messages }
}

fn validate_direction_quality(
    directions: &[[f64; 3]; 3],
    confidences: [f64; 3],
    angle_errors: [f64; 3],
    checks: Checks,
    status: &mut QualityStatus,
    messages: &mut Vec<String>,
) {
    let detected = directions.map(|d| dominant_index(&d));
    if detected[0] == detected[1] || detected[0] == detected[2] || detected[1] == detected[2] {
        *status = QualityStatus::Error;
        messages.push("Two test moves look the same to the sensor".to_owned());
    }

    if checks.mirrored {
        warn(status);
        messages.push("Chip looks mirrored: check the wiring and mounting.".to_owned());
    }

    let mean_confidence = mean_measured_confidence(confidences, checks.unmeasured);
    if mean_confidence < MIN_CONFIDENCE {
        warn(status);
        messages.push(format!(
            "The sensor is only {:.0}% sure which way each move went",
            mean_confidence * 100.0
        ));
    }

    let max_angle = angle_errors
        .iter()
        .copied()
        .fold(f64::NEG_INFINITY, f64::max);
    if max_angle > MAX_ANGLE_ERROR {
        warn(status);
        messages.push(format!(
            "The moves do not line up with the sensor's axes (up to {max_angle:.0} degrees off)"
        ));
    }
}

fn mean_measured_confidence(confidences: [f64; 3], unmeasured: Option<usize>) -> f64 {
    let counted: Vec<f64> = confidences
        .iter()
        .enumerate()
        .filter(|(axis, _)| Some(*axis) != unmeasured)
        .map(|(_, c)| *c)
        .collect();
    counted.iter().sum::<f64>() / counted.len() as f64
}

fn warn(status: &mut QualityStatus) {
    if *status == QualityStatus::Ok {
        *status = QualityStatus::Warning;
    }
}

/// Classify a noise level in mm/s^2.
///
/// With the test acceleration, the limits are the shares of it that the warning uses, so the
/// verdict and the warning agree. Without one, or with none to speak of, they are the fixed ones
/// Shake&Tune prints.
pub(crate) fn noise_verdict(noise: f64, accel: Option<f64>) -> NoiseVerdict {
    let (fine_max, high_max) = match accel.filter(|a| *a > 0.0) {
        Some(a) => (a * NOISE_WARNING_SHARE, a * NOISE_TOO_HIGH_SHARE),
        None => (NOISE_FINE_MAX, NOISE_HIGH_MAX),
    };
    if noise <= fine_max {
        NoiseVerdict::Fine
    } else if noise <= high_max {
        NoiseVerdict::High
    } else {
        NoiseVerdict::TooHigh
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const IDENTITY: [[f64; 3]; 3] = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]];

    #[test]
    fn a_clean_result_is_good() {
        let q = validate(
            &IDENTITY,
            [1.0; 3],
            [1.0; 3],
            100.0,
            9810.0,
            1500.0,
            Checks::default(),
        );
        assert_eq!(q.status, QualityStatus::Ok);
        assert_eq!(q.messages, ["Detection quality: GOOD"]);
    }

    #[test]
    fn gravity_is_left_to_the_capture_health_when_it_judges_it() {
        let judge = |gravity_judged_elsewhere| {
            validate(
                &IDENTITY,
                [1.0; 3],
                [1.0; 3],
                100.0,
                12600.0,
                1500.0,
                Checks {
                    gravity_judged_elsewhere,
                    ..Checks::default()
                },
            )
        };
        assert_eq!(judge(false).status, QualityStatus::Warning);
        assert!(judge(false).messages[0].contains("gravity"));
        assert_eq!(judge(true).status, QualityStatus::Ok);
        assert_eq!(judge(true).messages, ["Detection quality: GOOD"]);
    }

    #[test]
    fn a_repeated_chip_axis_is_an_error() {
        let mut d = IDENTITY;
        d[1] = d[0];
        let q = validate(
            &d,
            [1.0; 3],
            [0.0; 3],
            100.0,
            9810.0,
            1500.0,
            Checks::default(),
        );
        assert_eq!(q.status, QualityStatus::Error);
        assert_eq!(q.messages, ["Two test moves look the same to the sensor"]);
    }

    #[test]
    fn warnings_use_the_reference_texts() {
        let q = validate(
            &IDENTITY,
            [0.2; 3],
            [16.04; 3],
            600.0,
            5000.0,
            1500.0,
            Checks::default(),
        );
        assert_eq!(q.status, QualityStatus::Warning);
        assert_eq!(
            q.messages,
            [
                "The sensor is only 20% sure which way each move went",
                "The moves do not line up with the sensor's axes (up to 16 degrees off)",
                "At rest the sensor measures gravity as 5.0 m/s², but it should be about 9.8. Check that the chip type in your Klipper config matches the board",
                "The readings are very noisy (600 mm/s²). Check that the sensor is mounted firmly",
            ]
        );
    }

    #[test]
    fn noise_verdict_thresholds_without_an_acceleration_are_shaketunes() {
        for accel in [None, Some(0.0)] {
            assert_eq!(noise_verdict(350.0, accel), NoiseVerdict::Fine);
            assert_eq!(noise_verdict(350.1, accel), NoiseVerdict::High);
            assert_eq!(noise_verdict(700.0, accel), NoiseVerdict::High);
            assert_eq!(noise_verdict(700.1, accel), NoiseVerdict::TooHigh);
        }
    }

    #[test]
    fn noise_verdict_thresholds_scale_with_the_acceleration() {
        assert_eq!(noise_verdict(450.0, Some(1500.0)), NoiseVerdict::Fine);
        assert_eq!(noise_verdict(450.1, Some(1500.0)), NoiseVerdict::High);
        assert_eq!(noise_verdict(900.0, Some(1500.0)), NoiseVerdict::High);
        assert_eq!(noise_verdict(900.1, Some(1500.0)), NoiseVerdict::TooHigh);
        assert_eq!(noise_verdict(900.0, Some(3000.0)), NoiseVerdict::Fine);
    }

    #[test]
    fn the_verdict_is_not_fine_exactly_when_the_quality_check_warns_about_noise() {
        for accel in [1000.0, 1500.0, 3000.0] {
            for noise in [
                0.0, 100.0, 299.0, 300.0, 450.0, 450.5, 600.0, 900.0, 1000.0, 2000.0,
            ] {
                let q = validate(
                    &IDENTITY,
                    [1.0; 3],
                    [1.0; 3],
                    noise,
                    9810.0,
                    accel,
                    Checks::default(),
                );
                let warned = q
                    .messages
                    .iter()
                    .any(|m| m.starts_with("The readings are very noisy"));
                let verdict = noise_verdict(noise, Some(accel));
                assert_eq!(verdict != NoiseVerdict::Fine, warned, "{noise} at {accel}");
            }
        }
    }
    #[test]
    fn a_computed_axis_is_left_out_of_the_confidence_average() {
        let confidences = [0.6, 0.6, 0.0];
        let counted = validate(
            &IDENTITY,
            confidences,
            [1.0; 3],
            100.0,
            9810.0,
            1500.0,
            Checks {
                unmeasured: Some(2),
                mirrored: false,
                ..Checks::default()
            },
        );
        assert_eq!(counted.status, QualityStatus::Ok);
        let as_zero = validate(
            &IDENTITY,
            confidences,
            [1.0; 3],
            100.0,
            9810.0,
            1500.0,
            Checks::default(),
        );
        assert_eq!(
            as_zero.messages,
            ["The sensor is only 40% sure which way each move went"]
        );
    }

    #[test]
    fn a_mirrored_chip_warns_and_is_not_good() {
        let q = validate(
            &IDENTITY,
            [1.0; 3],
            [1.0; 3],
            100.0,
            9810.0,
            1500.0,
            Checks {
                unmeasured: None,
                mirrored: true,
                ..Checks::default()
            },
        );
        assert_eq!(q.status, QualityStatus::Warning);
        assert_eq!(
            q.messages,
            ["Chip looks mirrored: check the wiring and mounting."]
        );
    }

    #[test]
    fn two_measured_axes_below_the_limit_still_warn() {
        let q = validate(
            &IDENTITY,
            [0.4, 0.4, 0.0],
            [1.0; 3],
            100.0,
            9810.0,
            1500.0,
            Checks {
                unmeasured: Some(2),
                mirrored: false,
                ..Checks::default()
            },
        );
        assert_eq!(
            q.messages,
            ["The sensor is only 40% sure which way each move went"]
        );
    }
}
