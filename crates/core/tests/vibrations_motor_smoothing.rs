use wobblescope_core::resonance::estimate_damping_above;
use wobblescope_core::vibrations::{PsdByAngleSpeed, motor_profiles, motor_profiles_by_angle};

const ROWS: usize = 720;
const MIN_FREQ: f64 = 10.0;

fn freqs() -> Vec<f64> {
    (0..=128).map(|i| f64::from(i) * 1.5625).collect()
}

/// The power response of a second-order system: `1 / ((1 - r^2)^2 + (2 zeta r)^2)`.
fn resonance(fr: f64, zeta: f64, freqs: &[f64]) -> Vec<f64> {
    freqs
        .iter()
        .map(|f| {
            let r = f / fr;
            1.0 / ((1.0 - r * r).powi(2) + (2.0 * zeta * r).powi(2))
        })
        .collect()
}

fn one_angle(curve: Vec<f64>) -> PsdByAngleSpeed {
    vec![(45.0, vec![(10.0, curve)])]
}

fn app_profile(curve: Vec<f64>) -> Vec<f64> {
    let (profiles, _) =
        motor_profiles_by_angle(&freqs(), &one_angle(curve), &[1.0; ROWS], [45.0, 135.0]);
    profiles.into_iter().next().unwrap().1
}

fn reference_profile(curve: Vec<f64>) -> Vec<f64> {
    let (profiles, _) = motor_profiles(&freqs(), &one_angle(curve), &[1.0; ROWS], [45.0, 135.0]);
    profiles.into_iter().next().unwrap().1
}

fn peaks(profile: &[f64]) -> usize {
    (1..profile.len() - 1)
        .filter(|&i| profile[i] > profile[i - 1] && profile[i] > profile[i + 1])
        .count()
}

#[test]
fn a_known_damping_ratio_is_read_closer_to_the_truth_than_with_the_reference_smoothing() {
    let freqs = freqs();
    let truth = 0.05;
    let curve = resonance(60.0, truth, &freqs);
    let zeta_of = |profile: &[f64]| {
        estimate_damping_above(&freqs, profile, MIN_FREQ)
            .and_then(|m| m.zeta)
            .expect("the half-power points are found")
    };
    let app = zeta_of(&app_profile(curve.clone()));
    let reference = zeta_of(&reference_profile(curve));
    assert!(
        reference > truth * 1.3,
        "the reference widens the peak: {reference}"
    );
    assert!(
        (app - truth).abs() < (reference - truth).abs() / 2.0,
        "app {app}, reference {reference}, truth {truth}"
    );
    assert!((app - truth).abs() < 0.02, "app {app}, truth {truth}");
}

#[test]
fn a_constant_profile_stays_constant_at_the_ends_with_the_app_and_fades_with_the_reference() {
    let curve = vec![2.0; freqs().len()];
    let app = app_profile(curve.clone());
    assert!(app.iter().all(|v| (v - 2.0).abs() < 1e-12), "{app:?}");
    let reference = reference_profile(curve);
    assert!(reference[0] < 2.0 - 1e-6, "{}", reference[0]);
    assert!(reference[reference.len() - 1] < 2.0 - 1e-6);
}

#[test]
fn two_modes_stay_two_peaks_with_the_app_and_merge_with_the_reference() {
    let freqs = freqs();
    let curve: Vec<f64> = resonance(55.0, 0.04, &freqs)
        .iter()
        .zip(resonance(70.0, 0.04, &freqs))
        .map(|(a, b)| a + b)
        .collect();
    assert_eq!(peaks(&curve), 2, "the input has two modes");
    assert_eq!(peaks(&app_profile(curve.clone())), 2);
    assert_eq!(peaks(&reference_profile(curve)), 1);
}
