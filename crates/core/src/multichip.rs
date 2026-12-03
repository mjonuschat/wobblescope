//! Per-chip, worst-case and summed analysis across several chips and probe points.

use std::borrow::Cow;
use std::ops::Range;

use serde::{Deserialize, Serialize};

use crate::CORE_VERSION;
use crate::eligibility::{DatasetInput, Eligibility, Health, select_eligible};
use crate::error::CoreError;
use crate::fit::{
    FREQ_STEP, FitParams, Recommendation, check_dataset, find_best_shaper_with,
    lowest_fit_max_freq, validate_params, validate_shapers,
};
use crate::numeric::{arange, interp};
use crate::peaks::{PsdPeaks, psd_peaks};
use crate::psd::{CalibrationData, MAX_FREQ};
use crate::samples::RawSamples;

/// Display-only sum of several datasets' PSDs on a shared grid: the total and each of the
/// accelerometers' x, y and z directions. No recommendation is ever computed from it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct SummedPsd {
    /// Frequency grid in Hz.
    pub freq_bins: Vec<f64>,
    pub psd: Vec<f64>,
    pub psd_x: Vec<f64>,
    pub psd_y: Vec<f64>,
    pub psd_z: Vec<f64>,
}

/// Sums every dataset's `psd_sum`, `psd_x`, `psd_y` and `psd_z`, interpolated onto
/// `arange(min_bin, max_freq, 0.2)` where `min_bin` is the smallest first bin. A dataset
/// contributes only within its own measured range, so a low-rate chip adds nothing above its
/// Nyquist frequency. `None` for empty input.
pub fn summed_psd(data: &[CalibrationData], max_freq: f64) -> Option<SummedPsd> {
    let min_bin = data
        .iter()
        .filter_map(|d| d.freq_bins.first().copied())
        .reduce(f64::min)?;
    let grid = arange(min_bin, max_freq, FREQ_STEP);
    let sum = |curve: fn(&CalibrationData) -> &[f64]| {
        let mut total = vec![0.0; grid.len()];
        for d in data.iter().filter(|d| !d.freq_bins.is_empty()) {
            let (first, last) = (d.freq_bins[0], d.freq_bins[d.freq_bins.len() - 1]);
            for ((acc, &f), v) in
                total
                    .iter_mut()
                    .zip(&grid)
                    .zip(interp(&grid, &d.freq_bins, curve(d)))
            {
                if (first..=last).contains(&f) {
                    *acc += v;
                }
            }
        }
        total
    };
    Some(SummedPsd {
        psd: sum(|d| &d.psd_sum),
        psd_x: sum(|d| &d.psd_x),
        psd_y: sum(|d| &d.psd_y),
        psd_z: sum(|d| &d.psd_z),
        freq_bins: grid,
    })
}

/// The spectrum a damping ratio is estimated from. One dataset gives its own PSD, several give
/// their sum (see [`summed_psd`]) up to the highest bin any of them has. `None` for no data.
pub(crate) fn estimation_psd(data: &[CalibrationData]) -> Option<(Vec<f64>, Vec<f64>)> {
    match data {
        [] => None,
        [only] => Some((only.freq_bins.clone(), only.psd_sum.clone())),
        _ => {
            let top = data
                .iter()
                .filter_map(|d| d.freq_bins.last().copied())
                .reduce(f64::max)?;
            let sum = summed_psd(data, top)?;
            Some((sum.freq_bins, sum.psd))
        }
    }
}

/// The spectrum a fit over the datasets `indices` estimates its damping ratio from, when every one
/// of them has a longer-window PSD. One missing means the usual PSDs are used for all of them, so
/// the estimate never mixes two window lengths.
fn damping_spectrum_of<'a>(
    damping_psds: &[Option<CalibrationData>],
    indices: impl Iterator<Item = &'a usize>,
) -> Option<(Vec<f64>, Vec<f64>)> {
    let chosen: Option<Vec<CalibrationData>> = indices.map(|&i| damping_psds[i].clone()).collect();
    estimation_psd(&chosen?)
}

/// The samples of `input` cut to its time window, and the sample index range kept; borrowed whole
/// with no range when it has no window.
///
/// # Errors
/// [`CoreError::InvalidTimestamps`] as [`RawSamples::window`].
pub(crate) fn windowed_samples(
    input: &DatasetInput,
) -> Result<(Cow<'_, RawSamples>, Option<Range<usize>>), CoreError> {
    match &input.window {
        Some(w) => {
            let kept = input.samples.window(w.clone())?;
            Ok((Cow::Owned(input.samples.slice(kept.clone())), Some(kept)))
        }
        None => Ok((Cow::Borrowed(&input.samples), None)),
    }
}

/// An input that could not be processed and was not eligible anyway.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct DatasetFailure {
    /// Chip name.
    pub chip: String,
    /// Probe point index.
    pub point: usize,
    /// Why the input could not be processed.
    pub error: String,
}

/// The remaining vibrations of one dataset at the worst-case recommendation's shaper.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct DatasetVibration {
    /// Chip name.
    pub chip: String,
    /// Probe point index.
    pub point: usize,
    /// Remaining vibrations as a fraction, worst over the test damping ratios. The largest one
    /// across the datasets is the worst-case recommendation's `vibrs`.
    pub vibrs: f64,
}

/// Analysis of one chip.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct ChipAnalysis {
    /// Chip name.
    pub chip: String,
    /// Worst health among the chip's inputs (`Degraded` > `Ok`).
    pub health: Health,
    /// Normalised PSD of every input, keyed by probe point, eligible or not.
    pub datasets: Vec<(usize, CalibrationData)>,
    /// For inputs analysed with a time `window`, the sample index range kept, keyed by probe
    /// point.
    pub windows: Vec<(usize, std::ops::Range<usize>)>,
    /// The peaks of every input's PSD and the thresholds they were judged against, keyed by probe
    /// point like `datasets`. An input whose PSD has no power has none.
    #[serde(default)]
    pub peaks: Vec<(usize, PsdPeaks)>,
    /// Recommendation from the chip's eligible datasets that could be analysed; `None` when it
    /// has none.
    pub recommendation: Option<Recommendation>,
}

/// Full multi-chip analysis.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct Analysis {
    /// One entry per chip, in order of first appearance.
    pub per_chip: Vec<ChipAnalysis>,
    /// Recommendation over every eligible dataset of every chip that could be analysed; `None`
    /// when there is none.
    pub worst_case: Option<Recommendation>,
    /// Each dataset behind `worst_case`, with its own remaining vibrations at the recommended
    /// shaper. Empty when there is no `worst_case`.
    pub worst_case_vibrations: Vec<DatasetVibration>,
    /// Summed PSD of the same datasets as `worst_case`, for display only.
    pub summed: Option<SummedPsd>,
    /// Ineligible inputs that could not be processed; shown, never analysed around.
    pub failures: Vec<DatasetFailure>,
    /// Why each input was or was not used.
    pub eligibility: Eligibility,
    /// `wobblescope-core` version that produced it.
    pub core_version: String,
}

/// Analyses all inputs: a normalised PSD for each, a recommendation per chip, a worst-case
/// recommendation over all usable eligible datasets, and the display-only summed PSD.
///
/// Inputs with a `window` are cut to it first. An eligible input that cannot be analysed (its
/// samples did not load, its PSD cannot be built, or the fit would reject it) is left out of
/// every fit and the summed PSD, and its decision says why in `dropped`. An ineligible input
/// that cannot be processed is listed in `failures`. Neither blocks the rest.
///
/// # Errors
/// [`CoreError::InvalidParameter`], [`CoreError::UnknownShaper`] or [`CoreError::ShaperInit`] for
/// fit settings the fit would refuse, and any other [`CoreError`] a fit returns for the usable
/// datasets.
pub fn analyze(inputs: &[DatasetInput], params: &FitParams) -> Result<Analysis, CoreError> {
    validate_params(params)?;
    validate_shapers(params)?;
    let (eligible, mut eligibility) = select_eligible(inputs);
    let prepared = prepare_datasets(inputs, params, &eligible, &mut eligibility);
    let per_chip = analyze_chips(inputs, params, &prepared)?;
    let (worst_case, summed) = combined_analysis(params, &prepared)?;
    let worst_case_vibrations = dataset_vibrations(inputs, &prepared.usable, worst_case.as_ref());
    Ok(Analysis {
        per_chip,
        worst_case,
        worst_case_vibrations,
        summed,
        failures: prepared.failures,
        eligibility,
        core_version: CORE_VERSION.to_owned(),
    })
}

struct PreparedDatasets {
    psds: Vec<Option<CalibrationData>>,
    damping_psds: Vec<Option<CalibrationData>>,
    windows: Vec<Option<Range<usize>>>,
    usable: Vec<usize>,
    failures: Vec<DatasetFailure>,
}

fn prepare_datasets(
    inputs: &[DatasetInput],
    params: &FitParams,
    eligible: &[usize],
    eligibility: &mut Eligibility,
) -> PreparedDatasets {
    let mut prepared = PreparedDatasets {
        psds: Vec::with_capacity(inputs.len()),
        damping_psds: vec![None; inputs.len()],
        windows: vec![None; inputs.len()],
        usable: Vec::with_capacity(eligible.len()),
        failures: Vec::new(),
    };
    let fit_max_freq = lowest_fit_max_freq(params);
    for (i, input) in inputs.iter().enumerate() {
        let built = build_dataset(
            input,
            params,
            &mut prepared.windows[i],
            &mut prepared.damping_psds[i],
        );
        prepared.record(
            i,
            input,
            built,
            eligible.contains(&i),
            eligibility,
            fit_max_freq,
        );
    }
    prepared
}

fn build_dataset(
    input: &DatasetInput,
    params: &FitParams,
    window: &mut Option<Range<usize>>,
    damping: &mut Option<CalibrationData>,
) -> Result<CalibrationData, String> {
    let name = format!("{}#{}", input.chip, input.point);
    match &input.load_error {
        Some(message) => Err(message.clone()),
        None => (|| {
            let (samples, kept) = windowed_samples(input)?;
            *window = kept;
            let mut cd = CalibrationData::from_samples(&name, &samples)?;
            cd.normalize_to_frequencies();
            *damping = CalibrationData::damping_spectrum(&name, &samples, params.sweep_rate);
            Ok::<_, CoreError>(cd)
        })()
        .map_err(|e| e.to_string()),
    }
}

impl PreparedDatasets {
    fn record(
        &mut self,
        i: usize,
        input: &DatasetInput,
        built: Result<CalibrationData, String>,
        is_eligible: bool,
        eligibility: &mut Eligibility,
        fit_max_freq: f64,
    ) {
        match built {
            Ok(cd) => {
                if is_eligible {
                    match check_dataset(&cd, fit_max_freq) {
                        Ok(()) => self.usable.push(i),
                        Err(e) => eligibility.decisions[i].dropped = Some(e.to_string()),
                    }
                }
                self.psds.push(Some(cd));
            }
            Err(error) if is_eligible => {
                eligibility.decisions[i].dropped = Some(error);
                self.psds.push(None);
            }
            Err(error) => {
                self.failures.push(DatasetFailure {
                    chip: input.chip.clone(),
                    point: input.point,
                    error,
                });
                self.psds.push(None);
            }
        }
    }
}

fn analyze_chips(
    inputs: &[DatasetInput],
    params: &FitParams,
    prepared: &PreparedDatasets,
) -> Result<Vec<ChipAnalysis>, CoreError> {
    let mut chips: Vec<&str> = Vec::new();
    for input in inputs {
        if !chips.contains(&input.chip.as_str()) {
            chips.push(&input.chip);
        }
    }
    chips
        .into_iter()
        .map(|chip| analyze_one_chip(chip, inputs, params, prepared))
        .collect()
}

fn chip_recommendation(
    idx: &[usize],
    params: &FitParams,
    prepared: &PreparedDatasets,
) -> Result<Option<Recommendation>, CoreError> {
    let PreparedDatasets {
        psds,
        damping_psds,
        usable,
        ..
    } = prepared;
    let chosen: Vec<CalibrationData> = idx
        .iter()
        .filter(|i| usable.contains(i))
        .filter_map(|&i| psds[i].clone())
        .collect();
    if chosen.is_empty() {
        return Ok(None);
    }
    let spectrum = damping_spectrum_of(damping_psds, idx.iter().filter(|i| usable.contains(i)));
    Ok(Some(find_best_shaper_with(&chosen, params, spectrum)?))
}

fn analyze_one_chip(
    chip: &str,
    inputs: &[DatasetInput],
    params: &FitParams,
    prepared: &PreparedDatasets,
) -> Result<ChipAnalysis, CoreError> {
    let PreparedDatasets { psds, windows, .. } = prepared;
    let peaks_max_freq = params.max_freq.filter(|f| *f != 0.0).unwrap_or(MAX_FREQ);
    let idx: Vec<usize> = (0..inputs.len())
        .filter(|&i| inputs[i].chip == chip)
        .collect();
    let health = idx
        .iter()
        .fold(Health::Ok, |h, &i| h.worse(inputs[i].health));
    let recommendation = chip_recommendation(&idx, params, prepared)?;
    Ok(ChipAnalysis {
        chip: chip.to_owned(),
        health,
        windows: idx
            .iter()
            .filter_map(|&i| windows[i].clone().map(|r| (inputs[i].point, r)))
            .collect(),
        datasets: idx
            .iter()
            .filter_map(|&i| psds[i].clone().map(|p| (inputs[i].point, p)))
            .collect(),
        peaks: idx
            .iter()
            .filter_map(|&i| {
                let peaks = psd_peaks(psds[i].as_ref()?, peaks_max_freq)?;
                Some((inputs[i].point, peaks))
            })
            .collect(),
        recommendation,
    })
}

fn combined_analysis(
    params: &FitParams,
    prepared: &PreparedDatasets,
) -> Result<(Option<Recommendation>, Option<SummedPsd>), CoreError> {
    let PreparedDatasets {
        psds,
        damping_psds,
        usable,
        ..
    } = prepared;
    let chosen: Vec<CalibrationData> = usable.iter().filter_map(|&i| psds[i].clone()).collect();
    let (worst_case, summed) = if chosen.is_empty() {
        (None, None)
    } else {
        let max_freq = params.max_freq.filter(|f| *f != 0.0).unwrap_or(MAX_FREQ);
        (
            Some(find_best_shaper_with(
                &chosen,
                params,
                damping_spectrum_of(damping_psds, usable.iter()),
            )?),
            summed_psd(&chosen, max_freq),
        )
    };

    Ok((worst_case, summed))
}

fn dataset_vibrations(
    inputs: &[DatasetInput],
    usable: &[usize],
    worst_case: Option<&Recommendation>,
) -> Vec<DatasetVibration> {
    worst_case
        .map(|w| {
            usable
                .iter()
                .zip(&w.best.dataset_vibrs)
                .map(|(&i, &vibrs)| DatasetVibration {
                    chip: inputs[i].chip.clone(),
                    point: inputs[i].point,
                    vibrs,
                })
                .collect()
        })
        .unwrap_or_default()
}
