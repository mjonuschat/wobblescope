//! The speed and angle surface where the line below the lowest measured speed goes negative.

use wobblescope_core::vibrations::{
    EnergyByAngleSpeed, Kinematics, Model, direction_speed_grid, direction_speed_grid_as_reference,
};

const MAIN: [f64; 2] = [0.0, 90.0];
const SPEEDS: [f64; 4] = [10.0, 20.0, 30.0, 40.0];

/// Energy that rises with speed, so the line through the two lowest speeds is below zero at 0.
fn rising() -> EnergyByAngleSpeed {
    let curve = |scale: f64| -> Vec<(f64, f64)> {
        SPEEDS.iter().map(|s| (*s, scale * (s - 5.0))).collect()
    };
    vec![(0.0, curve(1.0)), (90.0, curve(2.0))]
}

#[test]
fn the_surface_is_never_negative_but_shake_and_tunes_is() {
    let grid = direction_speed_grid(&rising(), Kinematics::Cartesian, MAIN);
    assert!(grid.data.iter().flatten().all(|v| *v >= 0.0));

    let reference = direction_speed_grid_as_reference(&rising(), Kinematics::Cartesian, MAIN);
    assert!(
        reference.data.iter().flatten().any(|v| *v < 0.0),
        "the fixture needs a negative reference cell"
    );
}

#[test]
fn a_value_that_was_not_negative_is_unchanged() {
    let clamped = Model::new(&rising(), Kinematics::Cartesian, MAIN);
    let reference = Model::new_as_reference(&rising(), Kinematics::Cartesian, MAIN);
    let mut same = 0;
    let mut raised = 0;
    for angle in (0..360).map(f64::from) {
        for speed in [2.0, 10.0, 25.0, 40.0] {
            let (got, want) = (clamped.value(angle, speed), reference.value(angle, speed));
            if want >= 0.0 {
                assert_eq!(got, want);
                same += 1;
            } else {
                assert_eq!(got, 0.0);
                raised += 1;
            }
        }
    }
    assert!(same > 0 && raised > 0);
}

#[test]
fn the_model_agrees_with_its_grid() {
    let model = Model::new(&rising(), Kinematics::Cartesian, MAIN);
    let grid = direction_speed_grid(&rising(), Kinematics::Cartesian, MAIN);
    assert_eq!(model.value(grid.angles[3], grid.speeds[2]), grid.data[3][2]);
}
