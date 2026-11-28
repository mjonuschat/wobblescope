//! The motor resonance is the strongest peak that falls to half its height inside the analysed
//! range. Shake&Tune takes the strongest bin, which can be the slope of a peak above the range.

use wobblescope_core::resonance::{estimate_damping_above, estimate_resonance_in_range};

const STEP: f64 = 1.5625;
const MIN_FREQ: f64 = 30.0;

fn freqs(top: f64) -> Vec<f64> {
    (0..)
        .map(|i| i as f64 * STEP)
        .take_while(|f| *f <= top)
        .collect()
}

/// A damped mode of height `height` at `fr` Hz.
fn mode(freq: f64, fr: f64, zeta: f64, height: f64) -> f64 {
    let r = freq / fr;
    height * (2.0 * zeta * r).powi(2) / ((1.0 - r * r).powi(2) + (2.0 * zeta * r).powi(2))
}

/// A mode at 112 Hz and a stronger one at 230 Hz, whose slope reaches the top of a 200 Hz range.
fn profile(freqs: &[f64]) -> Vec<f64> {
    freqs
        .iter()
        .map(|f| 1.0 + mode(*f, 112.0, 0.04, 3.0) + mode(*f, 230.0, 0.05, 60.0))
        .collect()
}

#[test]
fn a_strongest_bin_on_the_slope_of_a_peak_above_the_range_is_passed_over() {
    let freqs = freqs(200.0);
    let psd = profile(&freqs);
    let reference = estimate_damping_above(&freqs, &psd, MIN_FREQ).unwrap();
    assert!(
        reference.fr > 190.0,
        "the fixture needs the slope: {}",
        reference.fr
    );
    assert_eq!(reference.zeta, None);
    let got = estimate_resonance_in_range(&freqs, &psd, MIN_FREQ).unwrap();
    assert!((got.fr - 112.0).abs() <= STEP, "{}", got.fr);
    assert!(
        got.zeta.is_some_and(|z| (z - 0.04).abs() < 0.02),
        "{:?}",
        got.zeta
    );
    assert!(got.high_freq_max && reference.high_freq_max);
}

#[test]
fn a_peak_inside_the_range_is_the_same_as_shaketunes() {
    let freqs = freqs(200.0);
    let psd: Vec<f64> = freqs
        .iter()
        .map(|f| 1.0 + mode(*f, 90.0, 0.05, 10.0) + mode(*f, 150.0, 0.05, 3.0))
        .collect();
    let reference = estimate_damping_above(&freqs, &psd, MIN_FREQ).unwrap();
    let got = estimate_resonance_in_range(&freqs, &psd, MIN_FREQ).unwrap();
    assert_eq!(got, reference);
    assert!(!got.high_freq_max);
}

#[test]
fn with_no_peak_inside_the_range_the_strongest_bin_stays() {
    let freqs = freqs(200.0);
    let psd: Vec<f64> = freqs
        .iter()
        .map(|f| 1.0 + mode(*f, 230.0, 0.05, 60.0))
        .collect();
    let reference = estimate_damping_above(&freqs, &psd, MIN_FREQ).unwrap();
    let got = estimate_resonance_in_range(&freqs, &psd, MIN_FREQ).unwrap();
    assert_eq!(got, reference);
    assert!(got.high_freq_max);
}

#[test]
fn a_strongest_bin_below_the_search_range_is_still_flagged() {
    let freqs: Vec<f64> = (0..100).map(f64::from).collect();
    let mut psd = vec![1.0; 100];
    psd[10] = 9.0;
    psd[60] = 5.0;
    let got = estimate_resonance_in_range(&freqs, &psd, MIN_FREQ).unwrap();
    assert!(got.low_freq_max);
    assert_eq!(got.peak_index, 60);
}
