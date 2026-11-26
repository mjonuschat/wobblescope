use wobblescope_core::eligibility::{DatasetDecision, Decision, Eligibility, Health};
use wobblescope_core::fit::{Axis, CalibrationResult, DampingSource, FitSettings, Recommendation};
use wobblescope_core::multichip::{Analysis, ChipAnalysis};
use wobblescope_core::selection::{
    AxisSelection, Pick, Profile, Selection, SourceChoice, Unavailable, select,
};

/// `(name, vibrs, smoothing, max_accel)`.
type Entry = (&'static str, f64, f64, f64);

/// A recommendation whose `best` is the first entry and whose frequencies are `40 + index`
/// plus `freq_offset`, so that two sources never share a pick.
fn recommendation(entries: &[Entry], freq_offset: f64) -> Recommendation {
    let all: Vec<CalibrationResult> = entries
        .iter()
        .enumerate()
        .map(
            |(i, &(name, vibrs, smoothing, max_accel))| CalibrationResult {
                name: name.to_owned(),
                freq: 40.0 + i as f64 + freq_offset,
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
        best: all[0].clone(),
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

fn chip(name: &str, entries: Option<&[Entry]>, freq_offset: f64) -> ChipAnalysis {
    ChipAnalysis {
        chip: name.to_owned(),
        health: Health::Ok,
        datasets: vec![],
        windows: vec![],
        peaks: vec![],
        recommendation: entries.map(|e| recommendation(e, freq_offset)),
    }
}

fn decision(chip: &str, decision: Decision, dropped: Option<&str>) -> DatasetDecision {
    DatasetDecision {
        chip: chip.to_owned(),
        point: 0,
        decision,
        reasons: vec![],
        dropped: dropped.map(str::to_owned),
    }
}

/// An analysis of `chips` whose worst case is built from `worst_case`, deciding every chip
/// `Included` unless `decisions` says otherwise.
fn analysis(
    chips: Vec<ChipAnalysis>,
    worst_case: Option<&[Entry]>,
    decisions: Option<Vec<DatasetDecision>>,
) -> Analysis {
    let decisions = decisions.unwrap_or_else(|| {
        chips
            .iter()
            .map(|c| decision(&c.chip, Decision::Included, None))
            .collect()
    });
    Analysis {
        per_chip: chips,
        worst_case: worst_case.map(|e| recommendation(e, 100.0)),
        worst_case_vibrations: vec![],
        summed: None,
        failures: vec![],
        eligibility: Eligibility { decisions },
        core_version: String::new(),
    }
}

const GOOD: &[Entry] = &[("mzv", 0.01, 0.1, 5000.0), ("ei", 0.01, 0.1, 4000.0)];
const BAD: &[Entry] = &[("mzv", 0.04, 0.1, 5000.0), ("ei", 0.01, 0.1, 4000.0)];

fn axis(selection: &Selection, axis: Axis) -> &AxisSelection {
    selection
        .axes
        .iter()
        .find(|a| a.axis == axis)
        .expect("axis present")
}

fn pick(name: &str, freq: f64) -> Option<Pick> {
    Some(Pick {
        name: name.to_owned(),
        freq,
    })
}

#[test]
fn combined_uses_the_worst_case_recommendation() {
    let worst: &[Entry] = &[
        ("zv", 0.1, 0.1, 9000.0),
        ("mzv", 0.01, 0.1, 6000.0),
        ("ei", 0.01, 0.1, 5000.0),
    ];
    let x = analysis(vec![chip("A", Some(GOOD), 0.0)], Some(worst), None);
    let s = select(
        Profile::Performance,
        &SourceChoice::Combined,
        Some(&x),
        None,
    );
    let ax = axis(&s, Axis::X);
    assert_eq!(ax.pick, pick("mzv", 141.0));
    assert_eq!(ax.chip, None);
    assert_eq!(ax.unavailable, None);
    assert!(ax.snippet.is_some());
}

#[test]
fn combined_names_contributors_per_axis() {
    let chips = || vec![chip("A", Some(GOOD), 0.0), chip("B", Some(GOOD), 0.0)];
    let x = analysis(chips(), Some(GOOD), None);
    let y = analysis(
        chips(),
        Some(GOOD),
        Some(vec![
            decision("A", Decision::Included, None),
            decision("B", Decision::Excluded, None),
        ]),
    );
    let s = select(
        Profile::Balanced,
        &SourceChoice::Combined,
        Some(&x),
        Some(&y),
    );
    let (ax, ay) = (axis(&s, Axis::X), axis(&s, Axis::Y));
    assert_eq!(ax.contributors, ["A", "B"]);
    assert_eq!(ay.contributors, ["A"]);
    let sx = ax.snippet.as_deref().unwrap();
    let sy = ay.snippet.as_deref().unwrap();
    assert!(sx.contains("# Wobblescope: Balanced, Combined (A, B), axis X"));
    assert!(sy.contains("# Wobblescope: Balanced, Combined (A), axis Y"));
}

#[test]
fn a_dropped_dataset_is_not_a_contributor() {
    let x = analysis(
        vec![chip("A", Some(GOOD), 0.0), chip("B", Some(GOOD), 0.0)],
        Some(GOOD),
        Some(vec![
            decision("A", Decision::Overridden, None),
            decision("B", Decision::Included, Some("no usable samples")),
        ]),
    );
    let s = select(Profile::Balanced, &SourceChoice::Combined, Some(&x), None);
    assert_eq!(axis(&s, Axis::X).contributors, ["A"]);
}

#[test]
fn chip_choice_uses_that_chips_recommendation_per_axis() {
    let a_x: &[Entry] = &[("mzv", 0.01, 0.1, 5000.0)];
    let a_y: &[Entry] = &[("ei", 0.01, 0.1, 5000.0)];
    let x = analysis(
        vec![chip("A", Some(a_x), 0.0), chip("B", Some(GOOD), 10.0)],
        Some(GOOD),
        None,
    );
    let y = analysis(
        vec![chip("A", Some(a_y), 20.0), chip("B", Some(GOOD), 10.0)],
        Some(GOOD),
        None,
    );
    let s = select(
        Profile::Balanced,
        &SourceChoice::Chip("A".into()),
        Some(&x),
        Some(&y),
    );
    let (ax, ay) = (axis(&s, Axis::X), axis(&s, Axis::Y));
    assert_eq!(
        (ax.chip.as_deref(), ax.pick.clone()),
        (Some("A"), pick("mzv", 40.0))
    );
    assert_eq!(
        (ay.chip.as_deref(), ay.pick.clone()),
        (Some("A"), pick("ei", 60.0))
    );
    assert!(ax.contributors.is_empty());
    assert!(
        ax.snippet
            .as_deref()
            .unwrap()
            .contains("Balanced, A, axis X")
    );
}

#[test]
fn a_chip_with_one_usable_axis_gives_that_axis_only() {
    let x = analysis(vec![chip("A", Some(GOOD), 0.0)], Some(GOOD), None);
    let y = analysis(
        vec![chip("A", None, 0.0), chip("B", Some(GOOD), 0.0)],
        Some(GOOD),
        None,
    );
    let s = select(
        Profile::Balanced,
        &SourceChoice::Chip("A".into()),
        Some(&x),
        Some(&y),
    );
    assert!(axis(&s, Axis::X).pick.is_some());
    let ay = axis(&s, Axis::Y);
    assert_eq!(ay.unavailable, Some(Unavailable::NoRecommendation));
    assert_eq!((ay.pick.clone(), ay.snippet.clone()), (None, None));
}

#[test]
fn a_chip_missing_from_the_analysis_is_unavailable() {
    let x = analysis(vec![chip("A", Some(GOOD), 0.0)], Some(GOOD), None);
    let s = select(
        Profile::Balanced,
        &SourceChoice::Chip("Gone".into()),
        Some(&x),
        None,
    );
    assert_eq!(s.choice, SourceChoice::Chip("Gone".into()));
    assert_eq!(axis(&s, Axis::X).unavailable, Some(Unavailable::NoSuchChip));
    assert_eq!(axis(&s, Axis::Y).unavailable, Some(Unavailable::NoAxis));
}

#[test]
fn best_y_picks_the_chip_with_least_y_vibration_for_both_axes() {
    let x = analysis(
        vec![chip("A", Some(GOOD), 0.0), chip("B", Some(GOOD), 10.0)],
        Some(GOOD),
        None,
    );
    let y = analysis(
        vec![chip("A", Some(BAD), 0.0), chip("B", Some(GOOD), 10.0)],
        Some(GOOD),
        None,
    );
    let s = select(Profile::Balanced, &SourceChoice::BestY, Some(&x), Some(&y));
    assert_eq!(s.best_y.as_deref(), Some("B"));
    for a in &s.axes {
        assert_eq!(a.chip.as_deref(), Some("B"));
        assert_eq!(a.pick, pick("mzv", 50.0));
        assert!(
            a.snippet
                .as_deref()
                .unwrap()
                .contains("Balanced, Best Y (B)")
        );
    }
}

#[test]
fn best_y_needs_usable_x_and_y() {
    let x = analysis(
        vec![chip("A", Some(GOOD), 0.0), chip("B", None, 0.0)],
        Some(GOOD),
        None,
    );
    let y = analysis(
        vec![chip("A", None, 0.0), chip("B", Some(GOOD), 0.0)],
        Some(GOOD),
        None,
    );
    let s = select(Profile::Balanced, &SourceChoice::BestY, Some(&x), Some(&y));
    assert_eq!(s.best_y, None);
    for a in &s.axes {
        assert_eq!(a.unavailable, Some(Unavailable::NoQualifyingChip));
        assert_eq!(
            (a.pick.clone(), a.snippet.clone(), a.chip.clone()),
            (None, None, None)
        );
    }
}

#[test]
fn best_y_ties_go_to_the_first_chip_in_y_order() {
    let x = analysis(
        vec![chip("A", Some(GOOD), 0.0), chip("B", Some(GOOD), 0.0)],
        Some(GOOD),
        None,
    );
    let y = analysis(
        vec![chip("B", Some(GOOD), 0.0), chip("A", Some(GOOD), 0.0)],
        Some(GOOD),
        None,
    );
    let s = select(Profile::Balanced, &SourceChoice::BestY, Some(&x), Some(&y));
    assert_eq!(s.best_y.as_deref(), Some("B"));
}

#[test]
fn best_y_under_rethonance_skips_a_chip_with_no_pick() {
    let zv_only: &[Entry] = &[("zv", 0.0, 0.1, 9000.0)];
    let x = analysis(
        vec![chip("A", Some(zv_only), 0.0), chip("B", Some(BAD), 0.0)],
        Some(GOOD),
        None,
    );
    let y = analysis(
        vec![chip("A", Some(zv_only), 0.0), chip("B", Some(BAD), 0.0)],
        Some(GOOD),
        None,
    );
    let s = select(
        Profile::Rethonance,
        &SourceChoice::BestY,
        Some(&x),
        Some(&y),
    );
    assert_eq!(s.best_y.as_deref(), Some("B"));
    assert_eq!(axis(&s, Axis::X).pick, pick("mzv", 40.0));
}

#[test]
fn best_y_is_unavailable_with_only_one_axis_analysed() {
    let x = analysis(vec![chip("A", Some(GOOD), 0.0)], Some(GOOD), None);
    let s = select(Profile::Balanced, &SourceChoice::BestY, Some(&x), None);
    assert_eq!(axis(&s, Axis::Y).unavailable, Some(Unavailable::NoAxis));
    assert_eq!(
        axis(&s, Axis::X).unavailable,
        Some(Unavailable::NoQualifyingChip)
    );
    assert_eq!(s.best_y, None);
}

#[test]
fn combined_without_a_worst_case_has_no_recommendation() {
    let x = analysis(vec![chip("A", None, 0.0)], None, None);
    let s = select(Profile::Balanced, &SourceChoice::Combined, Some(&x), None);
    assert_eq!(
        axis(&s, Axis::X).unavailable,
        Some(Unavailable::NoRecommendation)
    );
    assert_eq!(s.axes.len(), 2);
    assert_eq!(s.axes[0].axis, Axis::X);
    assert_eq!(s.axes[1].axis, Axis::Y);
}

#[test]
fn config_comment_names_profile_and_source() {
    let x = analysis(vec![chip("NHSB", Some(GOOD), 0.0)], Some(GOOD), None);
    let y = analysis(vec![chip("NHSB", Some(GOOD), 0.0)], Some(GOOD), None);
    let s = select(
        Profile::Rethonance,
        &SourceChoice::BestY,
        Some(&x),
        Some(&y),
    );
    let snippet = axis(&s, Axis::X).snippet.clone().unwrap();
    assert!(snippet.contains("# Wobblescope: Rethonance, Best Y (NHSB), axis X"));
    let s = select(
        Profile::Performance,
        &SourceChoice::Chip("NHSB".into()),
        Some(&x),
        Some(&y),
    );
    let snippet = axis(&s, Axis::Y).snippet.clone().unwrap();
    assert!(snippet.contains("# Wobblescope: Performance, NHSB, axis Y"));
}

#[test]
fn the_snippet_carries_the_picked_shaper_not_the_best() {
    let entries: &[Entry] = &[("zv", 0.1, 0.1, 9000.0), ("mzv", 0.01, 0.1, 5000.0)];
    let x = analysis(vec![chip("A", Some(entries), 0.0)], Some(entries), None);
    let s = select(Profile::Rethonance, &SourceChoice::Combined, Some(&x), None);
    let snippet = axis(&s, Axis::X).snippet.clone().unwrap();
    assert!(snippet.contains("shaper_type_x: mzv\nshaper_freq_x: 141.0\n"));
}

#[test]
fn a_chip_name_with_a_line_break_stays_on_one_comment_line() {
    let x = analysis(vec![chip("A\nB", Some(GOOD), 0.0)], Some(GOOD), None);
    let s = select(
        Profile::Balanced,
        &SourceChoice::Chip("A\nB".into()),
        Some(&x),
        None,
    );
    let snippet = axis(&s, Axis::X).snippet.clone().unwrap();
    assert!(snippet.contains("# Wobblescope: Balanced, A B, axis X\n"));
}

#[test]
fn selection_round_trips_through_json() {
    let x = analysis(vec![chip("A", Some(GOOD), 0.0)], Some(GOOD), None);
    let s = select(
        Profile::Balanced,
        &SourceChoice::Chip("A".into()),
        Some(&x),
        None,
    );
    let json = serde_json::to_string(&s).unwrap();
    assert_eq!(serde_json::from_str::<Selection>(&json).unwrap(), s);
}

const PROFILES: [Profile; 3] = [Profile::Balanced, Profile::Performance, Profile::Rethonance];

/// Every choice a user can make: Combined, Best Y, a chip both axes have and one they lack.
fn choices() -> [SourceChoice; 4] {
    [
        SourceChoice::Combined,
        SourceChoice::BestY,
        SourceChoice::Chip("A".into()),
        SourceChoice::Chip("Gone".into()),
    ]
}

/// Every combination of the axes being present: both, X only, Y only, none.
fn availabilities() -> [(bool, bool); 4] {
    [(true, true), (true, false), (false, true), (false, false)]
}

fn every_selection() -> Vec<(Profile, SourceChoice, (bool, bool), Selection)> {
    let chips = || vec![chip("A", Some(GOOD), 0.0), chip("B", Some(BAD), 10.0)];
    let x = analysis(chips(), Some(GOOD), None);
    let y = analysis(chips(), Some(GOOD), None);
    let mut all = vec![];
    for profile in PROFILES {
        for choice in choices() {
            for (has_x, has_y) in availabilities() {
                let s = select(profile, &choice, has_x.then_some(&x), has_y.then_some(&y));
                all.push((profile, choice.clone(), (has_x, has_y), s));
            }
        }
    }
    all
}

#[test]
fn every_axis_selection_is_either_picked_or_unavailable() {
    for (profile, choice, present, s) in every_selection() {
        assert_eq!(s.axes.len(), 2, "{profile:?} {choice:?} {present:?}");
        for a in &s.axes {
            let which = format!("{profile:?} {choice:?} {present:?} axis {:?}", a.axis);
            assert_eq!(a.pick.is_some(), a.snippet.is_some(), "{which}");
            assert_eq!(a.pick.is_some(), a.unavailable.is_none(), "{which}");
        }
    }
}

#[test]
fn only_best_y_names_a_best_y_chip() {
    for (profile, choice, present, s) in every_selection() {
        let which = format!("{profile:?} {choice:?} {present:?}");
        if choice == SourceChoice::BestY {
            assert_eq!(
                s.best_y.is_some(),
                s.axes.iter().any(|a| a.chip.is_some()),
                "{which}"
            );
        } else {
            assert_eq!(s.best_y, None, "{which}");
        }
    }
}
