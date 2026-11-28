//! The constant-speed part of a vibrations step.

use std::ops::Range;

use crate::error::CoreError;
use crate::psd::usual_window;
use crate::samples::RawSamples;

/// Room, in seconds, that the left-out decision keeps off each cruise for the anchor and the
/// model. The anchor's measured spread on real steps is about 10 ms; the model's error is not
/// measured.
pub const ANCHOR_MARGIN_SECONDS: f64 = 0.05;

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
    /// The pause between the end of the last stroke and the end of the recording in seconds.
    pub pause_s: f64,
}

/// The constant-speed stretch of each stroke of a step, as sample ranges in time order.
///
/// Every step of a capture ends with the same pause after its last stroke, and the recording ends
/// with the pause, so the end of the last stroke is `profile.pause_s` before the end of the
/// recording. The strokes are laid out backwards from there, so a positioning move before them,
/// or quiet motion at low speed, does not matter. On real steps the end of motion lies 0.29 s
/// (spread about 10 ms) before the recording ends. A profile without constant speed gives no
/// ranges, and a stroke that does not fit in the recording gives a shorter list.
///
/// # Errors
/// [`CoreError::TooFewSamples`] when the recording has fewer than two samples and
/// [`CoreError::InvalidTimestamps`] when it spans no time.
pub fn constant_speed_stretches(
    samples: &RawSamples,
    profile: &MoveProfile,
) -> Result<Vec<Range<usize>>, CoreError> {
    let count = samples.len();
    let span = match (samples.t.first(), samples.t.last()) {
        (Some(first), Some(last)) => last - first,
        _ => 0.0,
    };
    if count < 2 {
        return Err(CoreError::TooFewSamples {
            have: count,
            need: 2,
        });
    }
    if span.is_nan() || span <= 0.0 {
        return Err(CoreError::InvalidTimestamps);
    }
    if profile.cruise_s <= 0.0 {
        return Ok(Vec::new());
    }
    let rate = (count - 1) as f64 / span;
    let end = count as f64 - profile.pause_s * rate;
    let stroke = (2.0 * profile.ramp_s + profile.cruise_s) * rate;
    let to_index = |position: f64| position.round().clamp(0.0, count as f64) as usize;
    Ok((0..profile.moves)
        .map(|i| {
            let stroke_end = end - f64::from(profile.moves - 1 - i) * stroke;
            let cruise_end = stroke_end - profile.ramp_s * rate;
            to_index(cruise_end - profile.cruise_s * rate)..to_index(cruise_end)
        })
        .filter(|range| !range.is_empty())
        .collect())
}

/// The Welch window length for a recording whose shortest constant-speed stretch has
/// `shortest_stretch` samples: the usual window when the stretch holds one, otherwise the
/// largest power of two that fits if it is at least half the usual window, otherwise `None`.
pub fn stretch_window(fs: f64, shortest_stretch: usize) -> Option<usize> {
    let usual = usual_window(fs)?;
    if shortest_stretch >= usual {
        return Some(usual);
    }
    let fitting = shortest_stretch.checked_ilog2().map(|b| 1usize << b)?;
    (fitting >= usual / 2).then_some(fitting)
}

/// The usual Welch window length in seconds: `usual_window(rate_hz)` divided by `rate_hz`.
/// `None` when the rate is too low (same condition as `usual_window`).
pub fn full_window_seconds(rate_hz: f64) -> Option<f64> {
    let window = usual_window(rate_hz)?;
    Some(window as f64 / rate_hz)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::CoreError;
    use crate::samples::RawSamples;

    const RATE: f64 = 3200.0;

    /// Deterministic noise in [-1, 1].
    struct Noise(u64);

    impl Noise {
        fn next(&mut self) -> f64 {
            self.0 = self
                .0
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            ((self.0 >> 33) as f64 / (1u64 << 31) as f64) * 2.0 - 1.0
        }
    }

    /// One piece of a synthetic recording: seconds, sine frequency and sine amplitude on X.
    struct Piece {
        seconds: f64,
        hz: f64,
        amplitude: f64,
    }

    fn recording(pieces: &[Piece]) -> RawSamples {
        let mut noise = Noise(7);
        let mut s = RawSamples::default();
        let mut i = 0usize;
        for p in pieces {
            let count = (p.seconds * RATE).round() as usize;
            for k in 0..count {
                let t = i as f64 / RATE;
                let phase = 2.0 * std::f64::consts::PI * p.hz * (k as f64 / RATE);
                s.t.push(t);
                s.x.push(p.amplitude * phase.sin() + noise.next());
                s.y.push(noise.next());
                s.z.push(9810.0 + noise.next());
                i += 1;
            }
        }
        s
    }

    fn idle(seconds: f64) -> Piece {
        Piece {
            seconds,
            hz: 0.0,
            amplitude: 0.0,
        }
    }

    /// Idle, an optional positioning burst, `moves` strokes of ramp, cruise, ramp, then idle.
    /// Returns the recording and the true cruise intervals in seconds.
    fn step(burst_s: f64, profile: &MoveProfile) -> (RawSamples, Vec<(f64, f64)>) {
        let mut pieces = vec![idle(0.5)];
        let mut now = 0.5;
        if burst_s > 0.0 {
            pieces.push(Piece {
                seconds: burst_s,
                hz: 3.0,
                amplitude: 50.0,
            });
            now += burst_s;
        }
        let mut cruises = Vec::new();
        for _ in 0..profile.moves {
            pieces.push(Piece {
                seconds: profile.ramp_s,
                hz: 3.0,
                amplitude: 50.0,
            });
            now += profile.ramp_s;
            if profile.cruise_s > 0.0 {
                pieces.push(Piece {
                    seconds: profile.cruise_s,
                    hz: 60.0,
                    amplitude: 20.0,
                });
                cruises.push((now, now + profile.cruise_s));
                now += profile.cruise_s;
            }
            pieces.push(Piece {
                seconds: profile.ramp_s,
                hz: 3.0,
                amplitude: 50.0,
            });
            now += profile.ramp_s;
        }
        pieces.push(idle(0.3));
        (recording(&pieces), cruises)
    }

    const TWO_STROKES: MoveProfile = MoveProfile {
        moves: 2,
        ramp_s: 0.05,
        cruise_s: 0.9,
        pause_s: 0.3,
    };

    #[test]
    fn finds_each_cruise() {
        let (samples, cruises) = step(0.0, &TWO_STROKES);
        let ranges = constant_speed_stretches(&samples, &TWO_STROKES).unwrap();
        assert_eq!(ranges.len(), 2);
        for (range, (from, to)) in ranges.iter().zip(&cruises) {
            let start = range.start as f64 / RATE;
            let end = range.end as f64 / RATE;
            assert!(start >= from - 0.05 && end <= to + 0.05, "{start}..{end}");
            assert!(end - start >= 0.8, "{}", end - start);
        }
    }

    #[test]
    fn a_positioning_move_before_the_strokes_is_ignored() {
        let (plain, _) = step(0.0, &TWO_STROKES);
        let (with_burst, _) = step(0.5, &TWO_STROKES);
        let shift = (0.5 * RATE) as usize;
        let plain = constant_speed_stretches(&plain, &TWO_STROKES).unwrap();
        let moved = constant_speed_stretches(&with_burst, &TWO_STROKES).unwrap();
        let shifted: Vec<_> = plain
            .iter()
            .map(|r| r.start + shift..r.end + shift)
            .collect();
        assert_eq!(moved, shifted);
    }

    #[test]
    fn the_stretches_are_placed_from_the_end_of_the_recording() {
        let samples = recording(&[idle(6.0)]);
        let ranges = constant_speed_stretches(&samples, &TWO_STROKES).unwrap();
        assert_eq!(ranges.len(), 2);
        let end = samples.len() as f64;
        let expected = end - (0.05 + 0.3) * RATE;
        assert!((ranges[1].end as f64 - expected).abs() <= 1.0, "{ranges:?}");
        for range in &ranges {
            assert!((range.len() as f64 - 0.9 * RATE).abs() <= 1.0, "{range:?}");
        }
    }

    #[test]
    fn a_stroke_with_no_cruise_gives_no_range() {
        let profile = MoveProfile {
            cruise_s: 0.0,
            ..TWO_STROKES
        };
        let (samples, _) = step(0.0, &profile);
        assert!(
            constant_speed_stretches(&samples, &profile)
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn a_recording_shorter_than_the_pause_and_a_stroke_gives_fewer_ranges_not_a_panic() {
        let profile = MoveProfile {
            moves: 4,
            ramp_s: 0.05,
            cruise_s: 0.9,
            pause_s: 0.3,
        };
        let samples = recording(&[idle(2.0)]);
        let ranges = constant_speed_stretches(&samples, &profile).unwrap();
        assert!(ranges.len() < 4, "{ranges:?}");
        assert!(
            ranges
                .iter()
                .all(|r| r.end <= samples.len() && !r.is_empty())
        );
    }

    #[test]
    fn a_recording_of_one_sample_is_too_short() {
        let samples = recording(&[idle(1.0 / RATE)]);
        assert!(matches!(
            constant_speed_stretches(&samples, &TWO_STROKES),
            Err(CoreError::TooFewSamples { .. })
        ));
    }
}

#[cfg(test)]
mod stretch_window_tests {
    use super::stretch_window;

    #[test]
    fn the_window_shrinks_to_fit_the_shortest_stretch() {
        assert_eq!(stretch_window(3200.0, 2100), Some(2048));
        assert_eq!(stretch_window(3200.0, 1500), Some(1024));
        assert_eq!(stretch_window(3200.0, 1023), None);
        assert_eq!(stretch_window(400.0, 130), Some(128));
        assert_eq!(stretch_window(400.0, 127), None);
    }
}
