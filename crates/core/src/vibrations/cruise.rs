//! The constant-speed part of a vibrations step.

/// The timing of the moves of one vibrations step.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MoveProfile {
    /// Single strokes in the step, two per repeat.
    pub moves: u32,
    /// One acceleration or deceleration in seconds.
    pub ramp_s: f64,
    /// The constant-speed time of one stroke in seconds, 0 when the stroke is too short to reach
    /// the speed.
    pub cruise_s: f64,
}
