mod common;

use std::time::Duration;

use axum::http::StatusCode;
use common::fake_moonraker::{FakeMoonraker, eventually};
use common::fake_printer::{FakePrinter, fixture};
use common::{cell, json};
use serde_json::{Value, json};
use wobblescope::api::mount;
use wobblescope::config::Settings;
use wobblescope::moonraker::settings::{Variant, VersionSupport, parse_settings, version_support};
use wobblescope::moonraker::tls::Tls;
use wobblescope::moonraker::{Moonraker, Timings, spawn};
use wobblescope_session::meta::Mode;

fn real() -> Value {
    fixture("real_settings.json")
}

fn info(app: Option<&str>) -> Value {
    let mut info = fixture("real_printer_info.json");
    if let Some(app) = app {
        info["app"] = json!(app);
    }
    info
}

#[test]
fn the_real_answer_gives_the_effective_values_mainline_sweep_and_a_middle_point() {
    let s = parse_settings(&real(), &info(None)).unwrap();
    assert_eq!(s.variant, Variant::Mainline);
    assert_eq!(s.default_mode, Mode::Sweep);
    assert_eq!(s.settings.freq_start.value, Some(5.0));
    assert_eq!(s.settings.freq_end.value, Some(135.0));
    assert_eq!(s.settings.hz_per_sec.value, Some(1.0));
    assert_eq!(s.settings.accel_per_hz.value, Some(60.0));
    assert_eq!(s.settings.sweeping_accel.value, Some(400.0));
    assert_eq!(s.settings.sweeping_period.value, Some(1.2));
    assert_eq!(s.settings.move_speed.value, Some(50.0));
    assert!(s.settings.freq_end.overridable && s.settings.freq_end.needed);
    assert!(!s.settings.move_speed.needed);
    assert_eq!(s.default_point, Some([150.5, 154.0, 20.0]));
    assert_eq!(s.axis_limits.unwrap().z.min, -2.0);
}

fn with_z_values() -> Value {
    let mut query = real();
    let config = &mut query["status"]["configfile"]["settings"];
    config["resonance_tester"]["max_freq_z"] = json!(100.0);
    config["resonance_tester"]["accel_per_hz_z"] = json!(15.0);
    config["resonance_tester"]["sweeping_accel_z"] = json!(50.0);
    config["printer"]["max_z_accel"] = json!(1000.0);
    query
}

#[test]
fn z_sweep_reads_the_z_settings() {
    let s = parse_settings(&with_z_values(), &info(None)).unwrap();
    let z = s.z_sweep.expect("the config has accel_per_hz_z");
    assert_eq!(z.settings.freq_end.value, Some(100.0));
    assert_eq!(z.settings.accel_per_hz.value, Some(15.0));
    assert_eq!(z.settings.sweeping_accel.value, Some(50.0));
    assert_eq!(z.settings.freq_start, s.settings.freq_start);
    assert_eq!(z.settings.sweeping_period, s.settings.sweeping_period);
    assert_eq!(z.max_accel, Some(1000.0));
}

#[test]
fn without_accel_per_hz_z_there_is_no_z_sweep() {
    let mut query = with_z_values();
    query["status"]["configfile"]["settings"]["resonance_tester"]
        .as_object_mut()
        .unwrap()
        .remove("accel_per_hz_z");
    let s = parse_settings(&query, &info(None)).unwrap();
    assert_eq!(s.z_sweep, None);
}

#[test]
fn without_max_z_accel_the_limit_is_max_accel() {
    let mut query = with_z_values();
    let printer = &mut query["status"]["configfile"]["settings"]["printer"];
    printer.as_object_mut().unwrap().remove("max_z_accel");
    printer["max_accel"] = json!(3000.0);
    let s = parse_settings(&query, &info(None)).unwrap();
    assert_eq!(s.z_sweep.unwrap().max_accel, Some(3000.0));
}

#[test]
fn kalico_with_no_sweeping_period_defaults_to_pulse() {
    let mut query = real();
    query["status"]["configfile"]["settings"]["resonance_tester"]["sweeping_period"] = json!(0.0);
    let s = parse_settings(&query, &info(Some("Kalico"))).unwrap();
    assert_eq!(s.variant, Variant::Kalico);
    assert_eq!(s.default_mode, Mode::Pulse);
}

#[test]
fn an_unknown_app_shows_only_settings_the_config_has() {
    let mut query = real();
    let tester = &mut query["status"]["configfile"]["settings"]["resonance_tester"];
    tester.as_object_mut().unwrap().remove("move_speed");
    let s = parse_settings(&query, &info(Some("SomethingElse"))).unwrap();
    assert_eq!(s.variant, Variant::Unknown);
    assert!(s.settings.freq_end.overridable);
    assert_eq!(s.settings.move_speed.value, None);
    assert!(!s.settings.move_speed.overridable);
}

#[test]
fn a_missing_resonance_tester_or_key_is_unreadable_and_needed() {
    let mut query = real();
    let tester = &mut query["status"]["configfile"]["settings"]["resonance_tester"];
    tester.as_object_mut().unwrap().remove("max_freq");
    let s = parse_settings(&query, &info(None)).unwrap();
    assert_eq!(s.settings.freq_end.value, None);
    assert!(s.settings.freq_end.needed);

    let mut query = real();
    query["status"]["configfile"]["settings"]
        .as_object_mut()
        .unwrap()
        .remove("resonance_tester");
    let s = parse_settings(&query, &info(None)).unwrap();
    assert!(s.settings.hz_per_sec.value.is_none() && s.settings.hz_per_sec.needed);
    assert_eq!(s.default_mode, Mode::Pulse);
}

#[test]
fn an_answer_without_settings_is_an_error_and_without_limits_has_no_point() {
    assert!(parse_settings(&json!({"status": {}}), &info(None)).is_err());
    let mut query = real();
    query["status"].as_object_mut().unwrap().remove("toolhead");
    let s = parse_settings(&query, &info(None)).unwrap();
    assert_eq!((s.axis_limits, s.default_point), (None, None));
}

async fn rig() -> (FakeMoonraker, FakePrinter, Moonraker) {
    let fake = FakeMoonraker::start().await;
    let printer = FakePrinter::new(&fake, "ready", json!({}));
    let real = real();
    printer.set_settings(real["status"]["configfile"]["settings"].clone());
    printer.set_field("toolhead", "axis_minimum", json!([0.0, 0.0, -2.0, 0.0]));
    printer.set_field(
        "toolhead",
        "axis_maximum",
        json!([301.0, 308.0, 300.0, 0.0]),
    );
    let settings = Settings {
        moonraker_url: fake.http_url().parse().unwrap(),
        ..Settings::default()
    };
    let ms = Duration::from_millis;
    let timings = Timings {
        connect: ms(500),
        request: ms(500),
        configfile: ms(800),
        poll_ready: ms(50),
        poll_not_ready: ms(20),
        backoff_start: ms(10),
        backoff_max: ms(40),
    };
    let (moonraker, _) = spawn(&settings, timings, false, Tls::default());
    eventually("a control handle", Duration::from_secs(10), || {
        moonraker.control().is_some()
    })
    .await;
    (fake, printer, moonraker)
}

#[tokio::test]
async fn the_endpoint_answers_with_the_printers_values() {
    let (_fake, _printer, moonraker) = rig().await;
    let app = mount(cell(None), moonraker);
    let (status, body) = json(&app, "GET", "/api/settings").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["variant"], "mainline");
    assert_eq!(body["default_mode"], "Sweep");
    assert_eq!(body["settings"]["accel_per_hz"]["value"], 60.0);
    assert_eq!(body["default_point"], json!([150.5, 154.0, 20.0]));
    assert_eq!(body["segment_overhead_seconds"], json!(15.0));
}

#[tokio::test]
async fn an_unreachable_moonraker_is_a_503_with_a_message() {
    let (_publisher, moonraker) = wobblescope::moonraker::channel();
    let app = mount(cell(None), moonraker);
    let (status, body) = json(&app, "GET", "/api/settings").await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body["error"], "moonraker_unavailable");
    assert!(body["message"].as_str().unwrap().contains("Moonraker"));
}

#[test]
fn the_machine_comes_from_the_config_the_toolhead_and_the_printer_info() {
    let mut query = real();
    query["status"]["toolhead"] = json!({
        "axis_minimum": [0.0, 0.0, -2.0, 0.0],
        "axis_maximum": [301.0, 308.0, 290.0, 0.0],
        "max_velocity": 500.0,
        "max_accel": 20000.0,
        "minimum_cruise_ratio": 0.5,
        "square_corner_velocity": 5.0,
    });
    query["status"]["configfile"]["settings"]["printer"]["max_z_velocity"] = json!(15.0);
    query["status"]["configfile"]["settings"]["mcu toolhead"] = json!({});
    query["status"]["configfile"]["settings"]["mcu"] = json!({});
    let m = parse_settings(&query, &info(None)).unwrap().machine;
    assert_eq!(m.name.as_deref(), Some("buster"));
    assert_eq!(
        m.klipper_version.as_deref(),
        Some("v0.13.0-658-gbd09e017-dirty")
    );
    assert_eq!(m.kinematics.as_deref(), Some("corexy"));
    assert_eq!(m.mcus, ["mcu", "mcu toolhead"]);
    assert_eq!(m.max_velocity, Some(500.0));
    assert_eq!(m.max_accel, Some(20000.0));
    assert_eq!(m.minimum_cruise_ratio, Some(0.5));
    assert_eq!(m.square_corner_velocity, Some(5.0));
    assert_eq!(m.max_z_velocity, Some(15.0));
    assert_eq!(m.max_z_accel, None);
}

#[test]
fn a_machine_value_klipper_did_not_report_is_none() {
    let m = parse_settings(&real(), &info(None)).unwrap().machine;
    assert_eq!(m.max_accel, None);
    assert_eq!(m.square_corner_velocity, None);
}

#[test]
fn the_input_shaper_counts_as_configured_when_the_config_has_the_section() {
    let mut query = fixture("real_settings.json");
    let info = fixture("real_printer_info.json");
    assert!(
        !parse_settings(&query, &info)
            .unwrap()
            .input_shaper_configured
    );
    query["status"]["configfile"]["settings"]["input_shaper"] =
        json!({"shaper_type_x": "mzv", "shaper_freq_x": "62.2"});
    assert!(
        parse_settings(&query, &info)
            .unwrap()
            .input_shaper_configured
    );
}

#[test]
fn the_shaping_comes_from_the_toolhead_and_the_input_shaper_section() {
    use wobblescope::moonraker::settings::parse_shaping;
    let status = json!({
        "toolhead": {"square_corner_velocity": 8.0},
        "configfile": {"settings": {"input_shaper": {"damping_ratio_x": 0.12, "damping_ratio_y": "0.08"}}},
    });
    let s = parse_shaping(&status);
    assert_eq!(s.square_corner_velocity, Some(8.0));
    assert_eq!(s.damping_ratio_x, Some(0.12));
    assert_eq!(s.damping_ratio_y, Some(0.08));
}

#[test]
fn shaping_is_unknown_for_what_klipper_did_not_report() {
    use wobblescope::moonraker::settings::{Shaping, parse_shaping};
    assert_eq!(parse_shaping(&real()["status"]), Shaping::default());
    assert_eq!(parse_shaping(&json!({})), Shaping::default());
}

#[test]
fn version_support_is_supported_for_mainline_from_0_12_0() {
    for version in [
        "v0.12.0",
        "v0.13.0",
        "v0.12.0-232-g1f2e3d4",
        "v0.12.0-1-gabc1234-dirty",
        "v1.0.0",
    ] {
        assert_eq!(
            version_support(Variant::Mainline, Some(version)),
            VersionSupport::Supported,
            "{version}"
        );
    }
}

#[test]
fn version_support_is_too_old_for_mainline_below_0_12_0() {
    for version in ["v0.11.0", "v0.11.0-999-gabc1234", "v0.9.1"] {
        assert_eq!(
            version_support(Variant::Mainline, Some(version)),
            VersionSupport::TooOld,
            "{version}"
        );
    }
}

#[test]
fn version_support_uses_the_kalico_minimum_for_kalico() {
    for version in ["v2026.01.00", "v2026.11.00-5-gabc1234"] {
        assert_eq!(
            version_support(Variant::Kalico, Some(version)),
            VersionSupport::Supported,
            "{version}"
        );
    }
    assert_eq!(
        version_support(Variant::Kalico, Some("v0.12.0")),
        VersionSupport::TooOld
    );
}

#[test]
fn version_support_is_unknown_without_a_parseable_version() {
    for version in [None, Some(""), Some("garbage"), Some("v0.12")] {
        assert_eq!(
            version_support(Variant::Mainline, version),
            VersionSupport::Unknown,
            "{version:?}"
        );
    }
    for version in [None, Some("v0.12.0"), Some("v2026.01.00")] {
        assert_eq!(
            version_support(Variant::Unknown, version),
            VersionSupport::Unknown,
            "{version:?}"
        );
    }
}

#[test]
fn the_settings_carry_the_version_support_of_the_printer() {
    let settings = parse_settings(&real(), &info(None)).unwrap();
    assert_eq!(
        settings.version_support,
        version_support(
            settings.variant,
            settings.machine.klipper_version.as_deref()
        )
    );
}

#[test]
fn the_resonance_tester_counts_as_configured_when_the_config_has_the_section() {
    let mut query = fixture("real_settings.json");
    let info = fixture("real_printer_info.json");
    assert!(
        parse_settings(&query, &info)
            .unwrap()
            .resonance_tester_configured
    );
    query["status"]["configfile"]["settings"]
        .as_object_mut()
        .unwrap()
        .remove("resonance_tester");
    assert!(
        !parse_settings(&query, &info)
            .unwrap()
            .resonance_tester_configured
    );
}
