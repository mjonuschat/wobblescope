//! The moves of a vibrations step: stroke length, repeats and ramp times. The capture and the
//! analysis both read them from here.

use wobblescope_core::vibrations::MoveProfile;

use crate::meta::VibrationsRun;

/// The pause every step ends with, in seconds, before the recording stops.
pub const STEP_PAUSE_SECONDS: f64 = 0.3;

/// The factor on the segment length at `speed`. Shake&Tune shortens the segments below 100 mm/s
/// from the full size at 100 mm/s down to a fifth of it.
#[must_use]
pub fn length_multiplier(speed: f64) -> f64 {
    if speed < 100.0 {
        1.0 / 5.0 + 4.0 / 5.0 * speed / 100.0
    } else {
        1.0
    }
}

/// How many times the stroke is run back and forth at `speed`.
#[must_use]
pub fn repeats(speed: f64) -> u32 {
    if speed < 150.0 {
        1
    } else if speed < 250.0 {
        2
    } else {
        3
    }
}

impl VibrationsRun {
    /// The timing of the moves of the step requested at `speed` mm/s. Klipper caps every move at
    /// `max_velocity`, so the ramps and the constant-speed time follow the capped speed while the
    /// stroke length and the number of moves follow the requested one.
    #[must_use]
    pub fn move_profile(&self, speed: f64) -> MoveProfile {
        self.move_profile_for(speed, None)
    }

    /// As `move_profile` with the stroke length `stroke_mm.unwrap_or(size * length_multiplier(speed))`.
    #[must_use]
    pub fn move_profile_for(&self, speed: f64, stroke_mm: Option<f64>) -> MoveProfile {
        let actual = speed.min(self.max_velocity.unwrap_or(f64::INFINITY));
        let length = stroke_mm.unwrap_or(self.size * length_multiplier(speed));
        let ramp_distance = actual * actual / self.accel;
        let (ramp_s, cruise_s) = if ramp_distance < length {
            (actual / self.accel, (length - ramp_distance) / actual)
        } else {
            ((length / self.accel).sqrt(), 0.0)
        };
        MoveProfile {
            moves: 2 * repeats(speed),
            ramp_s,
            cruise_s,
            pause_s: STEP_PAUSE_SECONDS,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(size: f64, accel: f64, max_velocity: Option<f64>) -> VibrationsRun {
        VibrationsRun {
            size,
            z_height: 20.0,
            max_speed: 200.0,
            speed_increment: 2.0,
            accel,
            travel_speed: 120.0,
            min_speed: 20.0,
            kinematics: "corexy".to_owned(),
            max_velocity,
            angular_step: None,
        }
    }

    fn close(a: f64, b: f64) {
        assert!((a - b).abs() < 1e-12, "{a} != {b}");
    }

    #[test]
    fn segment_length_multiplier_below_100_is_one_fifth_plus_four_fifths() {
        assert!((length_multiplier(50.0) - 0.6).abs() < 1e-12);
        assert_eq!(length_multiplier(100.0), 1.0);
        assert_eq!(length_multiplier(180.0), 1.0);
    }

    #[test]
    fn repeats_are_one_two_three_by_150_and_250() {
        assert_eq!(repeats(149.0), 1);
        assert_eq!(repeats(150.0), 2);
        assert_eq!(repeats(249.0), 2);
        assert_eq!(repeats(250.0), 3);
    }

    #[test]
    fn a_move_at_100_ramps_then_cruises() {
        let p = run(100.0, 3000.0, Some(400.0)).move_profile(100.0);
        assert_eq!(p.moves, 2);
        close(p.ramp_s, 100.0 / 3000.0);
        close(p.cruise_s, (100.0 - 100.0 * 100.0 / 3000.0) / 100.0);
    }

    #[test]
    fn moves_are_two_per_repeat() {
        let r = run(100.0, 3000.0, Some(400.0));
        assert_eq!(r.move_profile(200.0).moves, 4);
        assert_eq!(r.move_profile(150.0).moves, 4);
        assert_eq!(r.move_profile(250.0).moves, 6);
    }

    #[test]
    fn a_slow_step_uses_the_shortened_stroke() {
        let p = run(100.0, 3000.0, Some(400.0)).move_profile(50.0);
        close(p.cruise_s, (60.0 - 50.0 * 50.0 / 3000.0) / 50.0);
    }

    #[test]
    fn a_short_stroke_never_cruises() {
        let p = run(50.0, 100.0, Some(400.0)).move_profile(200.0);
        assert_eq!(p.cruise_s, 0.0);
        close(p.ramp_s, (50.0_f64 / 100.0).sqrt());
    }

    #[test]
    fn the_capped_speed_sets_the_ramps_but_not_the_stroke() {
        let capped = run(100.0, 3000.0, Some(100.0)).move_profile(200.0);
        let at_cap = run(100.0, 3000.0, Some(100.0)).move_profile(100.0);
        assert_eq!(capped.ramp_s, at_cap.ramp_s);
        assert_eq!(capped.cruise_s, at_cap.cruise_s);
        assert_eq!(capped.moves, 4);
        let slow = run(100.0, 3000.0, Some(40.0)).move_profile(50.0);
        close(slow.cruise_s, (60.0 - 40.0 * 40.0 / 3000.0) / 40.0);
    }

    #[test]
    fn a_recorded_stroke_replaces_the_default_length() {
        let r = run(100.0, 3000.0, Some(400.0));
        let p = r.move_profile_for(200.0, Some(155.0));
        close(p.cruise_s, (155.0 - 200.0 * 200.0 / 3000.0) / 200.0);
        assert_eq!(p.moves, 4);
        assert_eq!(r.move_profile_for(200.0, None), r.move_profile(200.0));
    }
}
