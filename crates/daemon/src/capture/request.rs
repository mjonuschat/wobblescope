//! A test request: what the user asked for, checked against the printer's settings and turned
//! into a list of segments and the G-code that runs each one.

use serde::{Deserialize, Serialize};
use wobblescope_core::direction::Direction;
use wobblescope_core::fit::Axis;
use wobblescope_session::meta::{Mode, SweepSettings};

use super::axes_map::AxesMapPlan;
use super::vibrations::VibrationsPlan;
use crate::moonraker::settings::{PrinterSettings, ResonanceSettings, ZSweep};

/// Seconds a segment needs besides the sweep itself: the move, the pause and the tail.
pub const SEGMENT_OVERHEAD_SECONDS: f64 = 15.0;

/// The longest frequency Klipper's resonance tester accepts, in Hz.
const MAX_FREQ: f64 = 300.0;

/// The speed of the move to a test point when the printer's own cannot be read, in mm/s.
pub const DEFAULT_MOVE_SPEED: f64 = 50.0;

/// The settings a test may override. Each is sent to Klipper only when set.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct Overrides {
    /// `FREQ_START`, in Hz.
    #[serde(default)]
    pub freq_start: Option<f64>,
    /// `FREQ_END`, in Hz.
    #[serde(default)]
    pub freq_end: Option<f64>,
    /// `HZ_PER_SEC`.
    #[serde(default)]
    pub hz_per_sec: Option<f64>,
    /// `ACCEL_PER_HZ`.
    #[serde(default)]
    pub accel_per_hz: Option<f64>,
    /// `SWEEPING_ACCEL`, in mm/s².
    #[serde(default)]
    pub sweeping_accel: Option<f64>,
    /// `SWEEPING_PERIOD`, in seconds.
    #[serde(default)]
    pub sweeping_period: Option<f64>,
    /// The speed of the move to a test point, in mm/s. Klipper is not told.
    #[serde(default)]
    pub move_speed: Option<f64>,
}

/// What a test measures.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum TestKind {
    /// The X and Y axes, each on its own.
    #[default]
    Axes,
    /// The two belts of a CoreXY or CoreXZ printer, one diagonal each, from one point.
    Belts,
    /// An axes-map calibration: one move each along X, Y and Z. It is started through
    /// `POST /api/axes-map`, not as a test request.
    AxesMap,
    /// A vibrations profile: back-and-forth moves at rising speeds along the motor directions
    /// or at every chosen angular step. It is started through `POST /api/vibrations`, not as a
    /// test request.
    Vibrations,
}

impl TestKind {
    #[must_use]
    pub const fn id_prefix(self) -> &'static str {
        match self {
            Self::Axes => "inputshaper",
            Self::Belts => "belts",
            Self::AxesMap => "axesmap",
            Self::Vibrations => "vibrations",
        }
    }
}

/// `POST /api/tests`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct TestRequest {
    /// Config sections of the chips that record, for every axis.
    pub chips: Vec<String>,
    #[serde(default)]
    pub kind: TestKind,
    /// The axes to test, in order. Required for an axes test and refused for a belt test.
    #[serde(default)]
    pub axes: Option<Vec<Axis>>,
    /// Pulse or sweep.
    pub mode: Mode,
    /// The settings to override for this test.
    #[serde(default)]
    pub overrides: Overrides,
    /// The test points `[x, y, z]` in mm. Absent means the printer's default point.
    #[serde(default)]
    pub points: Option<Vec<[f64; 3]>>,
}

/// A request that cannot be run, and the field that is wrong.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("{field}: {message}")]
pub struct RequestError {
    /// The request field.
    pub field: String,
    /// What is wrong.
    pub message: String,
}

pub(super) fn refuse<T>(field: &str, message: impl Into<String>) -> Result<T, RequestError> {
    Err(RequestError {
        field: field.to_owned(),
        message: message.into(),
    })
}

/// The values a test runs with: the user's override or the printer's value.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Effective {
    /// Lowest frequency, in Hz.
    pub freq_start: f64,
    /// Highest frequency, in Hz.
    pub freq_end: f64,
    /// Frequency change per second.
    pub hz_per_sec: f64,
    /// Acceleration per Hz.
    pub accel_per_hz: f64,
    /// The sweeping acceleration; known in sweep mode.
    pub sweeping_accel: Option<f64>,
    /// The sweeping period; known in sweep mode.
    pub sweeping_period: Option<f64>,
    /// The speed of the move to a point, in mm/s.
    pub move_speed: f64,
}

/// One (point, axis) run.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Segment {
    pub axis: Direction,
    /// Index into the plan's points.
    pub point: usize,
    /// Where the toolhead stands, `[x, y, z]` in mm.
    pub position: [f64; 3],
    /// Where an axes-map move ends; `None` for a resonance segment.
    pub target: Option<[f64; 3]>,
}

/// A validated request: everything the runner needs to move and send commands.
#[derive(Debug, Clone, PartialEq)]
pub struct TestPlan {
    /// What the test measures.
    pub kind: TestKind,
    /// The chips that record.
    pub chips: Vec<String>,
    /// The test mode.
    pub mode: Mode,
    /// The test points.
    pub points: Vec<[f64; 3]>,
    /// The values the test runs with.
    pub effective: Effective,
    /// What Klipper is told: the user's overrides, and a strength fitted to the printer's Z
    /// limit.
    pub overrides: Overrides,
    /// The segments in running order: points outermost, axes within.
    pub segments: Vec<Segment>,
    /// How long one segment is expected to take, in seconds.
    pub segment_seconds: f64,
    /// Whether the printer's own period must be switched off for a pulse test.
    pub(super) pulse_zeroes_period: bool,
    /// What an axes-map calibration adds; present exactly when `kind` is [`TestKind::AxesMap`].
    pub axes_map: Option<AxesMapPlan>,
    pub vibrations: Option<VibrationsPlan>,
}

impl TestPlan {
    /// The G-code that runs `segment`, with its raw CSV named `name`.
    #[must_use]
    pub fn command(&self, segment: &Segment, name: &str) -> String {
        let axis = segment.axis.klipper_arg();
        let [x, y, z] = segment.position;
        let chips = self.chips.join(",");
        let chips = if chips.contains(' ') {
            format!("\"{chips}\"")
        } else {
            chips
        };
        let mut command = format!(
            "TEST_RESONANCES AXIS={axis} POINT={x},{y},{z} OUTPUT=raw_data NAME={name} \
             CHIPS={chips}"
        );
        let o = &self.overrides;
        let send_sweeping = self.mode == Mode::Sweep;
        for (key, value) in [
            ("FREQ_START", o.freq_start),
            ("FREQ_END", o.freq_end),
            ("HZ_PER_SEC", o.hz_per_sec),
            ("ACCEL_PER_HZ", o.accel_per_hz),
            ("SWEEPING_ACCEL", o.sweeping_accel.filter(|_| send_sweeping)),
            (
                "SWEEPING_PERIOD",
                o.sweeping_period.filter(|_| send_sweeping),
            ),
        ] {
            if let Some(value) = value {
                command.push_str(&format!(" {key}={value}"));
            }
        }
        if self.pulse_zeroes_period {
            command.push_str(" SWEEPING_PERIOD=0");
        }
        command
    }

    /// The settings the session records. A pulse test stores no sweeping fields.
    #[must_use]
    pub fn sweep_settings(&self) -> SweepSettings {
        let e = &self.effective;
        SweepSettings {
            freq_start: e.freq_start,
            freq_end: e.freq_end,
            hz_per_sec: e.hz_per_sec,
            accel_per_hz: e.accel_per_hz,
            sweeping_accel: e.sweeping_accel.filter(|_| self.mode == Mode::Sweep),
            sweeping_period: e.sweeping_period.filter(|_| self.mode == Mode::Sweep),
        }
    }

    /// The time the whole test is expected to take, in seconds.
    #[must_use]
    pub fn total_seconds(&self) -> f64 {
        self.segment_seconds * self.segments.len() as f64
    }
}

/// Checks `request` against what the printer reports and builds the plan.
///
/// # Errors
/// A [`RequestError`] naming the first field that is wrong.
pub fn plan(
    request: &TestRequest,
    printer: &PrinterSettings,
    max_segment_seconds: u32,
) -> Result<TestPlan, RequestError> {
    check_resonance_tester(printer)?;
    check_chips(&request.chips)?;
    let directions = directions(request, printer)?;
    check_overrides(&request.overrides)?;
    // Klipper takes its Z settings for a direction with a Z component.
    let z_sweep = printer.z_sweep.as_ref().filter(|_| {
        directions
            .iter()
            .any(|d| matches!(d, Direction::Vector([_, _, z]) if *z != 0))
    });
    let settings = z_sweep.map_or(&printer.settings, |z| &z.settings);
    let mut effective = effective_settings(request, settings)?;
    let mut overrides = request.overrides.clone();
    if let Some(z) = z_sweep {
        fit_to_z_limit(request.mode, z, &mut effective, &mut overrides)?;
    }
    let points = test_points(request, printer)?;
    if z_sweep.is_some() {
        check_z_reach(request.mode, &effective, &points, printer)?;
    }

    let segment_seconds = check_segment_length(&effective, max_segment_seconds)?;
    let segments = plan_segments(&points, &directions);
    let pulse = request.mode == Mode::Pulse;
    Ok(TestPlan {
        kind: request.kind,
        chips: request.chips.clone(),
        mode: request.mode,
        points,
        // Klipper's own period would make a pulse test sweep, so it is switched off unless the
        // printer's period is known to be 0. An override is not sent in pulse mode.
        pulse_zeroes_period: pulse && printer.settings.sweeping_period.value != Some(0.0),
        effective,
        overrides,
        segments,
        segment_seconds,
        axes_map: None,
        vibrations: None,
    })
}

/// A sweep is Klipper's `TEST_RESONANCES`, which only the `[resonance_tester]` section provides.
fn check_resonance_tester(printer: &PrinterSettings) -> Result<(), RequestError> {
    if printer.resonance_tester_configured {
        return Ok(());
    }
    refuse(
        "resonance_tester",
        "add a [resonance_tester] section to the printer's config and restart Klipper; without \
         it Klipper has no TEST_RESONANCES command",
    )
}

/// How long one segment takes, which must not exceed `max_segment_seconds`.
fn check_segment_length(
    effective: &Effective,
    max_segment_seconds: u32,
) -> Result<f64, RequestError> {
    let segment_seconds = (effective.freq_end - effective.freq_start) / effective.hz_per_sec
        + SEGMENT_OVERHEAD_SECONDS;
    if segment_seconds > f64::from(max_segment_seconds) {
        return refuse(
            "freq_end",
            format!(
                "one segment would take about {} s, over the limit of {max_segment_seconds} s \
                 (max_segment_seconds); lower the frequency range or raise hz_per_sec",
                segment_seconds.ceil()
            ),
        );
    }
    Ok(segment_seconds)
}

fn plan_segments(points: &[[f64; 3]], directions: &[Direction]) -> Vec<Segment> {
    points
        .iter()
        .enumerate()
        .flat_map(|(point, position)| {
            directions.iter().map(move |axis| Segment {
                axis: *axis,
                point,
                position: *position,
                target: None,
            })
        })
        .collect()
}

/// The override when there is one, else the printer's value, else a refusal.
fn needed(field: &str, over: Option<f64>, printed: Option<f64>) -> Result<f64, RequestError> {
    over.or(printed).map_or_else(
        || {
            refuse(
                field,
                "cannot be read from the printer; set it for this test",
            )
        },
        Ok,
    )
}

/// Slack for float error when a sweep's peak acceleration meets the limit exactly.
const LIMIT_SLACK: f64 = 1e-9;

/// The strongest `ACCEL_PER_HZ` up to `full`, in tenths, whose sweep to `freq_end` stays within
/// the acceleration `limit`. `sweeping` is the sweeping acceleration added on top.
#[must_use]
pub fn fit_z_accel_per_hz(full: f64, limit: f64, sweeping: f64, freq_end: f64) -> f64 {
    let tenths = ((limit - sweeping) / freq_end * 10.0 + LIMIT_SLACK).floor();
    full.min(tenths / 10.0)
}

/// Lowers the printer's own strength to what the Z limit allows, down to half of it, and refuses
/// a sweep that Klipper would refuse for its acceleration.
fn fit_to_z_limit(
    mode: Mode,
    z: &ZSweep,
    effective: &mut Effective,
    overrides: &mut Overrides,
) -> Result<(), RequestError> {
    let Some(limit) = z.max_accel else {
        return Ok(());
    };
    let sweeping = effective
        .sweeping_accel
        .filter(|_| mode == Mode::Sweep)
        .unwrap_or(0.0);
    let freq_end = effective.freq_end;
    let too_strong = |accel_per_hz: f64| {
        let needed = (accel_per_hz * freq_end + sweeping - LIMIT_SLACK).ceil();
        refuse(
            "accel_per_hz",
            format!(
                "a sweep this strong needs max_accel and max_z_accel of at least {needed} \
                 mm/s\u{b2}, and the printer allows {limit}; raise them and restart Klipper, or \
                 lower the acceleration per Hz or the end frequency for this test"
            ),
        )
    };
    if let Some(chosen) = overrides.accel_per_hz {
        if chosen * freq_end + sweeping - LIMIT_SLACK > limit {
            return too_strong(chosen);
        }
        return Ok(());
    }
    let full = effective.accel_per_hz;
    let fitted = fit_z_accel_per_hz(full, limit, sweeping, freq_end);
    // The fit only yields tenths, so half strength is the next tenth up.
    let half = (full / 2.0 * 10.0 - LIMIT_SLACK).ceil() / 10.0;
    if fitted < half {
        return too_strong(half);
    }
    if fitted < full {
        effective.accel_per_hz = fitted;
        overrides.accel_per_hz = Some(fitted);
    }
    Ok(())
}

/// A sweep along Z swings the toolhead around its point, and `check_points` only looks at the
/// point. Z stays above the bed even where the printer's travel goes below it.
fn check_z_reach(
    mode: Mode,
    effective: &Effective,
    points: &[[f64; 3]],
    printer: &PrinterSettings,
) -> Result<(), RequestError> {
    let Some(limits) = printer.axis_limits else {
        return Ok(());
    };
    // The farthest Klipper's generator gets from the point along the diagonal: its slow
    // sweeping move, and the first and longest vibration pulse.
    let sweeping = if mode == Mode::Sweep {
        let period = effective.sweeping_period.unwrap_or(0.0);
        effective.sweeping_accel.unwrap_or(0.0) * period * period / 32.0
    } else {
        0.0
    };
    let diagonal = sweeping + effective.accel_per_hz / (16.0 * effective.freq_start);
    let reach = (diagonal * std::f64::consts::FRAC_1_SQRT_2 * 10.0).ceil() / 10.0;
    let (low_x, high_x) = (limits.x.min + reach, limits.x.max - reach);
    let (low_z, high_z) = (limits.z.min.max(0.0) + reach, limits.z.max - reach);
    let inside = |v: f64, low: f64, high: f64| v >= low - LIMIT_SLACK && v <= high + LIMIT_SLACK;
    if points
        .iter()
        .all(|&[x, _, z]| inside(x, low_x, high_x) && inside(z, low_z, high_z))
    {
        return Ok(());
    }
    refuse(
        "points",
        format!(
            "the sweep moves {reach} mm around the point in X and Z, so X must be {low_x:.1} to \
             {high_x:.1} and Z {low_z:.1} to {high_z:.1}"
        ),
    )
}

fn effective_settings(
    request: &TestRequest,
    s: &ResonanceSettings,
) -> Result<Effective, RequestError> {
    let o = &request.overrides;
    let freq_start = needed("freq_start", o.freq_start, s.freq_start.value)?;
    let freq_end = needed("freq_end", o.freq_end, s.freq_end.value)?;
    let hz_per_sec = needed("hz_per_sec", o.hz_per_sec, s.hz_per_sec.value)?;
    let accel_per_hz = needed("accel_per_hz", o.accel_per_hz, s.accel_per_hz.value)?;
    if freq_end <= freq_start {
        return refuse(
            "freq_end",
            format!("must be above the start frequency {freq_start}"),
        );
    }
    let sweeping_accel = o.sweeping_accel.or(s.sweeping_accel.value);
    let sweeping_period = o.sweeping_period.or(s.sweeping_period.value);
    validate_sweep(request, sweeping_accel, sweeping_period)?;
    Ok(Effective {
        freq_start,
        freq_end,
        hz_per_sec,
        accel_per_hz,
        sweeping_accel,
        sweeping_period,
        move_speed: o
            .move_speed
            .or(s.move_speed.value)
            .unwrap_or(DEFAULT_MOVE_SPEED),
    })
}

fn validate_sweep(
    request: &TestRequest,
    sweeping_accel: Option<f64>,
    sweeping_period: Option<f64>,
) -> Result<(), RequestError> {
    let o = &request.overrides;
    if request.mode == Mode::Sweep {
        if !sweeping_period.is_some_and(|p| p > 0.0) {
            return refuse(
                "sweeping_period",
                "sweep mode needs a sweeping period above 0; set it for this test",
            );
        }
        if sweeping_accel.is_none() {
            return refuse(
                "sweeping_accel",
                "sweep mode needs a sweeping acceleration; set it for this test",
            );
        }
    } else {
        if o.sweeping_accel.is_some() {
            return refuse("sweeping_accel", "applies only in sweep mode");
        }
        if o.sweeping_period.is_some_and(|p| p > 0.0) {
            return refuse("sweeping_period", "applies only in sweep mode");
        }
    }
    Ok(())
}

fn test_points(
    request: &TestRequest,
    printer: &PrinterSettings,
) -> Result<Vec<[f64; 3]>, RequestError> {
    let points = match &request.points {
        Some(points) => points.clone(),
        None => match printer.default_point {
            Some(point) => vec![point],
            None => {
                return refuse(
                    "points",
                    "no test point was given and the printer's default cannot be worked out",
                );
            }
        },
    };
    if points.is_empty() {
        return refuse("points", "give at least one test point");
    }
    if request.kind == TestKind::Belts && points.len() > 1 {
        return refuse("points", "a belt test runs at one point");
    }
    check_points(&points, printer)?;

    Ok(points)
}

pub(super) fn check_chips(chips: &[String]) -> Result<(), RequestError> {
    if chips.is_empty() {
        return refuse("chips", "choose at least one chip");
    }
    for (i, chip) in chips.iter().enumerate() {
        // Klipper splits the command line at `;` and `#`, then runs `shlex` in posix mode, where
        // quotes and backslashes are syntax.
        let unsafe_char =
            |c: char| c.is_control() || matches!(c, '"' | '\'' | '\\' | ',' | '#' | ';');
        if chip.is_empty() || chip.chars().any(unsafe_char) {
            return refuse(
                "chips",
                format!("chip {chip:?} is not a config section name"),
            );
        }
        if chips[..i].contains(chip) {
            return refuse("chips", format!("chip {chip:?} is listed twice"));
        }
    }
    Ok(())
}

/// The directions the request shakes, in order, after checking what its kind needs.
fn directions(
    request: &TestRequest,
    printer: &PrinterSettings,
) -> Result<Vec<Direction>, RequestError> {
    match request.kind {
        TestKind::Axes => {
            let Some(axes) = &request.axes else {
                return refuse("axes", "choose at least one axis");
            };
            check_axes(axes)?;
            Ok(axes.iter().map(|a| Direction::from(*a)).collect())
        }
        TestKind::Belts => {
            if request.axes.is_some() {
                return refuse("axes", "a belt test takes no axes");
            }
            match printer.machine.kinematics.as_deref() {
                Some("corexy" | "limited_corexy") => Ok(vec![Direction::BELT_A, Direction::BELT_B]),
                Some("corexz" | "limited_corexz") if printer.z_sweep.is_some() => {
                    Ok(vec![Direction::XZ_BELT_X, Direction::XZ_BELT_Z])
                }
                Some("corexz" | "limited_corexz") => refuse(
                    "kind",
                    "This printer's firmware cannot shake along Z, which a belt test on CoreXZ \
                     needs.",
                ),
                Some(other) => refuse(
                    "kind",
                    format!("a belt test needs a CoreXY or CoreXZ printer, not {other}"),
                ),
                None => refuse(
                    "kind",
                    "a belt test needs a CoreXY or CoreXZ printer and the printer's kinematics \
                     cannot be read",
                ),
            }
        }
        TestKind::AxesMap => refuse("kind", "an axes-map calibration starts at /api/axes-map"),
        TestKind::Vibrations => refuse("kind", "a vibrations profile starts at /api/vibrations"),
    }
}

fn check_axes(axes: &[Axis]) -> Result<(), RequestError> {
    if axes.is_empty() {
        return refuse("axes", "choose at least one axis");
    }
    if (1..axes.len()).any(|i| axes[..i].contains(&axes[i])) {
        return refuse("axes", "an axis is listed twice");
    }
    Ok(())
}

/// What the user is told when Klipper does not accept a diagonal `AXIS=`, or `None` when
/// `message` is not that refusal. Klipper words it differently across versions.
#[must_use]
pub fn diagonal_refusal(message: &str) -> Option<String> {
    const TEXTS: [&str; 3] = [
        "Unsupported axis",
        "Invalid format of axis",
        "Unable to parse axis direction",
    ];
    TEXTS.iter().any(|t| message.contains(t)).then(|| {
        format!(
            "This Klipper does not accept a diagonal AXIS for TEST_RESONANCES, which a belt test \
             needs; update Klipper (mainline 0.12.0 or Kalico 2026.01.00 or newer). Klipper said: \
             {message}"
        )
    })
}

fn check_overrides(o: &Overrides) -> Result<(), RequestError> {
    let finite = |field: &str, v: Option<f64>| match v {
        Some(v) if !v.is_finite() => refuse(field, "must be a number"),
        _ => Ok(()),
    };
    finite("freq_start", o.freq_start)?;
    finite("freq_end", o.freq_end)?;
    finite("hz_per_sec", o.hz_per_sec)?;
    finite("accel_per_hz", o.accel_per_hz)?;
    finite("sweeping_accel", o.sweeping_accel)?;
    finite("sweeping_period", o.sweeping_period)?;
    finite("move_speed", o.move_speed)?;
    if o.freq_start.is_some_and(|v| v < 1.0) {
        return refuse("freq_start", "must be at least 1 Hz");
    }
    if o.freq_end.is_some_and(|v| v > MAX_FREQ) {
        return refuse("freq_end", format!("must be at most {MAX_FREQ} Hz"));
    }
    if o.hz_per_sec.is_some_and(|v| v <= 0.0 || v > 2.0) {
        return refuse("hz_per_sec", "must be above 0 and at most 2");
    }
    if o.accel_per_hz.is_some_and(|v| v <= 0.0) {
        return refuse("accel_per_hz", "must be above 0");
    }
    if o.sweeping_accel.is_some_and(|v| v <= 0.0) {
        return refuse("sweeping_accel", "must be above 0");
    }
    if o.sweeping_period.is_some_and(|v| v < 0.0) {
        return refuse("sweeping_period", "must be at least 0");
    }
    if o.move_speed.is_some_and(|v| v <= 0.0) {
        return refuse("move_speed", "must be above 0");
    }
    Ok(())
}

fn check_points(points: &[[f64; 3]], printer: &PrinterSettings) -> Result<(), RequestError> {
    let Some(limits) = printer.axis_limits else {
        return refuse(
            "points",
            "the toolhead's travel limits cannot be read from the printer",
        );
    };
    for (i, point) in points.iter().enumerate() {
        for (value, name, range) in [
            (point[0], "X", limits.x),
            (point[1], "Y", limits.y),
            (point[2], "Z", limits.z),
        ] {
            if !value.is_finite() || value < range.min || value > range.max {
                return refuse(
                    "points",
                    format!(
                        "point {} has {name} {value}, outside the toolhead's {name} travel of \
                         {} to {}",
                        i + 1,
                        range.min,
                        range.max
                    ),
                );
            }
        }
    }
    Ok(())
}
