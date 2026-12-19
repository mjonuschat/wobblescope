//! The only route from a session to `wobblescope-core`: one [`DatasetInput`] per recording.

use serde::{Deserialize, Serialize};
use wobblescope_core::RawSamples;
use wobblescope_core::axes_map::{AxesMapInput, AxesMapParams, AxesMapResult, Mounting};
use wobblescope_core::direction::Direction;
use wobblescope_core::eligibility::{
    Coverage, DatasetDecision, DatasetInput, Decision, Health, select_eligible,
};
use wobblescope_core::fit::{FitParams, sweep_max_freq, sweep_max_shaper_freq};
use wobblescope_core::vibrations::{
    ANCHOR_MARGIN_SECONDS, Grid, Kinematics, MeasuredCurve, StepInput, VibrationsParams,
    VibrationsResult, analyze_chip, constant_speed_stretches, stretch_window, worst_case,
};

use crate::SessionError;
use crate::meta::{
    AXES_MAP_DIRECTIONS, ChipMeta, Outcome, SegmentFile, SegmentMeta, SessionKind, SessionMeta,
    VibrationsRun, expected_speeds, undersampled_note,
};

/// Builds the `core` inputs for every recording of `direction`, segments in metadata order and each
/// segment's files in their recorded order.
///
/// Each input carries its chip's name, the segment's point position, the file's coverage and
/// the segment window. Its health is the file's own stored health, or the chip's when the file
/// has none. A chip whose observed rate is under half its nominal rate gets that as an
/// exclusion reason on every input. `include_override` is always `false`, and
/// [`apply_overrides`] sets it for the chips the user chose to include. `load` returns the
/// samples of one file, from a directory or from bytes fetched elsewhere; a file it cannot load,
/// or one holding a different number of samples than recorded, becomes an input with no samples
/// and the reason as its load error, which `core` reports as dropped or failed.
///
/// # Errors
/// A rule violation in `meta`.
pub fn dataset_inputs<F>(
    meta: &SessionMeta,
    direction: impl Into<Direction>,
    load: F,
) -> Result<Vec<DatasetInput>, SessionError>
where
    F: FnMut(&SegmentFile) -> Result<RawSamples, SessionError>,
{
    inputs_where(meta, direction.into(), None, load)
}

/// As [`dataset_inputs`], for the recordings of the chip named `chip` only: `load` is never
/// called for another chip's file. A name no chip carries gives no inputs.
///
/// # Errors
/// A rule violation in `meta`.
pub fn dataset_inputs_for_chip<F>(
    meta: &SessionMeta,
    direction: impl Into<Direction>,
    chip: &str,
    load: F,
) -> Result<Vec<DatasetInput>, SessionError>
where
    F: FnMut(&SegmentFile) -> Result<RawSamples, SessionError>,
{
    inputs_where(meta, direction.into(), Some(chip), load)
}

/// The probe point and the recordings of `chip` for belt A and belt B. The point is the one the
/// session's belt segments share, or 0 when it has none, whatever the chip recorded. Only the chip's files are
/// loaded.
///
/// # Errors
/// A rule violation in `meta`.
pub fn belt_inputs<F>(
    meta: &SessionMeta,
    chip: &str,
    mut load: F,
) -> Result<(usize, Option<DatasetInput>, Option<DatasetInput>), SessionError>
where
    F: FnMut(&SegmentFile) -> Result<RawSamples, SessionError>,
{
    let a = dataset_inputs_for_chip(meta, Direction::BELT_A, chip, &mut load)?
        .into_iter()
        .next();
    let b = dataset_inputs_for_chip(meta, Direction::BELT_B, chip, &mut load)?
        .into_iter()
        .next();
    let point = meta
        .segments
        .iter()
        .find(|s| s.axis == Direction::BELT_A || s.axis == Direction::BELT_B)
        .map_or(0, |s| s.point as usize);
    Ok((point, a, b))
}

fn inputs_where<F>(
    meta: &SessionMeta,
    direction: Direction,
    only_chip: Option<&str>,
    mut load: F,
) -> Result<Vec<DatasetInput>, SessionError>
where
    F: FnMut(&SegmentFile) -> Result<RawSamples, SessionError>,
{
    meta.validate()?;
    let mut inputs = Vec::new();
    for segment in meta.segments.iter().filter(|s| s.axis == direction) {
        for file in &segment.files {
            if only_chip.is_some_and(|c| meta.chips[file.chip as usize].name != c) {
                continue;
            }
            let loaded = load_checked(&mut load, file);
            inputs.push(recording_input(meta, segment, file, loaded));
        }
    }
    Ok(inputs)
}

/// The input for one recording. A recording that failed to load has no samples and carries the
/// reason as its `load_error`.
fn recording_input(
    meta: &SessionMeta,
    segment: &SegmentMeta,
    file: &SegmentFile,
    loaded: Result<RawSamples, SessionError>,
) -> DatasetInput {
    let chip = &meta.chips[file.chip as usize];
    let (samples, load_error) = match loaded {
        Ok(samples) => (samples, None),
        Err(e) => (RawSamples::default(), Some(e.to_string())),
    };
    DatasetInput {
        chip: chip.name.clone(),
        point: segment.point as usize,
        samples,
        health: file.health.unwrap_or(chip.health),
        coverage: file.coverage.clone(),
        include_override: false,
        window: segment.window.map(|w| w.start..w.end),
        exclusions: undersampled_note(chip.nominal_rate_hz, chip.observed_rate_hz)
            .into_iter()
            .collect(),
        load_error,
    }
}

/// Sets `include_override` on every input of the chips named in `chips`, which makes `core`
/// use a dataset that health or coverage would exclude and report it as overridden. A name no
/// input carries is ignored.
pub fn apply_overrides(inputs: &mut [DatasetInput], chips: &[String]) {
    for input in inputs {
        if chips.contains(&input.chip) {
            input.include_override = true;
        }
    }
}

/// `params` with what the session recorded about its sweep. When the sweep is known and `params`
/// sets no `max_freq`, the fit reads up to [`sweep_max_freq`] of the sweep end, and likewise the
/// shaper search up to [`sweep_max_shaper_freq`] when it sets no `max_shaper_freq`. The sweep rate
/// lets the damping ratio be estimated from a longer window when it sets no `sweep_rate`.
pub fn with_sweep(params: &FitParams, meta: &SessionMeta) -> FitParams {
    let mut params = params.clone();
    if let Some(sweep) = &meta.settings {
        params.max_freq = params.max_freq.or(Some(sweep_max_freq(sweep.freq_end)));
        params.max_shaper_freq = params
            .max_shaper_freq
            .or(Some(sweep_max_shaper_freq(sweep.freq_end)));
        params.sweep_rate = params.sweep_rate.or(Some(sweep.hz_per_sec));
    }
    params
}

/// What an axes-map analysis made of one chip.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(tag = "state")]
#[allow(
    clippy::large_enum_variant,
    reason = "short-lived per-chip values, one per accelerometer"
)]
pub enum AxesMapChip {
    /// The chip had all three recordings and they were analysed.
    Analysed {
        /// Chip name.
        chip: String,
        /// Worst capture health of the chip and its three recordings.
        health: Health,
        /// Notes behind the health value.
        health_notes: Vec<String>,
        /// The analysis.
        result: AxesMapResult,
    },
    /// The chip lacks a usable recording.
    Incomplete {
        /// Chip name.
        chip: String,
        /// The first missing piece.
        missing: String,
    },
    /// The analysis of the chip failed.
    Failed {
        /// Chip name.
        chip: String,
        /// Why.
        message: String,
    },
}

/// One chip of an axes-map session, ready for analysis or not.
#[allow(
    clippy::large_enum_variant,
    reason = "short-lived per-chip values, one per accelerometer"
)]
pub enum ChipCapture {
    /// All three recordings are present, complete and readable.
    Ready {
        /// The input for `analyze_axes_map`.
        input: AxesMapInput,
        /// Worst of the chip's health and its three recordings' health.
        health: Health,
        /// The chip's notes and the recordings' notes, without repeats.
        health_notes: Vec<String>,
    },
    /// The chip lacks a usable recording.
    Incomplete {
        /// Chip name.
        chip: String,
        /// The first missing piece.
        missing: String,
    },
}

const SEGMENT_LABELS: [&str; AXES_MAP_DIRECTIONS.len()] = ["X", "Y", "Z"];

/// The run settings of an axes-map session as analysis parameters.
///
/// # Errors
/// [`SessionError::Invalid`] when `meta` is not a valid axes-map session.
pub fn axes_map_params(meta: &SessionMeta) -> Result<AxesMapParams, SessionError> {
    meta.validate()?;
    let run = match (meta.kind(), &meta.axes_map_run) {
        (SessionKind::AxesMap, Some(run)) => run,
        _ => {
            return Err(SessionError::Invalid {
                field: "kind".to_owned(),
                reason: "not an axes-map session".to_owned(),
            });
        }
    };
    Ok(AxesMapParams {
        speed: run.max_velocity.map_or(run.speed, |v| run.speed.min(v)),
        accel: run.accel,
        max_z_velocity: run.max_z_velocity,
        max_z_accel: run.max_z_accel,
    })
}

/// Builds one [`ChipCapture`] per chip of an axes-map session, in the order of `meta.chips`.
///
/// A chip is `Ready` only when each of the three segments (X, Y, Z) has a file of that chip
/// with complete coverage. Otherwise it is `Incomplete`, naming the first missing piece: a
/// segment without a recording, the coverage's own description, or a recording `load` cannot
/// read or that holds a different number of samples than recorded. A bad recording affects its
/// chip only.
///
/// # Errors
/// A rule violation in `meta`, or `meta` is not an axes-map session.
pub fn axes_map_inputs<F>(meta: &SessionMeta, mut load: F) -> Result<Vec<ChipCapture>, SessionError>
where
    F: FnMut(&SegmentFile) -> Result<RawSamples, SessionError>,
{
    axes_map_params(meta)?;
    let mut out = Vec::with_capacity(meta.chips.len());
    for (index, chip) in meta.chips.iter().enumerate() {
        out.push(chip_capture(meta, index, chip, &mut load));
    }
    Ok(out)
}

fn chip_capture<F>(meta: &SessionMeta, index: usize, chip: &ChipMeta, load: &mut F) -> ChipCapture
where
    F: FnMut(&SegmentFile) -> Result<RawSamples, SessionError>,
{
    let incomplete = |missing: String| ChipCapture::Incomplete {
        chip: chip.name.clone(),
        missing,
    };
    let files = match complete_files(meta, index) {
        Ok(files) => files,
        Err(missing) => return incomplete(missing),
    };
    let segments = match load_segments(&files, load) {
        Ok(segments) => segments,
        Err(missing) => return incomplete(missing),
    };
    let (health, health_notes) = merged_health(chip, &files);
    ChipCapture::Ready {
        input: AxesMapInput {
            chip: chip.name.clone(),
            segments,
            windows: std::array::from_fn(|segment| {
                meta.segments
                    .get(segment)
                    .and_then(|s| s.window)
                    .map(|w| w.start..w.end)
            }),
            configured_map: chip.axes_map.clone(),
            mounting: if chip.mounting.as_deref() == Some("bed") {
                Mounting::Bed
            } else {
                Mounting::Toolhead
            },
        },
        health,
        health_notes,
    }
}

/// The chip's file of each segment, or the first missing piece.
fn complete_files(meta: &SessionMeta, chip: usize) -> Result<Vec<&SegmentFile>, String> {
    let mut files = Vec::with_capacity(AXES_MAP_DIRECTIONS.len());
    for (segment, label) in SEGMENT_LABELS.iter().enumerate() {
        let Some(file) = meta.find_file(chip as u32, segment) else {
            return Err(format!("the recording of the {label} move is missing"));
        };
        match &file.coverage {
            Coverage::Complete => files.push(file),
            Coverage::Incomplete { missing } => return Err(missing.clone()),
        }
    }
    Ok(files)
}

/// The recordings of the three files, or why one could not be read.
fn load_segments<F>(
    files: &[&SegmentFile],
    load: &mut F,
) -> Result<[RawSamples; AXES_MAP_DIRECTIONS.len()], String>
where
    F: FnMut(&SegmentFile) -> Result<RawSamples, SessionError>,
{
    let mut loaded = Vec::with_capacity(AXES_MAP_DIRECTIONS.len());
    for (file, label) in files.iter().zip(SEGMENT_LABELS) {
        let samples = load_checked(load, file)
            .map_err(|_| format!("the recording of the {label} move is missing or damaged"))?;
        loaded.push(samples);
    }
    let Ok(segments) = <[RawSamples; AXES_MAP_DIRECTIONS.len()]>::try_from(loaded) else {
        unreachable!("three files were loaded");
    };
    Ok(segments)
}

/// The worst health of the chip and its files, with their notes and no repeats.
fn merged_health(chip: &ChipMeta, files: &[&SegmentFile]) -> (Health, Vec<String>) {
    let mut health = chip.health;
    let mut health_notes: Vec<String> = Vec::new();
    let notes = chip
        .health_notes
        .iter()
        .chain(files.iter().flat_map(|f| &f.health_notes));
    for note in notes {
        if !health_notes.contains(note) {
            health_notes.push(note.clone());
        }
    }
    for file in files {
        if file.health == Some(Health::Degraded) {
            health = Health::Degraded;
        }
    }
    (health, health_notes)
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct ChipVibrations {
    pub chip: String,
    /// One decision per angle recording the chip made, in angle order.
    pub decisions: Vec<DatasetDecision>,
    /// Why the chip is left out of the worst case, also when that is because its analysis
    /// failed. `None` when it takes part.
    pub excluded: Option<String>,
    /// The chip's own profile. `None` when its data could not be analysed or an angle is missing.
    pub result: Option<VibrationsResult>,
    /// Why the chip's data could not be loaded or analysed.
    pub failure: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct VibrationsAnalysis {
    /// One entry per chip, in the order of `meta.chips`.
    pub per_chip: Vec<ChipVibrations>,
    /// The element-wise maximum over the chips that take part. `None` when none does or their
    /// grids cannot be combined.
    pub worst_case: Option<VibrationsResult>,
    /// `wobblescope-core` version that produced it.
    pub core_version: String,
}

fn invalid(field: &str, reason: impl Into<String>) -> SessionError {
    SessionError::Invalid {
        field: field.to_owned(),
        reason: reason.into(),
    }
}

/// The run, its planned angles in segment order and its kinematics. Without `angular_step` the
/// angles are the motor pair, which a session with fewer segments need not have all of.
fn vibrations_setup(
    meta: &SessionMeta,
) -> Result<(&VibrationsRun, Vec<f64>, Kinematics), SessionError> {
    meta.validate()?;
    let Some(run) = &meta.vibrations_run else {
        return Err(invalid("kind", "not a vibrations session"));
    };
    let (Some(angles), Some(kinematics)) =
        (run.planned_angles(), Kinematics::parse(&run.kinematics))
    else {
        return Err(invalid(
            "vibrations_run.kinematics",
            format!("unknown kinematics {}", run.kinematics),
        ));
    };
    Ok((run, angles, kinematics))
}

/// Why `segment` is not a complete recording of the run's speeds, or `None` when its steps match
/// `speeds` one for one and each step window is a finite, non-empty range.
fn incomplete_direction(segment: &SegmentMeta, speeds: &[f64]) -> Option<String> {
    if segment.steps.len() != speeds.len()
        || segment.steps.iter().zip(speeds).any(|(s, v)| s.speed != *v)
    {
        return Some("its steps are not the run's speeds".to_owned());
    }
    segment
        .steps
        .iter()
        .any(|s| {
            !(s.window.start.is_finite()
                && s.window.end.is_finite()
                && s.window.start < s.window.end)
        })
        .then(|| "a step window is unusable".to_owned())
}

/// The recording `file` holds, checked against the sample count the metadata records.
fn load_checked<F>(load: &mut F, file: &SegmentFile) -> Result<RawSamples, SessionError>
where
    F: FnMut(&SegmentFile) -> Result<RawSamples, SessionError>,
{
    let samples = load(file)?;
    if samples.len() == file.sample_count as usize {
        Ok(samples)
    } else {
        Err(SessionError::SampleCountMismatch {
            file: file.sample_file.clone(),
            expected: file.sample_count,
            found: samples.len(),
        })
    }
}

/// The steps of one chip, cut for analysis, and where the speeds stop.
#[derive(Debug, Clone, PartialEq)]
pub struct VibrationsInputs {
    /// The steps of the speeds whose constant-speed part is long enough, each with its stretches.
    pub steps: Vec<StepInput>,
    /// The highest speed in mm/s that was kept, set only when higher speeds were left out.
    pub analysed_up_to: Option<f64>,
}

/// A step window cut from its segment file, before its constant-speed part is found.
struct CutStep<'a> {
    angle: f64,
    speed: f64,
    stroke_mm: Option<f64>,
    file: &'a SegmentFile,
    samples: RawSamples,
}

/// The sample rate of a recording, `n / span`, which is how the spectrum code reads it.
fn recorded_rate(samples: &RawSamples) -> f64 {
    match (samples.t.first(), samples.t.last()) {
        (Some(first), Some(last)) => samples.t.len() as f64 / (last - first),
        _ => f64::NAN,
    }
}

/// The steps of `chip`: each step's window cut from its segment file (`start <= t < end`), the
/// segments in metadata order, reduced to the constant-speed part of each step. A segment's angle
/// is its direction in degrees for a run with an angular step, else segment 0 is the first angle
/// of the motor pair and segment 1 the second. A segment the chip has no file for gives no steps.
/// Only the chip's files are loaded.
///
/// A speed is left out, at every angle, when the model of the run puts less cruise in a move than
/// a Welch window of at least half the usual size needs, less one level bin for the end of motion
/// being found up to a bin early. The model and the chip's rate decide, so the speeds left out do
/// not depend on the angle: the rate is the chip's observed one, else that of its first step.
///
/// # Errors
/// `meta` is not a vibrations session or has unknown kinematics, a file cannot be loaded or
/// holds a different number of samples than recorded, a step window cannot be cut from it, or the
/// constant-speed part of a step that should have one cannot be found in its samples.
pub fn vibrations_inputs<F>(
    meta: &SessionMeta,
    chip: &str,
    mut load: F,
) -> Result<VibrationsInputs, SessionError>
where
    F: FnMut(&SegmentFile) -> Result<RawSamples, SessionError>,
{
    let (run, angles, _) = vibrations_setup(meta)?;
    let cut = cut_steps(meta, chip, (run, &angles), &mut load)?;
    let observed = meta
        .chips
        .iter()
        .find(|c| c.name == chip)
        .and_then(|c| c.observed_rate_hz);
    let Some(rate) = observed.or_else(|| cut.first().map(|c| recorded_rate(&c.samples))) else {
        return Ok(VibrationsInputs {
            steps: Vec::new(),
            analysed_up_to: None,
        });
    };
    reduce_steps(cut, run, rate)
}

/// Each step window of the chip's files, cut from its samples, in segment order.
fn cut_steps<'a, F>(
    meta: &'a SessionMeta,
    chip: &str,
    (run, angles): (&VibrationsRun, &[f64]),
    load: &mut F,
) -> Result<Vec<CutStep<'a>>, SessionError>
where
    F: FnMut(&SegmentFile) -> Result<RawSamples, SessionError>,
{
    let mut cut = Vec::new();
    for (index, segment) in meta.segments.iter().enumerate() {
        let Some(angle) = segment_angle(run, angles, index, segment)? else {
            break;
        };
        let Some(file) = segment
            .files
            .iter()
            .find(|f| meta.chips[f.chip as usize].name == chip)
        else {
            continue;
        };
        let samples = load_checked(load, file)?;
        for step in &segment.steps {
            let range = samples
                .window(step.window.start..step.window.end)
                .map_err(|e| invalid(&file.sample_file, e.to_string()))?;
            cut.push(CutStep {
                angle,
                speed: step.speed,
                stroke_mm: step.stroke_mm,
                file,
                samples: samples.slice(range),
            });
        }
    }
    Ok(cut)
}

/// The angle of a segment in degrees, or `None` once a run without an angular step has no
/// planned angle left.
fn segment_angle(
    run: &VibrationsRun,
    angles: &[f64],
    index: usize,
    segment: &SegmentMeta,
) -> Result<Option<f64>, SessionError> {
    if run.angular_step.is_some() {
        let degrees = segment
            .axis
            .degrees()
            .ok_or_else(|| invalid("segments", "a segment is not at a bed angle"))?;
        return Ok(Some(degrees));
    }
    Ok(angles.get(index).copied())
}

/// Reduces each cut step to its constant-speed part, leaving out the speeds too short for a
/// Welch window at `rate`.
fn reduce_steps(
    cut: Vec<CutStep<'_>>,
    run: &VibrationsRun,
    rate: f64,
) -> Result<VibrationsInputs, SessionError> {
    let mut steps = Vec::with_capacity(cut.len());
    let mut left_out = false;
    for step in cut {
        match reduce_step(step, run, rate)? {
            Some(input) => steps.push(input),
            None => left_out = true,
        }
    }
    let analysed_up_to = left_out
        .then(|| steps.iter().map(|s| s.speed).reduce(f64::max))
        .flatten();
    Ok(VibrationsInputs {
        steps,
        analysed_up_to,
    })
}

/// The constant-speed part of one step, or `None` when the model of the run puts too little
/// cruise in the move for a Welch window at `rate`.
fn reduce_step(
    step: CutStep<'_>,
    run: &VibrationsRun,
    rate: f64,
) -> Result<Option<StepInput>, SessionError> {
    let CutStep {
        angle,
        speed,
        stroke_mm,
        file,
        samples,
    } = step;
    let profile = run.move_profile_for(speed, stroke_mm);
    let shortest = ((profile.cruise_s - ANCHOR_MARGIN_SECONDS) * rate) as usize;
    if stretch_window(rate, shortest).is_none() {
        return Ok(None);
    }
    let named = |reason: String| {
        invalid(
            &file.sample_file,
            format!("the step at {angle} degrees and {speed} mm/s: {reason}"),
        )
    };
    let stretches =
        constant_speed_stretches(&samples, &profile).map_err(|e| named(e.to_string()))?;
    if stretches.is_empty() {
        return Err(named("no constant-speed part found".to_owned()));
    }
    Ok(Some(StepInput {
        angle,
        speed,
        samples,
        stretches,
    }))
}

/// Analyses every chip of a complete vibrations session and the worst case over the chips that
/// take part.
///
/// A chip takes part when each measured direction has a recording and the eligibility rules leave
/// them all in, which they do not for poor health, coverage or an undersampled rate.
/// `include_excluded` lets them take part anyway. A
/// chip left out still gets its own profile when its data can be analysed. A file `load`
/// cannot read, or a profile that cannot be computed, is that chip's `failure` and no other
/// chip's. The worst case is `None` when no chip takes part or their grids differ.
///
/// # Errors
/// `meta` is not a vibrations session, is not complete, or has unknown kinematics. A session with
/// an `angular_step` is not complete without the `Complete` outcome and every planned segment.
pub fn analyze_vibrations<F>(
    meta: &SessionMeta,
    max_freq: f64,
    include_excluded: bool,
    mut load: F,
) -> Result<VibrationsAnalysis, SessionError>
where
    F: FnMut(&SegmentFile) -> Result<RawSamples, SessionError>,
{
    let (run, angles, kinematics) = vibrations_setup(meta)?;
    let stepped = run.angular_step.is_some();
    if meta.outcome != Outcome::Complete || (stepped && meta.segments.len() < angles.len()) {
        return Err(invalid(
            "outcome",
            "the vibrations session is incomplete and cannot be analysed",
        ));
    }
    let plan = AnalysisPlan {
        meta,
        angles,
        speeds: expected_speeds(run),
        stepped,
        include_excluded,
        params: VibrationsParams {
            max_freq,
            kinematics,
        },
    };

    let mut per_chip = Vec::with_capacity(meta.chips.len());
    let mut worst = WorstCase::default();
    for chip in &meta.chips {
        per_chip.push(plan.analyse_chip(&chip.name, &mut load, &mut worst));
    }
    Ok(VibrationsAnalysis {
        per_chip,
        worst_case: worst.finish(&plan.params),
        core_version: wobblescope_core::CORE_VERSION.to_owned(),
    })
}

/// What a vibrations analysis needs besides the chip it looks at.
struct AnalysisPlan<'a> {
    meta: &'a SessionMeta,
    angles: Vec<f64>,
    speeds: Vec<f64>,
    stepped: bool,
    include_excluded: bool,
    params: VibrationsParams,
}

/// The angle recordings of one chip, sorted by what they can contribute.
#[derive(Default)]
struct ChipRecordings {
    inputs: Vec<DatasetInput>,
    recorded_angles: Vec<f64>,
    missing_angles: Vec<f64>,
    unusable_angles: Vec<String>,
}

impl ChipRecordings {
    fn complete(&self) -> bool {
        self.missing_angles.is_empty() && self.unusable_angles.is_empty()
    }
}

/// The grids of the chips that take part in the worst case. The chips share one grid, so they
/// share the speed it stops at.
#[derive(Default)]
struct WorstCase {
    grids: Vec<(Grid, Vec<MeasuredCurve>)>,
    cutoff: Option<f64>,
    above_range: f64,
}

impl WorstCase {
    fn add(&mut self, profile: &VibrationsResult) {
        if self.grids.is_empty() {
            self.cutoff = profile.analysed_up_to;
        }
        self.above_range = self.above_range.max(profile.above_range_share);
        self.grids.push((
            Grid {
                angles: profile.angles.clone(),
                speeds: profile.speeds.clone(),
                data: profile.grid.clone(),
            },
            profile.measured.clone(),
        ));
    }

    fn finish(self, params: &VibrationsParams) -> Option<VibrationsResult> {
        let grid_refs: Vec<(&Grid, &[MeasuredCurve])> = self
            .grids
            .iter()
            .map(|(grid, measured)| (grid, measured.as_slice()))
            .collect();
        let mut worst = worst_case(&grid_refs, params);
        if let Some(worst) = &mut worst {
            worst.analysed_up_to = self.cutoff;
            worst.above_range_share = self.above_range;
        }
        worst
    }
}

impl AnalysisPlan<'_> {
    /// The decisions need only metadata, so the inputs are made without the samples.
    fn recordings(&self, chip: &str) -> ChipRecordings {
        let mut rec = ChipRecordings::default();
        for (segment, angle) in self.angles.iter().enumerate() {
            let recording = self.meta.segments.get(segment).and_then(|s| {
                dataset_inputs_for_chip(self.meta, s.axis, chip, |_| Ok(RawSamples::default()))
                    .ok()?
                    .into_iter()
                    .next()
                    .map(|input| (s, input))
            });
            let Some((s, mut input)) = recording else {
                rec.missing_angles.push(*angle);
                continue;
            };
            if let Some(why) = self
                .stepped
                .then(|| incomplete_direction(s, &self.speeds))
                .flatten()
            {
                rec.unusable_angles.push(format!("{angle} degrees: {why}"));
                continue;
            }
            input.include_override = self.include_excluded;
            rec.inputs.push(input);
            rec.recorded_angles.push(*angle);
        }
        rec
    }

    fn analyse_chip<F>(&self, chip: &str, load: &mut F, worst: &mut WorstCase) -> ChipVibrations
    where
        F: FnMut(&SegmentFile) -> Result<RawSamples, SessionError>,
    {
        let rec = self.recordings(chip);
        let (_, eligibility) = select_eligible(&rec.inputs);
        let decisions = eligibility.decisions;
        let mut excluded = exclusion_reasons(&rec, &decisions);

        let (mut result, mut failure) = (None, None);
        if rec.complete() {
            match self.profile(chip, load) {
                Ok(profile) => result = Some(profile),
                Err(reason) => failure = Some(reason),
            }
        }
        if let (Some(reason), None) = (&failure, &excluded) {
            excluded = Some(format!("left out of All chips: {reason}"));
        }
        if let (Some(profile), None) = (&result, &excluded) {
            worst.add(profile);
        }
        ChipVibrations {
            chip: chip.to_owned(),
            decisions,
            excluded,
            result,
            failure,
        }
    }

    fn profile<F>(&self, chip: &str, load: &mut F) -> Result<VibrationsResult, String>
    where
        F: FnMut(&SegmentFile) -> Result<RawSamples, SessionError>,
    {
        let inputs = vibrations_inputs(self.meta, chip, load).map_err(|e| e.to_string())?;
        if inputs.steps.is_empty() {
            return Err(
                "no step has a constant-speed part long enough for a Welch window".to_owned(),
            );
        }
        let mut profile = analyze_chip(&inputs.steps, &self.params).map_err(|e| e.to_string())?;
        profile.analysed_up_to = inputs.analysed_up_to;
        Ok(profile)
    }
}

/// Why the chip is left out of the worst case, or `None` when every angle is recorded and
/// eligible.
fn exclusion_reasons(rec: &ChipRecordings, decisions: &[DatasetDecision]) -> Option<String> {
    let mut reasons: Vec<String> = rec
        .missing_angles
        .iter()
        .map(|angle| format!("no recording at {angle} degrees"))
        .collect();
    reasons.extend(rec.unusable_angles.iter().cloned());
    for (decision, angle) in decisions.iter().zip(&rec.recorded_angles) {
        if decision.decision == Decision::Excluded {
            reasons.push(format!("{angle} degrees: {}", decision.reasons.join(", ")));
        }
    }
    (!reasons.is_empty()).then(|| reasons.join("; "))
}
