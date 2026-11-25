use wobblescope_core::fit::{CalibrationResult, DampingSource, FitSettings, Recommendation};
use wobblescope_core::selection::{Profile, pick_candidate};

/// Builds a recommendation from `(name, vibrs, smoothing, max_accel)`; `best` is entry `best_index`.
fn recommendation(entries: &[(&str, f64, f64, f64)], best_index: usize) -> Recommendation {
    let all: Vec<CalibrationResult> = entries
        .iter()
        .enumerate()
        .map(
            |(i, &(name, vibrs, smoothing, max_accel))| CalibrationResult {
                name: name.to_owned(),
                freq: 40.0 + i as f64,
                vals: vec![],
                vibrs,
                dataset_vibrs: vec![vibrs],
                smoothing,
                score: 1.0,
                max_accel,
            },
        )
        .collect();
    Recommendation {
        freq_bins: vec![],
        best: all[best_index].clone(),
        for_performance: None,
        all,
        settings: FitSettings {
            scv: 5.0,
            damping_ratio: 0.1,
            damping_source: DampingSource::Fixed,
            resonance_freq: None,
            test_damping_ratios: vec![],
            max_smoothing: None,
            max_vibrations: None,
            max_freq: 200.0,
            freq_step: 0.2,
            shapers: vec![],
        },
        best_at_search_limit: false,
        unfitted: vec![],
        core_version: String::new(),
    }
}

#[test]
fn balanced_is_the_recommended_shaper() {
    let rec = recommendation(
        &[
            ("zv", 0.1, 0.1, 1.0),
            ("mzv", 0.1, 0.1, 1.0),
            ("ei", 0.1, 0.1, 1.0),
        ],
        2,
    );
    assert_eq!(pick_candidate(Profile::Balanced, &rec), Some(2));
}

#[test]
fn performance_takes_highest_accel_under_five_percent() {
    let rec = recommendation(
        &[
            ("zv", 0.049, 0.1, 4000.0),
            ("mzv", 0.05, 0.1, 9000.0),
            ("ei", 0.01, 0.1, 3000.0),
        ],
        2,
    );
    assert_eq!(pick_candidate(Profile::Performance, &rec), Some(0));
}

#[test]
fn performance_ties_on_accel_go_to_the_earlier_candidate() {
    let rec = recommendation(&[("zv", 0.03, 0.1, 5000.0), ("mzv", 0.02, 0.1, 5000.0)], 1);
    assert_eq!(pick_candidate(Profile::Performance, &rec), Some(0));
}

#[test]
fn performance_falls_back_to_least_vibration() {
    let rec = recommendation(
        &[
            ("zv", 0.2, 0.1, 9000.0),
            ("mzv", 0.1, 0.1, 5000.0),
            ("ei", 0.3, 0.1, 9000.0),
        ],
        1,
    );
    assert_eq!(pick_candidate(Profile::Performance, &rec), Some(1));
}

#[test]
fn performance_fallback_ties_prefer_less_smoothing() {
    let rec = recommendation(
        &[
            ("zv", 0.1, 0.3, 1.0),
            ("mzv", 0.1, 0.2, 1.0),
            ("ei", 0.1, 0.25, 1.0),
        ],
        0,
    );
    assert_eq!(pick_candidate(Profile::Performance, &rec), Some(1));
}

#[test]
fn rethonance_prefers_mzv_up_to_exactly_five_percent() {
    let at = recommendation(&[("ei", 0.001, 0.1, 1.0), ("mzv", 0.05, 0.1, 1.0)], 0);
    assert_eq!(pick_candidate(Profile::Rethonance, &at), Some(1));
    let above = recommendation(&[("ei", 0.001, 0.1, 1.0), ("mzv", 0.0500001, 0.1, 1.0)], 0);
    assert_eq!(pick_candidate(Profile::Rethonance, &above), Some(0));
}

#[test]
fn rethonance_takes_ei_up_to_exactly_two_percent() {
    let at = recommendation(
        &[
            ("mzv", 0.1, 0.1, 1.0),
            ("ei", 0.02, 0.1, 1.0),
            ("2hump_ei", 0.001, 0.1, 1.0),
        ],
        0,
    );
    assert_eq!(pick_candidate(Profile::Rethonance, &at), Some(1));
    let above = recommendation(
        &[
            ("mzv", 0.1, 0.1, 1.0),
            ("ei", 0.0200001, 0.1, 1.0),
            ("2hump_ei", 0.03, 0.1, 1.0),
        ],
        0,
    );
    assert_eq!(pick_candidate(Profile::Rethonance, &above), Some(1));
    let humps = recommendation(
        &[
            ("mzv", 0.1, 0.1, 1.0),
            ("ei", 0.0200001, 0.1, 1.0),
            ("2hump_ei", 0.03, 0.1, 1.0),
            ("3hump_ei", 0.01, 0.1, 1.0),
        ],
        0,
    );
    assert_eq!(pick_candidate(Profile::Rethonance, &humps), Some(3));
}

#[test]
fn rethonance_ties_prefer_less_smoothing() {
    let rec = recommendation(
        &[
            ("mzv", 0.1, 0.1, 1.0),
            ("ei", 0.04, 0.3, 1.0),
            ("2hump_ei", 0.04, 0.2, 1.0),
            ("3hump_ei", 0.04, 0.25, 1.0),
        ],
        0,
    );
    assert_eq!(pick_candidate(Profile::Rethonance, &rec), Some(2));
}

#[test]
fn rethonance_falls_back_to_mzv_above_five_percent_when_nothing_else_is_fitted() {
    let rec = recommendation(&[("zv", 0.01, 0.1, 1.0), ("mzv", 0.2, 0.1, 1.0)], 0);
    assert_eq!(pick_candidate(Profile::Rethonance, &rec), Some(1));
}

#[test]
fn rethonance_never_picks_zv() {
    let only_zv = recommendation(&[("zv", 0.001, 0.1, 1.0)], 0);
    assert_eq!(pick_candidate(Profile::Rethonance, &only_zv), None);
    let with_mzv = recommendation(&[("zv", 0.001, 0.1, 1.0), ("mzv", 0.2, 0.1, 1.0)], 0);
    assert_eq!(pick_candidate(Profile::Rethonance, &with_mzv), Some(1));
}

#[test]
fn performance_and_balanced_may_pick_zv() {
    let rec = recommendation(&[("zv", 0.01, 0.1, 9000.0), ("mzv", 0.02, 0.1, 5000.0)], 0);
    assert_eq!(pick_candidate(Profile::Performance, &rec), Some(0));
    assert_eq!(pick_candidate(Profile::Balanced, &rec), Some(0));
}

#[test]
fn labels_name_each_profile() {
    assert_eq!(Profile::Balanced.label(), "Balanced");
    assert_eq!(Profile::Performance.label(), "Performance");
    assert_eq!(Profile::Rethonance.label(), "Rethonance");
}
