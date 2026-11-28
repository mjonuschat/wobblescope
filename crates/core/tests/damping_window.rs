//! The damping ratio of a captured sweep is estimated from a window twice the usual length when
//! the sweep rate is known and slow enough.

use wobblescope_core::RawSamples;
use wobblescope_core::eligibility::{Coverage, DatasetInput, Health};
use wobblescope_core::fit::{DampingSource, FitParams};
use wobblescope_core::multichip::analyze;

const RATE: f64 = 3200.0;
const SWEEP_HZ_PER_S: f64 = 1.0;
const FR: f64 = 45.0;
const ZETA: f64 = 0.03;

struct Noise(u64);

impl Noise {
    fn next(&mut self) -> f64 {
        self.0 = self
            .0
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        ((self.0 >> 11) as f64 + 0.5) / (1u64 << 53) as f64
    }
    fn normal(&mut self) -> f64 {
        let (a, b) = (self.next(), self.next());
        (-2.0 * a.ln()).sqrt() * (std::f64::consts::TAU * b).cos()
    }
}

/// A sweep from 5 to 135 Hz at 1 Hz/s through one damped mode at 45 Hz, with a little noise.
fn recording() -> RawSamples {
    let n = (130.0 / SWEEP_HZ_PER_S * RATE) as usize;
    let dt = 1.0 / RATE;
    let w = std::f64::consts::TAU * FR;
    let wd = w * (1.0 - ZETA * ZETA).sqrt();
    let r = (-ZETA * w * dt).exp();
    let (a1, a2) = (2.0 * r * (wd * dt).cos(), -r * r);
    let b = r * (wd * dt).sin() / wd * dt;
    let mut y = vec![0.0; n];
    for i in 2..n {
        let t = (i - 1) as f64 * dt;
        let freq = 5.0 + SWEEP_HZ_PER_S * t;
        let phase = std::f64::consts::TAU * (5.0 * t + 0.5 * SWEEP_HZ_PER_S * t * t);
        y[i] = a1 * y[i - 1] + a2 * y[i - 2] + b * (freq / 60.0) * phase.sin();
    }
    let peak = y.iter().fold(0.0_f64, |m, v| m.max(v.abs()));
    let mut noise = Noise(3);
    let sigma = 0.02 * peak;
    RawSamples {
        t: (0..n).map(|i| 4096.0 + i as f64 * dt).collect(),
        x: y.iter().map(|v| v + sigma * noise.normal()).collect(),
        y: (0..n).map(|_| sigma * noise.normal()).collect(),
        z: (0..n).map(|_| 9800.0 + sigma * noise.normal()).collect(),
    }
}

fn estimated_ratio(samples: &RawSamples, sweep_rate: Option<f64>) -> f64 {
    let input = DatasetInput {
        chip: "a".into(),
        point: 0,
        samples: samples.clone(),
        health: Health::Ok,
        coverage: Coverage::Complete,
        include_override: false,
        window: None,
        exclusions: Vec::new(),
        load_error: None,
    };
    let params = FitParams {
        sweep_rate,
        ..FitParams::default()
    };
    let analysis = analyze(&[input], &params).unwrap();
    let settings = &analysis.per_chip[0]
        .recommendation
        .as_ref()
        .unwrap()
        .settings;
    assert_eq!(settings.damping_source, DampingSource::Estimated);
    settings.damping_ratio
}

#[test]
fn a_known_slow_sweep_reads_a_light_damping_closer_to_the_truth() {
    let samples = recording();
    let with = estimated_ratio(&samples, Some(SWEEP_HZ_PER_S));
    let without = estimated_ratio(&samples, None);
    assert!(without > 1.4 * ZETA, "usual window {without}");
    assert!((with - ZETA).abs() < 0.25 * ZETA, "longer window {with}");
}

#[test]
fn a_sweep_too_fast_for_the_longer_window_keeps_the_usual_one() {
    let samples = recording();
    assert_eq!(
        estimated_ratio(&samples, Some(5.0)),
        estimated_ratio(&samples, None)
    );
}

#[test]
fn a_fixed_ratio_ignores_the_window() {
    let samples = recording();
    let input = |s: &RawSamples| DatasetInput {
        chip: "a".into(),
        point: 0,
        samples: s.clone(),
        health: Health::Ok,
        coverage: Coverage::Complete,
        include_override: false,
        window: None,
        exclusions: Vec::new(),
        load_error: None,
    };
    let run = |sweep_rate| {
        let params = FitParams {
            damping_ratio: Some(0.05),
            sweep_rate,
            ..FitParams::default()
        };
        analyze(&[input(&samples)], &params).unwrap().per_chip[0]
            .recommendation
            .clone()
            .unwrap()
    };
    assert_eq!(run(Some(1.0)), run(None));
}
