use serde::Deserialize;
use wobblescope_core::direction::Direction;
use wobblescope_core::vibrations::{ANCHOR_MARGIN_SECONDS, full_window_seconds, stretch_window};
use wobblescope_session::codec::MAX_SAMPLES;
use wobblescope_session::meta::{ANGULAR_STEPS, Mode, VibrationsRun, expected_speeds};
use wobblescope_session::moves::{STEP_PAUSE_SECONDS, length_multiplier, repeats};

use super::request::{
    Effective, Overrides, RequestError, Segment, TestKind, TestPlan, check_chips, refuse,
};
use crate::moonraker::settings::{AxisLimits, PrinterSettings};

/// Side of the square the toolhead moves over when the request gives none, in mm.
pub const DEFAULT_SIZE: f64 = 100.0;
/// Z height of the moves when the request gives none, in mm.
pub const DEFAULT_Z_HEIGHT: f64 = 20.0;
/// Highest speed when the request gives none, in mm/s.
pub const DEFAULT_MAX_SPEED: f64 = 200.0;
/// Speed increase between steps when the request gives none, in mm/s.
pub const DEFAULT_SPEED_INCREMENT: f64 = 2.0;
/// Acceleration of the moves when the request gives none, in mm/s².
pub const DEFAULT_ACCEL: f64 = 3000.0;
/// Speed of the positioning moves when the request gives none, in mm/s.
pub const DEFAULT_TRAVEL_SPEED: f64 = 120.0;
/// Start speed when the request gives none, and the lowest start speed allowed, in mm/s.
pub const MIN_SPEED: f64 = 2.0;

const MIN_SIZE: f64 = 50.0;
const MIN_MAX_SPEED: f64 = 10.0;
const MIN_SPEED_INCREMENT: f64 = 1.0;
const MIN_ACCEL: f64 = 100.0;
const MIN_TRAVEL_SPEED: f64 = 20.0;

/// Klipper's highest sample rate, taken for a chip whose rate is unknown, in Hz.
const UNKNOWN_RATE_HZ: f64 = 3200.0;
const SAMPLE_MARGIN: f64 = 1.1;

/// The request of a vibrations profile. Unset settings take Shake&Tune's defaults.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct VibrationsRequest {
    /// The chips that record. Every chip records every step.
    pub chips: Vec<String>,
    /// Side of the square the toolhead moves over, in mm.
    #[serde(default)]
    pub size: Option<f64>,
    /// Z height of the moves, in mm.
    #[serde(default)]
    pub z_height: Option<f64>,
    /// First speed, in mm/s. At least 2 and below `max_speed`; 2 when unset.
    #[serde(default)]
    pub min_speed: Option<f64>,
    /// Highest speed, in mm/s.
    #[serde(default)]
    pub max_speed: Option<f64>,
    /// Speed increase between steps, in mm/s.
    #[serde(default)]
    pub speed_increment: Option<f64>,
    /// Acceleration of the moves, in mm/s².
    #[serde(default)]
    pub accel: Option<f64>,
    /// Speed of the positioning moves, in mm/s.
    #[serde(default)]
    pub travel_speed: Option<f64>,
    /// Degrees between the measured directions: 45, 22.5 or 15. The motor pair alone when unset.
    #[serde(default)]
    pub angular_step: Option<f64>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct VibrationsPlan {
    pub run: VibrationsRun,
    /// The angles in degrees, in running order: the motor pair first.
    pub angles: Vec<f64>,
    /// The speeds of every angle in mm/s, lowest first.
    pub speeds: Vec<f64>,
    /// The middle of the XY travel, `[x, y]` in mm.
    pub mid: [f64; 2],
    /// The planned stroke in mm for each speed, one per entry of `speeds`.
    pub strokes: Vec<f64>,
    /// Speeds that fit half the usual window, in mm/s.
    pub half_window_speeds: Vec<f64>,
    /// Speeds that cannot fit even half the window, in mm/s.
    pub skipped_speeds: Vec<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct StepGeometry {
    /// The start point `[x, y]` in mm.
    pub start: [f64; 2],
    /// The far end `[x, y]` in mm.
    pub end: [f64; 2],
    pub repeats: u32,
}

fn setting(field: &str, value: Option<f64>, default: f64, min: f64) -> Result<f64, RequestError> {
    let value = value.unwrap_or(default);
    if !value.is_finite() {
        return refuse(field, "must be a number");
    }
    if value < min {
        return refuse(field, format!("must be at least {min}"));
    }
    Ok(value)
}

/// Checks `request` against what the printer reports and builds the plan. `chip_rates` holds the
/// nominal sample rate of each chip in the request, `None` when unknown.
///
/// A vibrations profile has a few segments of many steps each, so `max_segment_seconds` does not
/// apply to it and is not read.
///
/// # Errors
/// A [`RequestError`] naming the first field that is wrong.
pub fn plan_vibrations(
    request: &VibrationsRequest,
    printer: &PrinterSettings,
    _max_segment_seconds: u32,
    chip_rates: &[Option<f64>],
) -> Result<TestPlan, RequestError> {
    let run = vibrations_run(request, printer)?;
    let angles = planned_angles(&run)?;
    let (limits, mid) = movement_area(printer, &run)?;
    let speeds = expected_speeds(&run);

    let window_s = longest_window(chip_rates);
    let limit = stroke_limit(&angles, limits, mid);

    let (strokes, half_window_speeds, skipped_speeds) =
        speed_windows(&run, &speeds, chip_rates, window_s, limit);

    let plan = VibrationsPlan {
        run,
        angles,
        speeds,
        mid,
        strokes,
        half_window_speeds,
        skipped_speeds,
    };
    let segment_seconds = estimated_angle_seconds(&plan);
    check_sample_limit(segment_seconds, chip_rates)?;
    Ok(build_vibrations_plan(request, plan, segment_seconds))
}

fn planned_angles(run: &VibrationsRun) -> Result<Vec<f64>, RequestError> {
    run.planned_angles().map_or_else(
        || {
            refuse(
                "kinematics",
                format!(
                    "{} is not supported; a vibrations profile needs Cartesian, CoreXY or \
                     CoreXZ kinematics",
                    run.kinematics
                ),
            )
        },
        Ok,
    )
}

/// The longest full analysis window over the chips, at least the one of an unknown rate.
fn longest_window(chip_rates: &[Option<f64>]) -> f64 {
    chip_rates
        .iter()
        .filter_map(|&rate| full_window_seconds(rate.unwrap_or(UNKNOWN_RATE_HZ)))
        .fold(0.0, f64::max)
        .max(full_window_seconds(UNKNOWN_RATE_HZ).unwrap_or(0.0))
}

fn check_sample_limit(
    segment_seconds: f64,
    chip_rates: &[Option<f64>],
) -> Result<(), RequestError> {
    let rate = chip_rates
        .iter()
        .map(|rate| rate.unwrap_or(UNKNOWN_RATE_HZ))
        .fold(0.0, f64::max);
    if segment_seconds * rate * SAMPLE_MARGIN > MAX_SAMPLES as f64 {
        return refuse(
            "max_speed",
            format!(
                "one angle would take about {} s and record more than the {MAX_SAMPLES} samples a \
                 sample file holds at {rate} Hz; lower max_speed or raise speed_increment",
                segment_seconds.ceil()
            ),
        );
    }
    Ok(())
}

fn build_vibrations_plan(
    request: &VibrationsRequest,
    plan: VibrationsPlan,
    segment_seconds: f64,
) -> TestPlan {
    let segments = plan
        .angles
        .iter()
        .map(|&angle| {
            let start = step_geometry(&plan, angle, plan.speeds[0]).start;
            Segment {
                axis: Direction::from_degrees(angle),
                point: 0,
                position: [start[0], start[1], plan.run.z_height],
                target: None,
            }
        })
        .collect();
    TestPlan {
        kind: TestKind::Vibrations,
        chips: request.chips.clone(),
        mode: Mode::Pulse,
        points: vec![[plan.mid[0], plan.mid[1], plan.run.z_height]],
        effective: Effective {
            freq_start: 0.0,
            freq_end: 0.0,
            hz_per_sec: 0.0,
            accel_per_hz: 0.0,
            sweeping_accel: None,
            sweeping_period: None,
            move_speed: plan.run.travel_speed,
        },
        overrides: Overrides::default(),
        segments,
        segment_seconds,
        pulse_zeroes_period: false,
        axes_map: None,
        vibrations: Some(plan),
    }
}

fn vibrations_run(
    request: &VibrationsRequest,
    printer: &PrinterSettings,
) -> Result<VibrationsRun, RequestError> {
    check_vibrations_prerequisites(request, printer)?;
    let size = setting("size", request.size, DEFAULT_SIZE, MIN_SIZE)?;
    let z_height = request.z_height.unwrap_or(DEFAULT_Z_HEIGHT);
    if !z_height.is_finite() {
        return refuse("z_height", "must be a number");
    }
    let (min_speed, max_speed) = vibration_speed_range(request)?;
    let (speed_increment, accel, travel_speed) = vibration_motion_settings(request)?;
    check_size_for_speed(size, max_speed)?;
    // The analysis needs at least two speeds. The start is below the end, and the end
    // speed is always listed, so every accepted range has two.
    let Some(kinematics) = printer.machine.kinematics.clone() else {
        return refuse(
            "kinematics",
            "the printer's kinematics cannot be read from the printer",
        );
    };
    let run = VibrationsRun {
        size,
        z_height,
        max_speed,
        speed_increment,
        accel,
        travel_speed,
        min_speed,
        kinematics,
        max_velocity: printer.machine.max_velocity,
        angular_step: request.angular_step,
    };
    Ok(run)
}

fn check_size_for_speed(size: f64, max_speed: f64) -> Result<(), RequestError> {
    // Shake&Tune checks size / (max_speed / 60) < 0.25, which is 60 times too lax. This
    // checks size / max_speed >= 0.25 and refuses otherwise.
    if size / max_speed < 0.25 {
        return refuse(
            "max_speed",
            "the size of the movement is too small for this speed; increase size or decrease \
             max_speed",
        );
    }
    Ok(())
}

fn vibration_motion_settings(request: &VibrationsRequest) -> Result<(f64, f64, f64), RequestError> {
    let speed_increment = setting(
        "speed_increment",
        request.speed_increment,
        DEFAULT_SPEED_INCREMENT,
        MIN_SPEED_INCREMENT,
    )?;
    let accel = setting("accel", request.accel, DEFAULT_ACCEL, MIN_ACCEL)?;
    let travel_speed = setting(
        "travel_speed",
        request.travel_speed,
        DEFAULT_TRAVEL_SPEED,
        MIN_TRAVEL_SPEED,
    )?;
    Ok((speed_increment, accel, travel_speed))
}

fn check_vibrations_prerequisites(
    request: &VibrationsRequest,
    printer: &PrinterSettings,
) -> Result<(), RequestError> {
    check_chips(&request.chips)?;
    if let Some(step) = request.angular_step
        && !ANGULAR_STEPS.contains(&step)
    {
        return refuse("angular_step", "must be 45, 22.5 or 15");
    }
    // Shake&Tune refuses to run without an input shaper object, and the profile is meant to be
    // measured with the printer's shaper on.
    if !printer.input_shaper_configured {
        return refuse(
            "input_shaper",
            "the input shaper is not configured; run the shaper calibration first",
        );
    }
    Ok(())
}

fn vibration_speed_range(request: &VibrationsRequest) -> Result<(f64, f64), RequestError> {
    // Shake&Tune always starts at 2 mm/s. A request can set the start speed, which is
    // refused below 2 mm/s and at or above the end speed.
    let min_speed = setting("min_speed", request.min_speed, MIN_SPEED, MIN_SPEED)?;
    let max_speed = setting(
        "max_speed",
        request.max_speed,
        DEFAULT_MAX_SPEED,
        MIN_MAX_SPEED,
    )?;
    if min_speed >= max_speed {
        return refuse(
            "min_speed",
            format!("must be below the end speed of {max_speed} mm/s"),
        );
    }
    Ok((min_speed, max_speed))
}

fn movement_area(
    printer: &PrinterSettings,
    run: &VibrationsRun,
) -> Result<(AxisLimits, [f64; 2]), RequestError> {
    let Some(limits) = printer.axis_limits else {
        return refuse(
            "axis_limits",
            "the toolhead's travel limits cannot be read from the printer",
        );
    };
    let mid = [
        f64::midpoint(limits.x.min, limits.x.max),
        f64::midpoint(limits.y.min, limits.y.max),
    ];
    check_corners(&limits, mid, run)?;
    Ok((limits, mid))
}

fn check_corners(
    limits: &AxisLimits,
    mid: [f64; 2],
    run: &VibrationsRun,
) -> Result<(), RequestError> {
    let half = run.size / 2.0;
    // The four corners of the largest step, at full size whatever the direction.
    let corners = [
        [mid[0] - half, mid[1] - half],
        [mid[0] + half, mid[1] - half],
        [mid[0] + half, mid[1] + half],
        [mid[0] - half, mid[1] + half],
    ];
    for corner in &corners {
        for (value, name, field, range) in [
            (corner[0], "X", "size", limits.x),
            (corner[1], "Y", "size", limits.y),
            (run.z_height, "Z", "z_height", limits.z),
        ] {
            if value < range.min || value > range.max {
                return refuse(
                    field,
                    format!(
                        "a move reaches {name} {value}, outside the toolhead's {name} travel of \
                         {} to {}",
                        range.min, range.max
                    ),
                );
            }
        }
    }
    Ok(())
}

fn stroke_limit(angles: &[f64], limits: AxisLimits, mid: [f64; 2]) -> f64 {
    let mut limit = f64::INFINITY;
    for &angle in angles {
        let radians = angle.to_radians();
        let (cos, sin) = (radians.cos(), radians.sin());
        let mut half_stroke = f64::INFINITY;
        if cos.abs() > 1e-9 {
            half_stroke = half_stroke.min((mid[0] - limits.x.min) / cos.abs());
            half_stroke = half_stroke.min((limits.x.max - mid[0]) / cos.abs());
        }
        if sin.abs() > 1e-9 {
            half_stroke = half_stroke.min((mid[1] - limits.y.min) / sin.abs());
            half_stroke = half_stroke.min((limits.y.max - mid[1]) / sin.abs());
        }
        limit = limit.min(2.0 * half_stroke);
    }

    limit
}

fn speed_windows(
    run: &VibrationsRun,
    speeds: &[f64],
    chip_rates: &[Option<f64>],
    window_s: f64,
    limit: f64,
) -> (Vec<f64>, Vec<f64>, Vec<f64>) {
    let mut strokes = Vec::new();
    let mut half_window_speeds = Vec::new();
    let mut skipped_speeds = Vec::new();

    for &speed in speeds {
        let stroke = planned_stroke(run, speed, window_s, limit);
        strokes.push(stroke);

        if speed >= 100.0 {
            match classify_speed(run, speed, stroke, chip_rates) {
                SpeedClass::Full => {}
                SpeedClass::Half => half_window_speeds.push(speed),
                SpeedClass::Skipped => skipped_speeds.push(speed),
            }
        }
    }

    (strokes, half_window_speeds, skipped_speeds)
}

enum SpeedClass {
    Full,
    Half,
    Skipped,
}

/// How much of a full analysis window a run at `speed` gives the chips.
fn classify_speed(
    run: &VibrationsRun,
    speed: f64,
    stroke: f64,
    chip_rates: &[Option<f64>],
) -> SpeedClass {
    let profile = run.move_profile_for(speed, Some(stroke));

    // The worst class over the chips decides: a speed one chip cannot analyse is
    // skipped, whatever the others get.
    let mut is_full = true;
    let mut is_skipped = false;
    for &rate in chip_rates {
        let rate = rate.unwrap_or(UNKNOWN_RATE_HZ);
        let samples = ((profile.cruise_s - ANCHOR_MARGIN_SECONDS) * rate) as usize;
        let result = stretch_window(rate, samples);
        if let Some(window) = full_window_seconds(rate) {
            is_skipped |= result.is_none();
            is_full &= result == Some((window * rate).round() as usize);
        }
    }

    if is_skipped {
        SpeedClass::Skipped
    } else if is_full {
        SpeedClass::Full
    } else {
        SpeedClass::Half
    }
}

fn planned_stroke(run: &VibrationsRun, speed: f64, window_s: f64, limit: f64) -> f64 {
    if speed < 100.0 {
        return run.size * length_multiplier(speed);
    }
    let v = speed.min(run.max_velocity.unwrap_or(f64::INFINITY));
    let full_window_stroke = (window_s * v + v * v / run.accel) * 1.1;
    run.size.max(full_window_stroke).min(limit)
}

#[must_use]
pub fn stroke_length(plan: &VibrationsPlan, speed: f64) -> f64 {
    plan.speeds
        .iter()
        .position(|&s| s == speed)
        .map(|idx| plan.strokes[idx])
        .unwrap_or_else(|| plan.run.size * length_multiplier(speed))
}

#[must_use]
pub fn step_geometry(plan: &VibrationsPlan, angle: f64, speed: f64) -> StepGeometry {
    let stroke = stroke_length(plan, speed);
    let radians = angle.to_radians();
    let d = [stroke / 2.0 * radians.cos(), stroke / 2.0 * radians.sin()];
    StepGeometry {
        start: [plan.mid[0] - d[0], plan.mid[1] - d[1]],
        end: [plan.mid[0] + d[0], plan.mid[1] + d[1]],
        repeats: repeats(speed),
    }
}

/// A feed rate in mm/min for a speed in mm/s, rounded to three decimals with no trailing zeros.
pub(super) fn feed(speed: f64) -> String {
    let text = format!("{:.3}", speed * 60.0);
    text.trim_end_matches('0').trim_end_matches('.').to_owned()
}

#[must_use]
pub fn step_script(plan: &VibrationsPlan, angle: f64, speed: f64) -> String {
    let geometry = step_geometry(plan, angle, speed);
    let [sx, sy] = geometry.start;
    let [ex, ey] = geometry.end;
    let run = &plan.run;
    let mut script = format!(
        "SAVE_GCODE_STATE NAME=wobblescope\nG90\nG1 X{sx:.3} Y{sy:.3} Z{} F{}\n",
        run.z_height,
        feed(run.travel_speed)
    );
    for _ in 0..geometry.repeats {
        script.push_str(&format!(
            "G1 X{ex:.3} Y{ey:.3} F{f}\nG1 X{sx:.3} Y{sy:.3} F{f}\n",
            f = feed(speed)
        ));
    }
    script.push_str(&format!(
        "G4 P{}\nM400\nRESTORE_GCODE_STATE NAME=wobblescope",
        (STEP_PAUSE_SECONDS * 1000.0).round()
    ));
    script
}

/// The time one step at `requested` mm/s is expected to take, with its positioning move and
/// pause, in seconds.
fn estimated_step_seconds(plan: &VibrationsPlan, requested: f64) -> f64 {
    let run = &plan.run;
    // Klipper caps every move at max_velocity, so a faster step takes longer.
    let cap = run.max_velocity.unwrap_or(f64::INFINITY);
    let speed = requested.min(cap);
    let travel_speed = run.travel_speed.min(cap);
    let length = stroke_length(plan, requested);
    let moves = f64::from(repeats(requested)) * 2.0;
    // Each move takes its length at speed plus the time to reach that speed. The positioning
    // move is taken at its full length.
    length / travel_speed + moves * (length / speed + speed / run.accel) + STEP_PAUSE_SECONDS
}

#[must_use]
pub fn estimated_angle_seconds(plan: &VibrationsPlan) -> f64 {
    plan.speeds
        .iter()
        .map(|&requested| estimated_step_seconds(plan, requested))
        .sum()
}

#[must_use]
pub fn slowest_step_seconds(plan: &VibrationsPlan) -> f64 {
    plan.speeds
        .iter()
        .map(|&requested| estimated_step_seconds(plan, requested))
        .fold(0.0, f64::max)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::moonraker::settings::{Limits, parse_settings};

    fn printer(kinematics: Option<&str>) -> PrinterSettings {
        let dir = format!("{}/tests/data/moonraker", env!("CARGO_MANIFEST_DIR"));
        let read = |name: &str| {
            serde_json::from_str(&std::fs::read_to_string(format!("{dir}/{name}")).unwrap())
                .unwrap()
        };
        let mut printer =
            parse_settings(&read("real_settings.json"), &read("real_printer_info.json")).unwrap();
        printer.machine.kinematics = kinematics.map(str::to_owned);
        printer.input_shaper_configured = true;
        let travel = Limits {
            min: 0.0,
            max: 250.0,
        };
        printer.axis_limits = Some(crate::moonraker::settings::AxisLimits {
            x: travel,
            y: travel,
            z: travel,
        });
        printer
    }

    fn request() -> VibrationsRequest {
        VibrationsRequest {
            chips: vec!["adxl345".to_owned()],
            size: None,
            z_height: None,
            min_speed: None,
            max_speed: None,
            speed_increment: None,
            accel: None,
            travel_speed: None,
            angular_step: None,
        }
    }

    fn planned(request: &VibrationsRequest) -> Result<TestPlan, RequestError> {
        plan_vibrations(request, &printer(Some("corexy")), 600, &[Some(3200.0)])
    }

    fn vibrations(request: &VibrationsRequest) -> VibrationsPlan {
        planned(request).unwrap().vibrations.unwrap()
    }

    fn refused(request: &VibrationsRequest) -> RequestError {
        planned(request).unwrap_err()
    }

    #[test]
    fn only_a_vibrations_plan_carries_vibrations() {
        use crate::capture::axes_map::{AxesMapRequest, ChipChoice, plan_axes_map};
        use crate::capture::request::{Overrides, TestRequest, plan};
        use wobblescope_core::axes_map::Mounting;
        use wobblescope_core::fit::Axis;

        let printer = printer(Some("corexy"));
        let vibrations_plan = planned(&request()).unwrap();
        let axes_map_plan = plan_axes_map(
            &AxesMapRequest {
                chips: vec![ChipChoice {
                    chip: "adxl345".to_owned(),
                    mounting: Mounting::Toolhead,
                }],
                z_height: None,
                speed: None,
                accel: None,
                travel_speed: None,
            },
            &printer,
            600,
        )
        .unwrap();
        let sweep_plan = plan(
            &TestRequest {
                chips: vec!["adxl345".to_owned()],
                kind: TestKind::Axes,
                axes: Some(vec![Axis::X]),
                mode: Mode::Sweep,
                overrides: Overrides::default(),
                points: None,
            },
            &printer,
            600,
        )
        .unwrap();
        for plan in [&vibrations_plan, &axes_map_plan, &sweep_plan] {
            assert_eq!(
                plan.vibrations.is_some(),
                plan.kind == TestKind::Vibrations,
                "{:?}",
                plan.kind
            );
        }
        assert_eq!(vibrations_plan.kind, TestKind::Vibrations);
        assert_eq!(axes_map_plan.kind, TestKind::AxesMap);
        assert_eq!(sweep_plan.kind, TestKind::Axes);
    }

    #[test]
    fn defaults_are_shaketunes() {
        let plan = vibrations(&request());
        let run = &plan.run;
        assert_eq!(
            (run.size, run.z_height, run.max_speed, run.speed_increment),
            (100.0, 20.0, 200.0, 2.0)
        );
        assert_eq!(
            (run.accel, run.travel_speed, run.min_speed),
            (3000.0, 120.0, 2.0)
        );
        assert_eq!(plan.speeds[0], 2.0);
    }

    #[test]
    fn start_speed_defaults_to_two() {
        let plan = vibrations(&request());
        assert_eq!((plan.run.min_speed, plan.speeds[0]), (2.0, 2.0));
    }

    #[test]
    fn a_custom_start_speed_starts_the_list_and_is_recorded() {
        let mut r = request();
        r.min_speed = Some(20.0);
        r.speed_increment = Some(5.0);
        let plan = vibrations(&r);
        assert_eq!(plan.run.min_speed, 20.0);
        assert_eq!(&plan.speeds[..3], &[20.0, 25.0, 30.0]);
    }

    #[test]
    fn a_start_speed_below_two_is_refused() {
        let mut r = request();
        r.min_speed = Some(1.5);
        assert_eq!(refused(&r).field, "min_speed");
    }

    #[test]
    fn a_start_speed_not_below_the_end_speed_is_refused() {
        let mut r = request();
        r.min_speed = Some(200.0);
        assert_eq!(refused(&r).field, "min_speed");
        r.min_speed = Some(250.0);
        assert_eq!(refused(&r).field, "min_speed");
        r.min_speed = Some(f64::NAN);
        assert_eq!(refused(&r).field, "min_speed");
    }

    #[test]
    fn the_last_speed_is_the_end_speed() {
        let mut r = request();
        r.speed_increment = Some(5.0);
        let speeds = vibrations(&r).speeds;
        assert_eq!(speeds.len(), 41);
        assert_eq!(&speeds[..3], &[2.0, 7.0, 12.0]);
        assert_eq!(&speeds[39..], &[197.0, 200.0]);
    }

    #[test]
    fn an_end_speed_on_a_step_is_listed_once() {
        let mut r = request();
        r.speed_increment = Some(2.0);
        let speeds = vibrations(&r).speeds;
        assert_eq!(speeds.len(), 100);
        assert_eq!(&speeds[97..], &[196.0, 198.0, 200.0]);
    }

    #[test]
    fn a_planned_run_ends_at_the_end_speed() {
        let mut r = request();
        r.speed_increment = Some(5.0);
        assert_eq!(vibrations(&r).speeds.last(), Some(&200.0));
    }

    #[test]
    fn size_over_max_speed_below_a_quarter_is_refused() {
        let mut r = request();
        r.size = Some(50.0);
        r.max_speed = Some(500.0);
        assert_eq!(refused(&r).field, "max_speed");
        r.max_speed = Some(200.0);
        assert!(planned(&r).is_ok());
    }

    #[test]
    fn a_step_wider_than_the_range_still_gives_two_speeds() {
        let mut r = request();
        r.max_speed = Some(10.0);
        r.speed_increment = Some(50.0);
        assert_eq!(vibrations(&r).speeds, vec![2.0, 10.0]);
    }

    #[test]
    fn a_printer_without_an_input_shaper_section_is_refused() {
        let mut printer = printer(Some("corexy"));
        printer.input_shaper_configured = false;
        let err = plan_vibrations(&request(), &printer, 600, &[Some(3200.0)]).unwrap_err();
        assert_eq!(err.field, "input_shaper");
        assert!(err.to_string().contains("shaper calibration"), "{err}");
    }

    #[test]
    fn corexy_uses_45_and_135_cartesian_uses_0_and_90() {
        assert_eq!(vibrations(&request()).angles, [45.0, 135.0]);
        let plan = plan_vibrations(&request(), &printer(Some("cartesian")), 600, &[None]).unwrap();
        assert_eq!(plan.vibrations.unwrap().angles, [0.0, 90.0]);
        assert_eq!(plan.segments[0].axis, Direction::X);
        assert_eq!(plan.segments[1].axis, Direction::Y);
    }

    #[test]
    fn unknown_or_missing_kinematics_is_refused() {
        for kinematics in [Some("delta"), None] {
            let err = plan_vibrations(&request(), &printer(kinematics), 600, &[None]).unwrap_err();
            assert_eq!(err.field, "kinematics");
        }
    }

    #[test]
    fn extent_outside_travel_is_refused() {
        let mut r = request();
        r.size = Some(260.0);
        let err = refused(&r);
        assert_eq!(err.field, "size");
        let mut r = request();
        r.z_height = Some(300.0);
        assert_eq!(refused(&r).field, "z_height");
        // A square that fits on X alone does not rescue one that overruns Y.
        let mut printer = printer(Some("corexy"));
        let limits = printer.axis_limits.as_mut().unwrap();
        limits.y = Limits {
            min: 100.0,
            max: 150.0,
        };
        let err = plan_vibrations(&request(), &printer, 600, &[None]).unwrap_err();
        assert_eq!(err.field, "size");
    }

    #[test]
    fn angle_that_cannot_fit_the_sample_limit_is_refused() {
        let mut r = request();
        r.speed_increment = Some(1.0);
        let err = plan_vibrations(
            &r,
            &printer(Some("corexy")),
            600,
            &[Some(3200.0), Some(100_000.0)],
        )
        .unwrap_err();
        assert_eq!(err.field, "max_speed");
        assert!(plan_vibrations(&r, &printer(Some("corexy")), 600, &[None]).is_ok());
    }

    #[test]
    fn run_metadata_carries_kinematics_and_limits() {
        let plan = vibrations(&request());
        assert_eq!(plan.run.kinematics, "corexy");
        assert_eq!(
            plan.run.max_velocity,
            printer(Some("corexy")).machine.max_velocity
        );
        assert_eq!(plan.mid, [125.0, 125.0]);
    }

    #[test]
    fn step_geometry_and_script_follow_shaketune() {
        let plan = vibrations(&request());
        let g = step_geometry(&plan, 0.0, 50.0);
        assert!((g.start[0] - (125.0 - 30.0)).abs() < 1e-9 && (g.end[0] - 155.0).abs() < 1e-9);
        assert_eq!(g.repeats, 1);
        let script = step_script(&plan, 0.0, 50.0);
        assert_eq!(
            script,
            "SAVE_GCODE_STATE NAME=wobblescope\nG90\nG1 X95.000 Y125.000 Z20 F7200\n\
             G1 X155.000 Y125.000 F3000\nG1 X95.000 Y125.000 F3000\nG4 P300\nM400\n\
             RESTORE_GCODE_STATE NAME=wobblescope"
        );
    }

    #[test]
    fn estimate_caps_speed_and_travel_at_max_velocity() {
        let mut plan = vibrations(&request());
        plan.speeds = vec![200.0];
        plan.strokes = vec![100.0];
        plan.run.size = 100.0;
        plan.run.accel = 1000.0;
        plan.run.travel_speed = 400.0;
        plan.run.max_velocity = None;
        // Travel 100/400, four moves at (100/200 + 200/1000), dwell 0.3.
        let free = estimated_angle_seconds(&plan);
        assert!((free - 3.35).abs() < 1e-9, "{free}");
        plan.run.max_velocity = Some(100.0);
        // Travel 100/100, four moves at (100/100 + 100/1000), dwell 0.3.
        let capped = estimated_angle_seconds(&plan);
        assert!((capped - 5.7).abs() < 1e-9, "{capped}");
        assert!(capped > free);
    }

    #[test]
    fn a_low_max_velocity_can_refuse_a_run_that_fits_without_it() {
        let uncapped = printer(Some("corexy"));
        let mut low = printer(Some("corexy"));
        low.machine.max_velocity = Some(20.0);
        let r = request();
        let mut plan = vibrations(&r);
        plan.run.max_velocity = None;
        let free = estimated_angle_seconds(&plan);
        plan.run.max_velocity = Some(20.0);
        let capped = estimated_angle_seconds(&plan);
        assert!(capped > free * 1.5);
        // A rate between the two limits: the free estimate passes and the capped one fails.
        let rate = MAX_SAMPLES as f64 / (SAMPLE_MARGIN * (free * capped).sqrt());
        let mut uncapped = uncapped;
        uncapped.machine.max_velocity = None;
        assert!(plan_vibrations(&r, &uncapped, 600, &[Some(rate)]).is_ok());
        let err = plan_vibrations(&r, &low, 600, &[Some(rate)]).unwrap_err();
        assert_eq!(err.field, "max_speed");
    }

    fn stepped(step: f64) -> VibrationsRequest {
        VibrationsRequest {
            angular_step: Some(step),
            ..request()
        }
    }

    #[test]
    fn angular_step_45_plans_four_angles_motor_first() {
        let plan = planned(&stepped(45.0)).unwrap();
        let vibrations = plan.vibrations.unwrap();
        assert_eq!(vibrations.angles, [45.0, 135.0, 0.0, 90.0]);
        assert_eq!(vibrations.run.angular_step, Some(45.0));
        let axes: Vec<Direction> = plan.segments.iter().map(|s| s.axis).collect();
        assert_eq!(
            axes,
            [
                Direction::BELT_B,
                Direction::BELT_A,
                Direction::X,
                Direction::Y
            ]
        );
    }

    #[test]
    fn corexy_45_plans_45_135_0_90() {
        assert_eq!(vibrations(&stepped(45.0)).angles, [45.0, 135.0, 0.0, 90.0]);
        let plan =
            plan_vibrations(&stepped(45.0), &printer(Some("cartesian")), 600, &[None]).unwrap();
        assert_eq!(plan.vibrations.unwrap().angles, [0.0, 90.0, 45.0, 135.0]);
    }

    #[test]
    fn step_22_5_and_15_plan_eight_and_twelve() {
        let eight = vibrations(&stepped(22.5));
        assert_eq!(eight.angles.len(), 8);
        assert_eq!(&eight.angles[..2], &[45.0, 135.0]);
        assert_eq!(vibrations(&stepped(15.0)).angles.len(), 12);
    }

    #[test]
    fn an_unaccepted_step_is_refused_naming_angular_step() {
        for step in [30.0, 0.0, -15.0, f64::NAN] {
            assert_eq!(refused(&stepped(step)).field, "angular_step", "{step}");
        }
    }

    #[test]
    fn no_step_plans_the_motor_pair_and_writes_the_version_it_writes_today() {
        use crate::capture::meta::initial;
        let plan = planned(&request()).unwrap();
        assert_eq!(plan.vibrations.as_ref().unwrap().angles, [45.0, 135.0]);
        assert_eq!(plan.segments.len(), 2);
        let meta = initial(&plan, "vibrations-20261101T121400Z", "now", &[], None);
        assert_eq!(meta.format_version, 1);
        assert!(meta.vibrations_run.is_none());
    }

    #[test]
    fn the_sample_limit_uses_the_fastest_chip_rate_for_every_angle() {
        let r = stepped(15.0);
        let printer = printer(Some("corexy"));
        let seconds = estimated_angle_seconds(&vibrations(&r));
        // The rate at which one angle just fits the sample file.
        let limit = MAX_SAMPLES as f64 / (SAMPLE_MARGIN * seconds);
        let (slow, fast) = (limit * 0.5, limit * 2.0);
        assert!(plan_vibrations(&r, &printer, 600, &[Some(slow)]).is_ok());
        let both = plan_vibrations(&r, &printer, 600, &[Some(slow), Some(fast)]);
        assert_eq!(both.unwrap_err().field, "max_speed");
    }

    #[test]
    fn estimated_step_seconds_matches_hand_computed_values() {
        let mut plan = vibrations(&request());
        plan.run.size = 100.0;
        plan.run.accel = 1000.0;
        plan.run.travel_speed = 400.0;
        plan.run.max_velocity = Some(300.0);
        plan.strokes = plan
            .speeds
            .iter()
            .map(|&s| plan.run.size * length_multiplier(s))
            .collect();
        // Speed 50: length 100 * 0.6 = 60, one repeat = two moves, no cap.
        let at_50 = 60.0 / 300.0_f64.min(400.0) + 2.0 * (60.0 / 50.0 + 50.0 / 1000.0) + 0.3;
        // Speed 150: length 100, two repeats = four moves.
        let at_150 = 100.0 / 300.0 + 4.0 * (100.0 / 150.0 + 150.0 / 1000.0) + 0.3;
        // Speed 250: length 100, three repeats = six moves, capped at 300 so unaffected.
        let at_250 = 100.0 / 300.0 + 6.0 * (100.0 / 250.0 + 250.0 / 1000.0) + 0.3;
        // Speed 400 is above the cap of 300: it runs at 300.
        let at_400 = 100.0 / 300.0 + 6.0 * (100.0 / 300.0 + 300.0 / 1000.0) + 0.3;
        for (speed, want) in [
            (50.0, at_50),
            (150.0, at_150),
            (250.0, at_250),
            (400.0, at_400),
        ] {
            let got = estimated_step_seconds(&plan, speed);
            assert!((got - want).abs() < 1e-9, "{speed}: {got} vs {want}");
        }
    }

    #[test]
    fn there_is_one_stroke_per_speed() {
        for max_speed in [60.0, 150.0, 200.0] {
            let mut r = request();
            r.max_speed = Some(max_speed);
            let plan = plan_vibrations(&r, &printer(Some("corexy")), 600, &[Some(3200.0)])
                .unwrap()
                .vibrations
                .unwrap();
            assert_eq!(plan.strokes.len(), plan.speeds.len());
        }
    }

    #[test]
    fn strokes_are_unchanged_below_100_mm_s() {
        let plan = vibrations(&request());
        for &speed in &plan.speeds {
            if speed < 100.0 {
                let idx = plan.speeds.iter().position(|&s| s == speed).unwrap();
                let expected = plan.run.size * length_multiplier(speed);
                assert!(
                    (plan.strokes[idx] - expected).abs() < 1e-9,
                    "speed {speed}: {} vs {expected}",
                    plan.strokes[idx]
                );
            }
        }
    }

    #[test]
    fn a_full_window_stroke_above_100_mm_s() {
        use wobblescope_core::vibrations::{ANCHOR_MARGIN_SECONDS, stretch_window};
        let mut r = request();
        r.size = Some(100.0);
        r.max_speed = Some(200.0);
        r.accel = Some(3000.0);
        let plan = plan_vibrations(&r, &printer(Some("corexy")), 600, &[Some(3200.0)])
            .unwrap()
            .vibrations
            .unwrap();
        let stroke = stroke_length(&plan, 200.0);
        let expected = (0.64 * 200.0 + 200.0 * 200.0 / 3000.0) * 1.1;
        assert!((stroke - expected).abs() < 1e-9, "{stroke} vs {expected}");
        let profile = plan.run.move_profile_for(200.0, Some(stroke));
        let samples = ((profile.cruise_s - ANCHOR_MARGIN_SECONDS) * 3200.0) as usize;
        assert_eq!(stretch_window(3200.0, samples), Some(2048));
    }

    #[test]
    fn an_unknown_rate_sizes_the_stroke_for_3200_hz() {
        let mut r = request();
        r.size = Some(100.0);
        r.max_speed = Some(200.0);
        r.accel = Some(3000.0);
        let with_rate = plan_vibrations(&r, &printer(Some("corexy")), 600, &[Some(3200.0)])
            .unwrap()
            .vibrations
            .unwrap();
        let without_rate = plan_vibrations(&r, &printer(Some("corexy")), 600, &[None])
            .unwrap()
            .vibrations
            .unwrap();
        assert_eq!(
            stroke_length(&with_rate, 200.0),
            stroke_length(&without_rate, 200.0)
        );
    }

    #[test]
    fn the_slowest_chip_sets_the_window() {
        let mut r = request();
        r.size = Some(100.0);
        r.max_speed = Some(200.0);
        r.accel = Some(3000.0);
        let both = plan_vibrations(
            &r,
            &printer(Some("corexy")),
            600,
            &[Some(1600.0), Some(3200.0)],
        )
        .unwrap()
        .vibrations
        .unwrap();
        let fast = plan_vibrations(&r, &printer(Some("corexy")), 600, &[Some(3200.0)])
            .unwrap()
            .vibrations
            .unwrap();
        assert_eq!(stroke_length(&both, 200.0), stroke_length(&fast, 200.0));
        // A chip with longer window (2050 Hz gives ~1.0s)
        let longer = plan_vibrations(&r, &printer(Some("corexy")), 600, &[Some(2050.0)])
            .unwrap()
            .vibrations
            .unwrap();
        assert!(stroke_length(&longer, 200.0) > stroke_length(&fast, 200.0));
    }

    #[test]
    fn a_capped_speed_follows_max_velocity() {
        let mut r = request();
        r.size = Some(100.0);
        r.max_speed = Some(200.0);
        r.accel = Some(3000.0);
        let mut p = printer(Some("corexy"));
        p.machine.max_velocity = Some(100.0);
        let plan = plan_vibrations(&r, &p, 600, &[Some(3200.0)])
            .unwrap()
            .vibrations
            .unwrap();
        // The stroke uses v=100 not v=200, but is at least size=100
        let stroke = stroke_length(&plan, 200.0);
        let from_formula = (0.64 * 100.0 + 100.0 * 100.0 / 3000.0) * 1.1;
        assert!(
            from_formula < 100.0,
            "formula gives {from_formula}, expected < 100"
        );
        assert!((stroke - 100.0).abs() < 1e-9, "{stroke} vs 100.0");
    }

    #[test]
    fn a_short_bed_keeps_the_longest_stroke_and_lists_the_speed() {
        let mut r = request();
        r.size = Some(100.0);
        r.max_speed = Some(200.0);
        r.accel = Some(3000.0);
        let mut p = printer(Some("corexy"));
        // 100mm bed so the travel limit constrains the stroke
        p.axis_limits = Some(crate::moonraker::settings::AxisLimits {
            x: Limits {
                min: 0.0,
                max: 100.0,
            },
            y: Limits {
                min: 0.0,
                max: 100.0,
            },
            z: Limits {
                min: 0.0,
                max: 250.0,
            },
        });
        let plan = plan_vibrations(&r, &p, 600, &[Some(3200.0)]);
        assert!(plan.is_ok());
        let plan = plan.unwrap().vibrations.unwrap();
        let mid = [50.0, 50.0];
        let angle_rad = 45.0_f64.to_radians();
        let cos = angle_rad.cos();
        let limit = 2.0 * (mid[0] / cos.abs());
        assert!(
            (limit - 141.42).abs() < 0.1,
            "limit should be ~141.42, got {limit}"
        );
        let stroke = stroke_length(&plan, 200.0);
        assert!((stroke - limit).abs() < 1e-9, "{stroke} vs {limit}");
        assert!(plan.half_window_speeds.contains(&200.0) || plan.skipped_speeds.contains(&200.0));
    }

    #[test]
    fn the_worst_class_over_the_chips_decides() {
        let mut r = request();
        r.size = Some(50.0);
        r.max_speed = Some(200.0);
        r.accel = Some(3000.0);
        let mut p = printer(Some("corexy"));
        // A 73 mm bed limits the diagonal stroke to about 103 mm: a cruise of 0.45 s, so a
        // 3200 Hz chip gets half a window and a 2050 Hz chip (a 2048-sample window) none.
        p.axis_limits = Some(crate::moonraker::settings::AxisLimits {
            x: Limits {
                min: 0.0,
                max: 73.0,
            },
            y: Limits {
                min: 0.0,
                max: 73.0,
            },
            z: Limits {
                min: 0.0,
                max: 250.0,
            },
        });
        let alone = plan_vibrations(&r, &p, 600, &[Some(3200.0)])
            .unwrap()
            .vibrations
            .unwrap();
        assert!(alone.half_window_speeds.contains(&200.0));
        assert!(!alone.skipped_speeds.contains(&200.0));
        let both = plan_vibrations(&r, &p, 600, &[Some(3200.0), Some(2050.0)])
            .unwrap()
            .vibrations
            .unwrap();
        assert!(both.skipped_speeds.contains(&200.0), "{both:?}");
        assert!(!both.half_window_speeds.contains(&200.0));
    }

    #[test]
    fn a_very_short_bed_lists_skipped_speeds() {
        let mut r = request();
        r.size = Some(50.0);
        r.max_speed = Some(200.0);
        r.accel = Some(3000.0);
        let mut p = printer(Some("corexy"));
        // 60mm bed to make the cruise phase too short for even half the window
        p.axis_limits = Some(crate::moonraker::settings::AxisLimits {
            x: Limits {
                min: 0.0,
                max: 60.0,
            },
            y: Limits {
                min: 0.0,
                max: 60.0,
            },
            z: Limits {
                min: 0.0,
                max: 250.0,
            },
        });
        let plan = plan_vibrations(&r, &p, 600, &[Some(3200.0)]);
        assert!(plan.is_ok(), "plan error: {:?}", plan.err());
        let plan = plan.unwrap().vibrations.unwrap();
        assert!(
            plan.skipped_speeds.contains(&200.0),
            "skipped_speeds: {:?}, half_window_speeds: {:?}",
            plan.skipped_speeds,
            plan.half_window_speeds
        );
    }

    #[test]
    fn the_estimate_uses_the_planned_stroke() {
        let mut r = request();
        r.size = Some(100.0);
        r.max_speed = Some(200.0);
        r.accel = Some(3000.0);
        let plan = plan_vibrations(&r, &printer(Some("corexy")), 600, &[Some(3200.0)])
            .unwrap()
            .vibrations
            .unwrap();
        let with_strokes = estimated_angle_seconds(&plan);
        let mut without_strokes = 0.0;
        for &speed in &plan.speeds {
            let old_length = plan.run.size * length_multiplier(speed);
            let cap = plan.run.max_velocity.unwrap_or(f64::INFINITY);
            let v = speed.min(cap);
            let travel = plan.run.travel_speed.min(cap);
            let moves = f64::from(repeats(speed)) * 2.0;
            without_strokes += old_length / travel
                + moves * (old_length / v + v / plan.run.accel)
                + STEP_PAUSE_SECONDS;
        }
        assert!(
            with_strokes > without_strokes,
            "{with_strokes} should be > {without_strokes}"
        );
    }

    #[test]
    fn a_longer_stroke_can_still_hit_the_sample_limit() {
        let mut r = request();
        r.size = Some(50.0); // Smaller size so strokes grow significantly
        r.max_speed = Some(600.0); // Higher max_speed for more total time
        r.accel = Some(3000.0);
        r.speed_increment = Some(1.0);
        let err = plan_vibrations(&r, &printer(Some("corexy")), 600, &[Some(3200.0)]).unwrap_err();
        assert_eq!(err.field, "max_speed");
    }

    fn journal_of(step: f64) -> (wobblescope_session::meta::SessionMeta, VibrationsPlan) {
        use crate::capture::meta::initial;
        let plan = planned(&stepped(step)).unwrap();
        let meta = initial(&plan, "vibrations-20261101T121400Z", "now", &[], None);
        (meta, plan.vibrations.unwrap())
    }

    #[test]
    fn the_journal_of_a_step_run_is_valid_and_version_3_from_creation_and_after_each_stored_segment()
     {
        use wobblescope_session::meta::SegmentMeta;
        let (mut meta, plan) = journal_of(22.5);
        assert_eq!(meta.format_version, 3);
        meta.validate().unwrap();
        for &angle in &plan.angles {
            meta.segments.push(SegmentMeta {
                axis: Direction::from_degrees(angle),
                point: 0,
                window: None,
                files: Vec::new(),
                steps: Vec::new(),
            });
            meta.format_version = meta.required_version();
            assert_eq!(meta.format_version, 3);
            meta.validate().unwrap();
        }
    }

    #[test]
    fn recovery_before_any_segment_keeps_the_plan_and_version_3() {
        let (meta, plan) = journal_of(15.0);
        let read =
            wobblescope_session::meta::SessionMeta::from_json(&meta.to_json().unwrap()).unwrap();
        assert_eq!(read.format_version, 3);
        assert!(read.segments.is_empty());
        let run = read.vibrations_run.unwrap();
        assert_eq!(run.angular_step, Some(15.0));
        assert_eq!(run.planned_angles().unwrap(), plan.angles);
    }

    #[test]
    fn step_script_feed_has_no_float_noise() {
        let plan = vibrations(&request());
        let script = step_script(&plan, 0.0, 2.2);
        assert!(script.contains("F132\n"), "{script}");
        assert!(!script.contains("00000"), "{script}");
        let script = step_script(&plan, 0.0, 33.3335);
        assert!(script.contains("F2000.01\n"), "{script}");
    }
}
