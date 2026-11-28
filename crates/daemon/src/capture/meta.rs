//! Building the session metadata of a capture.

use wobblescope_core::eligibility::Health;
use wobblescope_session::meta::{
    ChipMeta, FORMAT_VERSION, FORMAT_VERSION_ANGLE, Outcome, PrinterInfo, ProbePoint, SessionMeta,
    Source, TimeDomain, undersampled_note,
};

use super::recorder::ChipSummary;
use super::request::TestPlan;
use crate::moonraker::chips::{Chip, ChipType};

/// What a chip contributes to the metadata before the test runs.
#[derive(Debug, Clone, PartialEq)]
pub struct ChipFacts {
    /// The chip's config section.
    pub section: String,
    /// The chip's type.
    pub chip_type: ChipType,
    /// The rate Klipper's config implies, in Hz.
    pub nominal_rate_hz: Option<f64>,
    /// The rate seen when the chip was proven, in Hz.
    pub observed_rate_hz: f64,
    /// The chip's `axes_map` as configured, when the config sets one.
    pub axes_map: Option<String>,
    /// The Klipper MCU the chip is wired to.
    pub mcu: Option<String>,
}

impl ChipFacts {
    /// The facts of `chip`, proven at `observed_rate_hz`.
    #[must_use]
    pub fn of(chip: &Chip, observed_rate_hz: f64) -> Self {
        Self {
            section: chip.section.clone(),
            chip_type: chip.chip_type,
            nominal_rate_hz: chip.nominal_rate_hz,
            observed_rate_hz,
            axes_map: chip.axes_map.clone(),
            mcu: chip.mcu.clone(),
        }
    }
}

fn type_name(t: ChipType) -> &'static str {
    match t {
        ChipType::Adxl345 => "adxl345",
        ChipType::Lis2dw => "lis2dw",
        ChipType::Beacon => "beacon",
    }
}

/// The metadata a capture starts with: no segment yet, chips with unknown health. It becomes the
/// first journal. An axes-map calibration records no test mode or sweep settings; its run
/// settings are added with its first segment, which is what makes it an axes-map session.
#[must_use]
pub fn initial(
    plan: &TestPlan,
    id: &str,
    created_at: &str,
    chips: &[ChipFacts],
    printer: Option<PrinterInfo>,
) -> SessionMeta {
    let axes_map = plan.axes_map.as_ref();
    // A calibration and a vibrations profile record no test mode or sweep settings.
    let swept = axes_map.is_none() && plan.vibrations.is_none();
    // A stepped run carries its plan from the start, so a crash before the first angle finished
    // still leaves a journal that says which angles were planned. Other runs add their settings
    // with the first segment.
    let stepped = plan
        .vibrations
        .as_ref()
        .filter(|v| v.run.angular_step.is_some());

    // Build notes for vibrations plans with half-window or skipped speeds.
    let mut notes = Vec::new();
    if let Some(vibrations) = &plan.vibrations {
        if !vibrations.half_window_speeds.is_empty() {
            let speeds_str = vibrations
                .half_window_speeds
                .iter()
                .map(|&s| {
                    if s.fract() == 0.0 {
                        format!("{}", s as i32)
                    } else {
                        format!("{}", s)
                    }
                })
                .collect::<Vec<_>>()
                .join(", ");
            notes.push(format!(
                "The stroke is too short for a full analysis window, so these speeds use half a window: {} mm/s",
                speeds_str
            ));
        }
        if !vibrations.skipped_speeds.is_empty() {
            let speeds_str = vibrations
                .skipped_speeds
                .iter()
                .map(|&s| {
                    if s.fract() == 0.0 {
                        format!("{}", s as i32)
                    } else {
                        format!("{}", s)
                    }
                })
                .collect::<Vec<_>>()
                .join(", ");
            notes.push(format!(
                "The stroke is too short to analyse these speeds: {} mm/s",
                speeds_str
            ));
        }
    }

    SessionMeta {
        format_version: if stepped.is_some() {
            FORMAT_VERSION_ANGLE
        } else {
            FORMAT_VERSION
        },
        id: id.to_owned(),
        created_at: created_at.to_owned(),
        source: Source::Capture,
        time_domain: TimeDomain::KlipperPrintTime,
        axes_map_run: None,
        vibrations_run: stepped.map(|v| v.run.clone()),
        mode: swept.then_some(plan.mode),
        settings: swept.then(|| plan.sweep_settings()),
        printer,
        outcome: Outcome::Complete,
        notes,
        probe_points: plan
            .points
            .iter()
            .map(|p| ProbePoint { position: Some(*p) })
            .collect(),
        chips: chips
            .iter()
            .map(|c| ChipMeta {
                name: c.section.clone(),
                chip_type: Some(type_name(c.chip_type).to_owned()),
                nominal_rate_hz: c.nominal_rate_hz,
                observed_rate_hz: Some(c.observed_rate_hz),
                axes_map: c.axes_map.clone(),
                mounting: axes_map.and_then(|a| {
                    a.mountings
                        .iter()
                        .find(|(name, _)| *name == c.section)
                        .map(|(_, mounting)| match mounting {
                            wobblescope_core::axes_map::Mounting::Toolhead => "toolhead".to_owned(),
                            wobblescope_core::axes_map::Mounting::Bed => "bed".to_owned(),
                        })
                }),
                health: Health::Ok,
                health_notes: Vec::new(),
            })
            .collect(),
        segments: Vec::new(),
    }
}

/// Writes each chip's health, notes and observed rate into `meta`. `summaries` follow the order
/// of `meta.chips`.
pub fn apply_summaries(meta: &mut SessionMeta, summaries: &[ChipSummary]) {
    for (chip, summary) in meta.chips.iter_mut().zip(summaries) {
        chip.health = summary.health;
        chip.health_notes.clone_from(&summary.notes);
        if let Some(rate) = summary
            .observed_rate_hz
            .filter(|r| r.is_finite() && *r > 0.0)
        {
            chip.observed_rate_hz = Some(rate);
        }
        if let Some(note) = undersampled_note(chip.nominal_rate_hz, chip.observed_rate_hz) {
            chip.health_notes.push(note);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::capture::vibrations::{VibrationsRequest, plan_vibrations};
    use crate::moonraker::chips::ChipType;
    use crate::moonraker::settings::{PrinterSettings, parse_settings};

    fn test_printer(bed_size: f64) -> PrinterSettings {
        let mut printer = parse_settings(
            &serde_json::json!({
                "status": {
                    "configfile": {
                        "settings": {
                            "printer": {"kinematics": "corexy"},
                            "stepper_x": {"position_min": "0", "position_max": bed_size.to_string()},
                            "stepper_y": {"position_min": "0", "position_max": bed_size.to_string()},
                            "input_shaper": {"shaper_type_x": "mzv"}
                        }
                    },
                    "toolhead": {
                        "axis_minimum": [0.0, 0.0, 0.0, 0.0],
                        "axis_maximum": [bed_size, bed_size, 250.0, 250.0]
                    }
                }
            }),
            &serde_json::json!({}),
        )
        .unwrap();
        printer.input_shaper_configured = true;
        printer
    }

    #[test]
    fn short_bed_notes_list_the_speeds() {
        // A 60mm bed makes high speeds (200 mm/s) too short to analyze.
        let printer = test_printer(60.0);
        let request = VibrationsRequest {
            chips: vec!["adxl345".to_owned()],
            size: Some(50.0),
            z_height: None,
            min_speed: None,
            max_speed: Some(200.0),
            speed_increment: Some(2.0),
            accel: Some(3000.0),
            travel_speed: Some(120.0),
            angular_step: None,
        };
        let plan = plan_vibrations(&request, &printer, 600, &[Some(3200.0)]).unwrap();
        let vibrations = plan.vibrations.as_ref().unwrap();

        // Verify that this plan actually has half-window and skipped speeds.
        assert!(
            !vibrations.half_window_speeds.is_empty() || !vibrations.skipped_speeds.is_empty(),
            "Test setup should produce half-window or skipped speeds, got half: {:?}, skipped: {:?}",
            vibrations.half_window_speeds,
            vibrations.skipped_speeds
        );

        let chips = vec![ChipFacts {
            section: "adxl345".to_owned(),
            chip_type: ChipType::Adxl345,
            nominal_rate_hz: Some(3200.0),
            observed_rate_hz: 3200.0,
            axes_map: None,
            mcu: None,
        }];

        let meta = initial(&plan, "test-id", "2024-01-01T00:00:00Z", &chips, None);

        let has_half = !vibrations.half_window_speeds.is_empty();
        let has_skipped = !vibrations.skipped_speeds.is_empty();
        let expected_notes = usize::from(has_half) + usize::from(has_skipped);

        assert_eq!(
            meta.notes.len(),
            expected_notes,
            "Expected {} note(s), got {}: {:?}",
            expected_notes,
            meta.notes.len(),
            meta.notes
        );

        if has_half {
            let half_note = meta.notes.iter().find(|n| n.contains("half"));
            assert!(
                half_note.is_some(),
                "Expected a note about half-window speeds"
            );
            for &speed in &vibrations.half_window_speeds {
                let speed_str = if speed.fract() == 0.0 {
                    format!("{}", speed as i32)
                } else {
                    format!("{}", speed)
                };
                assert!(
                    half_note.unwrap().contains(&speed_str),
                    "Note should list speed {}: {}",
                    speed,
                    half_note.unwrap()
                );
            }
        }

        if has_skipped {
            let skipped_note = meta
                .notes
                .iter()
                .find(|n| n.contains("analyse") || n.contains("skip"));
            assert!(
                skipped_note.is_some(),
                "Expected a note about skipped speeds"
            );
            for &speed in &vibrations.skipped_speeds {
                let speed_str = if speed.fract() == 0.0 {
                    format!("{}", speed as i32)
                } else {
                    format!("{}", speed)
                };
                assert!(
                    skipped_note.unwrap().contains(&speed_str),
                    "Note should list speed {}: {}",
                    speed,
                    skipped_note.unwrap()
                );
            }
        }
    }
}
