//! The motor profiles: `_compute_motor_profiles` of Shake&Tune's `VibrationsComputation`.

use crate::numeric::{convolve_same, trapz};

/// The PSD of every step on the shared frequency grid: for each measured angle in degrees, the
/// `(speed, psd)` pairs of its steps in the order they were recorded. The order matters, the
/// profile sums the PSDs in it.
pub type PsdByAngleSpeed = Vec<(f64, Vec<(f64, Vec<f64>)>)>;

/// Shake&Tune's moving average over the profile, in bins, padded with zeros.
const REFERENCE_PROFILE_SMOOTHING: usize = 20;
/// Width of the moving average over the profile, in Hz. It is short enough to keep the width of
/// the main resonance, and the damping ratio read from it, close to the data.
const PROFILE_SMOOTHING_HZ: f64 = 8.0;
/// Power the energy and the area under the profile are raised to for the weights.
const ENERGY_AMPLIFICATION: i32 = 2;

/// The PSD profile of each main angle and the weighted average of both, as Shake&Tune computes
/// them.
///
/// A profile is the mean PSD over the angle's speeds, smoothed with a moving average of 20 bins
/// whose ends are padded with zeros, so it fades towards zero at both ends. The weight of an
/// angle is the square of its energy times the square of the area under its profile. The energy is
/// `angle_energy[angle]`, read with the angle in degrees as the row number of an array that has a
/// row every half degree, so 90 degrees reads the row of 45 degrees. When the weights add up
/// to zero the global profile is the unweighted sum of the profiles.
///
/// Both `main` angles must be in `psds` and below the length of `angle_energy`. The caller checks,
/// as Shake&Tune does. An angle missing from `psds` is skipped.
pub fn motor_profiles(
    freqs: &[f64],
    psds: &PsdByAngleSpeed,
    angle_energy: &[f64],
    main: [f64; 2],
) -> (Vec<(f64, Vec<f64>)>, Vec<f64>) {
    profiles(
        freqs,
        psds,
        angle_energy,
        main,
        |angle| angle as usize,
        smooth_as_reference,
    )
}

/// [`motor_profiles`] with the energy of each angle read from the row nearest that angle, and the
/// mean PSD smoothed with a moving average of about [`PROFILE_SMOOTHING_HZ`] (an odd number of
/// bins, 5 at 1.5625 Hz) whose ends repeat the first and last value, so a flat profile stays flat.
///
/// `angle_energy` has a row for each angle from 0 up to but not including 360, so the row of an
/// angle in degrees is `angle / 360 * n`, rounded. Both `main` angles must be below 360.
pub fn motor_profiles_by_angle(
    freqs: &[f64],
    psds: &PsdByAngleSpeed,
    angle_energy: &[f64],
    main: [f64; 2],
) -> (Vec<(f64, Vec<f64>)>, Vec<f64>) {
    debug_assert!(main.iter().all(|&a| a < 360.0), "main angles are below 360");
    let rows = angle_energy.len() as f64;
    let half_width = (PROFILE_SMOOTHING_HZ / frequency_step(freqs)).round() as usize / 2;
    profiles(
        freqs,
        psds,
        angle_energy,
        main,
        |angle| (angle / 360.0 * rows).round() as usize,
        |curve| smooth_with_edge_padding(curve, half_width),
    )
}

fn frequency_step(freqs: &[f64]) -> f64 {
    match freqs {
        [first, .., last] => (last - first) / (freqs.len() - 1) as f64,
        _ => 1.0,
    }
}

fn smooth_as_reference(curve: &[f64]) -> Vec<f64> {
    let kernel = vec![1.0 / REFERENCE_PROFILE_SMOOTHING as f64; REFERENCE_PROFILE_SMOOTHING];
    convolve_same(curve, &kernel)
}

/// The moving average over `2 * half_width + 1` bins, centred on each bin, where bins past either
/// end take the value of the end bin.
fn smooth_with_edge_padding(curve: &[f64], half_width: usize) -> Vec<f64> {
    let Some(last) = curve.len().checked_sub(1) else {
        return Vec::new();
    };
    let width = (2 * half_width + 1) as f64;
    (0..=last)
        .map(|i| {
            (i as isize - half_width as isize..=(i + half_width) as isize)
                .map(|j| curve[j.clamp(0, last as isize) as usize])
                .sum::<f64>()
                / width
        })
        .collect()
}

fn mean_psd(by_speed: &[(f64, Vec<f64>)], bins: usize) -> Vec<f64> {
    let mut sum_curve = vec![0.0; bins];
    for (_, psd) in by_speed {
        for (total, value) in sum_curve.iter_mut().zip(psd) {
            *total += value;
        }
    }
    let count = by_speed.len() as f64;
    sum_curve.iter().map(|v| v / count).collect()
}

fn profiles(
    freqs: &[f64],
    psds: &PsdByAngleSpeed,
    angle_energy: &[f64],
    main: [f64; 2],
    row_of: impl Fn(f64) -> usize,
    smooth: impl Fn(&[f64]) -> Vec<f64>,
) -> (Vec<(f64, Vec<f64>)>, Vec<f64>) {
    let mut profiles: Vec<(f64, Vec<f64>)> = Vec::with_capacity(main.len());
    let mut weighted_sum = vec![0.0; freqs.len()];
    let mut total_weight = 0.0;

    for angle in main {
        let Some((_, by_speed)) = psds.iter().find(|(a, _)| *a == angle) else {
            continue;
        };
        let mean_curve = mean_psd(by_speed, freqs.len());
        let profile = smooth(&mean_curve);

        let energy = angle_energy[row_of(angle)].powi(ENERGY_AMPLIFICATION);
        let area = trapz(&profile, freqs).powi(ENERGY_AMPLIFICATION);
        let weight = energy * area;
        for (total, value) in weighted_sum.iter_mut().zip(&profile) {
            *total += value * weight;
        }
        total_weight += weight;
        profiles.push((angle, profile));
    }

    let global = if total_weight != 0.0 {
        weighted_sum.iter().map(|v| v / total_weight).collect()
    } else {
        weighted_sum
    };
    (profiles, global)
}
