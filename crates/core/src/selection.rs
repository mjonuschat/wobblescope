//! Recommendation profiles: which fitted shaper each profile picks.

use serde::{Deserialize, Serialize};

use crate::fit::{CalibrationResult, PERFORMANCE_MAX_VIBRATIONS, Recommendation};

/// Remaining vibrations up to which Rethonance takes `mzv`.
const RETHONANCE_MZV_MAX_VIBRATIONS: f64 = 0.05;
/// Remaining vibrations up to which Rethonance takes `ei`.
const RETHONANCE_EI_MAX_VIBRATIONS: f64 = 0.02;
/// Shapers Rethonance falls back to when neither `mzv` nor `ei` qualifies.
const RETHONANCE_FALLBACK_SHAPERS: [&str; 3] = ["ei", "2hump_ei", "3hump_ei"];

/// How a shaper is chosen from the fitted candidates.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum Profile {
    /// The recommended shaper (Shake&Tune's "for low vibrations").
    Balanced,
    /// The highest acceleration under 5% remaining vibrations.
    Performance,
    /// `mzv`, `ei` or a hump shaper by remaining-vibration thresholds; never `zv`.
    Rethonance,
}

impl Profile {
    /// The profile's name as shown to the user.
    pub fn label(self) -> &'static str {
        match self {
            Self::Balanced => "Balanced",
            Self::Performance => "Performance",
            Self::Rethonance => "Rethonance",
        }
    }
}

/// The index into `recommendation.all` of the profile's pick, if it has one.
pub fn pick_candidate(profile: Profile, recommendation: &Recommendation) -> Option<usize> {
    let all = &recommendation.all;
    match profile {
        Profile::Balanced => all
            .iter()
            .position(|c| c.name == recommendation.best.name && c.freq == recommendation.best.freq),
        Profile::Performance => performance(all),
        Profile::Rethonance => rethonance(all),
    }
}

/// Highest `max_accel` among candidates under the vibration limit, else the least vibration.
fn performance(all: &[CalibrationResult]) -> Option<usize> {
    let mut pick: Option<usize> = None;
    for (i, c) in all.iter().enumerate() {
        let under_limit = c.vibrs * 100.0 < PERFORMANCE_MAX_VIBRATIONS * 100.0;
        if under_limit && pick.is_none_or(|p| c.max_accel > all[p].max_accel) {
            pick = Some(i);
        }
    }
    pick.or_else(|| least_vibration(all, |_| true))
}

fn rethonance(all: &[CalibrationResult]) -> Option<usize> {
    let named = |name: &str| all.iter().position(|c| c.name == name);
    let mzv = named("mzv");
    if let Some(i) = mzv.filter(|&i| all[i].vibrs <= RETHONANCE_MZV_MAX_VIBRATIONS) {
        return Some(i);
    }
    if let Some(i) = named("ei").filter(|&i| all[i].vibrs <= RETHONANCE_EI_MAX_VIBRATIONS) {
        return Some(i);
    }
    least_vibration(all, |c| {
        RETHONANCE_FALLBACK_SHAPERS.contains(&c.name.as_str())
    })
    .or(mzv)
}

/// The candidate with the least `vibrs` among those `keep` accepts. A tie goes to less
/// `smoothing`, then to the earlier candidate.
fn least_vibration(
    all: &[CalibrationResult],
    keep: impl Fn(&CalibrationResult) -> bool,
) -> Option<usize> {
    let mut pick: Option<usize> = None;
    for (i, c) in all.iter().enumerate().filter(|(_, c)| keep(c)) {
        let better = pick.is_none_or(|p| {
            c.vibrs < all[p].vibrs || (c.vibrs == all[p].vibrs && c.smoothing < all[p].smoothing)
        });
        if better {
            pick = Some(i);
        }
    }
    pick
}
