//! The printer's `[resonance_tester]` settings as Klipper will use them, and the toolhead's
//! limits, parsed from Moonraker's answers.

use std::time::Duration;

use serde::Serialize;
use serde_json::{Value, json};
use wobblescope_session::meta::Mode;

use crate::moonraker::rpc::Rpc;

/// How long Moonraker may take to answer the settings query, which is large.
pub const READ_TIMEOUT: Duration = Duration::from_secs(30);

/// The z a test point starts at when the toolhead allows it, in mm.
const DEFAULT_Z: f64 = 20.0;

/// Which Klipper fork answers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum Variant {
    /// Mainline Klipper.
    Mainline,
    /// Kalico.
    Kalico,
    /// Something else; only settings found in its config are shown.
    Unknown,
}

/// Whether the printer's Klipper is new enough for the belt test, which needs a diagonal `AXIS`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum VersionSupport {
    Supported,
    TooOld,
    /// The fork or the version cannot be told.
    Unknown,
}

/// The first mainline Klipper that accepts a diagonal `AXIS`.
const MAINLINE_MINIMUM: (u64, u64, u64) = (0, 12, 0);

/// The first Kalico release that accepts a diagonal `AXIS`.
const KALICO_MINIMUM: (u64, u64, u64) = (2026, 1, 0);

/// The leading numeric `MAJOR.MINOR.PATCH` of a version such as `v0.12.0-232-g1f2e3d4-dirty`.
/// The `-<commits>-g<hash>` suffix is ignored, which a semver comparison would rank below the
/// release itself.
fn leading_version(text: &str) -> Option<(u64, u64, u64)> {
    let text = text.trim();
    let text = text.strip_prefix('v').unwrap_or(text);
    let numbers = text.split('-').next()?;
    let mut parts = numbers.split('.');
    let mut next = || {
        let part = parts.next()?;
        (!part.is_empty() && part.bytes().all(|b| b.is_ascii_digit()))
            .then(|| part.parse().ok())
            .flatten()
    };
    let version = (next()?, next()?, next()?);
    parts.next().is_none().then_some(version)
}

/// Whether `klipper_version` of `variant` supports a belt test.
#[must_use]
pub fn version_support(variant: Variant, klipper_version: Option<&str>) -> VersionSupport {
    let minimum = match variant {
        Variant::Mainline => MAINLINE_MINIMUM,
        Variant::Kalico => KALICO_MINIMUM,
        Variant::Unknown => return VersionSupport::Unknown,
    };
    match klipper_version.and_then(leading_version) {
        Some(version) if version >= minimum => VersionSupport::Supported,
        Some(_) => VersionSupport::TooOld,
        None => VersionSupport::Unknown,
    }
}

/// One setting: what Klipper will use, and what a test may do with it.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct Setting {
    /// The effective value, or `None` when the daemon cannot read it.
    pub value: Option<f64>,
    /// Whether a test may override it.
    pub overridable: bool,
    /// Whether a test cannot run without a value, so an unreadable one must be overridden.
    pub needed: bool,
}

/// The seven settings a test may override. Names follow `TEST_RESONANCES` parameters.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct ResonanceSettings {
    /// `min_freq`.
    pub freq_start: Setting,
    /// `max_freq`.
    pub freq_end: Setting,
    /// `hz_per_sec`.
    pub hz_per_sec: Setting,
    /// `accel_per_hz`.
    pub accel_per_hz: Setting,
    /// `sweeping_accel`.
    pub sweeping_accel: Setting,
    /// `sweeping_period`.
    pub sweeping_period: Setting,
    /// `move_speed`, the speed of the move to a test point.
    pub move_speed: Setting,
}

/// What a sweep with a Z component runs with. Klipper takes its own settings for one and
/// refuses it above the Z acceleration limit.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct ZSweep {
    /// The effective settings: `max_freq_z`, `accel_per_hz_z` and `sweeping_accel_z` in place
    /// of the X and Y values.
    pub settings: ResonanceSettings,
    /// The configured `max_z_accel`, or `max_accel` without one, which Klipper checks against.
    pub max_accel: Option<f64>,
}

/// One axis' travel.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct Limits {
    /// The lowest position, in mm.
    pub min: f64,
    /// The highest position, in mm.
    pub max: f64,
}

/// The toolhead's travel on each axis.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct AxisLimits {
    /// X travel.
    pub x: Limits,
    /// Y travel.
    pub y: Limits,
    /// Z travel.
    pub z: Limits,
}

/// What the printer is and how fast its toolhead may move, for the Printer page. Each value is
/// `None` when Klipper did not report it.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct Machine {
    /// The host's name, which Klipper reports as `hostname`.
    pub name: Option<String>,
    pub klipper_version: Option<String>,
    pub kinematics: Option<String>,
    /// The names of the MCU sections in the config, `mcu` first.
    pub mcus: Vec<String>,
    pub max_velocity: Option<f64>,
    pub max_accel: Option<f64>,
    pub minimum_cruise_ratio: Option<f64>,
    pub square_corner_velocity: Option<f64>,
    pub max_z_velocity: Option<f64>,
    pub max_z_accel: Option<f64>,
}

/// What `GET /api/settings` answers.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct PrinterSettings {
    /// The Klipper fork.
    pub variant: Variant,
    /// Whether the Klipper version accepts a diagonal `AXIS`, which a belt test needs.
    pub version_support: VersionSupport,
    pub machine: Machine,
    /// `Sweep` when the effective `sweeping_period` is above 0, else `Pulse`.
    pub default_mode: Mode,
    /// The effective settings.
    pub settings: ResonanceSettings,
    /// The toolhead's travel, when Klipper reported it.
    pub axis_limits: Option<AxisLimits>,
    /// A test point in the middle of X and Y at a low Z, when the limits are known.
    pub default_point: Option<[f64; 3]>,
    /// `None` when this firmware cannot shake along Z.
    pub z_sweep: Option<ZSweep>,
    /// Seconds a segment takes besides the sweep, which the form adds to its estimate.
    pub segment_overhead_seconds: f64,
    /// Whether the config has an `[input_shaper]` section. Klipper's `input_shaper` status object
    /// can be empty on a configured printer, so the config is the reliable source.
    pub input_shaper_configured: bool,
    /// Whether the config has a `[resonance_tester]` section. Without one Klipper has no
    /// `TEST_RESONANCES`, and it answers an unknown command with success.
    pub resonance_tester_configured: bool,
}

/// Why an answer could not be turned into settings.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum SettingsError {
    /// The answer has no `configfile.settings`.
    #[error("the settings query's answer has no configfile.settings")]
    NoSettings,
}

/// The fork named by `printer.info`'s `app`. A missing `app` is mainline Klipper.
#[must_use]
pub fn parse_variant(info: &Value) -> Variant {
    match info.get("app").and_then(Value::as_str) {
        None | Some("Klipper") => Variant::Mainline,
        Some("Kalico") => Variant::Kalico,
        Some(_) => Variant::Unknown,
    }
}

/// Reads the settings from Moonraker now.
///
/// # Errors
/// A message when the connection fails or the answer cannot be parsed.
pub async fn read(control: &Rpc) -> Result<PrinterSettings, String> {
    let query = json!({"objects": {
        "toolhead": [
            "axis_minimum", "axis_maximum", "max_velocity", "max_accel",
            "minimum_cruise_ratio", "square_corner_velocity",
        ],
    }});
    let mut answer = control
        .call("printer.objects.query", Some(query), READ_TIMEOUT)
        .await
        .map_err(|e| format!("cannot read the printer's settings: {e}"))?;
    let config = control
        .query_config(READ_TIMEOUT)
        .await
        .map_err(|e| format!("cannot read the printer's settings: {e}"))?;
    if let (Some(status), Some(configfile)) = (
        answer.get_mut("status").and_then(Value::as_object_mut),
        config.get("configfile"),
    ) {
        status.insert("configfile".to_owned(), configfile.clone());
    }
    let info = control
        .call("printer.info", None, READ_TIMEOUT)
        .await
        .map_err(|e| format!("cannot read the printer's info: {e}"))?;
    parse_settings(&answer, &info).map_err(|e| e.to_string())
}

/// Builds the settings from the answers to the `configfile.settings`/`toolhead` query and
/// `printer.info`.
///
/// # Errors
/// [`SettingsError::NoSettings`] when the query's answer has no `configfile.settings`.
pub fn parse_settings(query: &Value, info: &Value) -> Result<PrinterSettings, SettingsError> {
    let status = query.get("status");
    let all = status
        .and_then(|s| s.get("configfile"))
        .and_then(|c| c.get("settings"))
        .and_then(Value::as_object)
        .ok_or(SettingsError::NoSettings)?;
    let variant = parse_variant(info);
    let settings = parse_resonance_settings(all, variant);
    let default_mode = if settings.sweeping_period.value.is_some_and(|p| p > 0.0) {
        Mode::Sweep
    } else {
        Mode::Pulse
    };
    let axis_limits = status
        .and_then(|s| s.get("toolhead"))
        .and_then(parse_limits);
    let default_point = axis_limits.map(|l| {
        [
            (l.x.min + l.x.max) / 2.0,
            (l.y.min + l.y.max) / 2.0,
            DEFAULT_Z.clamp(l.z.min, l.z.max),
        ]
    });
    let machine = parse_machine(all, status.and_then(|s| s.get("toolhead")), info);
    Ok(PrinterSettings {
        variant,
        version_support: version_support(variant, machine.klipper_version.as_deref()),
        machine,
        default_mode,
        settings,
        axis_limits,
        default_point,
        z_sweep: parse_z_sweep(all, variant),
        segment_overhead_seconds: crate::capture::request::SEGMENT_OVERHEAD_SECONDS,
        input_shaper_configured: all.contains_key("input_shaper"),
        resonance_tester_configured: all.contains_key("resonance_tester"),
    })
}

fn parse_resonance_settings(
    all: &serde_json::Map<String, Value>,
    variant: Variant,
) -> ResonanceSettings {
    ResonanceSettings {
        freq_start: tester_setting(all, variant, "min_freq", true),
        freq_end: tester_setting(all, variant, "max_freq", true),
        hz_per_sec: tester_setting(all, variant, "hz_per_sec", true),
        accel_per_hz: tester_setting(all, variant, "accel_per_hz", true),
        sweeping_accel: tester_setting(all, variant, "sweeping_accel", false),
        sweeping_period: tester_setting(all, variant, "sweeping_period", false),
        move_speed: tester_setting(all, variant, "move_speed", false),
    }
}

/// One `[resonance_tester]` value.
fn tester_setting(
    all: &serde_json::Map<String, Value>,
    variant: Variant,
    key: &str,
    needed: bool,
) -> Setting {
    let value = all
        .get("resonance_tester")
        .and_then(|t| t.get(key))
        .and_then(number);
    Setting {
        value,
        // Without a fork the daemon knows, only what the config shows can be overridden.
        overridable: variant != Variant::Unknown || value.is_some(),
        needed,
    }
}

/// `Some` when the config has `accel_per_hz_z`, which only a firmware that shakes along Z reads.
fn parse_z_sweep(all: &serde_json::Map<String, Value>, variant: Variant) -> Option<ZSweep> {
    all.get("resonance_tester")?.get("accel_per_hz_z")?;
    let printer = all.get("printer");
    let configured = |key: &str| printer.and_then(|p| p.get(key)).and_then(number);
    Some(ZSweep {
        settings: ResonanceSettings {
            freq_end: tester_setting(all, variant, "max_freq_z", true),
            accel_per_hz: tester_setting(all, variant, "accel_per_hz_z", true),
            sweeping_accel: tester_setting(all, variant, "sweeping_accel_z", false),
            ..parse_resonance_settings(all, variant)
        },
        max_accel: configured("max_z_accel").or_else(|| configured("max_accel")),
    })
}

fn parse_machine(
    config: &serde_json::Map<String, Value>,
    toolhead: Option<&Value>,
    info: &Value,
) -> Machine {
    let text = |value: Option<&Value>| value.and_then(Value::as_str).map(str::to_owned);
    let printer = config.get("printer");
    let limit = |key: &str| toolhead.and_then(|t| t.get(key)).and_then(number);
    let configured = |key: &str| printer.and_then(|p| p.get(key)).and_then(number);
    let mut mcus: Vec<String> = config
        .keys()
        .filter(|k| *k == "mcu" || k.starts_with("mcu "))
        .cloned()
        .collect();
    mcus.sort_by(|a, b| (a != "mcu", a).cmp(&(b != "mcu", b)));
    Machine {
        name: text(info.get("hostname")),
        klipper_version: text(info.get("software_version")),
        kinematics: text(printer.and_then(|p| p.get("kinematics"))),
        mcus,
        max_velocity: limit("max_velocity"),
        max_accel: limit("max_accel"),
        minimum_cruise_ratio: limit("minimum_cruise_ratio"),
        square_corner_velocity: limit("square_corner_velocity"),
        max_z_velocity: configured("max_z_velocity"),
        max_z_accel: configured("max_z_accel"),
    }
}

/// What shapes a printer's corner smoothing and its configured input shaper, read when a test
/// runs so the analysis can start from the printer's own values. Each is `None` when Klipper
/// did not report it.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Shaping {
    pub square_corner_velocity: Option<f64>,
    pub damping_ratio_x: Option<f64>,
    pub damping_ratio_y: Option<f64>,
}

#[must_use]
pub fn parse_shaping(status: &Value) -> Shaping {
    let velocity = status
        .get("toolhead")
        .and_then(|t| t.get("square_corner_velocity"))
        .and_then(number);
    let shaper = status
        .get("configfile")
        .and_then(|c| c.get("settings"))
        .and_then(|s| s.get("input_shaper"));
    let damping = |key: &str| shaper.and_then(|s| s.get(key)).and_then(number);
    Shaping {
        square_corner_velocity: velocity,
        damping_ratio_x: damping("damping_ratio_x"),
        damping_ratio_y: damping("damping_ratio_y"),
    }
}

/// A number, or text that holds one; anything else, and anything not finite, is unreadable.
fn number(value: &Value) -> Option<f64> {
    let n = match value {
        Value::Number(n) => n.as_f64()?,
        Value::String(s) => s.trim().parse::<f64>().ok()?,
        _ => return None,
    };
    n.is_finite().then_some(n)
}

/// The toolhead's `axis_minimum` and `axis_maximum`, each a list `[x, y, z, e]`.
fn parse_limits(toolhead: &Value) -> Option<AxisLimits> {
    let axis = |key: &str, i: usize| toolhead.get(key)?.as_array()?.get(i).and_then(number);
    let limits = |i| {
        let (min, max) = (axis("axis_minimum", i)?, axis("axis_maximum", i)?);
        (min <= max).then_some(Limits { min, max })
    };
    Some(AxisLimits {
        x: limits(0)?,
        y: limits(1)?,
        z: limits(2)?,
    })
}
