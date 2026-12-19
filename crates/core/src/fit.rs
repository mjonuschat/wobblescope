//! Shaper fitting and recommendation, ported from Klipper's `fit_shaper` and
//! `find_best_shaper` (frequency searched in 0.2 Hz steps). The caller fixes the damping ratio or
//! leaves it to the data, which gives an estimate as Shake&Tune does (see [`crate::resonance`]).

use std::borrow::Cow;

use serde::{Deserialize, Serialize};

use crate::CORE_VERSION;
use crate::error::CoreError;
use crate::multichip::estimation_psd;
use crate::numeric::{InterpPlan, arange};
use crate::psd::{CalibrationData, MAX_FREQ};
use crate::resonance::{DampingEstimate, FALLBACK_DAMPING, estimate_damping};
use crate::score::{
    PsdProfile, find_max_accel, remaining_ratio, remaining_vibrations, shaper_smoothing,
};
use crate::shaper::{AUTOTUNE_SHAPERS, Impulses, Shaper, builtin};

/// Damping ratios the robustness check is evaluated across.
pub const TEST_DAMPING_RATIOS: [f64; 3] = [0.075, 0.1, 0.15];
/// Upper bound of the searched shaper frequency in Hz.
pub const MAX_SHAPER_FREQ: f64 = 150.0;
/// How far above the end of the sweep the analysis reads, as a factor of the end frequency.
const SWEEP_CUTOFF_FACTOR: f64 = 1.5;

/// The upper frequency the fit reads for a sweep that ended at `freq_end` Hz. It is one and a
/// half times the end, never below [`MAX_FREQ`]. A sweep with no usable end reads up to [`MAX_FREQ`].
#[must_use]
pub fn sweep_max_freq(freq_end: f64) -> f64 {
    if freq_end.is_finite() && freq_end > 0.0 {
        (freq_end * SWEEP_CUTOFF_FACTOR).max(MAX_FREQ)
    } else {
        MAX_FREQ
    }
}

/// Step of the searched shaper frequency in Hz.
pub const FREQ_STEP: f64 = 0.2;
const SMOOTHING_ACCEL: f64 = 5000.0;

/// Caller-supplied fitting parameters. `None` selects the default. For `damping_ratio` that is
/// the estimate from the data.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(default)]
pub struct FitParams {
    /// Square corner velocity in mm/s used for smoothing.
    pub scv: f64,
    /// Damping ratio the shaper is built with. `None` estimates it from the data (Shake&Tune's
    /// method, 0.1 when there is no estimate). `Some` fixes it and must be above 0 and below 1.
    pub damping_ratio: Option<f64>,
    /// Stop searching higher frequencies once smoothing exceeds this (mm).
    pub max_smoothing: Option<f64>,
    /// Remaining-vibration level (fraction) above which less smoothing is not preferred.
    pub max_vibrations: Option<f64>,
    /// Damping ratios for the robustness check (default [`TEST_DAMPING_RATIOS`]).
    pub test_damping_ratios: Option<Vec<f64>>,
    /// Upper PSD frequency considered (default 200 Hz). It is never below the highest shaper
    /// frequency tried, which a long sweep raises (see `max_shaper_freq`).
    pub max_freq: Option<f64>,
    /// Upper bound of the searched shaper frequency in Hz (default [`MAX_SHAPER_FREQ`]). A value
    /// below the default is ignored.
    pub max_shaper_freq: Option<f64>,
    /// Shapers to evaluate, in order (default [`AUTOTUNE_SHAPERS`]).
    pub shapers: Option<Vec<String>>,
    /// How fast the sweep that made the recordings moved, in Hz/s. `None` when it is not known.
    /// A known, slow enough sweep lets the damping ratio be estimated from a longer Welch window,
    /// which narrows the peak less than the usual one.
    pub sweep_rate: Option<f64>,
}

impl Default for FitParams {
    fn default() -> Self {
        Self {
            scv: 5.0,
            damping_ratio: None,
            max_smoothing: None,
            max_vibrations: None,
            test_damping_ratios: None,
            max_freq: None,
            max_shaper_freq: None,
            shapers: None,
            sweep_rate: None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum DampingSource {
    /// Set by the caller. A result saved before the estimate existed reads as this.
    #[default]
    Fixed,
    Estimated,
    /// There was no usable estimate, so the default 0.1 was used.
    Fallback,
}

impl FitParams {
    /// These parameters as a result saved before the damping ratio could be estimated meant
    /// them. Then a missing ratio and a ratio of 0 both meant 0.1.
    #[must_use]
    pub fn from_legacy(mut self) -> Self {
        if self.damping_ratio.is_none_or(|d| d == 0.0) {
            self.damping_ratio = Some(FALLBACK_DAMPING);
        }
        self
    }
}

/// The effective values a fit used, saved with every result.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct FitSettings {
    /// Square corner velocity in mm/s.
    pub scv: f64,
    /// Damping ratio the shapers were built with.
    pub damping_ratio: f64,
    #[serde(default)]
    pub damping_source: DampingSource,
    /// Frequency of the strongest resonance the estimate looked at, in Hz. `None` when the ratio
    /// was fixed.
    #[serde(default)]
    pub resonance_freq: Option<f64>,
    /// Damping ratios of the robustness check.
    pub test_damping_ratios: Vec<f64>,
    /// Smoothing limit, if any.
    pub max_smoothing: Option<f64>,
    /// Vibration preference level, if any.
    pub max_vibrations: Option<f64>,
    /// Largest PSD frequency considered, in Hz.
    pub max_freq: f64,
    /// Frequency search step in Hz.
    pub freq_step: f64,
    /// Shapers evaluated, in order.
    pub shapers: Vec<String>,
}

/// One fitted shaper at one frequency.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct CalibrationResult {
    /// Shaper name.
    pub name: String,
    /// Shaper frequency in Hz.
    pub freq: f64,
    /// Worst-case shaper response over all datasets and test damping ratios, on the first
    /// `vals.len()` bins of the grid the fit returns (`ShaperFit::freq_bins`,
    /// `Recommendation::freq_bins`).
    pub vals: Vec<f64>,
    /// Remaining vibrations as a fraction. The largest of `dataset_vibrs`.
    pub vibrs: f64,
    /// Remaining vibrations of each dataset on its own, worst over the test damping ratios, in
    /// the order the datasets were given.
    pub dataset_vibrs: Vec<f64>,
    /// Estimated corner smoothing in mm.
    pub smoothing: f64,
    /// Combined score; lower is better.
    pub score: f64,
    /// Largest acceleration keeping smoothing within the target. A smoothing-based
    /// recommendation, not a machine limit.
    pub max_accel: f64,
}

/// What [`fit_shaper`] returns for one shaper.
#[derive(Debug, Clone, PartialEq)]
pub struct ShaperFit {
    /// The frequency grid every result's `vals` is on.
    pub freq_bins: Vec<f64>,
    /// The selected result first, then every candidate in descending-frequency order.
    pub results: Vec<CalibrationResult>,
}

/// Remaining vibrations (as a fraction) below which a shaper can be the one recommended for
/// performance. Shake&Tune's `MAX_VIBRATIONS`, 5%.
pub const PERFORMANCE_MAX_VIBRATIONS: f64 = 0.05;

/// The shaper Shake&Tune recommends "for performance": the one with the highest `max_accel`
/// among those whose remaining vibrations are below 5% (the first wins a tie). It is returned
/// only when it is not `best` and its `max_accel` is at least `best`'s.
pub fn performance_pick(
    best: &CalibrationResult,
    all: &[CalibrationResult],
) -> Option<CalibrationResult> {
    let mut pick: Option<&CalibrationResult> = None;
    let mut pick_accel = 0.0;
    for r in all {
        if pick_accel < r.max_accel && r.vibrs * 100.0 < PERFORMANCE_MAX_VIBRATIONS * 100.0 {
            pick = Some(r);
            pick_accel = r.max_accel;
        }
    }
    pick.filter(|p| p.name != best.name && p.max_accel >= best.max_accel)
        .cloned()
}

/// The outcome of a shaper search.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct Recommendation {
    /// Frequency grid of every result's `vals`. A shaper whose search range ends lower has fewer
    /// values. Its grid is the first `vals.len()` bins.
    pub freq_bins: Vec<f64>,
    /// The recommended shaper (Shake&Tune's "for low vibrations").
    pub best: CalibrationResult,
    /// A shaper that allows a higher acceleration while staying under 5% remaining vibrations,
    /// when there is one (see [`performance_pick`]). One of `all`.
    #[serde(default)]
    pub for_performance: Option<CalibrationResult>,
    /// The fitted result of every evaluated shaper, in evaluation order.
    pub all: Vec<CalibrationResult>,
    /// The settings used.
    pub settings: FitSettings,
    /// Whether `best` is the highest frequency its shaper was tried at. The resonance may
    /// then lie above the search range, which the fit cannot see.
    #[serde(default)]
    pub best_at_search_limit: bool,
    /// Requested shapers that were not fitted because the damping ratio estimated from the data is
    /// above what they support.
    #[serde(default)]
    pub unfitted: Vec<UnfittedShaper>,
    /// `wobblescope-core` version that produced it.
    pub core_version: String,
}

/// A shaper left out of a fit: the damping ratio estimated from the data is not below `max_damping`,
/// where the shaper's formulas stop.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct UnfittedShaper {
    pub name: String,
    /// The damping ratio the shaper supports up to, exclusive.
    pub max_damping: f64,
}

/// Axis of an exported configuration snippet.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum Axis {
    /// X axis.
    X,
    /// Y axis.
    Y,
}

impl FitSettings {
    /// The settings that shaped a fit, as one line for a config comment. The smoothing and
    /// vibration limits, the step and the shaper list appear only when they were set or differ from
    /// the defaults.
    pub fn summary(&self) -> String {
        let mut parts = vec![
            format!("scv {}", self.scv),
            format!("damping ratio {}", ratio_text(self.damping_ratio)),
            format!("max frequency {} Hz", self.max_freq),
        ];
        if let Some(v) = self.max_smoothing {
            parts.push(format!("max smoothing {v} mm"));
        }
        if let Some(v) = self.max_vibrations {
            parts.push(format!("max vibrations {}%", v * 100.0));
        }
        if self.freq_step != FREQ_STEP {
            parts.push(format!("frequency step {} Hz", self.freq_step));
        }
        if self.shapers != AUTOTUNE_SHAPERS {
            parts.push(format!("shapers {}", self.shapers.join(" ")));
        }
        parts.join(", ")
    }
}

impl Recommendation {
    /// Klipper `[input_shaper]` lines for `axis`, headed by comments that say where the values
    /// came from: `source` (a chip name, `all chips`), the fit settings and the shaper's figures.
    /// The fitted damping ratio is exported to four decimals, so applying the snippet gives the
    /// impulses that were fitted to within that rounding.
    pub fn config_snippet(&self, axis: Axis, source: &str) -> String {
        self.config_snippet_for(&self.best, axis, source)
    }

    /// As [`Self::config_snippet`], for `candidate` (one of `all`) in place of `best`.
    pub fn config_snippet_for(
        &self,
        candidate: &CalibrationResult,
        axis: Axis,
        source: &str,
    ) -> String {
        let (a, upper) = match axis {
            Axis::X => ("x", "X"),
            Axis::Y => ("y", "Y"),
        };
        // An imported chip name can hold a line break, which would end the comment.
        let source: String = source
            .chars()
            .map(|c| if c.is_control() { ' ' } else { c })
            .collect();
        format!(
            "[input_shaper]\n# Wobblescope: {source}, axis {upper}\n# Fit settings: {}\n# Result: {} at {:.1} Hz, {:.1}% vibrations, {:.3} mm smoothing, max accel {:.0} mm/s²\nshaper_type_{a}: {}\nshaper_freq_{a}: {:.1}\ndamping_ratio_{a}: {}\n",
            self.settings.summary(),
            candidate.name,
            candidate.freq,
            candidate.vibrs * 100.0,
            candidate.smoothing,
            candidate.max_accel,
            candidate.name,
            candidate.freq,
            ratio_text(self.settings.damping_ratio)
        )
    }
}

/// A damping ratio to four decimals without trailing zeros. A ratio too small for that is
/// written in full, since 0 is not a damping ratio.
fn ratio_text(ratio: f64) -> String {
    let text = format!("{ratio:.4}");
    let trimmed = text.trim_end_matches('0').trim_end_matches('.');
    if trimmed.parse::<f64>().is_ok_and(|v| v > 0.0) {
        trimmed.to_owned()
    } else {
        ratio.to_string()
    }
}

/// Most memory one shaper fit may retain for its candidates' `vals` arrays and the grid (every
/// candidate keeps one array on the 0.2 Hz grid when `fit_shaper` keeps the curves). The search
/// over several shapers keeps none until the end, but is held to the same limit. Keeps a large
/// `max_freq` from exhausting memory, notably in 32-bit wasm32.
const MAX_RETAINED_BYTES: usize = 256 << 20;

/// Largest accepted `max_freq`; bounds the size of the evaluation grid.
const MAX_FREQ_LIMIT: f64 = 100_000.0;

fn invalid(what: &str, v: impl std::fmt::Debug) -> CoreError {
    CoreError::InvalidParameter(format!("{what} = {v:?}"))
}

pub(crate) fn validate_params(p: &FitParams) -> Result<(), CoreError> {
    let non_negative = |v: f64| v.is_finite() && v >= 0.0;
    let ratio = |v: f64| v.is_finite() && (0.0..1.0).contains(&v);
    if !non_negative(p.scv) {
        return Err(invalid("scv", p.scv));
    }
    if let Some(d) = p.damping_ratio.filter(|d| !(ratio(*d) && *d > 0.0)) {
        return Err(invalid("damping_ratio", d));
    }
    if let Some(bad) = p.test_damping_ratios.iter().flatten().find(|d| !ratio(**d)) {
        return Err(invalid("test_damping_ratios", bad));
    }
    for (what, v) in [
        ("max_smoothing", p.max_smoothing),
        ("max_vibrations", p.max_vibrations),
    ] {
        if let Some(v) = v.filter(|v| !non_negative(*v)) {
            return Err(invalid(what, v));
        }
    }
    if let Some(f) = p
        .max_freq
        .filter(|f| !(non_negative(*f) && *f <= MAX_FREQ_LIMIT))
    {
        return Err(invalid("max_freq", f));
    }
    if let Some(f) = p
        .max_shaper_freq
        .filter(|f| !(non_negative(*f) && *f <= MAX_FREQ_LIMIT))
    {
        return Err(invalid("max_shaper_freq", f));
    }
    Ok(())
}

fn validate_dataset(d: &CalibrationData) -> Result<(), CoreError> {
    let bad = |why: &str| CoreError::InvalidParameter(format!("dataset {:?}: {why}", d.name));
    if d.freq_bins.is_empty() {
        return Err(bad("no frequency bins"));
    }
    if d.psd_sum.len() != d.freq_bins.len() {
        return Err(bad("psd_sum and freq_bins differ in length"));
    }
    if d.freq_bins.iter().chain(&d.psd_sum).any(|v| !v.is_finite()) {
        return Err(bad("non-finite values"));
    }
    if d.freq_bins.windows(2).any(|w| w[1] <= w[0]) {
        return Err(bad("frequency bins are not increasing"));
    }
    Ok(())
}

fn or_default<T>(v: Option<T>, is_unset: impl Fn(&T) -> bool, default: T) -> T {
    match v {
        Some(v) if !is_unset(&v) => v,
        _ => default,
    }
}

/// The ratio shapers are checked with before the data is looked at.
fn damping_of(params: &FitParams) -> f64 {
    params.damping_ratio.unwrap_or(FALLBACK_DAMPING)
}

struct Damping {
    ratio: f64,
    source: DampingSource,
    resonance_freq: Option<f64>,
}

/// Splits the requested shapers into those that can be built with the damping ratio of a fit and
/// those that cannot. A ratio the caller set is kept for every shaper, so a shaper that cannot take
/// it is an error. A ratio estimated from the data is not the caller's choice,
/// and a heavily damped resonance gives one above what 3hump_ei (0.2) or 2hump_ei (0.3) supports.
///
/// # Errors
/// [`CoreError::ShaperInit`] when an estimated ratio leaves none of the requested shapers.
fn shapers_for(
    names: Vec<String>,
    damping: &Damping,
) -> Result<(Vec<String>, Vec<UnfittedShaper>), CoreError> {
    if damping.source == DampingSource::Fixed {
        return Ok((names, Vec::new()));
    }
    let (mut kept, mut unfitted) = (Vec::new(), Vec::new());
    for name in names {
        match builtin(&name).map(|s| s.max_damping()) {
            Some(max) if damping.ratio >= max => unfitted.push(UnfittedShaper {
                name,
                max_damping: max,
            }),
            _ => kept.push(name),
        }
    }
    if kept.is_empty() {
        return Err(CoreError::ShaperInit(format!(
            "the damping ratio estimated from the data, {}, is above what the requested shapers support",
            damping.ratio
        )));
    }
    Ok((kept, unfitted))
}

/// The damping ratio a fit over `data` uses. That is the caller's, else the estimate from the
/// datasets' summed PSD (`spectrum` when the caller has a better one), else 0.1. `data` must be
/// normalised and well formed.
fn resolve_damping(
    data: &[CalibrationData],
    params: &FitParams,
    spectrum: Option<(Vec<f64>, Vec<f64>)>,
) -> Damping {
    if let Some(ratio) = params.damping_ratio {
        return Damping {
            ratio,
            source: DampingSource::Fixed,
            resonance_freq: None,
        };
    }
    let estimate = spectrum
        .or_else(|| estimation_psd(data))
        .and_then(|(bins, psd)| estimate_damping(&bins, &psd));
    match estimate {
        Some(DampingEstimate { fr, zeta: Some(z) }) if z > 0.0 && z < 1.0 => Damping {
            ratio: z,
            source: DampingSource::Estimated,
            resonance_freq: Some(fr),
        },
        other => Damping {
            ratio: FALLBACK_DAMPING,
            source: DampingSource::Fallback,
            resonance_freq: other.map(|e| e.fr),
        },
    }
}

fn test_ratios_of(params: &FitParams) -> Vec<f64> {
    or_default(
        params.test_damping_ratios.clone(),
        Vec::is_empty,
        TEST_DAMPING_RATIOS.to_vec(),
    )
}

/// The shaper frequency ceiling for a sweep that ended at `freq_end` Hz. It is the end of the
/// sweep, never below [`MAX_SHAPER_FREQ`]. A sweep with no usable end keeps [`MAX_SHAPER_FREQ`].
#[must_use]
pub fn sweep_max_shaper_freq(freq_end: f64) -> f64 {
    if freq_end.is_finite() {
        freq_end.max(MAX_SHAPER_FREQ)
    } else {
        MAX_SHAPER_FREQ
    }
}

/// `params` with a requested `max_shaper_freq` cut to the highest bin every dataset has, so no
/// candidate is judged on frequencies the PSD does not reach. The default 150 Hz is left alone.
fn with_ceiling_in_range(params: &FitParams, data: &[CalibrationData]) -> FitParams {
    let mut params = params.clone();
    let reach = data
        .iter()
        .filter_map(|d| d.freq_bins.last().copied())
        .fold(f64::INFINITY, f64::min);
    params.max_shaper_freq = params.max_shaper_freq.map(|f| f.min(reach));
    params
}

fn test_freqs_of(shaper: &dyn Shaper, params: &FitParams) -> Vec<f64> {
    let freq_end = params
        .max_shaper_freq
        .map_or(MAX_SHAPER_FREQ, |f| f.max(MAX_SHAPER_FREQ));
    let freq_start = shaper.min_freq().min(freq_end - 1e-7);
    arange(freq_start, freq_end, FREQ_STEP)
}

fn effective_max_freq(params: &FitParams, test_freqs: &[f64]) -> f64 {
    let top = test_freqs.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    or_default(params.max_freq, |f| *f == 0.0, MAX_FREQ).max(top)
}

fn shaper_names(params: &FitParams) -> Vec<String> {
    match &params.shapers {
        Some(s) if !s.is_empty() => s.clone(),
        _ => AUTOTUNE_SHAPERS.iter().map(|s| (*s).to_owned()).collect(),
    }
}

/// Checks that every shaper `params` selects exists and can be built with the damping ratio the
/// fit uses, so settings the fit would refuse fail even when no dataset reaches the fit.
/// `params` are assumed to have passed [`validate_params`].
///
/// # Errors
/// [`CoreError::UnknownShaper`] or [`CoreError::ShaperInit`].
pub(crate) fn validate_shapers(params: &FitParams) -> Result<(), CoreError> {
    let damping_ratio = damping_of(params);
    for name in shaper_names(params) {
        let shaper = builtin(&name).ok_or(CoreError::UnknownShaper(name))?;
        shaper.impulses(shaper.min_freq(), damping_ratio)?;
    }
    Ok(())
}

/// The lowest `max_freq` any shaper evaluated under `params` reads the PSD up to; the input of
/// [`check_dataset`]. `params` are assumed valid.
pub(crate) fn lowest_fit_max_freq(params: &FitParams) -> f64 {
    shaper_names(params)
        .iter()
        .filter_map(|name| builtin(name))
        .map(|shaper| effective_max_freq(params, &test_freqs_of(shaper, params)))
        .fold(f64::INFINITY, f64::min)
}

/// Checks that `d` can be one of [`fit_shaper`]'s datasets: well formed, no negative values, and
/// positive power at or below `max_freq`. The fit runs it on every dataset; `analyze` runs it with
/// [`lowest_fit_max_freq`] to drop a recording before it can fail a fit.
///
/// # Errors
/// [`CoreError::InvalidParameter`] for a malformed dataset or a negative PSD value, and
/// [`CoreError::FlatSignal`] when no bin the fit reads has power.
pub(crate) fn check_dataset(d: &CalibrationData, max_freq: f64) -> Result<(), CoreError> {
    validate_dataset(d)?;
    if d.psd_sum.iter().any(|p| *p < 0.0) {
        return Err(CoreError::InvalidParameter(format!(
            "dataset {:?}: negative PSD values",
            d.name
        )));
    }
    let powered = d
        .freq_bins
        .iter()
        .zip(&d.psd_sum)
        .any(|(f, p)| *f <= max_freq && *p > 0.0);
    if powered {
        Ok(())
    } else {
        Err(CoreError::FlatSignal)
    }
}

/// `data` with every dataset normalised to frequencies. Datasets that already are are borrowed.
fn normalised(data: &[CalibrationData]) -> Cow<'_, [CalibrationData]> {
    if data.iter().all(CalibrationData::is_normalized) {
        return Cow::Borrowed(data);
    }
    Cow::Owned(
        data.iter()
            .cloned()
            .map(|mut d| {
                d.normalize_to_frequencies();
                d
            })
            .collect(),
    )
}

/// Fits one shaper over `data`, one element per dataset. A dataset that is not normalised yet is
/// normalised first.
///
/// Returns the grid and the results. The selected result comes first, then every candidate in
/// descending-frequency order.
///
/// # Errors
/// [`CoreError::InvalidParameter`] for malformed parameters, [`CoreError::FlatSignal`] for a
/// PSD without power, [`CoreError::ShaperInit`] if the shaper
/// cannot be built, and [`CoreError::TooFewSamples`] for an empty dataset list.
pub fn fit_shaper(
    shaper: &dyn Shaper,
    data: &[CalibrationData],
    params: &FitParams,
) -> Result<ShaperFit, CoreError> {
    validate_params(params)?;
    let data = &*checked_data(data)?;
    let params = &with_ceiling_in_range(params, data);
    let damping = resolve_damping(data, params, None);
    fit_with_damping(shaper, data, params, damping.ratio, true)
}

fn checked_data(data: &[CalibrationData]) -> Result<Cow<'_, [CalibrationData]>, CoreError> {
    if data.is_empty() {
        return Err(CoreError::TooFewSamples { have: 0, need: 1 });
    }
    let data = normalised(data);
    for d in data.iter() {
        validate_dataset(d)?;
    }
    Ok(data)
}

/// Whether `smoothing` is past the caller's limit; a limit of zero means none.
fn exceeds_smoothing_limit(params: &FitParams, smoothing: f64) -> bool {
    params
        .max_smoothing
        .is_some_and(|limit| limit != 0.0 && smoothing > limit)
}

/// [`fit_shaper`] for normalised, well formed `data` and a resolved damping ratio. Without
/// `curves` the results' `vals` are left empty: the search does not need them, and
/// [`fill_curve`] makes them for the few results that are kept.
fn fit_with_damping(
    shaper: &dyn Shaper,
    data: &[CalibrationData],
    params: &FitParams,
    damping_ratio: f64,
    curves: bool,
) -> Result<ShaperFit, CoreError> {
    let test_ratios = test_ratios_of(params);
    let test_freqs = test_freqs_of(shaper, params);
    let FitGrid {
        grid,
        kept,
        profiles,
        plans,
    } = fit_grid(data, params, &test_freqs)?;
    let mut best: Option<usize> = None;
    let mut results: Vec<CalibrationResult> = Vec::new();
    for &test_freq in test_freqs.iter().rev() {
        let imp = shaper.impulses(test_freq, damping_ratio)?;
        let smoothing = shaper_smoothing(&imp, SMOOTHING_ACCEL, params.scv);
        if let Some(b) = best.filter(|_| exceeds_smoothing_limit(params, smoothing)) {
            return Ok(stopped_fit(grid, results, b));
        }
        results.push(evaluate_candidate(
            shaper,
            &imp,
            test_freq,
            smoothing,
            params.scv,
            CandidateInputs {
                data,
                kept: &kept,
                profiles: &profiles,
                ratios: &test_ratios,
                plans: &plans,
                grid_len: grid.len(),
                curves,
            },
        )?);
        let last = results.len() - 1;
        if best.is_none_or(|b| results[b].vibrs > results[last].vibrs) {
            best = Some(last);
        }
    }

    select_fit(grid, results, best, params)
}

/// The fit cut short by the smoothing limit: the best result so far first, then every result.
fn stopped_fit(grid: Vec<f64>, results: Vec<CalibrationResult>, best: usize) -> ShaperFit {
    let mut out = vec![results[best].clone()];
    out.extend(results);
    ShaperFit {
        freq_bins: grid,
        results: out,
    }
}

struct CandidateInputs<'a> {
    data: &'a [CalibrationData],
    kept: &'a [usize],
    profiles: &'a [PsdProfile],
    ratios: &'a [f64],
    plans: &'a [InterpPlan],
    grid_len: usize,
    curves: bool,
}

fn evaluate_candidate(
    shaper: &dyn Shaper,
    imp: &Impulses,
    test_freq: f64,
    smoothing: f64,
    scv: f64,
    inputs: CandidateInputs<'_>,
) -> Result<CalibrationResult, CoreError> {
    let max_accel = find_max_accel(imp, scv);

    let CandidateVibrations {
        vibrations_max,
        per_dataset,
        dataset_vibrs,
    } = candidate_vibrations(
        imp,
        inputs.data,
        inputs.kept,
        inputs.profiles,
        inputs.ratios,
        inputs.curves,
    )?;
    let score = smoothing * (vibrations_max.powf(1.5) + vibrations_max * 0.2 + 0.01);
    let vals = if inputs.curves {
        merge_candidate_values(inputs.grid_len, inputs.plans, &per_dataset)
    } else {
        Vec::new()
    };
    Ok(CalibrationResult {
        name: shaper.name().to_owned(),
        freq: test_freq,
        vals,
        vibrs: vibrations_max,
        dataset_vibrs,
        smoothing,
        score,
        max_accel,
    })
}

fn merge_candidate_values(
    grid_len: usize,
    plans: &[InterpPlan],
    per_dataset: &[Vec<f64>],
) -> Vec<f64> {
    let mut vals = vec![0.0_f64; grid_len];
    for (plan, v) in plans.iter().zip(per_dataset) {
        for (m, x) in vals.iter_mut().zip(plan.apply(v)) {
            *m = m.max(x);
        }
    }
    vals
}

struct CandidateVibrations {
    vibrations_max: f64,
    per_dataset: Vec<Vec<f64>>,
    dataset_vibrs: Vec<f64>,
}

fn candidate_vibrations(
    imp: &Impulses,
    data: &[CalibrationData],
    kept: &[usize],
    profiles: &[PsdProfile],
    test_ratios: &[f64],
    curves: bool,
) -> Result<CandidateVibrations, CoreError> {
    let mut vibrations_max = 0.0_f64;
    let mut per_dataset: Vec<Vec<f64>> = Vec::with_capacity(data.len());
    let mut dataset_vibrs: Vec<f64> = Vec::with_capacity(data.len());
    for ((d, &keep), profile) in data.iter().zip(kept).zip(profiles) {
        let bins = &d.freq_bins[..keep];
        let psd = &d.psd_sum[..keep];
        let mut vals_max = vec![0.0_f64; if curves { bins.len() } else { 0 }];
        let mut own_max = 0.0_f64;
        for &dr in test_ratios {
            let vibrations = if curves {
                let (vibrations, vals) = remaining_vibrations(imp, dr, bins, psd)?;
                for (m, v) in vals_max.iter_mut().zip(&vals) {
                    *m = m.max(*v);
                }
                vibrations
            } else {
                remaining_ratio(imp, dr, bins, psd, profile)?
            };
            own_max = own_max.max(vibrations);
            if vibrations > vibrations_max {
                vibrations_max = vibrations;
            }
        }
        dataset_vibrs.push(own_max);
        per_dataset.push(vals_max);
    }
    Ok(CandidateVibrations {
        vibrations_max,
        per_dataset,
        dataset_vibrs,
    })
}

struct FitGrid {
    grid: Vec<f64>,
    kept: Vec<usize>,
    profiles: Vec<PsdProfile>,
    plans: Vec<InterpPlan>,
}

fn fit_grid(
    data: &[CalibrationData],
    params: &FitParams,
    test_freqs: &[f64],
) -> Result<FitGrid, CoreError> {
    let max_freq = effective_max_freq(params, test_freqs);
    for d in data {
        check_dataset(d, max_freq)?;
    }

    let mut min_freq = max_freq;
    for d in data {
        min_freq = min_freq.min(d.freq_bins.iter().copied().fold(f64::INFINITY, f64::min));
    }

    check_fit_memory(min_freq, max_freq, test_freqs.len())?;

    let grid = arange(min_freq, max_freq, FREQ_STEP);
    // The bins each dataset is read on, and where the grid falls in them, do not depend on the
    // candidate.
    let kept: Vec<usize> = data
        .iter()
        .map(|d| d.freq_bins.iter().take_while(|f| **f <= max_freq).count())
        .collect();
    let plans: Vec<InterpPlan> = data
        .iter()
        .zip(&kept)
        .map(|(d, &keep)| InterpPlan::new(&grid, &d.freq_bins[..keep]))
        .collect();
    let profiles = data
        .iter()
        .zip(&kept)
        .map(|(d, &keep)| PsdProfile::new(&d.psd_sum[..keep]))
        .collect::<Result<Vec<_>, _>>()?;
    Ok(FitGrid {
        grid,
        kept,
        profiles,
        plans,
    })
}

fn check_fit_memory(min_freq: f64, max_freq: f64, candidate_count: usize) -> Result<(), CoreError> {
    let grid_len = ((max_freq - min_freq) / FREQ_STEP).ceil().max(0.0);
    // One more result than candidates (the selected one is returned first, as a clone), and the
    // grid itself.
    let retained = (candidate_count + 2) as f64 * grid_len * std::mem::size_of::<f64>() as f64;
    if retained > MAX_RETAINED_BYTES as f64 {
        return Err(CoreError::InvalidParameter(format!(
            "max_freq = {max_freq} would retain about {:.0} MiB of candidate results \
             (limit {} MiB)",
            retained / (1 << 20) as f64,
            MAX_RETAINED_BYTES >> 20
        )));
    }

    Ok(())
}

fn select_fit(
    grid: Vec<f64>,
    results: Vec<CalibrationResult>,
    best: Option<usize>,
    params: &FitParams,
) -> Result<ShaperFit, CoreError> {
    let Some(best_idx) = best else {
        return Err(CoreError::TooFewSamples { have: 0, need: 1 });
    };
    let best_vibrs = results[best_idx].vibrs;
    let mut selected = best_idx;
    for i in (0..results.len()).rev() {
        let res = &results[i];
        if res.vibrs < best_vibrs * 1.1 + 0.0005
            && (res.score < results[selected].score
                || params.max_vibrations.is_some_and(|mv| best_vibrs > mv))
        {
            selected = i;
        }
    }
    let mut out = vec![results[selected].clone()];
    out.extend(results);
    Ok(ShaperFit {
        freq_bins: grid,
        results: out,
    })
}

/// Fits every requested shaper and picks the recommended one, as Klipper's `find_best_shaper`.
///
/// `data` holds one element per dataset (recording or probe point); the result is the
/// worst case across all of them.
///
/// # Errors
/// [`CoreError::UnknownShaper`] for a name that is not a built-in, [`CoreError::ShaperInit`]
/// for a shaper that cannot be built with the damping ratio, plus the errors of [`fit_shaper`].
pub fn find_best_shaper(
    data: &[CalibrationData],
    params: &FitParams,
) -> Result<Recommendation, CoreError> {
    find_best_shaper_with(data, params, None)
}

fn fit_settings(
    params: &FitParams,
    damping: &Damping,
    max_freq: f64,
    shapers: Vec<String>,
) -> FitSettings {
    FitSettings {
        scv: params.scv,
        damping_ratio: damping.ratio,
        damping_source: damping.source,
        resonance_freq: damping.resonance_freq,
        test_damping_ratios: test_ratios_of(params),
        max_smoothing: params.max_smoothing,
        max_vibrations: params.max_vibrations,
        max_freq,
        freq_step: FREQ_STEP,
        shapers,
    }
}

/// [`find_best_shaper`], with the spectrum the damping ratio is estimated from, as bins and PSD,
/// in place of the datasets' own summed one. The fit itself still reads `data`.
pub(crate) fn find_best_shaper_with(
    data: &[CalibrationData],
    params: &FitParams,
    damping_spectrum: Option<(Vec<f64>, Vec<f64>)>,
) -> Result<Recommendation, CoreError> {
    validate_params(params)?;
    validate_shapers(params)?;
    let data = &*checked_data(data)?;
    let params = &with_ceiling_in_range(params, data);
    let damping = resolve_damping(data, params, damping_spectrum);
    let (names, unfitted) = shapers_for(shaper_names(params), &damping)?;
    let ShaperSearch {
        best,
        all,
        max_freq_used,
        freq_bins,
    } = fit_shapers(&names, data, params, damping.ratio)?;

    let best_at_search_limit = at_search_limit(&best, params);
    Ok(Recommendation {
        freq_bins,
        for_performance: performance_pick(&best, &all),
        best,
        all,
        settings: fit_settings(params, &damping, max_freq_used, names),
        best_at_search_limit,
        unfitted,
        core_version: CORE_VERSION.to_owned(),
    })
}

fn at_search_limit(best: &CalibrationResult, params: &FitParams) -> bool {
    builtin(&best.name)
        .and_then(|shaper| test_freqs_of(shaper, params).last().copied())
        .is_some_and(|top| (best.freq - top).abs() < FREQ_STEP / 2.0)
}

struct ShaperSearch {
    best: CalibrationResult,
    all: Vec<CalibrationResult>,
    max_freq_used: f64,
    freq_bins: Vec<f64>,
}

fn fit_shapers(
    names: &[String],
    data: &[CalibrationData],
    params: &FitParams,
    damping_ratio: f64,
) -> Result<ShaperSearch, CoreError> {
    let mut best: Option<CalibrationResult> = None;
    let mut all: Vec<CalibrationResult> = Vec::new();
    let mut max_freq_used = f64::NEG_INFINITY;
    let mut freq_bins: Vec<f64> = Vec::new();

    for name in names {
        let shaper = builtin(name).ok_or_else(|| CoreError::UnknownShaper(name.clone()))?;
        max_freq_used =
            max_freq_used.max(effective_max_freq(params, &test_freqs_of(shaper, params)));

        let ShaperFit {
            freq_bins: grid,
            results: mut fit,
        } = fit_with_damping(shaper, data, params, damping_ratio, false)?;
        // Every shaper's grid starts at the same bin, so the longest holds the others.
        if grid.len() > freq_bins.len() {
            freq_bins = grid;
        }
        let mut shaper_res = fit.remove(0);
        let results = fit;

        choose_shaper(&mut best, &mut shaper_res, &results, params);
        all.push(shaper_res);
    }

    let mut best = prefer_non_zv(best.expect("at least one shaper is evaluated"), &all);
    for result in all.iter_mut().chain(std::iter::once(&mut best)) {
        fill_curve(result, data, params, damping_ratio)?;
    }

    Ok(ShaperSearch {
        best,
        all,
        max_freq_used,
        freq_bins,
    })
}

/// Makes the `vals` of a result the search left empty, from its shaper, frequency and the same
/// datasets, grid and damping ratio the search used.
fn fill_curve(
    result: &mut CalibrationResult,
    data: &[CalibrationData],
    params: &FitParams,
    damping_ratio: f64,
) -> Result<(), CoreError> {
    let shaper =
        builtin(&result.name).ok_or_else(|| CoreError::UnknownShaper(result.name.clone()))?;
    let FitGrid {
        grid,
        kept,
        profiles,
        plans,
    } = fit_grid(data, params, &test_freqs_of(shaper, params))?;
    let imp = shaper.impulses(result.freq, damping_ratio)?;
    let CandidateVibrations { per_dataset, .. } =
        candidate_vibrations(&imp, data, &kept, &profiles, &test_ratios_of(params), true)?;
    result.vals = merge_candidate_values(grid.len(), &plans, &per_dataset);
    Ok(())
}

fn prefer_non_zv(mut best: CalibrationResult, all: &[CalibrationResult]) -> CalibrationResult {
    if best.name == "zv"
        && let Some(t) = all
            .iter()
            .find(|t| t.name != "zv" && t.vibrs * 1.1 < best.vibrs)
    {
        best = t.clone();
    }

    best
}

fn choose_shaper(
    best: &mut Option<CalibrationResult>,
    shaper_res: &mut CalibrationResult,
    results: &[CalibrationResult],
    params: &FitParams,
) {
    let take = match &*best {
        None => true,
        Some(b) => {
            shaper_res.score * 1.2 < b.score
                || (shaper_res.score * 1.05 < b.score && shaper_res.smoothing * 1.1 < b.smoothing)
                || params
                    .max_vibrations
                    .is_some_and(|mv| b.vibrs > mv && shaper_res.vibrs < b.vibrs)
        }
    };
    if take {
        *best = Some(shaper_res.clone());
    }
    for s in results.iter().rev() {
        let b = best.as_ref().expect("best is set above");
        if s.vibrs < b.vibrs && s.smoothing < b.smoothing {
            *best = Some(s.clone());
            *shaper_res = s.clone();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{FitParams, sweep_max_freq, sweep_max_shaper_freq, test_freqs_of};
    use crate::shaper::builtin;

    fn top_candidate(params: &FitParams) -> f64 {
        let shaper = builtin("mzv").unwrap();
        *test_freqs_of(shaper, params).last().unwrap()
    }

    #[test]
    fn the_shaper_search_stops_at_150_hz_by_default() {
        assert!((top_candidate(&FitParams::default()) - 149.8).abs() < 1e-6);
    }

    #[test]
    fn a_higher_ceiling_extends_the_shaper_search() {
        let params = FitParams {
            max_shaper_freq: Some(250.0),
            ..FitParams::default()
        };
        assert!((top_candidate(&params) - 249.8).abs() < 1e-6);
    }

    #[test]
    fn a_ceiling_below_150_hz_is_ignored() {
        let params = FitParams {
            max_shaper_freq: Some(100.0),
            ..FitParams::default()
        };
        assert!((top_candidate(&params) - 149.8).abs() < 1e-6);
    }

    #[test]
    fn the_sweep_ceiling_is_the_sweep_end_but_never_below_150_hz() {
        assert_eq!(sweep_max_shaper_freq(250.0), 250.0);
        assert_eq!(sweep_max_shaper_freq(135.0), 150.0);
        assert_eq!(sweep_max_shaper_freq(f64::NAN), 150.0);
    }

    #[test]
    fn the_sweep_cutoff_is_one_and_a_half_times_the_end_above_200_hz() {
        assert_eq!(sweep_max_freq(250.0), 375.0);
        assert_eq!(sweep_max_freq(100.0), 200.0);
    }

    #[test]
    fn a_sweep_with_no_usable_end_reads_up_to_200_hz() {
        for end in [0.0, -5.0, f64::NAN, f64::INFINITY] {
            assert_eq!(sweep_max_freq(end), 200.0);
        }
    }

    use super::*;

    fn resonance_at(at: f64) -> CalibrationData {
        resonance_to(at, 400)
    }

    fn resonance_to(at: f64, top: u32) -> CalibrationData {
        let freq_bins: Vec<f64> = (0..=top).map(f64::from).collect();
        let psd_sum: Vec<f64> = freq_bins
            .iter()
            .map(|f| 1.0 / (1.0 + ((f - at) / 6.0).powi(2)))
            .collect();
        CalibrationData {
            name: "resonance".to_owned(),
            psd_x: psd_sum.clone(),
            psd_y: vec![0.0; freq_bins.len()],
            psd_z: vec![0.0; freq_bins.len()],
            psd_sum,
            freq_bins,
            normalized: true,
        }
    }

    #[test]
    fn a_resonance_above_the_search_puts_the_best_shaper_at_its_limit() {
        let rec = super::find_best_shaper(&[resonance_at(300.0)], &FitParams::default()).unwrap();
        assert!(
            rec.best_at_search_limit,
            "{} at {}",
            rec.best.name, rec.best.freq
        );
    }

    #[test]
    fn a_resonance_inside_the_search_is_not_at_its_limit() {
        let rec = super::find_best_shaper(&[resonance_at(60.0)], &FitParams::default()).unwrap();
        assert!(
            !rec.best_at_search_limit,
            "{} at {}",
            rec.best.name, rec.best.freq
        );
    }

    #[test]
    fn a_ceiling_above_the_last_bin_is_cut_to_it() {
        let params = FitParams {
            max_shaper_freq: Some(500.0),
            ..FitParams::default()
        };
        let rec = super::find_best_shaper(&[resonance_to(240.0, 250)], &params).unwrap();
        let top = rec.freq_bins.last().copied().unwrap();
        assert!(
            top < 250.0,
            "searched up to {top} Hz on a PSD that ends at 250 Hz"
        );
        assert!(rec.best_at_search_limit || rec.best.freq < 250.0);
    }

    #[test]
    fn a_higher_ceiling_takes_the_resonance_out_of_the_limit() {
        let params = FitParams {
            max_shaper_freq: Some(400.0),
            ..FitParams::default()
        };
        let rec = super::find_best_shaper(&[resonance_at(300.0)], &params).unwrap();
        assert!(
            !rec.best_at_search_limit,
            "{} at {}",
            rec.best.name, rec.best.freq
        );
    }

    /// A normalised PSD on a 1 Hz grid to 400 Hz with power only above `from` Hz.
    fn powered_above(from: f64) -> CalibrationData {
        let freq_bins: Vec<f64> = (0..=400).map(f64::from).collect();
        let psd_sum: Vec<f64> = freq_bins
            .iter()
            .map(|f| if *f > from { 1.0 } else { 0.0 })
            .collect();
        CalibrationData {
            name: "high".to_owned(),
            psd_x: psd_sum.clone(),
            psd_y: vec![0.0; freq_bins.len()],
            psd_z: vec![0.0; freq_bins.len()],
            psd_sum,
            freq_bins,
            normalized: true,
        }
    }

    /// A PSD whose strongest bin is the first, so no half-power point lies before it.
    fn strongest_at_the_start() -> CalibrationData {
        let freq_bins: Vec<f64> = (0..=400).map(f64::from).collect();
        let psd_sum: Vec<f64> = freq_bins.iter().map(|f| 1.0 / (1.0 + f)).collect();
        CalibrationData {
            name: "falling".to_owned(),
            psd_x: psd_sum.clone(),
            psd_y: vec![0.0; freq_bins.len()],
            psd_z: vec![0.0; freq_bins.len()],
            psd_sum,
            freq_bins,
            normalized: true,
        }
    }

    #[test]
    fn no_half_power_point_falls_back_to_a_tenth() {
        let rec = find_best_shaper(&[strongest_at_the_start()], &FitParams::default()).unwrap();
        assert_eq!(rec.settings.damping_source, DampingSource::Fallback);
        assert_eq!(rec.settings.damping_ratio, 0.1);
        assert_eq!(rec.settings.resonance_freq, Some(0.0));
    }

    #[test]
    fn power_only_above_the_fit_range_is_a_flat_signal_for_the_fit() {
        let params = FitParams::default();
        let max_freq = lowest_fit_max_freq(&params);
        let d = powered_above(max_freq + 10.0);
        assert_eq!(check_dataset(&d, max_freq), Err(CoreError::FlatSignal));
        assert_eq!(check_dataset(&d, f64::INFINITY), Ok(()));
        // The fit refuses it the same way, so analyze must drop it before fitting.
        let zv = builtin("zv").expect("built-in");
        assert_eq!(fit_shaper(zv, &[d], &params), Err(CoreError::FlatSignal));
    }

    #[test]
    fn power_inside_the_fit_range_passes_the_check() {
        let max_freq = lowest_fit_max_freq(&FitParams::default());
        assert_eq!(check_dataset(&powered_above(50.0), max_freq), Ok(()));
    }

    fn resonator(zeta: f64) -> CalibrationData {
        let freq_bins: Vec<f64> = (0..=1600).map(|i| f64::from(i) * 0.25).collect();
        let psd_sum: Vec<f64> = freq_bins
            .iter()
            .map(|f| {
                let r = f / 60.0;
                1.0 / ((1.0 - r * r).powi(2) + (2.0 * zeta * r).powi(2))
            })
            .collect();
        CalibrationData {
            name: "resonator".to_owned(),
            psd_x: psd_sum.clone(),
            psd_y: vec![0.0; freq_bins.len()],
            psd_z: vec![0.0; freq_bins.len()],
            psd_sum,
            freq_bins,
            normalized: true,
        }
    }

    #[test]
    fn a_shaper_that_cannot_take_the_estimated_ratio_is_left_out_and_named() {
        let rec = find_best_shaper(&[resonator(0.25)], &FitParams::default()).unwrap();
        assert_eq!(rec.settings.damping_source, DampingSource::Estimated);
        assert!(rec.settings.damping_ratio >= 0.2 && rec.settings.damping_ratio < 0.3);
        assert_eq!(
            rec.unfitted,
            [UnfittedShaper {
                name: "3hump_ei".to_owned(),
                max_damping: 0.2
            }]
        );
        assert_eq!(rec.settings.shapers, ["zv", "mzv", "ei", "2hump_ei"]);
        assert!(rec.all.iter().all(|c| c.name != "3hump_ei"));
    }

    #[test]
    fn a_lightly_damped_resonance_leaves_no_shaper_out() {
        let rec = find_best_shaper(&[resonator(0.1)], &FitParams::default()).unwrap();
        assert!(rec.unfitted.is_empty());
        assert_eq!(rec.all.len(), 5);
    }

    #[test]
    fn a_ratio_the_caller_sets_is_still_refused_by_a_shaper_that_cannot_take_it() {
        let params = FitParams {
            damping_ratio: Some(0.25),
            ..FitParams::default()
        };
        let e = find_best_shaper(&[resonator(0.25)], &params).unwrap_err();
        assert!(matches!(e, CoreError::ShaperInit(_)), "{e:?}");
    }

    #[test]
    fn an_estimated_ratio_that_no_requested_shaper_supports_is_an_error() {
        let params = FitParams {
            shapers: Some(vec!["3hump_ei".to_owned()]),
            ..FitParams::default()
        };
        let e = find_best_shaper(&[resonator(0.25)], &params).unwrap_err();
        assert!(matches!(e, CoreError::ShaperInit(_)), "{e:?}");
    }
}
