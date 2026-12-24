//! The timestamps of a recording as they are saved. Klipper rounds those of its own chips to
//! microseconds. Beacon sends digits below that, which come from spacing the samples evenly
//! between two clock readings, and which take more space than the rest of the recording.

/// Rounds every timestamp to whole microseconds without moving a sample across one of `edges`,
/// the ascending boundaries of the windows it is read with. A sample whose nearest microsecond
/// lies across an edge is rounded the other way. If that crosses an edge too, it stays exact.
pub(crate) fn round_times(t: &mut [f64], edges: &[f64]) {
    let edges_up_to = |t: f64| edges.partition_point(|edge| *edge <= t);
    for t in t {
        let nearest = (*t * 1e6).round();
        let other = if nearest / 1e6 > *t {
            nearest - 1.0
        } else {
            nearest + 1.0
        };
        let kept = [nearest, other]
            .map(|micros| micros / 1e6)
            .into_iter()
            .find(|rounded| edges_up_to(*rounded) == edges_up_to(*t));
        *t = kept.unwrap_or(*t);
    }
}

#[cfg(test)]
mod tests {
    use serde_json::Value;
    use wobblescope_core::RawSamples;
    use wobblescope_session::codec::{decode_samples, encode_samples};

    use super::round_times;

    /// The timestamps of real Beacon batches, which have digits below a microsecond.
    fn beacon_batches() -> Vec<Vec<f64>> {
        let recorded: Value = serde_json::from_str(include_str!(
            "../../tests/data/moonraker/real_beacon_frames.json"
        ))
        .unwrap();
        recorded["beacon_batches"]
            .as_array()
            .unwrap()
            .iter()
            .map(|frame| {
                let rows = frame["params"].as_array().unwrap();
                rows.iter().map(|row| row[0].as_f64().unwrap()).collect()
            })
            .collect()
    }

    fn rounded(t: &[f64], edges: &[f64]) -> Vec<f64> {
        let mut t = t.to_vec();
        round_times(&mut t, edges);
        t
    }

    fn is_whole(t: f64) -> bool {
        (t * 1e6).round() / 1e6 == t
    }

    fn bits(t: &[f64]) -> Vec<u64> {
        t.iter().map(|t| t.to_bits()).collect()
    }

    #[test]
    fn times_become_whole_microseconds() {
        let times = beacon_batches().concat();
        assert!(times.iter().any(|t| !is_whole(*t)));
        let out = rounded(&times, &[]);
        for (before, after) in times.iter().zip(&out) {
            assert!(is_whole(*after), "{after}");
            assert!((before - after).abs() <= 0.5e-6 + 1e-9, "{before} {after}");
        }
        assert!(out.windows(2).all(|w| w[1] > w[0]));
    }

    #[test]
    fn rounded_times_do_not_change() {
        let times = [41230.322878, 41230.323191];
        for edges in [&[][..], &times[..1], &times[1..]] {
            assert_eq!(bits(&rounded(&times, edges)), bits(&times));
        }
    }

    #[test]
    fn a_sample_stays_before_an_end_it_would_round_onto() {
        let end = 185.495187;
        let times = beacon_batches().remove(0);
        let inside = |t: &[f64]| t.iter().filter(|t| **t < end).count();
        assert_eq!(inside(&times), 160);
        assert_eq!(inside(&rounded(&times, &[])), 159);
        assert_eq!(inside(&rounded(&times, &[end])), 160);
    }

    #[test]
    fn a_sample_stays_after_a_start_it_would_round_below() {
        assert_eq!(rounded(&[1.000_000_4], &[1.000_000_3]), [1.000_001]);
    }

    #[test]
    fn a_sample_between_two_edges_in_one_microsecond_stays_exact() {
        let t = [1.000_000_4];
        let out = rounded(&t, &[1.000_000_3, 1.000_000_5]);
        assert_eq!(bits(&out), bits(&t));
        let samples = RawSamples {
            t: out,
            x: vec![0.0],
            y: vec![0.0],
            z: vec![0.0],
        };
        let saved = decode_samples(&encode_samples(&samples).unwrap()).unwrap();
        assert_eq!(bits(&saved.t), bits(&t));
    }
}
