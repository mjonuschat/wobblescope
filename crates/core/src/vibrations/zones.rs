//! Quiet zones of a curve: `identify_low_energy_zones` of Shake&Tune's `common_func.py` and
//! `_filter_and_split_ranges` of its `VibrationsComputation`.

/// Fewest samples a zone of the app may span.
const MIN_ZONE_WIDTH: usize = 2;

/// A stretch of a curve below the quiet threshold.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, serde::Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct Zone {
    pub start: usize,
    /// Index one past the last sample of the zone, so a zone that runs to the end of the data
    /// ends at the length of the data. In a zone that wraps across the end of a circular curve it
    /// is in the first part of the curve, before `start`.
    pub end: usize,
    /// Mean of the samples from `start` up to but not including `end`, as a percentage of the
    /// curve's maximum.
    pub energy: f64,
}

fn quiet_limit(power: &[f64], threshold: f64) -> f64 {
    let n = power.len() as f64;
    let max = power.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let min = power.iter().copied().fold(f64::INFINITY, f64::min);
    let mean = power.iter().sum::<f64>() / n;
    let std = (power.iter().map(|v| (v - mean) * (v - mean)).sum::<f64>() / n).sqrt();
    mean + (max - min) / 4.0 - threshold * std
}

/// The zones of `power` below `mean + (max - min) / 4 - threshold * std`, sorted from lowest to
/// highest `energy`. A zone spans at least two samples. An empty curve has no zones.
pub fn low_energy_zones(power: &[f64], threshold: f64) -> Vec<Zone> {
    zones_below(power, threshold, false)
}

/// [`low_energy_zones`] as Shake&Tune computes it: a zone that runs to the end of the data ends
/// at its last sample, its mean leaves that sample out, and a zone one sample wide counts. For
/// the tests that compare the numbers with its own; the app does not use it.
pub fn low_energy_zones_as_reference(power: &[f64], threshold: f64) -> Vec<Zone> {
    zones_below(power, threshold, true)
}

fn valleys_below(power: &[f64], limit: f64, reference: bool) -> Vec<(usize, usize)> {
    let mut valleys: Vec<(usize, usize)> = Vec::new();
    let mut start = None;
    for (i, value) in power.iter().enumerate() {
        match start {
            None if *value < limit => start = Some(i),
            Some(s) if *value >= limit => {
                valleys.push((s, i));
                start = None;
            }
            _ => {}
        }
    }
    if let Some(s) = start {
        valleys.push((
            s,
            if reference {
                power.len() - 1
            } else {
                power.len()
            },
        ));
    }
    valleys
}

fn zone_of(power: &[f64], max: f64, start: usize, end: usize) -> Option<Zone> {
    let slice = &power[start..end];
    let zone_mean = slice.iter().sum::<f64>() / slice.len() as f64;
    (!zone_mean.is_nan()).then_some(Zone {
        start,
        end,
        energy: zone_mean / max * 100.0,
    })
}

fn zones_below(power: &[f64], threshold: f64, reference: bool) -> Vec<Zone> {
    if power.is_empty() {
        return Vec::new();
    }
    let max = power.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let limit = quiet_limit(power, threshold);
    let mut zones: Vec<Zone> = valleys_below(power, limit, reference)
        .into_iter()
        .filter(|(start, end)| reference || end - start >= MIN_ZONE_WIDTH)
        .filter_map(|(start, end)| zone_of(power, max, start, end))
        .collect();
    zones.sort_by(|a, b| a.energy.total_cmp(&b.energy));
    zones
}

/// [`low_energy_zones`] on a circular curve, where the last sample sits next to the first.
///
/// A quiet stretch that runs across the seam is one zone: its `start` is in the last part of the
/// curve and its `end` in the first, so `end` is before `start`. Its energy is the mean of the
/// samples from `start` to the end of the curve and from the start of the curve up to `end`. A
/// curve quiet everywhere stays the one zone [`low_energy_zones`] gives.
pub fn low_energy_zones_circular(power: &[f64], threshold: f64) -> Vec<Zone> {
    let max = power.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let limit = quiet_limit(power, threshold);
    let valleys = valleys_below(power, limit, false);
    let wraps =
        valleys.len() >= 2 && valleys[0].0 == 0 && valleys[valleys.len() - 1].1 == power.len();
    let mut zones: Vec<Zone> = Vec::new();
    let inner = if wraps {
        let (last_start, _) = valleys[valleys.len() - 1];
        let first_end = valleys[0].1;
        let sum: f64 =
            power[last_start..].iter().sum::<f64>() + power[..first_end].iter().sum::<f64>();
        let mean = sum / (power.len() - last_start + first_end) as f64;
        if !mean.is_nan() {
            zones.push(Zone {
                start: last_start,
                end: first_end,
                energy: mean / max * 100.0,
            });
        }
        &valleys[1..valleys.len() - 1]
    } else {
        &valleys[..]
    };
    zones.extend(
        inner
            .iter()
            .filter(|(start, end)| end - start >= MIN_ZONE_WIDTH)
            .filter_map(|&(start, end)| zone_of(power, max, start, end)),
    );
    zones.sort_by(|a, b| a.energy.total_cmp(&b.energy));
    zones
}

/// Cuts `deletion_range` samples either side of every peak out of the zones it falls in, then
/// merges zones that overlap, keeping the lower energy. The result is in order of `start`, not of
/// energy. A piece narrower than two samples is left out.
///
/// `peak_speed_indices` pairs each peak speed with its index in `speeds`. A peak counts for a zone
/// when its speed lies between the speeds of the zone's first and last samples.
///
/// Shake&Tune fails with an `IndexError` when no zone is left. This returns an empty list.
pub fn filter_and_split_zones(
    speeds: &[f64],
    zones: &[Zone],
    peak_speed_indices: &[(f64, usize)],
    deletion_range: usize,
) -> Vec<Zone> {
    split_zones(speeds, zones, peak_speed_indices, deletion_range, false)
}

/// [`filter_and_split_zones`] with Shake&Tune's zone bounds: a zone that runs to the end of the
/// data ends at its last sample, and a piece one sample wide counts. For the tests that compare
/// the numbers with its own; the app does not use it.
pub fn filter_and_split_zones_as_reference(
    speeds: &[f64],
    zones: &[Zone],
    peak_speed_indices: &[(f64, usize)],
    deletion_range: usize,
) -> Vec<Zone> {
    split_zones(speeds, zones, peak_speed_indices, deletion_range, true)
}

fn split_zones(
    speeds: &[f64],
    zones: &[Zone],
    peak_speed_indices: &[(f64, usize)],
    deletion_range: usize,
    reference: bool,
) -> Vec<Zone> {
    let mut filtered: Vec<Zone> = Vec::new();
    for zone in zones {
        split_one_zone(
            speeds,
            zone,
            peak_speed_indices,
            deletion_range,
            reference,
            &mut filtered,
        );
    }

    merge_zones(filtered)
}

fn split_one_zone(
    speeds: &[f64],
    zone: &Zone,
    peak_speed_indices: &[(f64, usize)],
    deletion_range: usize,
    reference: bool,
    filtered: &mut Vec<Zone>,
) {
    if !reference && zone.end.saturating_sub(zone.start) < MIN_ZONE_WIDTH {
        return;
    }
    let last = if reference { zone.end } else { zone.end - 1 };
    let (start_speed, end_speed) = (speeds[zone.start], speeds[last]);
    let mut peaks: Vec<usize> = peak_speed_indices
        .iter()
        .filter(|(speed, _)| start_speed <= *speed && *speed <= end_speed)
        .map(|(_, index)| *index)
        .collect();
    if peaks.is_empty() {
        filtered.push(*zone);
        return;
    }
    peaks.sort_unstable();
    let mut current_start = zone.start;
    for peak in peaks {
        let before_peak_end = current_start.max(peak.saturating_sub(deletion_range));
        push_piece(
            filtered,
            current_start,
            before_peak_end,
            zone.energy,
            reference,
        );
        current_start = peak + deletion_range + 1;
    }
    push_piece(filtered, current_start, zone.end, zone.energy, reference);
}

/// Keeps the stretch `start..end` of a zone, unless it is empty or, off the reference, narrow.
fn push_piece(filtered: &mut Vec<Zone>, start: usize, end: usize, energy: f64, reference: bool) {
    if start < end && (reference || end - start >= MIN_ZONE_WIDTH) {
        filtered.push(Zone { start, end, energy });
    }
}

fn merge_zones(mut filtered: Vec<Zone>) -> Vec<Zone> {
    filtered.sort_by_key(|z| z.start);
    let mut merged: Vec<Zone> = Vec::new();
    for current in filtered {
        match merged.last_mut() {
            Some(last) if current.start <= last.end => {
                last.end = last.end.max(current.end);
                last.energy = last.energy.min(current.energy);
            }
            _ => merged.push(current),
        }
    }
    merged
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_zone_list_after_peak_removal_is_empty_not_a_panic() {
        // Shake&Tune raises IndexError here.
        let speeds: Vec<f64> = (0..10).map(f64::from).collect();
        let zone = Zone {
            start: 3,
            end: 5,
            energy: 1.0,
        };
        assert!(filter_and_split_zones(&speeds, &[zone], &[(4.0, 4)], 3).is_empty());
        assert!(filter_and_split_zones(&speeds, &[], &[], 3).is_empty());
    }

    #[test]
    fn flat_signal_has_one_zone_or_none_without_nan() {
        for value in [0.0, 0.1, 3.7] {
            let zones = low_energy_zones(&[value; 40], 1.1);
            assert!(zones.len() <= 1);
            assert!(zones.iter().all(|z| !z.energy.is_nan()));
        }
        assert!(low_energy_zones(&[], 0.7).is_empty());
    }

    #[test]
    fn zone_ending_at_the_data_end_is_inclusive_and_others_exclusive() {
        let power = [5.0, 1.0, 1.0, 5.0, 5.0, 5.0, 5.0, 1.0, 1.0];
        let zones = low_energy_zones_as_reference(&power, 0.1);
        let spans: Vec<(usize, usize)> = zones.iter().map(|z| (z.start, z.end)).collect();
        assert_eq!(spans, vec![(1, 3), (7, 8)]);
    }

    #[test]
    fn every_zone_end_is_one_past_its_last_sample() {
        let power = [5.0, 1.0, 1.0, 5.0, 5.0, 5.0, 5.0, 1.0, 1.0];
        let zones = low_energy_zones(&power, 0.1);
        let spans: Vec<(usize, usize)> = zones.iter().map(|z| (z.start, z.end)).collect();
        assert_eq!(spans, vec![(1, 3), (7, 9)]);
    }

    #[test]
    fn the_mean_of_a_zone_at_the_data_end_counts_its_last_sample() {
        let power = [5.0, 1.0, 3.0];
        let zones = low_energy_zones(&power, 0.1);
        assert_eq!(zones.len(), 1);
        assert_eq!((zones[0].start, zones[0].end), (1, 3));
        assert!((zones[0].energy - 40.0).abs() < 1e-9, "{}", zones[0].energy);
        let reference = low_energy_zones_as_reference(&power, 0.1);
        assert_eq!((reference[0].start, reference[0].end), (1, 2));
        assert!((reference[0].energy - 20.0).abs() < 1e-9);
    }

    #[test]
    fn a_zone_one_sample_wide_is_left_out() {
        let power = [5.0, 1.0, 5.0, 1.0, 1.0, 5.0];
        let zones = low_energy_zones(&power, 0.1);
        let spans: Vec<(usize, usize)> = zones.iter().map(|z| (z.start, z.end)).collect();
        assert_eq!(spans, vec![(3, 5)]);
        let reference = low_energy_zones_as_reference(&power, 0.1);
        let spans: Vec<(usize, usize)> = reference.iter().map(|z| (z.start, z.end)).collect();
        assert_eq!(spans, vec![(1, 2), (3, 5)]);
    }

    #[test]
    fn a_piece_one_sample_wide_after_a_peak_is_left_out() {
        let speeds: Vec<f64> = (0..12).map(f64::from).collect();
        let zone = Zone {
            start: 0,
            end: 10,
            energy: 1.0,
        };
        let got = filter_and_split_zones(&speeds, &[zone], &[(5.0, 5)], 3);
        assert_eq!(
            got,
            vec![Zone {
                start: 0,
                end: 2,
                energy: 1.0
            }]
        );
        let reference = filter_and_split_zones_as_reference(&speeds, &[zone], &[(5.0, 5)], 3);
        assert_eq!(reference.len(), 2);
        assert_eq!((reference[1].start, reference[1].end), (9, 10));
    }

    #[test]
    fn a_quiet_stretch_across_the_seam_is_one_wrapping_zone() {
        let power = [1.0, 1.0, 1.0, 5.0, 5.0, 5.0, 5.0, 1.0, 1.0];
        let zones = low_energy_zones_circular(&power, 0.1);
        assert_eq!(zones.len(), 1);
        assert_eq!((zones[0].start, zones[0].end), (7, 3));
        // The mean of the five quiet samples, as a percentage of the maximum.
        assert!((zones[0].energy - 20.0).abs() < 1e-9, "{}", zones[0].energy);
        assert_eq!(low_energy_zones(&power, 0.1).len(), 2);
    }

    #[test]
    fn circular_zones_without_a_seam_crossing_match_the_linear_ones() {
        let power = [5.0, 1.0, 1.0, 5.0, 5.0, 5.0, 5.0, 1.0, 1.0, 5.0];
        assert_eq!(
            low_energy_zones_circular(&power, 0.1),
            low_energy_zones(&power, 0.1)
        );
        let flat = [2.0; 9];
        assert_eq!(
            low_energy_zones_circular(&flat, 1.1),
            low_energy_zones(&flat, 1.1)
        );
        assert!(low_energy_zones_circular(&[], 0.7).is_empty());
    }

    #[test]
    fn overlapping_zones_merge_keeping_the_lower_energy() {
        let speeds: Vec<f64> = (0..20).map(f64::from).collect();
        let zones = [
            Zone {
                start: 2,
                end: 8,
                energy: 4.0,
            },
            Zone {
                start: 6,
                end: 12,
                energy: 2.0,
            },
        ];
        let merged = filter_and_split_zones(&speeds, &zones, &[], 1);
        assert_eq!(
            merged,
            vec![Zone {
                start: 2,
                end: 12,
                energy: 2.0
            }]
        );
    }
}
