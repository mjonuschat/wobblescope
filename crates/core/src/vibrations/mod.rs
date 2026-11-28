//! The vibrations profile, computed the way Shake&Tune's `vibrations_computation.py` computes it
//! (at the commit pinned in `docs/specs/shaketune-deviations.md`).

mod analysis;
mod correct;
mod cruise;
mod grid;
mod holdout;
mod motor;
mod steps;
mod worst;
mod zones;

pub use crate::resonance::{MechanicalParams, estimate_damping_above};
pub use analysis::{
    MeasuredCurve, MotorResult, StepEnergy, VibrationsParams, VibrationsResult, analyze_chip,
    analyze_chip_as_reference,
};
pub use correct::{Measured, corrected_grid, corrected_value};
pub use cruise::{
    ANCHOR_MARGIN_SECONDS, MoveProfile, constant_speed_stretches, full_window_seconds,
    stretch_window,
};
pub use grid::{
    EnergyByAngleSpeed, Grid, Kinematics, Model, SpeedCurves, angle_powers, direction_speed_grid,
    direction_speed_grid_as_reference, speed_powers, speed_powers_as_reference, symmetry,
    symmetry_as_reference,
};
pub use holdout::{HoldoutScore, holdout_scores, median};
pub use motor::{PsdByAngleSpeed, motor_profiles, motor_profiles_by_angle};
pub use steps::{StepInput, StepPsd, step_psds};
pub use worst::worst_case;
pub use zones::{
    Zone, filter_and_split_zones, filter_and_split_zones_as_reference, low_energy_zones,
    low_energy_zones_as_reference, low_energy_zones_circular,
};
