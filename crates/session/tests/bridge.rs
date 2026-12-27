#[macro_use]
mod common;

use std::collections::HashMap;

use common::{real, window_markers_x_short};
use wobblescope_core::RawSamples;
use wobblescope_core::axes_map::Mounting;
use wobblescope_core::direction::Direction;
use wobblescope_core::eligibility::{Coverage, DatasetInput, Decision, Health};
use wobblescope_core::fit::{Axis, FitParams};
use wobblescope_core::multichip::analyze;
use wobblescope_session::SessionError;
use wobblescope_session::bridge::{
    AxesMapChip, ChipCapture, apply_overrides, axes_map_inputs, axes_map_params, belt_inputs,
    dataset_inputs,
};
use wobblescope_session::codec::{decode_samples, encode_samples};
use wobblescope_session::meta::{
    AXES_MAP_DIRECTIONS, AxesMapRun, ChipMeta, Outcome, ProbePoint, SegmentFile, SegmentMeta,
    SessionMeta, Source, TimeDomain, TimeWindow, sample_file_name,
};

fn chip(name: &str, health: Health) -> ChipMeta {
    ChipMeta {
        name: name.to_owned(),
        chip_type: None,
        nominal_rate_hz: None,
        observed_rate_hz: None,
        axes_map: None,
        mounting: None,
        health,
        health_notes: vec![],
    }
}

fn entry(chip: u32, segment: usize, count: usize, coverage: Coverage) -> SegmentFile {
    SegmentFile {
        chip,
        sample_file: sample_file_name(chip as usize, segment),
        sample_count: count as u32,
        coverage,
        health: None,
        health_notes: Vec::new(),
    }
}

fn meta(chips: Vec<ChipMeta>, segments: Vec<SegmentMeta>) -> SessionMeta {
    SessionMeta {
        format_version: 1,
        id: "bridge".to_owned(),
        created_at: "2026-10-31T19:00:00Z".to_owned(),
        name: None,
        source: Source::Capture,
        time_domain: TimeDomain::KlipperPrintTime,
        mode: None,
        settings: None,
        printer: None,
        outcome: Outcome::Complete,
        axes_map_run: None,
        motors: vec![],
        vibrations_run: None,
        notes: vec![],
        probe_points: vec![ProbePoint { position: None }],
        chips,
        segments,
    }
}

/// The two real chips of the `win_x_short` capture and the window their markers bracket.
struct Win {
    adxl: RawSamples,
    ebb: RawSamples,
    window: std::ops::Range<f64>,
}

fn win() -> Win {
    let m = window_markers_x_short();
    Win {
        adxl: real("win_x_short_adxl345"),
        ebb: real("win_x_short_ebb36"),
        window: m.p1_move_end..m.p2_sweep_end,
    }
}

/// An in-memory store: sample files are encoded and decoded like real ones.
fn loader(
    files: Vec<(&str, &RawSamples)>,
) -> impl FnMut(&SegmentFile) -> Result<RawSamples, SessionError> {
    let stored: HashMap<String, Vec<u8>> = files
        .into_iter()
        .map(|(n, s)| (n.to_owned(), encode_samples(s).unwrap()))
        .collect();
    move |f| decode_samples(&stored[&f.sample_file])
}

fn two_chip_x_meta(w: &Win, coverage: Coverage, ebb_health: Health) -> SessionMeta {
    meta(
        vec![
            chip("adxl345", Health::Ok),
            chip("lis2dw ebb36", ebb_health),
        ],
        vec![SegmentMeta {
            axis: Axis::X.into(),
            point: 0,
            window: Some(TimeWindow {
                start: w.window.start,
                end: w.window.end,
            }),
            files: vec![
                entry(0, 0, w.adxl.len(), Coverage::Complete),
                entry(1, 0, w.ebb.len(), coverage),
            ],
            steps: vec![],
        }],
    )
}

fn direct(w: &Win, coverage: Coverage, ebb_health: Health) -> Vec<DatasetInput> {
    let input = |chip: &str, samples: &RawSamples, health, coverage| DatasetInput {
        chip: chip.to_owned(),
        point: 0,
        samples: samples.clone(),
        health,
        coverage,
        include_override: false,
        window: Some(w.window.clone()),
        exclusions: Vec::new(),
        load_error: None,
    };
    vec![
        input("adxl345", &w.adxl, Health::Ok, Coverage::Complete),
        input("lis2dw ebb36", &w.ebb, ebb_health, coverage),
    ]
}

parity_test! {
    fn analysis_through_a_session_equals_direct_analysis() {
        let w = win();
        let m = two_chip_x_meta(&w, Coverage::Complete, Health::Ok);
        let via = dataset_inputs(
            &m,
            Axis::X,
            loader(vec![("c0-s0.zst", &w.adxl), ("c1-s0.zst", &w.ebb)]),
        )
        .unwrap();
        let params = FitParams::default();
        let a = analyze(&via, &params).unwrap();
        let b = analyze(&direct(&w, Coverage::Complete, Health::Ok), &params).unwrap();
        assert_eq!(a, b);
        assert!(a.per_chip.iter().all(|c| !c.windows.is_empty()));
    }
}

parity_test! {
    fn only_the_requested_axis_is_returned_in_segment_then_file_order() {
        let s = |n: usize| RawSamples { t: vec![0.0; n], x: vec![0.0; n], y: vec![0.0; n], z: vec![0.0; n] };
        let m = meta(
            vec![chip("a", Health::Ok), chip("b", Health::Ok)],
            vec![
                SegmentMeta {
                    axis: Axis::X.into(),
                    point: 0,
                    window: None,
                    files: vec![entry(1, 0, 2, Coverage::Complete), entry(0, 0, 2, Coverage::Complete)],
 steps: vec![],
 },
                SegmentMeta {
                    axis: Axis::Y.into(),
                    point: 0,
                    window: None,
                    files: vec![entry(0, 1, 2, Coverage::Complete)],
 steps: vec![],
 },
            ],
        );
        let samples = s(2);
        let inputs = dataset_inputs(&m, Axis::X, |_| Ok(samples.clone())).unwrap();
        let names: Vec<&str> = inputs.iter().map(|i| i.chip.as_str()).collect();
        assert_eq!(names, ["b", "a"]);
        let y = dataset_inputs(&m, Axis::Y, |_| Ok(samples.clone())).unwrap();
        assert_eq!(y.len(), 1);
        assert!(inputs.iter().all(|i| !i.include_override && i.window.is_none()));
    }
}

parity_test! {
    fn incomplete_coverage_reaches_eligibility() {
        let w = win();
        let missing = "last 3.2 s".to_owned();
        let coverage = Coverage::Incomplete { missing: missing.clone() };
        let m = two_chip_x_meta(&w, coverage, Health::Ok);
        let inputs = dataset_inputs(
            &m,
            Axis::X,
            loader(vec![("c0-s0.zst", &w.adxl), ("c1-s0.zst", &w.ebb)]),
        )
        .unwrap();
        let a = analyze(&inputs, &FitParams::default()).unwrap();
        let d = &a.eligibility.decisions[1];
        assert_eq!(d.chip, "lis2dw ebb36");
        assert_eq!(d.decision, Decision::Excluded);
        assert!(d.reasons.contains(&"incomplete coverage: last 3.2 s".to_owned()));
    }
}

parity_test! {
    fn degraded_health_reaches_eligibility() {
        let w = win();
        let m = two_chip_x_meta(&w, Coverage::Complete, Health::Degraded);
        let inputs = dataset_inputs(
            &m,
            Axis::X,
            loader(vec![("c0-s0.zst", &w.adxl), ("c1-s0.zst", &w.ebb)]),
        )
        .unwrap();
        let a = analyze(&inputs, &FitParams::default()).unwrap();
        let d = &a.eligibility.decisions[1];
        assert_eq!(d.decision, Decision::Excluded);
        assert!(d.reasons.contains(&"degraded capture health".to_owned()));
    }
}

parity_test! {
    fn an_override_includes_the_named_chip_and_leaves_the_others_alone() {
        let w = win();
        let m = two_chip_x_meta(&w, Coverage::Complete, Health::Degraded);
        let mut inputs = dataset_inputs(
            &m,
            Axis::X,
            loader(vec![("c0-s0.zst", &w.adxl), ("c1-s0.zst", &w.ebb)]),
        )
        .unwrap();
        apply_overrides(&mut inputs, &["lis2dw ebb36".to_owned(), "no such chip".to_owned()]);
        assert_eq!(
            inputs.iter().map(|i| i.include_override).collect::<Vec<_>>(),
            vec![false, true]
        );
        let a = analyze(&inputs, &FitParams::default()).unwrap();
        assert_eq!(a.eligibility.decisions[0].decision, Decision::Included);
        let d = &a.eligibility.decisions[1];
        assert_eq!(d.decision, Decision::Overridden);
        assert!(d.reasons.contains(&"degraded capture health".to_owned()));
    }
}

parity_test! {
    fn a_loaded_length_that_differs_from_the_recorded_count_drops_the_recording() {
        let m = meta(
            vec![chip("a", Health::Ok)],
            vec![SegmentMeta {
                axis: Axis::X.into(),
                point: 0,
                window: None,
                files: vec![entry(0, 0, 1000, Coverage::Complete)],
 steps: vec![],
 }],
        );
        let short = RawSamples { t: vec![0.0; 999], x: vec![0.0; 999], y: vec![0.0; 999], z: vec![0.0; 999] };
        let inputs = dataset_inputs(&m, Axis::X, |_| Ok(short.clone())).unwrap();
        let message = inputs[0].load_error.as_deref().unwrap();
        assert!(message.contains("1000") && message.contains("999"), "{message}");
        assert!(inputs[0].samples.is_empty());
    }
}

parity_test! {
    fn a_file_that_fails_to_load_is_dropped_and_the_other_chip_analysed() {
        let w = win();
        let m = two_chip_x_meta(&w, Coverage::Complete, Health::Ok);
        let mut good = loader(vec![("c0-s0.zst", &w.adxl)]);
        let inputs = dataset_inputs(&m, Axis::X, |f| {
            if f.sample_file == "c1-s0.zst" { Err(SessionError::Truncated) } else { good(f) }
        })
        .unwrap();
        assert_eq!(inputs[1].load_error.as_deref(), Some(SessionError::Truncated.to_string().as_str()));
        let a = analyze(&inputs, &FitParams::default()).unwrap();
        assert!(a.eligibility.decisions[1].dropped.is_some());
        assert!(a.per_chip[0].recommendation.is_some());
        assert!(a.worst_case.is_some());
    }
}

parity_test! {
    fn a_metadata_rule_violation_still_fails() {
        let w = win();
        let mut m = two_chip_x_meta(&w, Coverage::Complete, Health::Ok);
        m.segments[0].point = 7;
        assert!(dataset_inputs(&m, Axis::X, |_| Ok(RawSamples::default())).is_err());
    }
}

/// One chip recorded on X and on Y at the same point, each file with its own stored health.
fn two_axis_meta(
    w: &Win,
    chip_health: Health,
    x: Option<Health>,
    y: Option<Health>,
) -> SessionMeta {
    let window = Some(TimeWindow {
        start: w.window.start,
        end: w.window.end,
    });
    let file = |segment, health| SegmentFile {
        health,
        ..entry(0, segment, w.adxl.len(), Coverage::Complete)
    };
    meta(
        vec![chip("adxl345", chip_health)],
        vec![
            SegmentMeta {
                axis: Axis::X.into(),
                point: 0,
                window,
                files: vec![file(0, x)],
                steps: vec![],
            },
            SegmentMeta {
                axis: Axis::Y.into(),
                point: 0,
                window,
                files: vec![file(1, y)],
                steps: vec![],
            },
        ],
    )
}

parity_test! {
    fn each_recording_is_judged_by_its_own_stored_health() {
        let w = win();
        let m = two_axis_meta(&w, Health::Degraded, Some(Health::Degraded), Some(Health::Ok));
        let load = || loader(vec![("c0-s0.zst", &w.adxl), ("c0-s1.zst", &w.adxl)]);
        let y = analyze(&dataset_inputs(&m, Axis::Y, load()).unwrap(), &FitParams::default()).unwrap();
        assert_eq!(y.eligibility.decisions[0].decision, Decision::Included);
        assert_eq!(y.per_chip[0].health, Health::Ok);
        assert!(y.worst_case.is_some());
        let x = analyze(&dataset_inputs(&m, Axis::X, load()).unwrap(), &FitParams::default()).unwrap();
        assert_eq!(x.eligibility.decisions[0].decision, Decision::Excluded);
        assert_eq!(x.per_chip[0].health, Health::Degraded);
    }
}

parity_test! {
    fn a_recording_without_stored_health_takes_its_chips() {
        let w = win();
        let m = two_axis_meta(&w, Health::Ok, None, None);
        let inputs = dataset_inputs(&m, Axis::X, loader(vec![("c0-s0.zst", &w.adxl)])).unwrap();
        assert_eq!(inputs[0].health, Health::Ok);
    }
}

fn rated(nominal: Option<f64>, observed: Option<f64>) -> SessionMeta {
    let w = win();
    let mut m = two_chip_x_meta(&w, Coverage::Complete, Health::Ok);
    m.chips[1].nominal_rate_hz = nominal;
    m.chips[1].observed_rate_hz = observed;
    m
}

parity_test! {
    fn an_undersampled_chip_is_excluded_and_the_override_includes_it() {
        let w = win();
        let m = rated(Some(1600.0), Some(395.0));
        let load = || loader(vec![("c0-s0.zst", &w.adxl), ("c1-s0.zst", &w.ebb)]);
        let mut inputs = dataset_inputs(&m, Axis::X, load()).unwrap();
        let a = analyze(&inputs, &FitParams::default()).unwrap();
        let d = &a.eligibility.decisions[1];
        assert_eq!(d.decision, Decision::Excluded);
        let reason = d.reasons.join("; ");
        assert!(reason.contains("395 Hz") && reason.contains("1600 Hz") && reason.contains("firmware"), "{reason}");
        apply_overrides(&mut inputs, &["lis2dw ebb36".to_owned()]);
        let a = analyze(&inputs, &FitParams::default()).unwrap();
        assert_eq!(a.eligibility.decisions[1].decision, Decision::Overridden);
        let both = analyze(&direct(&w, Coverage::Complete, Health::Ok), &FitParams::default()).unwrap();
        assert_eq!(a.worst_case, both.worst_case);
    }
}

parity_test! {
    fn no_undersampling_rule_without_both_rates_or_at_exactly_half() {
        let w = win();
        for m in [rated(None, Some(395.0)), rated(Some(1600.0), None), rated(Some(1600.0), Some(800.0))] {
            let inputs = dataset_inputs(&m, Axis::X, loader(vec![("c0-s0.zst", &w.adxl), ("c1-s0.zst", &w.ebb)])).unwrap();
            assert!(inputs[1].exclusions.is_empty(), "{:?}", m.chips[1]);
        }
    }
}

parity_test! {
    fn an_axis_with_no_segments_yields_nothing() {
        let w = win();
        let m = two_chip_x_meta(&w, Coverage::Complete, Health::Ok);
        let inputs = dataset_inputs(&m, Axis::Y, |_| panic!("no file should be loaded")).unwrap();
        assert!(inputs.is_empty());
    }
}

/// Two chips recorded belt A (segment 0) and belt B (segment 1) at point 0. `b_chips` lists the
/// chips that have a belt B file.
fn belt_meta(w: &Win, b_chips: &[u32]) -> SessionMeta {
    let window = Some(TimeWindow {
        start: w.window.start,
        end: w.window.end,
    });
    let file = |chip: u32, segment| {
        let count = if chip == 0 { w.adxl.len() } else { w.ebb.len() };
        entry(chip, segment, count, Coverage::Complete)
    };
    let mut m = meta(
        vec![
            chip("adxl345", Health::Ok),
            chip("lis2dw ebb36", Health::Ok),
        ],
        vec![
            SegmentMeta {
                axis: Direction::BELT_A,
                point: 0,
                window,
                files: vec![file(0, 0), file(1, 0)],
                steps: vec![],
            },
            SegmentMeta {
                axis: Direction::BELT_B,
                point: 0,
                window,
                files: b_chips.iter().map(|&c| file(c, 1)).collect(),
                steps: vec![],
            },
        ],
    );
    m.format_version = 2;
    m
}

fn belt_files(w: &Win) -> Vec<(&'static str, &RawSamples)> {
    vec![
        ("c0-s0.zst", &w.adxl),
        ("c1-s0.zst", &w.ebb),
        ("c0-s1.zst", &w.adxl),
        ("c1-s1.zst", &w.ebb),
    ]
}

parity_test! {
    fn belt_inputs_picks_the_chips_two_segments() {
        let w = win();
        let m = belt_meta(&w, &[0, 1]);
        let (point, a, b) = belt_inputs(&m, "lis2dw ebb36", loader(belt_files(&w))).unwrap();
        let (a, b) = (a.unwrap(), b.unwrap());
        assert_eq!(point, 0);
        assert_eq!((a.chip.as_str(), b.chip.as_str()), ("lis2dw ebb36", "lis2dw ebb36"));
        assert_eq!(a.samples, w.ebb);
        assert_eq!(b.samples, w.ebb);
        assert_eq!(a.window, Some(w.window.clone()));
    }
}

parity_test! {
    fn belt_inputs_reads_the_x_and_z_pair() {
        let w = win();
        let mut m = belt_meta(&w, &[0, 1]);
        // Z is recorded first and has a shorter window, so the order of the answer comes from
        // the direction and not from the position.
        m.segments[0].axis = Direction::XZ_BELT_Z;
        m.segments[1].axis = Direction::XZ_BELT_X;
        let shorter = TimeWindow {
            start: w.window.start,
            end: w.window.end - 0.5,
        };
        m.segments[0].window = Some(shorter);
        let (_, a, b) = belt_inputs(&m, "lis2dw ebb36", loader(belt_files(&w))).unwrap();
        assert_eq!(a.unwrap().window, Some(w.window.clone()));
        assert_eq!(b.unwrap().window, Some(shorter.start..shorter.end));
    }
}

parity_test! {
    fn the_point_of_a_belt_session_is_the_shared_segment_point_or_0_without_belts() {
        let w = win();
        let mut m = belt_meta(&w, &[0, 1]);
        m.probe_points = vec![ProbePoint { position: None }; 4];
        for segment in &mut m.segments {
            segment.point = 3;
        }
        let (point, a, b) = belt_inputs(&m, "adxl345", loader(belt_files(&w))).unwrap();
        assert_eq!(point, 3);
        assert!(a.is_some() && b.is_some());
        let (point, a, b) = belt_inputs(&m, "no such chip", loader(belt_files(&w))).unwrap();
        assert_eq!(point, 3);
        assert!(a.is_none() && b.is_none());
        m.segments.clear();
        let (point, _, _) = belt_inputs(&m, "adxl345", loader(belt_files(&w))).unwrap();
        assert_eq!(point, 0);
    }
}

parity_test! {
    fn the_belt_point_comes_from_the_segments_even_for_a_chip_without_files() {
        let w = win();
        let mut m = belt_meta(&w, &[0, 1]);
        m.probe_points = vec![ProbePoint { position: None }; 4];
        for segment in &mut m.segments {
            segment.point = 3;
            segment.files.retain(|f| f.chip == 1);
        }
        let (point, a, b) = belt_inputs(&m, "adxl345", loader(belt_files(&w))).unwrap();
        assert_eq!(point, 3);
        assert!(a.is_none() && b.is_none());
    }
}

parity_test! {
    fn the_loader_is_never_called_for_another_chip() {
        let w = win();
        let m = belt_meta(&w, &[0, 1]);
        let mut asked = Vec::new();
        let mut inner = loader(belt_files(&w));
        belt_inputs(&m, "adxl345", |f| {
            asked.push(f.sample_file.clone());
            inner(f)
        })
        .unwrap();
        assert_eq!(asked, ["c0-s0.zst", "c0-s1.zst"]);
    }
}

parity_test! {
    fn a_chip_missing_from_belt_b_gives_none_for_b() {
        let w = win();
        let m = belt_meta(&w, &[0]);
        let (point, a, b) = belt_inputs(&m, "lis2dw ebb36", loader(belt_files(&w))).unwrap();
        assert_eq!(point, 0);
        assert!(a.is_some());
        assert!(b.is_none());
    }
}

fn tiny(n: usize, seed: f64) -> RawSamples {
    RawSamples {
        t: (0..n).map(|i| i as f64 * 0.001).collect(),
        x: (0..n).map(|i| seed + i as f64).collect(),
        y: vec![0.0; n],
        z: vec![0.0; n],
    }
}

/// An axes-map session of the named chips. `files[chip][segment]` is that recording's sample
/// count and coverage, or `None` for no recording.
fn axes_map_meta(chips: Vec<ChipMeta>, files: Vec<[Option<(usize, Coverage)>; 3]>) -> SessionMeta {
    let mut m = meta(chips, Vec::new());
    m.format_version = 2;
    m.axes_map_run = Some(AxesMapRun {
        max_velocity: None,
        speed: 80.0,
        accel: 1000.0,
        z_height: 30.0,
        travel_speed: 150.0,
        max_z_velocity: Some(10.0),
        max_z_accel: Some(100.0),
    });
    m.probe_points = (0..3).map(|_| ProbePoint { position: None }).collect();
    m.segments = (0..3)
        .map(|s| SegmentMeta {
            axis: AXES_MAP_DIRECTIONS[s],
            point: s as u32,
            window: None,
            files: files
                .iter()
                .enumerate()
                .filter_map(|(c, per)| {
                    per[s]
                        .clone()
                        .map(|(count, coverage)| entry(c as u32, s, count, coverage))
                })
                .collect(),
            steps: vec![],
        })
        .collect();
    m
}

fn full(n: usize) -> [Option<(usize, Coverage)>; 3] {
    [
        Some((n, Coverage::Complete)),
        Some((n, Coverage::Complete)),
        Some((n, Coverage::Complete)),
    ]
}

/// Serves `tiny` recordings of the recorded length, except for the files named in `unreadable`.
fn axes_map_loader(
    m: &SessionMeta,
    unreadable: Vec<String>,
) -> impl FnMut(&SegmentFile) -> Result<RawSamples, SessionError> {
    let counts: HashMap<String, usize> = m
        .segments
        .iter()
        .flat_map(|s| &s.files)
        .map(|f| (f.sample_file.clone(), f.sample_count as usize))
        .collect();
    move |f| {
        if unreadable.contains(&f.sample_file) {
            Err(SessionError::BadMagic)
        } else {
            Ok(tiny(counts[&f.sample_file], 1.0))
        }
    }
}

fn missing_of(c: &ChipCapture) -> &str {
    match c {
        ChipCapture::Incomplete { missing, .. } => missing,
        ChipCapture::Ready { .. } => panic!("expected Incomplete"),
    }
}

parity_test! {
    fn the_segment_windows_go_to_the_analysis_input() {
        let mut m = axes_map_meta(vec![chip("adxl345", Health::Ok)], vec![full(6)]);
        m.segments[0].window = Some(TimeWindow { start: 10.0, end: 11.5 });
        m.segments[2].window = Some(TimeWindow { start: 14.0, end: 17.25 });
        let out = axes_map_inputs(&m, axes_map_loader(&m, vec![])).unwrap();
        let ChipCapture::Ready { input, .. } = &out[0] else {
            panic!("expected Ready");
        };
        assert_eq!(input.windows, [Some(10.0..11.5), None, Some(14.0..17.25)]);
    }
}

parity_test! {
    fn three_complete_segments_make_a_ready_input() {
        let mut chips = vec![chip("adxl345", Health::Ok)];
        chips[0].axes_map = Some("x,y,z".to_owned());
        chips[0].mounting = Some("bed".to_owned());
        let m = axes_map_meta(chips, vec![full(6)]);
        let out = axes_map_inputs(&m, axes_map_loader(&m, vec![])).unwrap();
        assert_eq!(out.len(), 1);
        let ChipCapture::Ready { input, health, health_notes } = &out[0] else {
            panic!("expected Ready");
        };
        assert_eq!(input.chip, "adxl345");
        assert_eq!(input.configured_map.as_deref(), Some("x,y,z"));
        assert_eq!(input.mounting, Mounting::Bed);
        assert!(input.segments.iter().all(|s| s.len() == 6));
        assert_eq!(*health, Health::Ok);
        assert!(health_notes.is_empty());

        let params = axes_map_params(&m).unwrap();
        assert_eq!(params.speed, 80.0);
        assert_eq!(params.accel, 1000.0);
        assert_eq!(params.max_z_velocity, Some(10.0));
        assert_eq!(params.max_z_accel, Some(100.0));
    }
}

parity_test! {
    fn a_run_stopped_after_two_segments_is_incomplete_for_every_chip() {
        let two = || [Some((6, Coverage::Complete)), Some((6, Coverage::Complete)), None];
        let m = axes_map_meta(
            vec![chip("a", Health::Ok), chip("b", Health::Ok)],
            vec![two(), two()],
        );
        let out = axes_map_inputs(&m, axes_map_loader(&m, vec![])).unwrap();
        assert_eq!(out.len(), 2);
        for c in &out {
            assert_eq!(missing_of(c), "the recording of the Z move is missing");
        }
    }
}

parity_test! {
    fn one_chip_missing_a_segment_is_incomplete_while_the_other_is_ready() {
        let m = axes_map_meta(
            vec![chip("a", Health::Ok), chip("b", Health::Ok)],
            vec![
                full(6),
                [Some((6, Coverage::Complete)), None, Some((6, Coverage::Complete))],
            ],
        );
        let out = axes_map_inputs(&m, axes_map_loader(&m, vec![])).unwrap();
        assert!(matches!(&out[0], ChipCapture::Ready { input, .. } if input.chip == "a"));
        assert!(matches!(&out[1], ChipCapture::Incomplete { chip, .. } if chip == "b"));
        assert_eq!(missing_of(&out[1]), "the recording of the Y move is missing");
    }
}

parity_test! {
    fn incomplete_coverage_names_what_is_missing() {
        let m = axes_map_meta(
            vec![chip("a", Health::Ok)],
            vec![[
                Some((6, Coverage::Complete)),
                Some((6, Coverage::Incomplete { missing: "the last 2 s".to_owned() })),
                Some((6, Coverage::Complete)),
            ]],
        );
        let out = axes_map_inputs(&m, axes_map_loader(&m, vec![])).unwrap();
        assert_eq!(missing_of(&out[0]), "the last 2 s");
    }
}

parity_test! {
    fn an_unreadable_file_makes_only_its_chip_incomplete() {
        let m = axes_map_meta(
            vec![chip("a", Health::Ok), chip("b", Health::Ok)],
            vec![full(6), full(6)],
        );
        let out = axes_map_inputs(&m, axes_map_loader(&m, vec!["c1-s1.zst".to_owned()])).unwrap();
        assert!(matches!(&out[0], ChipCapture::Ready { .. }));
        let missing = missing_of(&out[1]);
        assert_eq!(missing, "the recording of the Y move is missing or damaged");

        // A file with the wrong sample count is treated alike.
        let mut wrong = m.clone();
        wrong.segments[2].files[0].sample_count = 7;
        let out = axes_map_inputs(&wrong, axes_map_loader(&m, vec![])).unwrap();
        let missing = missing_of(&out[0]);
        assert_eq!(missing, "the recording of the Z move is missing or damaged");
        assert!(matches!(&out[1], ChipCapture::Ready { .. }));
    }
}

parity_test! {
    fn health_is_the_worst_of_chip_and_files_with_joined_notes() {
        let mut chips = vec![chip("a", Health::Ok)];
        chips[0].health_notes = vec!["chip note".to_owned(), "shared".to_owned()];
        let mut m = axes_map_meta(chips, vec![full(6)]);
        m.segments[0].files[0].health_notes = vec!["shared".to_owned(), "x note".to_owned()];
        m.segments[1].files[0].health = Some(Health::Degraded);
        m.segments[1].files[0].health_notes = vec!["y note".to_owned()];
        let out = axes_map_inputs(&m, axes_map_loader(&m, vec![])).unwrap();
        let ChipCapture::Ready { health, health_notes, .. } = &out[0] else {
            panic!("expected Ready");
        };
        assert_eq!(*health, Health::Degraded);
        assert_eq!(health_notes, &["chip note", "shared", "x note", "y note"]);
    }
}

parity_test! {
    fn the_chip_result_serialises_with_its_state() {
        let failed = AxesMapChip::Failed { chip: "a".to_owned(), message: "boom".to_owned() };
        let v = serde_json::to_value(&failed).unwrap();
        assert_eq!(v["state"], "Failed");
        assert_eq!(v["message"], "boom");
    }
}

#[test]
fn axes_map_params_use_recorded_velocity_limit_and_keep_legacy_speed() {
    let mut m = axes_map_meta(vec![chip("a", Health::Ok)], vec![full(6)]);
    assert_eq!(axes_map_params(&m).unwrap().speed, 80.0);
    m.axes_map_run.as_mut().unwrap().max_velocity = Some(10.0);
    assert_eq!(axes_map_params(&m).unwrap().speed, 10.0);
    m.axes_map_run.as_mut().unwrap().max_velocity = Some(0.0);
    assert!(axes_map_params(&m).is_err());
}

mod vibrations {
    use std::collections::HashMap;

    use wobblescope_core::RawSamples;
    use wobblescope_core::direction::Direction;
    use wobblescope_core::eligibility::{Coverage, Decision, Health};
    use wobblescope_core::vibrations::{
        Grid, Kinematics, VibrationsParams, VibrationsResult, step_psds, worst_case,
    };
    use wobblescope_session::SessionError;
    use wobblescope_session::bridge::{analyze_vibrations, vibrations_inputs};
    use wobblescope_session::meta::{
        ChipMeta, Outcome, ProbePoint, SegmentFile, SegmentMeta, SessionKind, SessionMeta, Source,
        StepMeta, TimeDomain, TimeWindow, VibrationsRun, expected_speeds, sample_file_name,
    };

    fn chip(name: &str, health: Health) -> ChipMeta {
        ChipMeta {
            name: name.to_owned(),
            chip_type: None,
            nominal_rate_hz: None,
            observed_rate_hz: None,
            axes_map: None,
            mounting: None,
            health,
            health_notes: vec![],
        }
    }

    const SPEEDS: [f64; 4] = [20.0, 30.0, 40.0, 50.0];
    /// Quiet time before a step's first move, after its last move, and between steps. The gap is
    /// loud noise that must never reach an analysis.
    const LEAD_S: f64 = 0.3;
    /// The pause a capture leaves after the last stroke of a step.
    const PAUSE_S: f64 = wobblescope_session::moves::STEP_PAUSE_SECONDS;
    const GAP_S: f64 = 1.0;

    /// What a synthetic recording is made of: the run and the chips' sample rate.
    #[derive(Clone)]
    struct Setup {
        run: VibrationsRun,
        rate: f64,
    }

    struct Timing {
        speed: f64,
        start: f64,
        end: f64,
    }

    fn run(size: f64, accel: f64, speeds: (f64, f64, f64)) -> VibrationsRun {
        VibrationsRun {
            size,
            z_height: 20.0,
            max_speed: speeds.1,
            speed_increment: speeds.2,
            accel,
            travel_speed: 120.0,
            min_speed: speeds.0,
            kinematics: "cartesian".to_owned(),
            max_velocity: None,
            angular_step: None,
        }
    }

    fn setup() -> Setup {
        Setup {
            run: run(100.0, 3000.0, (20.0, 50.0, 10.0)),
            rate: 1600.0,
        }
    }

    impl Setup {
        /// The steps in order, each a lead, its moves and a pause, with a gap after it.
        fn timings(&self) -> Vec<Timing> {
            let mut cursor = 0.0;
            expected_speeds(&self.run)
                .into_iter()
                .map(|speed| {
                    let profile = self.run.move_profile(speed);
                    let stroke = 2.0 * profile.ramp_s + profile.cruise_s;
                    let end = cursor + LEAD_S + f64::from(profile.moves) * stroke + PAUSE_S;
                    let timing = Timing {
                        speed,
                        start: cursor,
                        end,
                    };
                    cursor = end + GAP_S;
                    timing
                })
                .collect()
        }

        fn sample_count(&self) -> usize {
            let last = self.timings().pop().unwrap();
            ((last.end + GAP_S) * self.rate).round() as usize
        }
    }

    /// One recording of the run: quiet between moves, a loud slow tone in the ramps and a tone as
    /// loud as `amplitude` times the speed in the constant-speed part.
    fn recording(setup: &Setup, amplitude: f64) -> RawSamples {
        let timings = setup.timings();
        let mut s = RawSamples::default();
        let mut seed = 12345_u64;
        for i in 0..setup.sample_count() {
            let t = i as f64 / setup.rate;
            seed = seed
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            let noise = ((seed >> 33) as f64 / f64::from(1_u32 << 31)) - 0.5;
            let (level, frequency) = match timings.iter().find(|s| (s.start..s.end).contains(&t)) {
                None => (1000.0, 80.0),
                Some(step) => {
                    let profile = setup.run.move_profile(step.speed);
                    let stroke = 2.0 * profile.ramp_s + profile.cruise_s;
                    let into = t - step.start - LEAD_S;
                    let moving = into >= 0.0 && into < f64::from(profile.moves) * stroke;
                    let in_stroke = into % stroke;
                    let ramp = in_stroke < profile.ramp_s || in_stroke >= stroke - profile.ramp_s;
                    match (moving, ramp) {
                        (false, _) => (0.0, 80.0),
                        (true, true) => (10.0 * amplitude * step.speed, 8.0),
                        (true, false) => (amplitude * step.speed, 80.0),
                    }
                }
            };
            let tone = (2.0 * std::f64::consts::PI * frequency * t).sin();
            s.t.push(t);
            s.x.push(level * tone + noise);
            s.y.push(level * 0.5 * (2.0 * std::f64::consts::PI * 110.0 * t).sin() + noise);
            s.z.push(noise);
        }
        s
    }

    fn segment(setup: &Setup, axis: Direction, files: Vec<SegmentFile>) -> SegmentMeta {
        let timings = setup.timings();
        SegmentMeta {
            axis,
            point: 0,
            window: Some(TimeWindow {
                start: 0.0,
                end: setup.sample_count() as f64 / setup.rate,
            }),
            files,
            steps: timings
                .iter()
                .map(|t| StepMeta {
                    speed: t.speed,
                    window: TimeWindow {
                        start: t.start,
                        end: t.end,
                    },
                    stroke_mm: None,
                })
                .collect(),
        }
    }

    fn file(setup: &Setup, chip: u32, segment: usize) -> SegmentFile {
        SegmentFile {
            chip,
            sample_file: sample_file_name(chip as usize, segment),
            sample_count: setup.sample_count() as u32,
            coverage: Coverage::Complete,
            health: None,
            health_notes: Vec::new(),
        }
    }

    /// A Cartesian vibrations session of the default setup with one chip per
    /// `(name, health, amplitude)`, and the sample files of all of them by file name.
    fn session(chips: &[(&str, Health, f64)]) -> (SessionMeta, HashMap<String, RawSamples>) {
        session_of(&setup(), chips)
    }

    fn session_of(
        setup: &Setup,
        chips: &[(&str, Health, f64)],
    ) -> (SessionMeta, HashMap<String, RawSamples>) {
        let mut files = HashMap::new();
        let mut per_segment: [Vec<SegmentFile>; 2] = [vec![], vec![]];
        for (index, (_, _, amplitude)) in chips.iter().enumerate() {
            for (segment, list) in per_segment.iter_mut().enumerate() {
                let entry = file(setup, index as u32, segment);
                files.insert(entry.sample_file.clone(), recording(setup, *amplitude));
                list.push(entry);
            }
        }
        let [x, y] = per_segment;
        let meta = SessionMeta {
            format_version: 1,
            id: "vibrations".to_owned(),
            created_at: "2026-11-16T10:00:00Z".to_owned(),
            name: None,
            source: Source::Capture,
            time_domain: TimeDomain::KlipperPrintTime,
            mode: None,
            settings: None,
            printer: None,
            outcome: Outcome::Complete,
            axes_map_run: None,
            motors: vec![],
            vibrations_run: Some(setup.run.clone()),
            notes: vec![],
            probe_points: vec![ProbePoint { position: None }],
            chips: chips
                .iter()
                .map(|(n, h, _)| ChipMeta {
                    observed_rate_hz: Some(setup.rate),
                    ..chip(n, *h)
                })
                .collect(),
            segments: vec![
                segment(setup, Direction::X, x),
                segment(setup, Direction::Y, y),
            ],
        };
        (meta, files)
    }

    fn loader<'a>(
        files: &'a HashMap<String, RawSamples>,
    ) -> impl FnMut(&SegmentFile) -> Result<RawSamples, SessionError> + 'a {
        |file| {
            files
                .get(&file.sample_file)
                .cloned()
                .ok_or_else(|| SessionError::Invalid {
                    field: file.sample_file.clone(),
                    reason: "sample file is not loaded".to_owned(),
                })
        }
    }

    fn grid_of(result: &VibrationsResult) -> Grid {
        Grid {
            angles: result.angles.clone(),
            speeds: result.speeds.clone(),
            data: result.grid.clone(),
        }
    }

    parity_test! {
        fn steps_are_cut_from_the_segment_file_by_their_windows() {
            let (meta, files) = session(&[("a", Health::Ok, 1.0)]);
            let steps = vibrations_inputs(&meta, "a", loader(&files)).unwrap().steps;
            assert_eq!(steps.len(), 2 * SPEEDS.len());
            for (i, step) in steps.iter().enumerate() {
                let (angle, k) = if i < SPEEDS.len() { (0.0, i) } else { (90.0, i - SPEEDS.len()) };
                assert_eq!(step.angle, angle);
                assert_eq!(step.speed, SPEEDS[k]);
                let timing = &setup().timings()[k];
                assert_eq!(step.samples.t[0], (timing.start * 1600.0).ceil() / 1600.0);
                assert!(step.samples.t.iter().all(|t| (timing.start..timing.end).contains(t)));
                assert!(!step.stretches.is_empty());
            }
        }
    }

    parity_test! {
        fn a_recorded_run_analyses_end_to_end() {
            let (meta, files) = session(&[("a", Health::Ok, 1.0), ("b", Health::Ok, 2.0)]);
            let out = analyze_vibrations(&meta, 200.0, false, loader(&files)).unwrap();
            assert_eq!(out.per_chip.len(), 2);
            for chip in &out.per_chip {
                assert!(chip.excluded.is_none() && chip.failure.is_none(), "{chip:?}");
                assert!(chip.result.is_some(), "{chip:?}");
            }
            let worst = out.worst_case.expect("a worst case over both chips");
            // The grid has six points per measured speed, from the lowest to the highest.
            let points = 6 * SPEEDS.len();
            assert_eq!(worst.speeds.len(), points);
            assert_eq!((worst.speeds[0], worst.speeds[points - 1]), (20.0, 50.0));
            assert_eq!(worst.angles.len(), worst.angle_energy.len());
            assert_eq!(worst.grid.len(), worst.angles.len());
            assert!(worst.grid.iter().all(|row| row.len() == points));
            for curve in [&worst.speed_min, &worst.speed_max, &worst.speed_variance, &worst.vibration_metric] {
                assert_eq!(curve.len(), points);
            }
            for chip in &out.per_chip {
                let result = chip.result.as_ref().unwrap();
                assert_eq!(result.steps.len(), 2 * SPEEDS.len());
                // The motor profile belongs to a chip's own result. The worst case has none.
                assert!(result.motor.is_some(), "{chip:?}");
            }
            assert!(worst.motor.is_none());
        }
    }

    parity_test! {
        fn a_chip_missing_one_angle_is_excluded_with_a_reason() {
            let (mut meta, files) = session(&[("a", Health::Ok, 1.0), ("b", Health::Ok, 1.0)]);
            meta.segments[1].files.retain(|f| f.chip != 1);
            let out = analyze_vibrations(&meta, 200.0, false, loader(&files)).unwrap();
            let b = &out.per_chip[1];
            assert_eq!(b.chip, "b");
            assert_eq!(b.decisions.len(), 1);
            assert!(b.excluded.as_deref().unwrap().contains("90"));
            assert!(b.result.is_none() && b.failure.is_none());
            let a = &out.per_chip[0];
            assert!(a.excluded.is_none());
            assert_eq!(out.worst_case.as_ref().unwrap().grid, a.result.as_ref().unwrap().grid);
        }
    }

    parity_test! {
        fn a_degraded_chip_is_left_out_of_the_worst_case_but_keeps_its_own_result() {
            let (meta, files) = session(&[("a", Health::Ok, 1.0), ("b", Health::Degraded, 5.0)]);
            let out = analyze_vibrations(&meta, 200.0, false, loader(&files)).unwrap();
            let b = &out.per_chip[1];
            assert!(b.excluded.as_deref().unwrap().contains("degraded"));
            assert!(b.decisions.iter().all(|d| d.decision == Decision::Excluded));
            assert!(b.result.is_some() && b.failure.is_none());
            let worst = out.worst_case.as_ref().unwrap();
            assert!(worst.steps.is_empty() && worst.motor.is_none());
            assert_eq!(worst.grid, out.per_chip[0].result.as_ref().unwrap().grid);

            let forced = analyze_vibrations(&meta, 200.0, true, loader(&files)).unwrap();
            assert!(forced.per_chip[1].excluded.is_none());
            assert!(forced.per_chip[1].decisions.iter().all(|d| d.decision == Decision::Overridden));
            assert_ne!(forced.worst_case.unwrap().grid, worst.grid);
        }
    }

    parity_test! {
        fn an_incomplete_session_is_refused() {
            let (mut meta, files) = session(&[("a", Health::Ok, 1.0)]);
            meta.outcome = Outcome::Incomplete { reason: "stopped".to_owned() };
            let err = analyze_vibrations(&meta, 200.0, false, loader(&files)).unwrap_err();
            assert!(err.to_string().contains("incomplete"), "{err}");

            let (mut meta, files) = session(&[("a", Health::Ok, 1.0)]);
            meta.vibrations_run = None;
            assert!(analyze_vibrations(&meta, 200.0, false, loader(&files)).is_err());

            let (mut meta, files) = session(&[("a", Health::Ok, 1.0)]);
            meta.vibrations_run.as_mut().unwrap().kinematics = "delta".to_owned();
            assert!(analyze_vibrations(&meta, 200.0, false, loader(&files)).is_err());
        }
    }

    parity_test! {
        fn worst_case_uses_only_eligible_chips() {
            let (meta, files) = session(&[
                ("a", Health::Ok, 1.0),
                ("b", Health::Ok, 3.0),
                ("c", Health::Degraded, 50.0),
            ]);
            let out = analyze_vibrations(&meta, 200.0, false, loader(&files)).unwrap();
            let grid = |i: usize| grid_of(out.per_chip[i].result.as_ref().unwrap());
            let measured = |i: usize| out.per_chip[i].result.as_ref().unwrap().measured.clone();
            let params = VibrationsParams { max_freq: 200.0, kinematics: Kinematics::Cartesian };
            let mut expected = worst_case(&[(&grid(0), &measured(0)), (&grid(1), &measured(1))], &params).unwrap();
            let share = |i: usize| out.per_chip[i].result.as_ref().unwrap().above_range_share;
            expected.above_range_share = share(0).max(share(1));
            assert_eq!(out.worst_case.as_ref().unwrap(), &expected);
            let with_c = worst_case(
                &[(&grid(0), &measured(0)), (&grid(1), &measured(1)), (&grid(2), &measured(2))],
                &params,
            ).unwrap();
            assert_ne!(expected.grid, with_c.grid);
        }
    }

    parity_test! {
        fn a_missing_file_of_one_chip_does_not_stop_another_chip_or_the_worst_case() {
            let (meta, mut files) = session(&[("a", Health::Ok, 1.0), ("b", Health::Ok, 2.0)]);
            files.remove(&sample_file_name(1, 1));
            let out = analyze_vibrations(&meta, 200.0, false, loader(&files)).unwrap();
            let b = &out.per_chip[1];
            assert!(b.result.is_none());
            assert!(b.failure.as_deref().unwrap().contains(&sample_file_name(1, 1)));
            let a = out.per_chip[0].result.as_ref().unwrap();
            assert!(out.per_chip[0].failure.is_none());
            assert_eq!(out.worst_case.as_ref().unwrap().grid, a.grid);
        }
    }
    parity_test! {
        fn a_corexy_session_maps_its_diagonal_segments_to_45_and_135_degrees() {
            let (mut meta, files) = session(&[("a", Health::Ok, 1.0), ("b", Health::Ok, 1.0)]);
            meta.vibrations_run.as_mut().unwrap().kinematics = "corexy".to_owned();
            meta.format_version = 2;
            // The daemon writes the 45 degree segment as BELT_B and the 135 degree one as BELT_A.
            meta.segments[0].axis = Direction::Vector([1, 1, 0]);
            meta.segments[1].axis = Direction::Vector([1, -1, 0]);
            assert_eq!(meta.kind(), SessionKind::Vibrations);

            let steps = vibrations_inputs(&meta, "a", loader(&files)).unwrap().steps;
            assert_eq!(steps.len(), 2 * SPEEDS.len());
            for (i, step) in steps.iter().enumerate() {
                let angle = if i < SPEEDS.len() { 45.0 } else { 135.0 };
                assert_eq!(step.angle, angle);
            }

            let out = analyze_vibrations(&meta, 200.0, false, loader(&files)).unwrap();
            for chip in &out.per_chip {
                assert!(chip.excluded.is_none() && chip.failure.is_none(), "{chip:?}");
                assert!(chip.result.is_some(), "{chip:?}");
            }
            assert!(out.worst_case.is_some());

            meta.segments[1].files.retain(|f| f.chip != 1);
            let out = analyze_vibrations(&meta, 200.0, false, loader(&files)).unwrap();
            let b = &out.per_chip[1];
            assert!(b.excluded.as_deref().unwrap().contains("no recording at 135 degrees"));
            assert!(b.result.is_none() && b.failure.is_none());
            assert!(out.per_chip[0].excluded.is_none());
            assert!(out.worst_case.is_some());
        }
    }

    parity_test! {
        fn a_chip_whose_analysis_fails_is_marked_as_left_out_of_the_worst_case() {
            let (meta, mut files) = session(&[("a", Health::Ok, 1.0), ("b", Health::Ok, 2.0)]);
            files.remove(&sample_file_name(1, 1));
            let out = analyze_vibrations(&meta, 200.0, false, loader(&files)).unwrap();
            let b = &out.per_chip[1];
            let failure = b.failure.as_deref().unwrap();
            let excluded = b.excluded.as_deref().unwrap();
            assert!(excluded.contains("left out of All chips"), "{excluded}");
            assert!(excluded.contains(failure), "{excluded}");
            assert!(out.per_chip[0].excluded.is_none());
        }
    }

    /// As [`session`], for a run with a 45 degree step: segments at 0, 90, 45 and 135 degrees.
    fn stepped(chips: &[(&str, Health, f64)]) -> (SessionMeta, HashMap<String, RawSamples>) {
        let (mut meta, mut files) = session(chips);
        meta.format_version = 3;
        meta.vibrations_run.as_mut().unwrap().angular_step = Some(45.0);
        for (index, angle) in [45.0, 135.0].into_iter().enumerate() {
            let number = 2 + index;
            let mut list = Vec::new();
            for (chip, (_, _, amplitude)) in chips.iter().enumerate() {
                let entry = file(&setup(), chip as u32, number);
                files.insert(entry.sample_file.clone(), recording(&setup(), *amplitude));
                list.push(entry);
            }
            meta.segments
                .push(segment(&setup(), Direction::from_degrees(angle), list));
        }
        (meta, files)
    }

    parity_test! {
        fn a_motor_only_session_is_analysed_as_before() {
            let (meta, files) = session(&[("a", Health::Ok, 1.0)]);
            let out = analyze_vibrations(&meta, 200.0, false, loader(&files)).unwrap();
            let a = &out.per_chip[0];
            assert!(a.excluded.is_none() && a.failure.is_none());
            let measured: Vec<f64> = a.result.as_ref().unwrap().measured.iter().map(|m| m.angle).collect();
            assert_eq!(measured, vec![0.0, 90.0]);
        }
    }

    parity_test! {
        fn an_extra_direction_reaches_the_analysis() {
            let (meta, files) = stepped(&[("a", Health::Ok, 1.0)]);
            let steps = vibrations_inputs(&meta, "a", loader(&files)).unwrap().steps;
            assert_eq!(steps.len(), 4 * SPEEDS.len());
            let angles: Vec<f64> = steps.iter().step_by(SPEEDS.len()).map(|s| s.angle).collect();
            assert_eq!(angles, vec![0.0, 90.0, 45.0, 135.0]);
            let out = analyze_vibrations(&meta, 200.0, false, loader(&files)).unwrap();
            let a = &out.per_chip[0];
            assert!(a.excluded.is_none() && a.failure.is_none(), "{a:?}");
            let measured: Vec<f64> = a.result.as_ref().unwrap().measured.iter().map(|m| m.angle).collect();
            for angle in [0.0, 90.0, 45.0, 135.0] {
                assert!(measured.contains(&angle), "{measured:?}");
            }
            assert_eq!(a.decisions.len(), 4);
        }
    }

    parity_test! {
        fn a_chip_with_a_missing_extra_direction_has_no_result_and_says_which() {
            let (mut meta, files) = stepped(&[("a", Health::Ok, 1.0), ("b", Health::Ok, 1.0)]);
            meta.segments[2].files.retain(|f| f.chip != 1);
            let out = analyze_vibrations(&meta, 200.0, false, loader(&files)).unwrap();
            let b = &out.per_chip[1];
            assert!(b.result.is_none() && b.failure.is_none());
            assert!(b.excluded.as_deref().unwrap().contains("no recording at 45 degrees"));
            assert!(out.per_chip[0].result.is_some());
            assert!(out.worst_case.is_some());
        }
    }

    parity_test! {
        fn a_chip_with_a_partial_direction_has_no_result() {
            let (mut meta, files) = stepped(&[("a", Health::Ok, 1.0), ("b", Health::Ok, 1.0)]);
            meta.segments[3].steps.pop();
            let out = analyze_vibrations(&meta, 200.0, false, loader(&files)).unwrap();
            for chip in &out.per_chip {
                assert!(chip.result.is_none() && chip.failure.is_none());
                assert!(chip.excluded.as_deref().unwrap().contains("135 degrees"), "{chip:?}");
            }
            assert!(out.worst_case.is_none());
        }
    }

    parity_test! {
        fn a_chip_with_extras_at_other_speeds_has_no_result() {
            let (mut meta, files) = stepped(&[("a", Health::Ok, 1.0)]);
            meta.segments[2].steps[1].speed = 35.0;
            let out = analyze_vibrations(&meta, 200.0, false, loader(&files)).unwrap();
            let a = &out.per_chip[0];
            assert!(a.result.is_none());
            assert!(a.excluded.as_deref().unwrap().contains("45 degrees"));
        }
    }

    parity_test! {
        fn include_excluded_does_not_admit_a_missing_direction() {
            let (mut meta, files) = stepped(&[("a", Health::Ok, 1.0), ("b", Health::Ok, 1.0)]);
            meta.segments[2].files.retain(|f| f.chip != 1);
            let out = analyze_vibrations(&meta, 200.0, true, loader(&files)).unwrap();
            assert!(out.per_chip[1].result.is_none());
            assert!(out.per_chip[1].excluded.is_some());
        }
    }

    parity_test! {
        fn an_incomplete_session_is_still_refused() {
            let (mut meta, files) = stepped(&[("a", Health::Ok, 1.0)]);
            meta.outcome = Outcome::Incomplete { reason: "stopped".to_owned() };
            let err = analyze_vibrations(&meta, 200.0, false, loader(&files)).unwrap_err();
            assert!(err.to_string().contains("incomplete"), "{err}");
        }
    }

    parity_test! {
        fn a_complete_outcome_with_only_the_motor_pair_of_a_stepped_run_is_refused() {
            let (mut meta, files) = stepped(&[("a", Health::Ok, 1.0)]);
            meta.segments.truncate(2);
            assert_eq!(meta.outcome, Outcome::Complete);
            let err = analyze_vibrations(&meta, 200.0, false, loader(&files)).unwrap_err();
            assert!(err.to_string().contains("incomplete"), "{err}");
        }
    }

    /// A run whose speeds between 150 and 200 mm/s have a cruise too short for a window at
    /// 3200 Hz: at 125 mm/s it lasts 0.55 s, at 150 mm/s 0.37 s (less the 0.05 s bin the end of
    /// motion can be off by, 0.32 s, which is under half a window of 1024 samples).
    fn short_cruise(rate: f64) -> Setup {
        Setup {
            run: run(100.0, 500.0, (50.0, 200.0, 25.0)),
            rate,
        }
    }

    fn kept_speeds(steps: &[wobblescope_core::vibrations::StepInput], angle: f64) -> Vec<f64> {
        steps
            .iter()
            .filter(|s| s.angle == angle)
            .map(|s| s.speed)
            .collect()
    }

    parity_test! {
        fn every_step_has_its_stretches_and_a_short_cruise_gets_a_half_window() {
            let setup = Setup { run: run(100.0, 3000.0, (100.0, 200.0, 100.0)), rate: 3200.0 };
            let (meta, files) = session_of(&setup, &[("a", Health::Ok, 1.0)]);
            let inputs = vibrations_inputs(&meta, "a", loader(&files)).unwrap();
            assert_eq!(inputs.analysed_up_to, None);
            assert_eq!(inputs.steps.len(), 4);
            for step in &inputs.steps {
                let profile = setup.run.move_profile(step.speed);
                assert_eq!(step.stretches.len(), profile.moves as usize);
                let cruise = (profile.cruise_s * setup.rate).round() as usize;
                for (i, range) in step.stretches.iter().enumerate() {
                    assert!(range.end <= step.samples.len(), "{range:?}");
                    assert!(range.len().abs_diff(cruise) <= 1, "{range:?} vs {cruise}");
                    let stroke = 2.0 * profile.ramp_s + profile.cruise_s;
                    let start = (LEAD_S + i as f64 * stroke + profile.ramp_s) * setup.rate;
                    assert!((range.start as f64 - start).abs() < 0.06 * setup.rate, "{range:?} vs {start}");
                }
            }
            let at = |speed: f64| inputs.steps.iter().find(|s| s.angle == 0.0 && s.speed == speed).unwrap();
            assert_eq!(at(100.0).stretches.len(), 2);
            // 0.43 s of cruise: 1.4 k samples, a window of 1024 where the usual one is 2048.
            let spacing = |speed: f64| {
                let (freqs, _) = step_psds(std::slice::from_ref(at(speed)), 200.0).unwrap();
                freqs[1]
            };
            assert!((spacing(100.0) - 3200.0 / 2048.0).abs() < 0.01);
            assert!((spacing(200.0) - 3200.0 / 1024.0).abs() < 0.02);
        }
    }

    parity_test! {
        fn speeds_with_too_short_a_cruise_are_left_out_at_every_angle() {
            let (meta, files) = session_of(&short_cruise(3200.0), &[("a", Health::Ok, 1.0)]);
            let inputs = vibrations_inputs(&meta, "a", loader(&files)).unwrap();
            for angle in [0.0, 90.0] {
                assert_eq!(kept_speeds(&inputs.steps, angle), vec![50.0, 75.0, 100.0, 125.0]);
            }
            assert_eq!(inputs.analysed_up_to, Some(125.0));
            let out = analyze_vibrations(&meta, 200.0, false, loader(&files)).unwrap();
            let result = out.per_chip[0].result.as_ref().unwrap();
            assert_eq!(result.analysed_up_to, Some(125.0));
            assert_eq!(*result.speeds.last().unwrap(), 125.0);
        }
    }

    parity_test! {
        fn a_400_hz_chip_leaves_out_what_does_not_fit_its_windows() {
            let (meta, files) = session_of(&short_cruise(400.0), &[("a", Health::Ok, 1.0)]);
            let inputs = vibrations_inputs(&meta, "a", loader(&files)).unwrap();
            // At 125 mm/s the cruise holds 200 samples, a half window of 128 but not 1024.
            for angle in [0.0, 90.0] {
                assert_eq!(kept_speeds(&inputs.steps, angle), vec![50.0, 75.0, 100.0, 125.0]);
            }
            assert_eq!(inputs.analysed_up_to, Some(125.0));
        }
    }

    parity_test! {
        fn a_session_without_an_observed_rate_still_cuts() {
            let (mut meta, files) = session_of(&short_cruise(3200.0), &[("a", Health::Ok, 1.0)]);
            meta.chips[0].observed_rate_hz = None;
            let inputs = vibrations_inputs(&meta, "a", loader(&files)).unwrap();
            for angle in [0.0, 90.0] {
                assert_eq!(kept_speeds(&inputs.steps, angle), vec![50.0, 75.0, 100.0, 125.0]);
            }
            assert_eq!(inputs.analysed_up_to, Some(125.0));
        }
    }

    parity_test! {
        fn the_worst_case_reports_the_cutoff() {
            let (meta, files) = session_of(
                &short_cruise(3200.0),
                &[("a", Health::Ok, 1.0), ("b", Health::Ok, 2.0)],
            );
            let out = analyze_vibrations(&meta, 200.0, false, loader(&files)).unwrap();
            for chip in &out.per_chip {
                assert_eq!(chip.result.as_ref().unwrap().analysed_up_to, Some(125.0));
            }
            assert_eq!(out.worst_case.unwrap().analysed_up_to, Some(125.0));

            let (meta, files) = session(&[("a", Health::Ok, 1.0), ("b", Health::Ok, 2.0)]);
            let out = analyze_vibrations(&meta, 200.0, false, loader(&files)).unwrap();
            assert_eq!(out.worst_case.unwrap().analysed_up_to, None);
        }
    }

    parity_test! {
        fn every_speed_left_out_is_an_error() {
            let setup = Setup { run: run(100.0, 500.0, (150.0, 200.0, 25.0)), rate: 3200.0 };
            let (meta, files) = session_of(&setup, &[("a", Health::Ok, 1.0)]);
            let out = analyze_vibrations(&meta, 200.0, false, loader(&files)).unwrap();
            let chip = &out.per_chip[0];
            assert!(chip.result.is_none());
            assert!(chip.failure.as_deref().unwrap().contains("constant-speed"), "{chip:?}");
        }
    }

    parity_test! {
        fn a_step_with_no_motion_is_cut_at_the_end_of_the_recording() {
            let (meta, mut files) = session(&[("a", Health::Ok, 1.0)]);
            let timing = &setup().timings()[1];
            let idle = files.get_mut(&sample_file_name(0, 1)).unwrap();
            for i in 0..idle.len() {
                if (timing.start..timing.end).contains(&idle.t[i]) {
                    idle.x[i] = 0.1 * ((i * 7919) % 13) as f64;
                    idle.y[i] = 0.1 * ((i * 104729) % 11) as f64;
                    idle.z[i] = 0.1 * ((i * 15485863) % 7) as f64;
                }
            }
            let out = analyze_vibrations(&meta, 200.0, false, loader(&files)).unwrap();
            assert_eq!(out.per_chip[0].failure, None);

            let setup = setup();
            let angle = meta.segments[1].axis.degrees().unwrap();
            let inputs = vibrations_inputs(&meta, "a", loader(&files)).unwrap();
            let idle_step = inputs
                .steps
                .iter()
                .find(|s| s.angle == angle && s.speed == timing.speed)
                .unwrap();
            let profile = setup.run.move_profile(idle_step.speed);
            assert_eq!(idle_step.stretches.len(), profile.moves as usize);
            let last = idle_step.stretches.last().unwrap();
            let pause = (idle_step.samples.len() - last.end) as f64 / setup.rate - profile.ramp_s;
            assert!((pause - profile.pause_s).abs() < 0.02, "pause {pause}");
        }
    }

    #[test]
    fn expected_speeds_matches_the_planners_list_for_the_default_settings() {
        let (mut meta, _) = session(&[("a", Health::Ok, 1.0)]);
        let run = meta.vibrations_run.as_mut().unwrap();
        (run.min_speed, run.max_speed, run.speed_increment) = (2.0, 200.0, 2.0);
        let planner: Vec<f64> = (1..=100).map(|i| 2.0 * f64::from(i)).collect();
        assert_eq!(expected_speeds(run), planner);
        (run.min_speed, run.max_speed, run.speed_increment) = (2.0, 200.0, 5.0);
        let speeds = expected_speeds(run);
        assert_eq!((speeds.len(), speeds[0], speeds[40]), (41, 2.0, 200.0));
        assert_eq!(speeds[39], 197.0);
    }

    parity_test! {
        fn a_step_with_a_recorded_stroke_is_cut_by_it() {
            let custom_run = VibrationsRun {
                size: 100.0,
                z_height: 20.0,
                max_speed: 200.0,
                speed_increment: 50.0,  // Only two speeds: 150 and 200
                accel: 3000.0,
                travel_speed: 120.0,
                min_speed: 150.0,
                kinematics: "cartesian".to_owned(),
                max_velocity: None,
                angular_step: None,
            };
            let setup_custom = Setup {
                run: custom_run.clone(),
                rate: 1600.0,
            };

            let (mut meta, files) = session_of(&setup_custom, &[("a", Health::Ok, 1.0)]);
            meta.segments[0].steps[1].stroke_mm = Some(155.0);

            let inputs = vibrations_inputs(&meta, "a", loader(&files)).unwrap();
            let step_200 = inputs.steps.iter().find(|s| s.speed == 200.0 && s.angle == 0.0).unwrap();

            // Expected cruise: (155.0 - 200.0*200.0/3000.0) / 200.0 = (155.0 - 13.333) / 200.0
            let expected_cruise = (155.0 - 200.0 * 200.0 / 3000.0) / 200.0;
            let actual_cruise_samples = step_200.stretches[0].len();
            let actual_cruise_s = actual_cruise_samples as f64 / setup_custom.rate;

            assert!((actual_cruise_s - expected_cruise).abs() < 1.0 / setup_custom.rate,
                    "cruise {actual_cruise_s} vs expected {expected_cruise}");
            assert!(!step_200.stretches.is_empty());
        }
    }

    parity_test! {
        fn a_step_without_a_stroke_is_cut_as_before() {
            let (meta, files) = session(&[("a", Health::Ok, 1.0)]);
            let inputs_with_none = vibrations_inputs(&meta, "a", loader(&files)).unwrap();

            let (mut meta_modified, files_modified) = session(&[("a", Health::Ok, 1.0)]);
            for segment in &mut meta_modified.segments {
                for step in &mut segment.steps {
                    step.stroke_mm = None;
                }
            }
            let inputs_explicit_none = vibrations_inputs(&meta_modified, "a", loader(&files_modified)).unwrap();

            assert_eq!(inputs_with_none.steps.len(), inputs_explicit_none.steps.len());
            for (s1, s2) in inputs_with_none.steps.iter().zip(&inputs_explicit_none.steps) {
                assert_eq!(s1.stretches, s2.stretches);
            }
        }
    }
}
