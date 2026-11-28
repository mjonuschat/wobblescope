//! The direction and speed grid of the vibrations profile and the curves read off it:
//! `_compute_dir_speed_spectrogram`, `_compute_angle_powers`, `_compute_speed_powers` and
//! `_compute_symmetry_analysis` of Shake&Tune's `VibrationsComputation`.

use crate::numeric::{convolve_same, linspace};

/// Energy of every step: for each measured angle in degrees, the `(speed, energy)` pairs of its
/// steps in the order they were recorded.
pub type EnergyByAngleSpeed = Vec<(f64, Vec<(f64, f64)>)>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kinematics {
    /// The motors are the X and Y axes. Also CoreXZ, whose tested axes are X and Y.
    Cartesian,
    /// The motors drive the diagonals.
    CoreXy,
}

impl Kinematics {
    /// The kinematics Shake&Tune accepts: `cartesian`, `corexz`, `corexy` and their `limited_`
    /// forms. `None` for anything else.
    pub fn parse(name: &str) -> Option<Self> {
        match name {
            "cartesian" | "limited_cartesian" | "corexz" | "limited_corexz" => {
                Some(Self::Cartesian)
            }
            "corexy" | "limited_corexy" => Some(Self::CoreXy),
            _ => None,
        }
    }

    /// The two angles in degrees that must be measured: the directions of the two motors.
    pub fn main_angles(self) -> [f64; 2] {
        match self {
            Self::Cartesian => [0.0, 90.0],
            Self::CoreXy => [45.0, 135.0],
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Grid {
    /// 720 angles in degrees from 0 up to but not including 360.
    pub angles: Vec<f64>,
    /// `6 * N` speeds in mm/s from the lowest to the highest measured one, for `N` measured speeds.
    pub speeds: Vec<f64>,
    /// One row per angle, one column per speed.
    pub data: Vec<Vec<f64>>,
}

const ANGLE_COUNT: usize = 720;
const SPEEDS_PER_MEASURED: usize = 6;
/// Rows added at each end of the angle powers before smoothing.
const ANGLE_PAD: usize = 9;
const ANGLE_SMOOTHING: usize = 15;
/// Shake&Tune's width of the speed average in grid points.
const SPEED_SMOOTHING_POINTS_AS_REFERENCE: usize = 15;
/// Width in mm/s of the speed average: the fifteen grid points Shake&Tune uses on the grid of a
/// default run (speeds 2 to 200 mm/s in steps of 2, so 600 points over 198 mm/s).
const SPEED_SMOOTHING_MM_S: f64 = SPEED_SMOOTHING_POINTS_AS_REFERENCE as f64 * (198.0 / 599.0);

/// Shake&Tune's `get_interpolated_vibrations`: the energy at `speed`, interpolated linearly
/// between the two measured speeds around it, or extrapolated from the first or last pair.
/// `measured` holds the sorted measured speeds, `energy` the energy at each of them.
pub(crate) fn interpolated(measured: &[f64], energy: &[f64], speed: f64) -> f64 {
    let at = measured.partition_point(|s| *s < speed);
    let idx = at.max(1).min(measured.len() - 1);
    let (lower, upper) = (idx.saturating_sub(1), idx);
    energy[lower]
        + (speed - measured[lower]) * (energy[upper] - energy[lower])
            / (measured[upper] - measured[lower])
}

/// The model of the vibrations profile: the energy measured on the two motor directions projected
/// onto any direction of travel and speed. [`direction_speed_grid`] samples it.
///
/// Only the motor angles give it its speeds, so measuring other directions never changes its
/// speed axis.
#[derive(Debug, Clone)]
pub struct Model {
    kinematics: Kinematics,
    measured: Vec<f64>,
    /// The energy at each of `measured` for each motor angle, zero where the speed is missing.
    by_main: [Vec<f64>; 2],
    /// Whether the modelled energy is raised to zero where the line through the two lowest
    /// speeds, extended below them, would go negative.
    clamp_zero: bool,
}

impl Model {
    /// `energy` must hold both `main` angles with at least two distinct speeds overall (the caller
    /// checks, as Shake&Tune does before this step). A speed missing at an angle counts as zero
    /// energy, as in Shake&Tune. Angles other than `main` are ignored.
    ///
    /// Below the lowest measured speed the energy continues along the line through the two
    /// lowest, which can go below zero, so the modelled energy is never less than zero.
    pub fn new(energy: &EnergyByAngleSpeed, k: Kinematics, main: [f64; 2]) -> Model {
        Self::build(energy, k, main, true)
    }

    /// [`Model::new`] as Shake&Tune computes it, with the modelled energy left negative where the
    /// line goes below zero. For the tests that compare the numbers with its own; the app does not
    /// use it.
    pub fn new_as_reference(energy: &EnergyByAngleSpeed, k: Kinematics, main: [f64; 2]) -> Model {
        Self::build(energy, k, main, false)
    }

    fn build(
        energy: &EnergyByAngleSpeed,
        k: Kinematics,
        main: [f64; 2],
        clamp_zero: bool,
    ) -> Model {
        let mut measured: Vec<f64> = energy
            .iter()
            .filter(|(angle, _)| main.contains(angle))
            .flat_map(|(_, by_speed)| by_speed.iter().map(|(speed, _)| *speed))
            .collect();
        measured.sort_by(f64::total_cmp);
        measured.dedup();
        let by_main = main.map(|angle| {
            measured
                .iter()
                .map(|speed| {
                    energy
                        .iter()
                        .find(|(a, _)| *a == angle)
                        .and_then(|(_, by_speed)| by_speed.iter().find(|(s, _)| s == speed))
                        .map_or(0.0, |(_, e)| *e)
                })
                .collect::<Vec<f64>>()
        });
        Model {
            kinematics: k,
            measured,
            by_main,
            clamp_zero,
        }
    }

    pub fn speed_axis(&self) -> Vec<f64> {
        linspace(
            self.measured[0],
            self.measured[self.measured.len() - 1],
            self.measured.len() * SPEEDS_PER_MEASURED,
        )
    }

    /// The modelled energy at `angle_degrees` and `speed`. Only a model from
    /// [`Model::new_as_reference`] can give a negative value.
    pub fn value(&self, angle_degrees: f64, speed: f64) -> f64 {
        let radians = angle_degrees.to_radians();
        self.value_at(radians.sin(), radians.cos(), speed)
    }

    fn value_at(&self, sin: f64, cos: f64, speed: f64) -> f64 {
        let sqrt_2_inv = 1.0 / 2.0_f64.sqrt();
        let (speed_1, speed_2) = match self.kinematics {
            Kinematics::Cartesian => ((speed * cos).abs(), (speed * sin).abs()),
            Kinematics::CoreXy => (
                (speed * (cos + sin) * sqrt_2_inv).abs(),
                (speed * (cos - sin) * sqrt_2_inv).abs(),
            ),
        };
        let energy = interpolated(&self.measured, &self.by_main[0], speed_1)
            + interpolated(&self.measured, &self.by_main[1], speed_2);
        if self.clamp_zero {
            energy.max(0.0)
        } else {
            energy
        }
    }
}

pub(crate) fn row_angles() -> Vec<f64> {
    (0..ANGLE_COUNT)
        .map(|i| i as f64 * 360.0 / ANGLE_COUNT as f64)
        .collect()
}

/// The grid angles as Shake&Tune samples them: `linspace(0, 360, 720)`, which contains both 0
/// and 360.
pub(crate) fn row_angles_as_reference() -> Vec<f64> {
    linspace(0.0, 360.0, ANGLE_COUNT)
}

/// Projects the energy measured on the two motor directions onto every direction of travel: the
/// [`Model`] sampled at 720 angles and `6 * N` speeds.
///
/// The angles run every half degree from 0 up to but not including 360, so no direction is
/// sampled twice.
pub fn direction_speed_grid(energy: &EnergyByAngleSpeed, k: Kinematics, main: [f64; 2]) -> Grid {
    grid_at_angles(Model::new(energy, k, main), row_angles())
}

/// [`direction_speed_grid`] with the angles Shake&Tune samples. For the tests that compare the
/// numbers with its own; the app does not use it.
pub fn direction_speed_grid_as_reference(
    energy: &EnergyByAngleSpeed,
    k: Kinematics,
    main: [f64; 2],
) -> Grid {
    grid_at_angles(
        Model::new_as_reference(energy, k, main),
        row_angles_as_reference(),
    )
}

fn grid_at_angles(model: Model, angles: Vec<f64>) -> Grid {
    let speeds = model.speed_axis();
    let data = angles
        .iter()
        .map(|angle| {
            let radians = angle.to_radians();
            let (sin, cos) = (radians.sin(), radians.cos());
            speeds
                .iter()
                .map(|speed| model.value_at(sin, cos, *speed))
                .collect()
        })
        .collect();
    Grid {
        angles,
        speeds,
        data,
    }
}

/// The energy of every direction: the trapezoid integral of each row over the speed index (unit
/// spacing), smoothed with a moving average of 15 rows.
///
/// For the grid to read as circular, 9 rows from each end are copied to the other before the
/// average and cut off after it, so each end is smoothed with the rows across 0 degrees.
pub fn angle_powers(grid: &Grid) -> Vec<f64> {
    let powers: Vec<f64> = grid
        .data
        .iter()
        .map(|row| row.windows(2).map(|w| (w[0] + w[1]) / 2.0).sum())
        .collect();
    let n = powers.len();
    let mut extended = powers[n - ANGLE_PAD..].to_vec();
    extended.extend_from_slice(&powers);
    extended.extend_from_slice(&powers[..ANGLE_PAD]);
    let kernel = vec![1.0 / ANGLE_SMOOTHING as f64; ANGLE_SMOOTHING];
    let smoothed = convolve_same(&extended, &kernel);
    smoothed[ANGLE_PAD..smoothed.len() - ANGLE_PAD].to_vec()
}

#[derive(Debug, Clone, PartialEq)]
pub struct SpeedCurves {
    pub min: Vec<f64>,
    pub max: Vec<f64>,
    /// Variance over all directions, rescaled so that its maximum equals the maximum of `max`.
    pub variance: Vec<f64>,
    /// `max` times `variance`, the figure peaks and quiet speeds are read from.
    pub metric: Vec<f64>,
}

/// Replicates the end values `width / 2` times on each side, then averages `width` points
/// (`mode='valid'`). `width` is odd.
fn pad_and_smooth(values: &[f64], width: usize) -> Vec<f64> {
    debug_assert!(width % 2 == 1, "the average is centred on a point");
    let half = width / 2;
    let mut padded = vec![values[0]; half];
    padded.extend_from_slice(values);
    padded.extend(std::iter::repeat_n(values[values.len() - 1], half));
    let kernel = 1.0 / width as f64;
    padded
        .windows(width)
        .map(|w| w.iter().map(|v| v * kernel).sum())
        .collect()
}

/// The width of the speed average in grid points: [`SPEED_SMOOTHING_MM_S`] for the grid's speed
/// step, rounded to an odd count of at least one.
fn smoothing_points(grid: &Grid) -> usize {
    let step = grid.speeds[1] - grid.speeds[0];
    let points = ((SPEED_SMOOTHING_MM_S / step).round() as usize).max(1);
    points | 1
}

/// Minimum, maximum and variance over the directions for every speed, and the metric built from
/// them, each smoothed with a moving average over [`SPEED_SMOOTHING_MM_S`] padded with its end
/// values. The grid needs at least two speeds.
pub fn speed_powers(grid: &Grid) -> SpeedCurves {
    speed_curves(grid, smoothing_points(grid))
}

/// [`speed_powers`] as Shake&Tune computes it: the average spans 15 grid points, so its width in
/// mm/s depends on the speed step. For the tests that compare the numbers with its own; the app
/// does not use it.
pub fn speed_powers_as_reference(grid: &Grid) -> SpeedCurves {
    speed_curves(grid, SPEED_SMOOTHING_POINTS_AS_REFERENCE)
}

fn speed_curves(grid: &Grid, width: usize) -> SpeedCurves {
    let columns = grid.speeds.len();
    let rows = grid.data.len() as f64;
    let column = |c: usize| grid.data.iter().map(move |row| row[c]);
    let min: Vec<f64> = (0..columns)
        .map(|c| column(c).fold(f64::INFINITY, f64::min))
        .collect();
    let max: Vec<f64> = (0..columns)
        .map(|c| column(c).fold(f64::NEG_INFINITY, f64::max))
        .collect();
    let variance: Vec<f64> = (0..columns)
        .map(|c| {
            let mean = column(c).sum::<f64>() / rows;
            column(c).map(|v| (v - mean) * (v - mean)).sum::<f64>() / rows
        })
        .collect();
    let max_of = |v: &[f64]| v.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let (variance_max, max_max) = (max_of(&variance), max_of(&max));
    let variance: Vec<f64> = variance
        .iter()
        .map(|v| v / variance_max * max_max)
        .collect();
    let metric: Vec<f64> = max.iter().zip(&variance).map(|(m, v)| m * v).collect();
    SpeedCurves {
        min: pad_and_smooth(&min, width),
        max: pad_and_smooth(&max, width),
        variance: pad_and_smooth(&variance, width),
        metric: pad_and_smooth(&metric, width),
    }
}

/// `numpy.corrcoef(x, y)[0, 1]`.
fn corrcoef(x: &[f64], y: &[f64]) -> f64 {
    let n = x.len() as f64;
    let (mean_x, mean_y) = (x.iter().sum::<f64>() / n, y.iter().sum::<f64>() / n);
    let (mut sxx, mut syy, mut sxy) = (0.0, 0.0, 0.0);
    for (a, b) in x.iter().zip(y) {
        let (da, db) = (a - mean_x, b - mean_y);
        sxx += da * da;
        syy += db * db;
        sxy += da * db;
    }
    let (cxx, cyy, cxy) = (sxx / (n - 1.0), syy / (n - 1.0), sxy / (n - 1.0));
    let r = cxy / cxx.sqrt() / cyy.sqrt();
    if r.is_nan() { r } else { r.clamp(-1.0, 1.0) }
}

/// How alike the grid looks on the two sides of the midpoint of the two motor angles, as a score
/// of 0 to 100: `100 * correlation^0.75 + 10`, clipped to that range.
///
/// The two sections are the quarter turn (180 rows) before the midpoint and the one after it, in
/// the same order, so one is the other rotated by 90 degrees and not mirrored. A negative
/// correlation scores 0. A flat section gives no correlation and the score is NaN.
pub fn symmetry(grid: &Grid, main: [f64; 2]) -> f64 {
    score(grid, main, false)
}

/// [`symmetry`] as Shake&Tune computes it. For the tests that compare the numbers with its
/// own; the app does not use it.
///
/// The score is capped at 100 but never raised to 0, because Shake&Tune calls
/// `np.clip(0, 100, x)` with its arguments in the wrong order. An anti-correlated grid raises
/// a negative number to a fractional power and gives NaN.
pub fn symmetry_as_reference(grid: &Grid, main: [f64; 2]) -> f64 {
    score(grid, main, true)
}

fn score(grid: &Grid, main: [f64; 2], reference: bool) -> f64 {
    let total = grid.angles.len();
    let half = total / 2;
    let extended: Vec<&Vec<f64>> = grid.data[total - half..].iter().chain(&grid.data).collect();
    let midpoint = (main[0] + main[1]) / 2.0;
    let split = (midpoint * (total as f64 / 360.0) + half as f64) as usize;
    let segment = half / 2;
    let flatten = |rows: &[&Vec<f64>]| -> Vec<f64> {
        rows.iter().flat_map(|row| row.iter().copied()).collect()
    };
    let first = flatten(&extended[split - segment..split]);
    let second = flatten(&extended[split..split + segment]);
    let correlation = corrcoef(&first, &second);
    if !reference && correlation < 0.0 {
        return 0.0;
    }
    let biased = 100.0 * correlation.powf(0.75) + 10.0;
    if reference {
        if biased.is_nan() {
            biased
        } else {
            biased.min(100.0)
        }
    } else if biased.is_nan() {
        biased
    } else {
        biased.clamp(0.0, 100.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn anticorrelated_grid() -> Grid {
        // Section one is 0..180 down the rows, section two is its negation: correlation -1.
        let mut data = vec![vec![0.0]; ANGLE_COUNT];
        for k in 0..180 {
            data[(630 + k) % ANGLE_COUNT][0] = k as f64;
            data[90 + k][0] = -(k as f64);
        }
        Grid {
            angles: linspace(0.0, 360.0, ANGLE_COUNT),
            speeds: vec![1.0],
            data,
        }
    }

    #[test]
    fn symmetry_of_anticorrelated_grid_is_not_nan() {
        assert_eq!(symmetry(&anticorrelated_grid(), [0.0, 90.0]), 0.0);
    }

    #[test]
    fn symmetry_is_clipped_to_100() {
        let mut data = vec![vec![0.0]; ANGLE_COUNT];
        for k in 0..180 {
            data[(630 + k) % ANGLE_COUNT][0] = k as f64;
            data[90 + k][0] = k as f64;
        }
        let grid = Grid {
            angles: linspace(0.0, 360.0, ANGLE_COUNT),
            speeds: vec![1.0],
            data,
        };
        assert_eq!(symmetry(&grid, [0.0, 90.0]), 100.0);
        assert_eq!(symmetry_as_reference(&grid, [0.0, 90.0]), 100.0);
    }

    #[test]
    fn symmetry_as_reference_of_anticorrelated_grid_is_nan() {
        assert!(symmetry_as_reference(&anticorrelated_grid(), [0.0, 90.0]).is_nan());
    }

    #[test]
    fn row_angles_run_every_half_degree_without_repeating_zero() {
        let angles = row_angles();
        assert_eq!(angles.len(), ANGLE_COUNT);
        assert_eq!(angles[0], 0.0);
        assert_eq!(angles[1], 0.5);
        assert_eq!(*angles.last().unwrap(), 359.5);
        assert!(angles.windows(2).all(|w| w[1] - w[0] == 0.5));
    }

    #[test]
    fn reference_row_angles_contain_both_zero_and_360() {
        let angles = row_angles_as_reference();
        assert_eq!(angles.len(), ANGLE_COUNT);
        assert_eq!(angles[0], 0.0);
        assert_eq!(*angles.last().unwrap(), 360.0);
        assert!((angles[1] - 360.0 / 719.0).abs() < 1e-12);
    }

    #[test]
    fn kinematics_names_map_as_shaketune_maps_them() {
        assert_eq!(
            Kinematics::parse("limited_corexz"),
            Some(Kinematics::Cartesian)
        );
        assert_eq!(
            Kinematics::parse("corexy").unwrap().main_angles(),
            [45.0, 135.0]
        );
        assert_eq!(Kinematics::parse("delta"), None);
    }
}
