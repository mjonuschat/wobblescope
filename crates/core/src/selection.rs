//! Recommendation profiles: which fitted shaper each profile picks.

use serde::{Deserialize, Serialize};

use crate::eligibility::Decision;
use crate::fit::{Axis, CalibrationResult, PERFORMANCE_MAX_VIBRATIONS, Recommendation};
use crate::multichip::Analysis;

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

/// Where a pick comes from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum SourceChoice {
    /// The worst case over every contributing chip.
    Combined,
    /// The chip with the least remaining vibration on Y, used for both axes.
    BestY,
    /// One chip by name.
    Chip(String),
}

/// One entry of the source recommendation's `all`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct Pick {
    /// Shaper name.
    pub name: String,
    /// Shaper frequency in Hz.
    pub freq: f64,
}

/// Why an axis has no pick.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum Unavailable {
    /// There is no analysis for the axis.
    NoAxis,
    /// The source has no recommendation, or the profile has no pick in it.
    NoRecommendation,
    /// The chosen chip is not in the analysis.
    NoSuchChip,
    /// Best Y found no chip with a pick on both axes.
    NoQualifyingChip,
}

/// The selection for one axis.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct AxisSelection {
    pub axis: Axis,
    /// The chip that supplied the pick; `None` for Combined.
    pub chip: Option<String>,
    /// `Some` exactly when `unavailable` is `None`.
    pub pick: Option<Pick>,
    /// For Combined, the chips behind it on this axis; empty otherwise.
    pub contributors: Vec<String>,
    /// Klipper lines for the pick; `Some` exactly when `unavailable` is `None`.
    pub snippet: Option<String>,
    pub unavailable: Option<Unavailable>,
}

/// A profile's picks for both axes from one source.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct Selection {
    pub profile: Profile,
    pub choice: SourceChoice,
    /// The chip Best Y chose, when `choice` is `BestY` and one qualified.
    pub best_y: Option<String>,
    /// X then Y.
    pub axes: Vec<AxisSelection>,
}

/// Picks `profile`'s shaper for each axis from the fitted candidates of the source `choice`
/// names. Nothing is refitted, and no other chip stands in for an unavailable one.
pub fn select(
    profile: Profile,
    choice: &SourceChoice,
    x: Option<&Analysis>,
    y: Option<&Analysis>,
) -> Selection {
    let best_y = match choice {
        SourceChoice::BestY => best_y_chip(profile, x, y),
        _ => None,
    };
    let axes = [(Axis::X, x), (Axis::Y, y)]
        .into_iter()
        .map(|(axis, analysis)| {
            let Some(analysis) = analysis else {
                return unavailable(axis, Unavailable::NoAxis);
            };
            match choice {
                SourceChoice::Combined => combined(profile, axis, analysis),
                SourceChoice::Chip(name) => chip_axis(profile, axis, analysis, name, name),
                SourceChoice::BestY => match &best_y {
                    Some(name) => {
                        chip_axis(profile, axis, analysis, name, &format!("Best Y ({name})"))
                    }
                    None => unavailable(axis, Unavailable::NoQualifyingChip),
                },
            }
        })
        .collect();
    Selection {
        profile,
        choice: choice.clone(),
        best_y,
        axes,
    }
}

fn unavailable(axis: Axis, reason: Unavailable) -> AxisSelection {
    AxisSelection {
        axis,
        chip: None,
        pick: None,
        contributors: Vec::new(),
        snippet: None,
        unavailable: Some(reason),
    }
}

/// The profile's pick in `recommendation` and its snippet, with `source` in the config comment.
fn from_recommendation(
    profile: Profile,
    axis: Axis,
    recommendation: Option<&Recommendation>,
    source: &str,
) -> Result<(Pick, String), Unavailable> {
    let recommendation = recommendation.ok_or(Unavailable::NoRecommendation)?;
    let candidate = pick_candidate(profile, recommendation)
        .map(|i| &recommendation.all[i])
        .ok_or(Unavailable::NoRecommendation)?;
    let snippet = recommendation.config_snippet_for(
        candidate,
        axis,
        &format!("{}, {source}", profile.label()),
    );
    let pick = Pick {
        name: candidate.name.clone(),
        freq: candidate.freq,
    };
    Ok((pick, snippet))
}

fn combined(profile: Profile, axis: Axis, analysis: &Analysis) -> AxisSelection {
    let contributors: Vec<String> = analysis
        .per_chip
        .iter()
        .map(|c| &c.chip)
        .filter(|chip| {
            analysis.eligibility.decisions.iter().any(|d| {
                &d.chip == *chip && d.decision != Decision::Excluded && d.dropped.is_none()
            })
        })
        .cloned()
        .collect();
    let source = format!("Combined ({})", contributors.join(", "));
    let result = from_recommendation(profile, axis, analysis.worst_case.as_ref(), &source);
    finish(axis, None, contributors, result)
}

/// A chip's selection on one axis; `source` is its text in the config comment.
fn chip_axis(
    profile: Profile,
    axis: Axis,
    analysis: &Analysis,
    name: &str,
    source: &str,
) -> AxisSelection {
    let Some(chip) = analysis.per_chip.iter().find(|c| c.chip == name) else {
        return unavailable(axis, Unavailable::NoSuchChip);
    };
    let result = from_recommendation(profile, axis, chip.recommendation.as_ref(), source);
    finish(axis, Some(name.to_owned()), Vec::new(), result)
}

fn finish(
    axis: Axis,
    chip: Option<String>,
    contributors: Vec<String>,
    result: Result<(Pick, String), Unavailable>,
) -> AxisSelection {
    match result {
        Ok((pick, snippet)) => AxisSelection {
            axis,
            chip,
            pick: Some(pick),
            contributors,
            snippet: Some(snippet),
            unavailable: None,
        },
        Err(reason) => AxisSelection {
            contributors,
            ..unavailable(axis, reason)
        },
    }
}

/// The chip with a pick on both axes whose Y pick has the least `vibrs`; a tie goes to the
/// first in Y's chip order.
fn best_y_chip(profile: Profile, x: Option<&Analysis>, y: Option<&Analysis>) -> Option<String> {
    let (x, y) = (x?, y?);
    let mut best: Option<(&str, f64)> = None;
    for chip in &y.per_chip {
        let y_vibrs = pick_vibrs(profile, chip.recommendation.as_ref());
        let x_chip = x.per_chip.iter().find(|c| c.chip == chip.chip);
        let x_usable = pick_vibrs(profile, x_chip.and_then(|c| c.recommendation.as_ref()));
        if let (Some(v), Some(_)) = (y_vibrs, x_usable)
            && best.is_none_or(|(_, b)| v < b)
        {
            best = Some((&chip.chip, v));
        }
    }
    best.map(|(name, _)| name.to_owned())
}

fn pick_vibrs(profile: Profile, recommendation: Option<&Recommendation>) -> Option<f64> {
    let recommendation = recommendation?;
    pick_candidate(profile, recommendation).map(|i| recommendation.all[i].vibrs)
}
