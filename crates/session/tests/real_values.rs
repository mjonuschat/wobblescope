//! The value checks must stay quiet on healthy captures: the real recordings from ADXL345 and
//! LIS2DW chips, with moves and sweeps, are the reference for how steady a good sensor reads.
#![allow(clippy::disallowed_types, clippy::disallowed_methods)]

use std::path::Path;

use wobblescope_core::RawSamples;
use wobblescope_core::signal::value_problems;

fn parse(text: &str) -> RawSamples {
    let mut samples = RawSamples::default();
    for line in text.lines() {
        let values: Vec<f64> = line
            .split(',')
            .filter_map(|part| part.trim().parse().ok())
            .collect();
        if let [t, x, y, z] = values[..] {
            samples.t.push(t);
            samples.x.push(x);
            samples.y.push(y);
            samples.z.push(z);
        }
    }
    samples
}

#[test]
fn real_captures_from_healthy_chips_have_no_value_problems() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../core/tests/data/real");
    let mut checked = 0;
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if !path.to_string_lossy().ends_with(".csv.zst") {
            continue;
        }
        let bytes = std::fs::read(&path).unwrap();
        let text = String::from_utf8(zstd_decode(&bytes)).unwrap();
        let problems = value_problems(&parse(&text));
        assert!(problems.is_empty(), "{}: {problems:?}", path.display());
        checked += 1;
    }
    assert!(checked >= 20, "only {checked} captures found");
}

fn zstd_decode(bytes: &[u8]) -> Vec<u8> {
    use std::io::Read;
    let mut out = Vec::new();
    structured_zstd::decoding::StreamingDecoder::new(bytes)
        .read_to_end(&mut out)
        .unwrap();
    out
}
