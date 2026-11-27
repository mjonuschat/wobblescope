//! The constant-speed part of a vibrations step.

use std::ops::Range;

use crate::error::CoreError;
use crate::psd::usual_window;
use crate::samples::RawSamples;

/// Length of one level bin in seconds.
pub const BIN_SECONDS: f64 = 0.05;
/// A bin counts as motion when its level exceeds this multiple of the idle level.
pub const IDLE_FACTOR: f64 = 2.5;
/// Bins at the end of the recording that estimate the idle level.
const IDLE_BINS: usize = 6;
/// Fewest bins a recording needs.
const MIN_BINS: usize = 4;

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

/// RMS of the mean-removed three-axis magnitude of each whole bin of `bin` samples.
fn bin_levels(samples: &RawSamples, bin: usize) -> Vec<f64> {
    (0..samples.len() / bin)
        .map(|b| {
            let range = b * bin..(b + 1) * bin;
            let mean = |axis: &[f64]| axis[range.clone()].iter().sum::<f64>() / bin as f64;
            let (mx, my, mz) = (mean(&samples.x), mean(&samples.y), mean(&samples.z));
            let power: f64 = range
                .map(|i| {
                    (samples.x[i] - mx).powi(2)
                        + (samples.y[i] - my).powi(2)
                        + (samples.z[i] - mz).powi(2)
                })
                .sum();
            (power / bin as f64).sqrt()
        })
        .collect()
}

/// The constant-speed stretch of each stroke of a step, as sample ranges in time order.
///
/// The end of motion is the end of the last bin above [`IDLE_FACTOR`] times the idle level, the
/// idle level being the mean of the middle two of the last six bins sorted (the pause after the
/// last stroke). The recording must therefore end with a pause of at least a few bins after the
/// last stroke; a window cut right after the motion takes motion bins for idle, so the threshold
/// rises and the result can be the "no motion" error. The strokes are laid out backwards from there, so a positioning move before
/// them does not matter. A profile without constant speed gives no ranges.
///
/// # Errors
/// [`CoreError::TooFewSamples`] when the recording is shorter than four bins,
/// [`CoreError::InvalidTimestamps`] when it spans no time, and [`CoreError::InvalidParameter`]
/// when no bin is above the motion threshold.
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
            need: MIN_BINS,
        });
    }
    if span.is_nan() || span <= 0.0 {
        return Err(CoreError::InvalidTimestamps);
    }
    let rate = (count - 1) as f64 / span;
    let bin = ((BIN_SECONDS * rate).round() as usize).max(1);
    if count < MIN_BINS * bin {
        return Err(CoreError::TooFewSamples {
            have: count,
            need: MIN_BINS * bin,
        });
    }
    let levels = bin_levels(samples, bin);

    let mut tail: Vec<f64> = levels[levels.len().saturating_sub(IDLE_BINS)..].to_vec();
    tail.sort_by(f64::total_cmp);
    let idle = (tail[tail.len() / 2 - 1] + tail[tail.len() / 2]) / 2.0;
    let last_moving = levels
        .iter()
        .rposition(|&level| level > IDLE_FACTOR * idle)
        .ok_or_else(|| CoreError::InvalidParameter("no motion found in the recording".into()))?;
    if profile.cruise_s <= 0.0 {
        return Ok(Vec::new());
    }

    let end = ((last_moving + 1) * bin) as f64;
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
    fn no_motion_is_an_error() {
        let samples = recording(&[idle(3.0)]);
        match constant_speed_stretches(&samples, &TWO_STROKES) {
            Err(CoreError::InvalidParameter(message)) => assert!(message.contains("no motion")),
            other => panic!("{other:?}"),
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

    /// A window that ends after about one idle bin has mostly motion bins in its last six, so the
    /// idle level is that of the motion and no bin clears the threshold: the result is the
    /// "no motion" error rather than misplaced stretches.
    #[test]
    fn a_truncated_tail_takes_motion_for_idle_and_finds_no_motion() {
        let (full, cruises) = step(0.0, &TWO_STROKES);
        let mut cut = full;
        let keep = ((cruises[1].1 + 0.05 + 0.05) * RATE) as usize;
        cut.t.truncate(keep);
        cut.x.truncate(keep);
        cut.y.truncate(keep);
        cut.z.truncate(keep);
        match constant_speed_stretches(&cut, &TWO_STROKES) {
            Err(CoreError::InvalidParameter(message)) => assert!(message.contains("no motion")),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn a_recording_shorter_than_four_bins_is_too_short() {
        let samples = recording(&[idle(0.1)]);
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
