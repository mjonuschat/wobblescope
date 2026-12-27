mod common;

use common::fake_printer::fixture;
use wobblescope::capture::request::{
    Overrides, TestKind, TestPlan, TestRequest, diagonal_refusal, fit_z_accel_per_hz, plan,
};
use wobblescope::moonraker::settings::{PrinterSettings, parse_settings};
use wobblescope_core::direction::Direction;
use wobblescope_core::fit::Axis;
use wobblescope_session::meta::Mode;

fn printer() -> PrinterSettings {
    let mut query = fixture("real_settings.json");
    // The real printer's period would make "pulse" send an extra parameter; most tests start
    // from a printer in pulse mode.
    query["status"]["configfile"]["settings"]["resonance_tester"]["sweeping_period"] =
        serde_json::json!(0.0);
    parse_settings(&query, &fixture("real_printer_info.json")).unwrap()
}

fn sweeping_printer() -> PrinterSettings {
    parse_settings(
        &fixture("real_settings.json"),
        &fixture("real_printer_info.json"),
    )
    .unwrap()
}

fn request() -> TestRequest {
    TestRequest {
        chips: vec!["adxl345".to_owned(), "lis2dw ebb36".to_owned()],
        kind: TestKind::Axes,
        axes: Some(vec![Axis::X]),
        mode: Mode::Pulse,
        overrides: Overrides::default(),
        points: None,
    }
}

fn refused(request: &TestRequest, printer: &PrinterSettings) -> String {
    plan(request, printer, 600)
        .expect_err("the request must be refused")
        .to_string()
}

#[test]
fn a_pulse_test_with_no_overrides_sends_no_frequency_parameters() {
    let plan = plan(&request(), &printer(), 600).unwrap();
    assert_eq!(plan.segments.len(), 1);
    assert_eq!(
        plan.command(&plan.segments[0], "test-20261101T121400Z"),
        "TEST_RESONANCES AXIS=X POINT=150.5,154,20 OUTPUT=raw_data NAME=test-20261101T121400Z \
         CHIPS=\"adxl345,lis2dw ebb36\""
    );
}

#[test]
fn an_override_adds_only_its_parameter_and_the_record_uses_it() {
    let mut r = request();
    r.overrides.freq_end = Some(100.0);
    let plan = plan(&r, &printer(), 600).unwrap();
    let command = plan.command(&plan.segments[0], "t");
    assert!(command.ends_with("FREQ_END=100"), "{command}");
    assert!(!command.contains("FREQ_START") && !command.contains("HZ_PER_SEC"));
    let recorded = plan.sweep_settings();
    assert_eq!(recorded.freq_end, 100.0);
    assert_eq!(recorded.freq_start, 5.0);
    assert_eq!(recorded.accel_per_hz, 60.0);
    // A pulse test stores no sweeping fields.
    assert_eq!(
        (recorded.sweeping_accel, recorded.sweeping_period),
        (None, None)
    );
}

#[test]
fn an_explicit_zero_period_still_switches_the_printers_off() {
    for period in [None, Some(0.0)] {
        let mut r = request();
        r.overrides.sweeping_period = period;
        let plan = plan(&r, &sweeping_printer(), 600).unwrap();
        let command = plan.command(&plan.segments[0], "t");
        assert!(
            command.ends_with(" SWEEPING_PERIOD=0"),
            "{period:?}: {command}"
        );
    }
}

#[test]
fn two_points_and_two_axes_give_four_segments_in_order() {
    let mut r = request();
    r.axes = Some(vec![Axis::X, Axis::Y]);
    r.points = Some(vec![[100.0, 100.0, 20.0], [200.0, 150.0, 20.0]]);
    let plan = plan(&r, &printer(), 600).unwrap();
    let order: Vec<(usize, Direction)> = plan.segments.iter().map(|s| (s.point, s.axis)).collect();
    assert_eq!(
        order,
        [
            (0, Direction::X),
            (0, Direction::Y),
            (1, Direction::X),
            (1, Direction::Y)
        ]
    );
    assert!(
        plan.command(&plan.segments[3], "t")
            .contains("AXIS=Y POINT=200,150,20")
    );
}

#[test]
fn pulse_mode_switches_off_a_printer_period_above_zero_and_adds_nothing_otherwise() {
    let r = request();
    let on_sweeper = plan(&r, &sweeping_printer(), 600).unwrap();
    assert!(
        on_sweeper
            .command(&on_sweeper.segments[0], "t")
            .ends_with("SWEEPING_PERIOD=0")
    );
    let on_pulser = plan(&r, &printer(), 600).unwrap();
    assert!(
        !on_pulser
            .command(&on_pulser.segments[0], "t")
            .contains("SWEEPING")
    );
}

#[test]
fn sweep_mode_records_its_sweeping_settings_and_sends_none_by_default() {
    let mut r = request();
    r.mode = Mode::Sweep;
    let plan = plan(&r, &sweeping_printer(), 600).unwrap();
    assert!(!plan.command(&plan.segments[0], "t").contains("SWEEPING"));
    let recorded = plan.sweep_settings();
    assert_eq!(recorded.sweeping_accel, Some(400.0));
    assert_eq!(recorded.sweeping_period, Some(1.2));
}

#[test]
fn a_chip_name_with_a_quote_or_a_newline_is_refused() {
    for bad in [
        "bad\"name",
        "a\nTURN_OFF_HEATERS",
        "a,b",
        "",
        "it's",
        "a#b",
        "a;b",
        "a\\b",
    ] {
        let mut r = request();
        r.chips = vec![bad.to_owned()];
        assert!(refused(&r, &printer()).starts_with("chips:"), "{bad:?}");
    }
    let mut r = request();
    r.chips = vec!["adxl345".to_owned()];
    let plan = plan(&r, &printer(), 600).unwrap();
    assert!(
        plan.command(&plan.segments[0], "t")
            .ends_with("CHIPS=adxl345")
    );
}

#[test]
fn each_range_violation_names_its_field() {
    type Set = fn(&mut Overrides);
    let cases: [(&str, Set); 4] = [
        ("hz_per_sec", |o| o.hz_per_sec = Some(2.5)),
        ("freq_end", |o| o.freq_end = Some(301.0)),
        ("freq_start", |o| o.freq_start = Some(0.5)),
        ("sweeping_period", |o| o.sweeping_period = Some(-1.0)),
    ];
    for (field, set) in cases {
        let mut r = request();
        set(&mut r.overrides);
        let message = refused(&r, &sweeping_printer());
        assert!(message.starts_with(&format!("{field}:")), "{message}");
    }
}

#[test]
fn a_point_outside_the_travel_names_the_axis_and_the_limit() {
    let mut r = request();
    r.points = Some(vec![[150.0, 400.0, 20.0]]);
    let message = refused(&r, &printer());
    assert!(
        message.contains("Y 400") && message.contains("0 to 308"),
        "{message}"
    );
}

#[test]
fn sweep_mode_with_no_effective_period_is_refused_naming_it() {
    let mut r = request();
    r.mode = Mode::Sweep;
    let message = refused(&r, &printer());
    assert!(message.starts_with("sweeping_period:"), "{message}");
    r.overrides.sweeping_period = Some(1.2);
    plan(&r, &printer(), 600).unwrap();
}

#[test]
fn a_segment_over_the_bound_is_refused_with_its_computed_length() {
    let mut r = request();
    r.overrides.freq_end = Some(300.0);
    r.overrides.freq_start = Some(1.0);
    r.overrides.hz_per_sec = Some(0.5);
    // (300 - 1) / 0.5 + 15 = 613 s
    assert!(plan(&r, &printer(), 700).is_ok());
    let message = refused(&r, &printer());
    assert!(message.contains("613"), "{message}");
}

#[test]
fn an_unreadable_needed_setting_blocks_until_it_is_overridden() {
    let mut query = fixture("real_settings.json");
    query["status"]["configfile"]["settings"]["resonance_tester"]
        .as_object_mut()
        .unwrap()
        .remove("max_freq");
    let unreadable = parse_settings(&query, &fixture("real_printer_info.json")).unwrap();
    let mut r = request();
    assert!(refused(&r, &unreadable).starts_with("freq_end:"));
    r.overrides.freq_end = Some(100.0);
    plan(&r, &unreadable, 600).unwrap();
}

#[test]
fn a_request_needs_chips_and_axes_and_points() {
    let mut r = request();
    r.chips.clear();
    assert!(refused(&r, &printer()).starts_with("chips:"));
    let mut r = request();
    r.axes = Some(vec![]);
    assert!(refused(&r, &printer()).starts_with("axes:"));
    let mut r = request();
    r.points = Some(vec![]);
    assert!(refused(&r, &printer()).starts_with("points:"));
}

#[test]
fn the_request_json_has_only_the_given_overrides() {
    let r: TestRequest = serde_json::from_str(
        r#"{"chips":["adxl345"],"axes":["X","Y"],"mode":"Pulse","overrides":{"freq_end":100}}"#,
    )
    .unwrap();
    assert_eq!(r.overrides.freq_end, Some(100.0));
    assert_eq!(r.overrides.freq_start, None);
    assert_eq!(r.points, None);
}

fn belt_request() -> TestRequest {
    TestRequest {
        kind: TestKind::Belts,
        axes: None,
        ..request()
    }
}

fn with_kinematics(kinematics: &str) -> PrinterSettings {
    let mut query = fixture("real_settings.json");
    query["status"]["configfile"]["settings"]["resonance_tester"]["sweeping_period"] =
        serde_json::json!(0.0);
    query["status"]["configfile"]["settings"]["printer"]["kinematics"] =
        serde_json::json!(kinematics);
    parse_settings(&query, &fixture("real_printer_info.json")).unwrap()
}

#[test]
fn a_belt_request_plans_belt_a_then_belt_b_at_one_point() {
    let plan = plan(&belt_request(), &printer(), 600).unwrap();
    let order: Vec<(usize, Direction)> = plan.segments.iter().map(|s| (s.point, s.axis)).collect();
    assert_eq!(order, [(0, Direction::BELT_A), (0, Direction::BELT_B)]);
    assert_eq!(plan.points.len(), 1);
}

#[test]
fn a_belt_request_command_is_axis_1_comma_minus_1_then_1_comma_1() {
    let plan = plan(&belt_request(), &printer(), 600).unwrap();
    assert_eq!(
        plan.command(&plan.segments[0], "t1"),
        "TEST_RESONANCES AXIS=1,-1 POINT=150.5,154,20 OUTPUT=raw_data NAME=t1 \
         CHIPS=\"adxl345,lis2dw ebb36\""
    );
    assert_eq!(
        plan.command(&plan.segments[1], "t1"),
        "TEST_RESONANCES AXIS=1,1 POINT=150.5,154,20 OUTPUT=raw_data NAME=t1 \
         CHIPS=\"adxl345,lis2dw ebb36\""
    );
}

#[test]
fn a_belt_request_with_axes_is_refused() {
    for axes in [vec![Axis::X], vec![]] {
        let mut r = belt_request();
        r.axes = Some(axes);
        assert!(refused(&r, &printer()).starts_with("axes:"));
    }
}

#[test]
fn a_belt_request_without_axes_is_planned() {
    plan(&belt_request(), &printer(), 600).unwrap();
    let r: TestRequest =
        serde_json::from_str(r#"{"chips":["adxl345"],"kind":"belts","mode":"Pulse"}"#).unwrap();
    assert_eq!(r.kind, TestKind::Belts);
    assert_eq!(r.axes, None);
    let r: TestRequest =
        serde_json::from_str(r#"{"chips":["adxl345"],"axes":[],"mode":"Pulse"}"#).unwrap();
    assert_eq!(r.kind, TestKind::Axes);
    assert_eq!(r.axes, Some(vec![]));
}

#[test]
fn an_axes_request_without_axes_is_refused() {
    let mut r = request();
    r.axes = None;
    assert!(refused(&r, &printer()).starts_with("axes:"));
}

#[test]
fn a_belt_request_with_two_points_is_refused() {
    let mut r = belt_request();
    r.points = Some(vec![[100.0, 100.0, 20.0], [200.0, 150.0, 20.0]]);
    assert!(refused(&r, &printer()).starts_with("points:"));
}

#[test]
fn a_belt_request_on_cartesian_or_unknown_kinematics_is_refused() {
    for kinematics in ["cartesian", "delta", "hybrid_corexz"] {
        let message = refused(&belt_request(), &with_kinematics(kinematics));
        assert!(message.starts_with("kind:"), "{message}");
        assert!(message.contains(kinematics), "{message}");
    }
    let mut query = fixture("real_settings.json");
    query["status"]["configfile"]["settings"]["printer"]
        .as_object_mut()
        .unwrap()
        .remove("kinematics");
    let unknown = parse_settings(&query, &fixture("real_printer_info.json")).unwrap();
    assert!(refused(&belt_request(), &unknown).starts_with("kind:"));
}

#[test]
fn corexy_and_limited_corexy_are_accepted() {
    for kinematics in ["corexy", "limited_corexy"] {
        plan(&belt_request(), &with_kinematics(kinematics), 600).unwrap();
    }
}

#[test]
fn an_axes_request_still_plans_x_and_y() {
    let mut r = request();
    r.axes = Some(vec![Axis::X, Axis::Y]);
    let plan = plan(&r, &with_kinematics("cartesian"), 600).unwrap();
    let order: Vec<Direction> = plan.segments.iter().map(|s| s.axis).collect();
    assert_eq!(order, [Direction::X, Direction::Y]);
}

#[test]
fn diagonal_refusal_recognises_klippers_axis_errors() {
    for text in [
        "Unsupported axis '1,-1'",
        "Invalid format of axis '1,-1'",
        "Unable to parse axis direction '1,-1'",
    ] {
        let message = diagonal_refusal(text).expect(text);
        assert!(message.contains("Klipper"), "{message}");
    }
    assert_eq!(diagonal_refusal("Timer too close"), None);
    assert_eq!(diagonal_refusal(""), None);
}

#[test]
fn a_test_request_of_the_axes_map_kind_is_refused() {
    let r: TestRequest =
        serde_json::from_str(r#"{"chips":["adxl345"],"kind":"axes_map","mode":"Pulse"}"#).unwrap();
    assert_eq!(r.kind, TestKind::AxesMap);
    let message = refused(&r, &printer());
    assert!(message.starts_with("kind:"), "{message}");
    assert!(message.contains("/api/axes-map"), "{message}");
}

#[test]
fn a_printer_without_a_resonance_tester_section_is_refused() {
    let mut printer = printer();
    printer.resonance_tester_configured = false;
    let message = refused(&request(), &printer);
    assert!(message.contains("[resonance_tester]"), "{message}");
}

/// A CoreXZ printer with a 1.2 s sweeping period and Klipper's Z sweep defaults.
fn corexz_query(max_z_accel: f64) -> serde_json::Value {
    let mut query = fixture("real_settings.json");
    let config = &mut query["status"]["configfile"]["settings"];
    config["printer"]["kinematics"] = serde_json::json!("corexz");
    config["printer"]["max_z_accel"] = serde_json::json!(max_z_accel);
    config["resonance_tester"]["max_freq_z"] = serde_json::json!(100.0);
    config["resonance_tester"]["accel_per_hz_z"] = serde_json::json!(15.0);
    config["resonance_tester"]["sweeping_accel_z"] = serde_json::json!(50.0);
    query
}

fn parsed(query: &serde_json::Value) -> PrinterSettings {
    parse_settings(query, &fixture("real_printer_info.json")).unwrap()
}

fn corexz_printer(max_z_accel: f64) -> PrinterSettings {
    parsed(&corexz_query(max_z_accel))
}

fn xz_request(mode: Mode) -> TestRequest {
    TestRequest {
        mode,
        ..belt_request()
    }
}

fn planned(request: &TestRequest, printer: &PrinterSettings) -> TestPlan {
    plan(request, printer, 600).unwrap()
}

fn commands(plan: &TestPlan) -> Vec<String> {
    plan.segments.iter().map(|s| plan.command(s, "t")).collect()
}

#[test]
fn fit_values() {
    for (limit, sweeping, freq_end, fitted) in [
        (1000.0, 50.0, 100.0, 9.5),
        (1000.0, 0.0, 100.0, 10.0),
        (1550.0, 50.0, 100.0, 15.0),
        (1000.0, 50.0, 60.0, 15.0),
        (800.0, 50.0, 100.0, 7.5),
        (799.0, 50.0, 100.0, 7.4),
    ] {
        assert_eq!(
            fit_z_accel_per_hz(15.0, limit, sweeping, freq_end),
            fitted,
            "{limit} {sweeping} {freq_end}"
        );
    }
}

#[test]
fn a_corexz_belt_test_shakes_x_then_z_with_the_z_settings() {
    let plan = planned(&xz_request(Mode::Sweep), &corexz_printer(1550.0));
    let axes: Vec<Direction> = plan.segments.iter().map(|s| s.axis).collect();
    assert_eq!(axes, [Direction::XZ_BELT_X, Direction::XZ_BELT_Z]);
    let commands = commands(&plan);
    assert!(commands[0].contains("AXIS=1,0,1 "), "{}", commands[0]);
    assert!(commands[1].contains("AXIS=-1,0,1 "), "{}", commands[1]);
    assert!(commands.iter().all(|c| !c.contains("ACCEL_PER_HZ")));
    let recorded = plan.sweep_settings();
    assert_eq!((recorded.freq_end, recorded.accel_per_hz), (100.0, 15.0));
    assert_eq!(recorded.sweeping_accel, Some(50.0));
}

#[test]
fn a_limited_printer_gets_the_fitted_strength() {
    for (mode, fitted) in [(Mode::Sweep, 9.5), (Mode::Pulse, 10.0)] {
        let plan = planned(&xz_request(mode), &corexz_printer(1000.0));
        let parameter = format!("ACCEL_PER_HZ={fitted}");
        assert!(commands(&plan).iter().all(|c| c.contains(&parameter)));
        assert_eq!(plan.sweep_settings().accel_per_hz, fitted);
    }
}

#[test]
fn below_half_strength_is_refused() {
    let message = refused(&xz_request(Mode::Sweep), &corexz_printer(799.0));
    assert!(message.starts_with("accel_per_hz:"), "{message}");
    // Klipper does not start with max_z_accel above max_accel, so both are named.
    assert!(
        message.contains("max_accel and max_z_accel of at least 800 "),
        "{message}"
    );
    let plan = planned(&xz_request(Mode::Sweep), &corexz_printer(800.0));
    assert_eq!(plan.sweep_settings().accel_per_hz, 7.5);
    let mut shorter = xz_request(Mode::Sweep);
    shorter.overrides.freq_end = Some(60.0);
    planned(&shorter, &corexz_printer(799.0));
}

#[test]
fn half_strength_rounds_up_to_a_limit_that_works() {
    let printer = |limit| {
        let mut query = corexz_query(limit);
        query["status"]["configfile"]["settings"]["resonance_tester"]["accel_per_hz_z"] =
            serde_json::json!(15.1);
        parsed(&query)
    };
    let message = refused(&xz_request(Mode::Sweep), &printer(809.0));
    assert!(message.contains("at least 810 "), "{message}");
    let plan = planned(&xz_request(Mode::Sweep), &printer(810.0));
    assert_eq!(plan.sweep_settings().accel_per_hz, 7.6);
}

#[test]
fn an_override_is_used_or_refused() {
    let mut low = xz_request(Mode::Sweep);
    low.overrides.accel_per_hz = Some(3.0);
    let plan = planned(&low, &corexz_printer(1000.0));
    assert_eq!(plan.sweep_settings().accel_per_hz, 3.0);
    assert!(commands(&plan)[0].contains("ACCEL_PER_HZ=3"));
    let mut high = xz_request(Mode::Sweep);
    high.overrides.accel_per_hz = Some(15.0);
    let message = refused(&high, &corexz_printer(1000.0));
    assert!(message.starts_with("accel_per_hz:"), "{message}");
    assert!(message.contains("at least 1550 "), "{message}");
}

#[test]
fn an_override_at_the_exact_limit_is_accepted() {
    let mut r = xz_request(Mode::Sweep);
    r.overrides.accel_per_hz = Some(8.3);
    planned(&r, &corexz_printer(880.0));
    let message = refused(&r, &corexz_printer(879.0));
    assert!(message.contains("at least 880 "), "{message}");
}

#[test]
fn corexz_without_z_support_is_refused() {
    let mut query = corexz_query(1000.0);
    query["status"]["configfile"]["settings"]["resonance_tester"]
        .as_object_mut()
        .unwrap()
        .remove("accel_per_hz_z");
    assert_eq!(
        refused(&xz_request(Mode::Sweep), &parsed(&query)),
        "kind: This printer's firmware cannot shake along Z, which a belt test on CoreXZ needs."
    );
}

#[test]
fn a_z_sweep_must_stay_clear_of_the_bed_and_the_travel_limits() {
    let at = |mode, point| {
        let mut r = xz_request(mode);
        r.points = Some(vec![point]);
        r
    };
    let printer = corexz_printer(1550.0);
    // At the default sweep the toolhead swings 1.72 mm in X and Z around the point, and the
    // fixture's travel is X 0 to 301 with a Z minimum below the bed.
    for point in [
        [150.0, 150.0, 1.7],
        [1.7, 150.0, 20.0],
        [299.3, 150.0, 20.0],
    ] {
        let message = refused(&at(Mode::Sweep, point), &printer);
        assert!(message.starts_with("points:"), "{point:?}: {message}");
    }
    for point in [
        [150.0, 150.0, 1.8],
        [1.8, 150.0, 20.0],
        [299.2, 150.0, 20.0],
    ] {
        planned(&at(Mode::Sweep, point), &printer);
    }
    // A pulse test has no sweeping movement.
    refused(&at(Mode::Pulse, [150.0, 150.0, 0.1]), &printer);
    planned(&at(Mode::Pulse, [150.0, 150.0, 0.2]), &printer);
}
