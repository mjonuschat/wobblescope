# Changelog

All notable changes to this project are documented in this file. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- Live view shows each accelerometer axis' noise, as RMS acceleration and as noise density in µg/√Hz.

### Changed

- Live view remembers which accelerometers you turned on and starts streaming them again on your next visit.
- The signal strips in Live view show their scale, and on auto the three axes of an accelerometer share one.

## [0.6.0] - 2026-12-25

### Changed

- New recordings take about a third of the space, so they open faster over a slow network. Existing sessions and saved results still open. Older versions of Wobblescope cannot open recordings made with this version.

## [0.5.1] - 2026-12-22

### Fixed

- A printer without a `[resonance_tester]` section now says so on the setup page, instead of failing a shaper or belt test with "could not seal".
- A test whose `TEST_RESONANCES` runs no sweep fails with that reason.
- A segment that cannot be saved no longer stops the finished segments from being saved.

## [0.5.0] - 2026-12-19

### Added

- Export a result as a PNG or PDF report on one A3 landscape page:
  - resonance results, from the session and result pages
  - vibrations profiles
  - belts comparisons
  - axes maps
- Sessions record the steppers' settings, and reports show them.
- A warning when a chip's reading of gravity varies over seconds.
- Sensor faults and analyses that cannot run are explained in the result box.
- A vibrations step shows its target speed while it runs.
- A tooltip on the session download button.

### Changed

- Analysis is faster, and a session's two axes are analysed in parallel.

### Fixed

- One segment without a move no longer stops the other segments from being used.
- Chart legends no longer overlap zoom buttons, curves or labels.
- A combined pick names its chips.

[Unreleased]: https://github.com/mjonuschat/wobblescope/compare/v0.6.0...HEAD
[0.6.0]: https://github.com/mjonuschat/wobblescope/compare/v0.5.1...v0.6.0
[0.5.1]: https://github.com/mjonuschat/wobblescope/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/mjonuschat/wobblescope/compare/v0.4.5...v0.5.0
