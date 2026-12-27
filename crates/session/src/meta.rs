//! Session metadata: the `meta.json` shape and the rules a valid session obeys.

use serde::{Deserialize, Serialize};
use wobblescope_core::direction::Direction;
use wobblescope_core::eligibility::{Coverage, Health};

use crate::SessionError;
use crate::codec::MAX_SAMPLES;

/// Version of the metadata shape for sessions without a vector direction.
pub const FORMAT_VERSION: u32 = 1;

/// Version of the metadata shape for sessions holding a vector direction. A reader accepts this
/// and [`FORMAT_VERSION`].
pub const FORMAT_VERSION_VECTOR: u32 = 2;

/// Version of the metadata shape for sessions holding an angle direction or a vibrations
/// `angular_step`. Older readers refuse it, as they would misread the segments.
pub const FORMAT_VERSION_ANGLE: u32 = 3;

/// The degrees between measured directions that a vibrations run may ask for.
pub const ANGULAR_STEPS: [f64; 3] = [45.0, 22.5, 15.0];

/// The directions of an axes-map session's segments, in order: +X, +Y, +Z.
pub const AXES_MAP_DIRECTIONS: [Direction; 3] = [
    Direction::Vector([1, 0, 0]),
    Direction::Vector([0, 1, 0]),
    Direction::Vector([0, 0, 1]),
];

const MAX_ID_LEN: usize = 64;

/// The longest session name in characters (Unicode scalar values).
pub const MAX_NAME_CHARS: usize = 80;

/// Normalises a session name: control characters become spaces, whitespace runs collapse to one
/// space, the ends are trimmed, the result is cut to [`MAX_NAME_CHARS`] characters and trimmed
/// again. `None` when nothing is left.
pub fn normalize_name(input: &str) -> Option<String> {
    let spaced: String = input
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let collapsed = spaced.split_whitespace().collect::<Vec<_>>().join(" ");
    let cut: String = collapsed.chars().take(MAX_NAME_CHARS).collect();
    let name = cut.trim_end();
    (!name.is_empty()).then(|| name.to_owned())
}

/// Where a session came from.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum Source {
    /// Recorded by the daemon during a test.
    Capture,
    /// Converted from a Klipper raw CSV.
    CsvImport {
        /// Name of the file that was imported, when known.
        #[serde(default)]
        original_file_name: Option<String>,
        /// Names of every file that was imported, in import order. Sessions written before
        /// multi-file import have none.
        #[serde(default)]
        original_file_names: Vec<String>,
    },
}

/// The clock sample timestamps and segment windows are in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum TimeDomain {
    /// Klipper's toolhead `print_time`, in seconds.
    KlipperPrintTime,
}

/// Test mode, as in Klipper's `TEST_RESONANCES`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum Mode {
    /// `SWEEPING_PERIOD=0`: the toolhead vibrates in place.
    Pulse,
    /// `SWEEPING_PERIOD` above 0: the toolhead also moves back and forth.
    Sweep,
}

/// The moves an axes-map calibration ran with.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct AxesMapRun {
    /// Speed of the measured moves in mm/s.
    pub speed: f64,
    /// Observed toolhead velocity limit in mm/s. Older sessions lack it and may be misclassified.
    #[serde(default)]
    #[cfg_attr(feature = "ts", ts(optional = nullable))]
    pub max_velocity: Option<f64>,
    /// Acceleration of the measured moves in mm/s².
    pub accel: f64,
    /// Z height the moves ran at in mm.
    pub z_height: f64,
    /// Speed of the positioning moves between measured moves in mm/s.
    pub travel_speed: f64,
    /// Z velocity limit applied for a bed-mounted chip in mm/s.
    #[serde(default)]
    pub max_z_velocity: Option<f64>,
    /// Z acceleration limit applied for a bed-mounted chip in mm/s².
    #[serde(default)]
    pub max_z_accel: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct VibrationsRun {
    /// Side of the square the toolhead moves over, in mm.
    pub size: f64,
    /// Z height the moves ran at in mm.
    pub z_height: f64,
    /// Highest speed of the run in mm/s.
    pub max_speed: f64,
    /// Speed increase between steps in mm/s.
    pub speed_increment: f64,
    /// Acceleration of the moves in mm/s².
    pub accel: f64,
    /// Speed of the positioning moves between measured moves in mm/s.
    pub travel_speed: f64,
    /// Lowest speed of the run in mm/s.
    pub min_speed: f64,
    /// Printer kinematics as Klipper reports it, such as `corexy` or `cartesian`.
    pub kinematics: String,
    /// Observed toolhead velocity limit in mm/s.
    #[serde(default)]
    #[cfg_attr(feature = "ts", ts(optional = nullable))]
    pub max_velocity: Option<f64>,
    /// Degrees between the measured directions when the run covers more than the motor pair:
    /// 45, 22.5 or 15. Absent for a run of the motor pair alone.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional = nullable))]
    pub angular_step: Option<f64>,
}

impl VibrationsRun {
    /// The angles of the two measured directions in degrees: 0 and 90 for Cartesian-style
    /// kinematics, 45 and 135 for CoreXY-style, `None` for any other kinematics.
    pub fn angles(&self) -> Option<[f64; 2]> {
        match self.kinematics.as_str() {
            "cartesian" | "limited_cartesian" | "corexz" | "limited_corexz" => Some([0.0, 90.0]),
            "corexy" | "limited_corexy" => Some([45.0, 135.0]),
            _ => None,
        }
    }

    /// The angles of the run in measuring order, in degrees: the motor pair first, then the rest
    /// of the step's grid in `[0, 180)` ascending. Just the motor pair without a step; `None`
    /// for unknown kinematics.
    pub fn planned_angles(&self) -> Option<Vec<f64>> {
        let pair = self.angles()?;
        let mut planned = pair.to_vec();
        if let Some(step) = self.angular_step {
            let count = (180.0 / step).round() as u32;
            planned.extend(
                (0..count)
                    .map(|i| f64::from(i) * step)
                    .filter(|a| !pair.contains(a)),
            );
        }
        Some(planned)
    }
}

/// The speeds of one angle of `run`: the start speed, every step above it while below the end
/// speed, then the end speed itself. Shake&Tune stops at the last step below the end speed.
pub fn expected_speeds(run: &VibrationsRun) -> Vec<f64> {
    let mut speeds = Vec::new();
    let mut i = 0.0;
    loop {
        let speed = run.min_speed + i * run.speed_increment;
        if speed >= run.max_speed {
            break;
        }
        speeds.push(speed);
        i += 1.0;
    }
    speeds.push(run.max_speed);
    speeds
}

/// The sweep settings a test actually ran with.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct SweepSettings {
    /// Start frequency in Hz.
    pub freq_start: f64,
    /// End frequency in Hz.
    pub freq_end: f64,
    /// Frequency ramp in Hz per second.
    pub hz_per_sec: f64,
    /// Acceleration per Hz in mm/s².
    pub accel_per_hz: f64,
    /// Acceleration of the sweeping movement in mm/s², in sweep mode.
    #[serde(default)]
    pub sweeping_accel: Option<f64>,
    /// Period of the sweeping movement in seconds.
    #[serde(default)]
    pub sweeping_period: Option<f64>,
}

/// Printer identity recorded with a capture.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct PrinterInfo {
    /// Printer name, when known.
    #[serde(default)]
    pub name: Option<String>,
    /// Klipper (or Kalico) version string.
    #[serde(default)]
    pub klipper_version: Option<String>,
    /// Firmware versions reported by the MCUs, one string per MCU.
    #[serde(default)]
    pub mcu_firmware: Vec<String>,
    /// The toolhead's square corner velocity in mm/s when the test ran. The smoothing estimate
    /// depends on it.
    #[serde(default)]
    pub square_corner_velocity: Option<f64>,
    #[serde(default)]
    pub damping_ratio_x: Option<f64>,
    #[serde(default)]
    pub damping_ratio_y: Option<f64>,
}

/// One stepper's driver settings and `[autotune_tmc]` section as the printer had them when the
/// test started. A value the stepper does not have is None.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct MotorSettings {
    pub stepper: String,
    pub driver: Option<String>,
    pub run_current: Option<f64>,
    pub hold_current: Option<f64>,
    pub microsteps: Option<u32>,
    pub motor: Option<String>,
    pub tuning_goal: Option<String>,
    pub extra_hysteresis: Option<f64>,
    pub tbl: Option<f64>,
    pub toff: Option<f64>,
    pub tpfd: Option<f64>,
    pub sgt: Option<f64>,
    pub sg4_thrs: Option<f64>,
    pub semin: Option<f64>,
    pub semax: Option<f64>,
    pub seup: Option<f64>,
    pub sedn: Option<f64>,
    pub seimin: Option<f64>,
    pub voltage: Option<f64>,
    pub overvoltage_vth: Option<f64>,
    pub pwm_freq_target: Option<f64>,
}

/// How a session ended.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum Outcome {
    /// Every segment was captured.
    Complete,
    /// Sealed with part of the data missing.
    Incomplete {
        /// What is missing.
        reason: String,
    },
    /// The test failed; the data kept is partial.
    Failed {
        /// Why it failed.
        reason: String,
    },
}

/// A test point.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct ProbePoint {
    /// Position in machine coordinates (mm); unknown for imports without one.
    #[serde(default)]
    pub position: Option<[f64; 3]>,
}

/// One accelerometer in the session.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct ChipMeta {
    /// Klipper config section name, such as `adxl345 nh36`; also what `CHIPS=` takes.
    pub name: String,
    /// Sensor type, such as `ADXL345`.
    #[serde(default)]
    pub chip_type: Option<String>,
    /// The type's nominal sample rate in Hz.
    #[serde(default)]
    pub nominal_rate_hz: Option<f64>,
    /// Sample rate measured from the recording in Hz.
    #[serde(default)]
    pub observed_rate_hz: Option<f64>,
    /// The chip's `axes_map`, as configured.
    #[serde(default)]
    pub axes_map: Option<String>,
    /// Where the chip is mounted.
    #[serde(default)]
    pub mounting: Option<String>,
    /// Capture health of this chip for the test.
    pub health: Health,
    /// Human-readable notes behind the health value.
    #[serde(default)]
    pub health_notes: Vec<String>,
}

/// A window of sample timestamps, start inclusive and end exclusive.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct TimeWindow {
    /// Window start in seconds.
    pub start: f64,
    /// Window end in seconds.
    pub end: f64,
}

/// One chip's recording of one segment.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct SegmentFile {
    /// Position of the chip in [`SessionMeta::chips`].
    pub chip: u32,
    /// File name inside the session directory; always [`sample_file_name`] of its position.
    pub sample_file: String,
    /// Number of samples in the file.
    pub sample_count: u32,
    /// Whether the recording covers the whole segment.
    pub coverage: Coverage,
    /// How this recording's capture looked, judged on this segment alone. `None` when the
    /// capture did not judge it (older sessions, imports); the chip's overall health then stands.
    #[serde(default)]
    pub health: Option<Health>,
    /// What was seen in this segment: counters that rose, gaps in the timestamps.
    #[serde(default)]
    pub health_notes: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct StepMeta {
    /// Speed of the step in mm/s.
    pub speed: f64,
    /// Sample timestamps that belong to the step.
    pub window: TimeWindow,
    /// The stroke length of the step in mm.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional = nullable))]
    pub stroke_mm: Option<f64>,
}

/// One (axis, probe point) measurement.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct SegmentMeta {
    /// Test direction; serialised as `"X"`, `"Y"`, `{"Vector":[x,y,z]}` or `{"Angle":n}` with `n` in thousandths of a degree.
    pub axis: Direction,
    /// Position of the point in [`SessionMeta::probe_points`].
    pub point: u32,
    /// Sample timestamps that belong to the segment; `None` keeps every sample.
    #[serde(default)]
    pub window: Option<TimeWindow>,
    /// One entry per chip that recorded this segment.
    pub files: Vec<SegmentFile>,
    /// The speed steps of a vibrations segment, in time order. Empty for other sessions.
    #[serde(default)]
    pub steps: Vec<StepMeta>,
}

/// What kind of analysis a session allows, derived from its metadata and never stored.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "lowercase")]
pub enum SessionKind {
    /// X and Y segments, or no segments.
    Axes,
    /// The two belts of one pair, A and B or X and Z, each at most once, all at one point.
    Belts,
    /// An axes-map calibration: one to three segments moving along +X, +Y and +Z, in that order.
    AxesMap,
    /// A vibrations-profile run: one or two segments with speed steps.
    Vibrations,
    /// Any other vector session.
    Other,
}

/// The contents of `meta.json`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct SessionMeta {
    /// Version of this shape; see [`FORMAT_VERSION`].
    pub format_version: u32,
    /// Session id, also the directory name.
    pub id: String,
    /// Creation time as an RFC 3339 UTC string, supplied by the caller.
    pub created_at: String,
    /// A name the user gave the session; absent or null shows the id.
    #[serde(default)]
    pub name: Option<String>,
    /// Where the session came from.
    pub source: Source,
    /// Clock of all timestamps.
    pub time_domain: TimeDomain,
    /// Test mode, absent for imports.
    #[serde(default)]
    pub mode: Option<Mode>,
    /// Settings the test ran with, absent for imports.
    #[serde(default)]
    pub settings: Option<SweepSettings>,
    /// Printer identity, when known.
    #[serde(default)]
    pub printer: Option<PrinterInfo>,
    /// The steppers' settings when the test started; empty when not recorded.
    #[serde(default)]
    pub motors: Vec<MotorSettings>,
    /// How the session ended.
    pub outcome: Outcome,
    /// The moves of an axes-map calibration; present exactly when [`SessionMeta::kind`] is
    /// [`SessionKind::AxesMap`].
    #[serde(default)]
    pub axes_map_run: Option<AxesMapRun>,
    /// The moves of a vibrations run. Present exactly when [`SessionMeta::kind`] is
    /// [`SessionKind::Vibrations`].
    #[serde(default)]
    pub vibrations_run: Option<VibrationsRun>,
    /// Free-text notes.
    #[serde(default)]
    pub notes: Vec<String>,
    /// The test points.
    #[serde(default)]
    pub probe_points: Vec<ProbePoint>,
    /// The accelerometers.
    pub chips: Vec<ChipMeta>,
    /// The segments, in the order they ran.
    pub segments: Vec<SegmentMeta>,
}

fn invalid(field: impl Into<String>, reason: impl Into<String>) -> SessionError {
    SessionError::Invalid {
        field: field.into(),
        reason: reason.into(),
    }
}

/// Checks a session id: 1 to 64 characters of `A-Z a-z 0-9 _ -`, Klipper's rule for `NAME`.
///
/// # Errors
/// [`SessionError::Invalid`] naming `id`.
pub fn validate_session_id(id: &str) -> Result<(), SessionError> {
    let ok = !id.is_empty()
        && id.len() <= MAX_ID_LEN
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
    if ok {
        Ok(())
    } else {
        Err(invalid("id", "must be 1-64 characters of A-Z a-z 0-9 _ -"))
    }
}

/// The only valid file name for the recording of `chip` in `segment` (both list positions).
pub fn sample_file_name(chip: usize, segment: usize) -> String {
    format!("c{chip}-s{segment}.zst")
}

/// A chip delivering under this share of its nominal rate is undersampled.
pub const UNDERSAMPLED_SHARE: f64 = 0.5;

/// Why a chip's samples are suspect when its observed rate is under [`UNDERSAMPLED_SHARE`] of
/// its nominal rate, or `None` when it is not, or either rate is unknown. The usual cause is old
/// MCU firmware: before Klipper's 2025-10-06 fix to `sensor_lis2dw.c` a `lis2dw` delivered one
/// sample per 2.5 ms, about 400 Hz of the 1600 Hz it is set to. Samples dropped that way are not
/// filtered first, so vibration above the delivered rate can fold into the analysed band.
pub fn undersampled_note(nominal_hz: Option<f64>, observed_hz: Option<f64>) -> Option<String> {
    let nominal = nominal_hz.filter(|n| positive_finite(*n))?;
    let observed = observed_hz.filter(|o| o.is_finite())?;
    (observed < nominal * UNDERSAMPLED_SHARE).then(|| {
        format!(
            "samples arrive at {observed:.0} Hz, under half the {nominal:.0} Hz Klipper \
             configures; check that the chip's MCU runs current firmware"
        )
    })
}

fn is_supported_version(version: u32) -> bool {
    version == FORMAT_VERSION || version == FORMAT_VERSION_VECTOR || version == FORMAT_VERSION_ANGLE
}

fn positive_finite(v: f64) -> bool {
    v.is_finite() && v > 0.0
}

fn validate_run_numbers(run: &VibrationsRun) -> Result<(), SessionError> {
    for (field, value) in [
        ("size", run.size),
        ("z_height", run.z_height),
        ("max_speed", run.max_speed),
        ("speed_increment", run.speed_increment),
        ("accel", run.accel),
        ("travel_speed", run.travel_speed),
        ("min_speed", run.min_speed),
    ] {
        if !positive_finite(value) {
            return Err(invalid(
                format!("vibrations_run.{field}"),
                "must be finite and positive",
            ));
        }
    }
    if run.max_velocity.is_some_and(|v| !positive_finite(v)) {
        return Err(invalid(
            "vibrations_run.max_velocity",
            "must be finite and positive",
        ));
    }
    Ok(())
}

fn validate_steps(at: &str, segment: &SegmentMeta) -> Result<(), SessionError> {
    let mut previous_end = f64::NEG_INFINITY;
    for step in &segment.steps {
        let w = step.window;
        if !positive_finite(step.speed) {
            return Err(invalid(at, "step speeds must be finite and positive"));
        }
        if !(w.start.is_finite() && w.end.is_finite() && w.start < w.end) {
            return Err(invalid(
                at,
                "step windows must be finite with start before end",
            ));
        }
        if w.start < previous_end {
            return Err(invalid(at, "step windows must be in order and not overlap"));
        }
        if let Some(outer) = segment.window
            && (w.start < outer.start || w.end > outer.end)
        {
            return Err(invalid(
                at,
                "step windows must sit inside the segment window",
            ));
        }
        previous_end = w.end;
    }
    Ok(())
}

/// Each segment must be the planned angle with its canonical label, all at one point.
fn validate_planned_segments(
    segments: &[SegmentMeta],
    planned: &[f64],
) -> Result<(), SessionError> {
    for (s, (segment, &angle)) in segments.iter().zip(planned).enumerate() {
        if segment.axis != Direction::from_degrees(angle) {
            return Err(invalid(
                format!("segments[{s}].axis"),
                format!("must be the planned angle {angle} with its canonical label"),
            ));
        }
        if segment.point != segments[0].point {
            return Err(invalid(
                format!("segments[{s}].point"),
                "a stepped vibrations run measures at one point",
            ));
        }
    }
    Ok(())
}

#[derive(Deserialize)]
struct VersionProbe {
    format_version: u32,
}

impl SessionMeta {
    /// Parses and validates `meta.json`. The version is read first, so a newer format fails
    /// with [`SessionError::UnsupportedFormatVersion`] even when its shape no longer parses.
    ///
    /// # Errors
    /// A [`SessionError`] for bad JSON, a newer version or a rule violation.
    pub fn from_json(json: &str) -> Result<Self, SessionError> {
        let probe: VersionProbe = serde_json::from_str(json)?;
        if !is_supported_version(probe.format_version) {
            return Err(SessionError::UnsupportedFormatVersion {
                found: probe.format_version,
            });
        }
        let meta: Self = serde_json::from_str(json)?;
        meta.validate()?;
        Ok(meta)
    }

    /// Validates, then renders `meta.json`.
    ///
    /// # Errors
    /// A [`SessionError`] for a rule violation.
    pub fn to_json(&self) -> Result<String, SessionError> {
        self.validate()?;
        Ok(serde_json::to_string_pretty(self)?)
    }

    /// The recording `chip` made in `segment` (positions in the metadata lists), if any.
    pub fn find_file(&self, chip: u32, segment: usize) -> Option<&SegmentFile> {
        self.segments
            .get(segment)?
            .files
            .iter()
            .find(|f| f.chip == chip)
    }

    /// The format version a writer must give this session: 3 with an angular step or an angle
    /// direction, 2 when any segment has a vector direction, else 1.
    pub fn required_version(&self) -> u32 {
        let stepped = self
            .vibrations_run
            .as_ref()
            .is_some_and(|r| r.angular_step.is_some());
        if stepped
            || self
                .segments
                .iter()
                .any(|s| matches!(s.axis, Direction::Angle(_)))
        {
            FORMAT_VERSION_ANGLE
        } else if self
            .segments
            .iter()
            .any(|s| matches!(s.axis, Direction::Vector(_)))
        {
            FORMAT_VERSION_VECTOR
        } else {
            FORMAT_VERSION
        }
    }

    /// The two belt directions the session's belts would be, in analysis order: the X and Z pair
    /// of a CoreXZ printer when a segment has one of them, else the CoreXY pair.
    #[must_use]
    pub fn belt_directions(&self) -> [Direction; 2] {
        let xz = [Direction::XZ_BELT_X, Direction::XZ_BELT_Z];
        if self.segments.iter().any(|s| xz.contains(&s.axis)) {
            xz
        } else {
            [Direction::BELT_A, Direction::BELT_B]
        }
    }

    /// The session's kind. Run settings identify `Vibrations` and `AxesMap`. `Belts` needs at
    /// least one segment, every segment a belt direction of one pair, no belt twice and all at
    /// one point.
    pub fn kind(&self) -> SessionKind {
        if self.vibrations_run.is_some() {
            return SessionKind::Vibrations;
        }
        if self.axes_map_run.is_some() {
            return SessionKind::AxesMap;
        }
        let Some(first) = self.segments.first() else {
            return SessionKind::Axes;
        };
        if self.segments.iter().all(|s| s.axis.axis().is_some()) {
            return SessionKind::Axes;
        }
        let pair = self.belt_directions();
        let belts = self.segments.iter().enumerate().all(|(i, s)| {
            pair.contains(&s.axis)
                && s.point == first.point
                && self.segments[..i].iter().all(|o| o.axis != s.axis)
        });
        if belts {
            SessionKind::Belts
        } else {
            SessionKind::Other
        }
    }

    /// Checks every rule of the format.
    ///
    /// # Errors
    /// [`SessionError::UnsupportedFormatVersion`] or [`SessionError::Invalid`] naming the field.
    pub fn validate(&self) -> Result<(), SessionError> {
        if !is_supported_version(self.format_version) {
            return Err(SessionError::UnsupportedFormatVersion {
                found: self.format_version,
            });
        }
        validate_session_id(&self.id)?;
        self.validate_directions()?;
        self.validate_axes_map()?;
        self.validate_vibrations()?;
        self.validate_chips()?;
        for (s, segment) in self.segments.iter().enumerate() {
            self.validate_segment(s, segment)?;
        }
        Ok(())
    }

    /// The format version the segment directions need, and which kinds of direction mix.
    fn validate_directions(&self) -> Result<(), SessionError> {
        if self.required_version() > self.format_version {
            return Err(invalid(
                "format_version",
                "an angular step or an angle direction needs format version 3",
            ));
        }
        let stepped = self
            .vibrations_run
            .as_ref()
            .is_some_and(|r| r.angular_step.is_some());
        if !stepped
            && let Some(s) = self
                .segments
                .iter()
                .position(|s| matches!(s.axis, Direction::Angle(_)))
        {
            return Err(invalid(
                format!("segments[{s}].axis"),
                "an angle direction needs a vibrations angular_step",
            ));
        }
        self.validate_vectors(stepped)
    }

    fn validate_vectors(&self, stepped: bool) -> Result<(), SessionError> {
        let vectors = self
            .segments
            .iter()
            .filter(|s| matches!(s.axis, Direction::Vector(_)))
            .count();
        if vectors > 0 && self.format_version < FORMAT_VERSION_VECTOR {
            return Err(invalid(
                "format_version",
                "a vector direction needs format version 2",
            ));
        }
        if !stepped && vectors > 0 && vectors < self.segments.len() {
            return Err(invalid(
                "segments",
                "X or Y segments and vector segments cannot be mixed",
            ));
        }
        Ok(())
    }

    fn validate_chips(&self) -> Result<(), SessionError> {
        for (i, chip) in self.chips.iter().enumerate() {
            if self.chips[..i].iter().any(|c| c.name == chip.name) {
                return Err(invalid(format!("chips[{i}].name"), "duplicate chip name"));
            }
            for (field, rate) in [
                ("nominal_rate_hz", chip.nominal_rate_hz),
                ("observed_rate_hz", chip.observed_rate_hz),
            ] {
                if rate.is_some_and(|r| !positive_finite(r)) {
                    return Err(invalid(
                        format!("chips[{i}].{field}"),
                        "must be positive and finite",
                    ));
                }
            }
        }
        Ok(())
    }

    fn validate_segment(&self, s: usize, segment: &SegmentMeta) -> Result<(), SessionError> {
        if segment.point as usize >= self.probe_points.len() {
            return Err(invalid(
                format!("segments[{s}].point"),
                "no such probe point",
            ));
        }
        if segment.axis == Direction::Vector([0, 0, 0]) {
            return Err(invalid(
                format!("segments[{s}].axis"),
                "a direction vector cannot be all zero",
            ));
        }
        if self.segments[..s]
            .iter()
            .any(|o| o.axis == segment.axis && o.point == segment.point)
        {
            return Err(invalid(
                format!("segments[{s}]"),
                "another segment has the same axis and point",
            ));
        }
        if let Some(w) = segment.window
            && !(w.start.is_finite() && w.end.is_finite() && w.start < w.end)
        {
            return Err(invalid(
                format!("segments[{s}].window"),
                "must be finite with start before end",
            ));
        }
        for (f, file) in segment.files.iter().enumerate() {
            self.validate_segment_file(s, f, segment, file)?;
        }
        Ok(())
    }

    fn validate_segment_file(
        &self,
        s: usize,
        f: usize,
        segment: &SegmentMeta,
        file: &SegmentFile,
    ) -> Result<(), SessionError> {
        let at = format!("segments[{s}].files[{f}]");
        if file.chip as usize >= self.chips.len() {
            return Err(invalid(format!("{at}.chip"), "no such chip"));
        }
        if segment.files[..f].iter().any(|o| o.chip == file.chip) {
            return Err(invalid(
                format!("{at}.chip"),
                "the chip already has a file in this segment",
            ));
        }
        if file.sample_file != sample_file_name(file.chip as usize, s) {
            return Err(invalid(
                format!("{at}.sample_file"),
                format!("must be {}", sample_file_name(file.chip as usize, s)),
            ));
        }
        if file.sample_count as usize > MAX_SAMPLES {
            return Err(invalid(
                format!("{at}.sample_count"),
                "exceeds the sample limit",
            ));
        }
        Ok(())
    }

    fn validate_vibrations(&self) -> Result<(), SessionError> {
        if let Some(run) = &self.vibrations_run {
            validate_run_numbers(run)?;
            self.validate_angular_plan(run)?;
        }
        for (s, segment) in self.segments.iter().enumerate() {
            let at = format!("segments[{s}].steps");
            if !segment.steps.is_empty() && self.vibrations_run.is_none() {
                return Err(invalid(at, "steps need vibrations_run"));
            }
            validate_steps(&at, segment)?;
        }
        Ok(())
    }

    /// The segment rules of a vibrations run: two at most without a step; with one, a prefix of
    /// the planned angles, each labelled canonically, all at one point.
    fn validate_angular_plan(&self, run: &VibrationsRun) -> Result<(), SessionError> {
        let Some(step) = run.angular_step else {
            if self.segments.len() > 2 {
                return Err(invalid(
                    "vibrations_run",
                    "a vibrations session has at most two segments",
                ));
            }
            return Ok(());
        };
        if !ANGULAR_STEPS.contains(&step) {
            return Err(invalid(
                "vibrations_run.angular_step",
                "must be 45, 22.5 or 15",
            ));
        }
        let Some(planned) = run.planned_angles() else {
            return Err(invalid(
                "vibrations_run.angular_step",
                "needs kinematics with a known motor pair",
            ));
        };
        if self.segments.len() > planned.len() {
            return Err(invalid("segments", "more segments than the planned angles"));
        }
        validate_planned_segments(&self.segments, &planned)
    }

    fn validate_mountings(&self) -> Result<(), SessionError> {
        for (i, chip) in self.chips.iter().enumerate() {
            if chip
                .mounting
                .as_deref()
                .is_some_and(|m| m != "toolhead" && m != "bed")
            {
                return Err(invalid(
                    format!("chips[{i}].mounting"),
                    "must be toolhead or bed",
                ));
            }
        }
        Ok(())
    }

    /// The rules of an axes-map session.
    fn validate_axes_map(&self) -> Result<(), SessionError> {
        let Some(run) = &self.axes_map_run else {
            return Ok(());
        };
        if run.max_velocity.is_some_and(|v| !v.is_finite() || v <= 0.0) {
            return Err(invalid(
                "axes_map_run.max_velocity",
                "must be finite and positive",
            ));
        }
        if self.segments.is_empty()
            || self.segments.len() > AXES_MAP_DIRECTIONS.len()
            || !self
                .segments
                .iter()
                .zip(AXES_MAP_DIRECTIONS)
                .all(|(s, d)| s.axis == d)
        {
            return Err(invalid(
                "axes_map_run",
                "an axes-map session needs one to three ordered +X, +Y, +Z segments",
            ));
        }
        self.validate_mountings()?;
        self.validate_axes_map_layout()
    }

    fn validate_axes_map_layout(&self) -> Result<(), SessionError> {
        if self.mode.is_some() {
            return Err(invalid("mode", "an axes-map session has no test mode"));
        }
        if self.settings.is_some() {
            return Err(invalid(
                "settings",
                "an axes-map session has no sweep settings",
            ));
        }
        if let Some(s) = self
            .segments
            .iter()
            .enumerate()
            .position(|(i, seg)| seg.point as usize != i)
        {
            return Err(invalid(
                format!("segments[{s}].point"),
                "must equal the segment's position",
            ));
        }
        if self.outcome == Outcome::Complete && self.probe_points.len() != AXES_MAP_DIRECTIONS.len()
        {
            return Err(invalid(
                "probe_points",
                "a complete axes-map session has three, the start of each move",
            ));
        }
        Ok(())
    }
}
