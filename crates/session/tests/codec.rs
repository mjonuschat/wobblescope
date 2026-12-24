#[macro_use]
mod common;

use common::{beacon, log, parse_csv, real};
use structured_zstd::encoding::{CompressionLevel, FrameCompressor};
use wobblescope_core::RawSamples;
use wobblescope_session::SessionError;
use wobblescope_session::codec::{MAX_SAMPLES, decode_samples, encode_samples};

/// zstd-compresses `payload` as one frame with a content checksum, like the real encoder.
fn frame(payload: &[u8]) -> Vec<u8> {
    let mut fc = FrameCompressor::new(CompressionLevel::Default);
    fc.set_content_checksum(true);
    fc.set_source(payload);
    fc.set_drain(Vec::new());
    fc.compress();
    fc.take_drain().unwrap()
}

/// A payload header: magic, version, claimed sample count.
fn header(magic: &[u8; 8], version: u32, n: u64) -> Vec<u8> {
    let mut p = magic.to_vec();
    p.extend_from_slice(&version.to_le_bytes());
    p.extend_from_slice(&n.to_le_bytes());
    p
}

fn payload_of(s: &RawSamples) -> Vec<u8> {
    let mut p = header(b"WSSAMPLE", 1, s.len() as u64);
    for col in [&s.t, &s.x, &s.y, &s.z] {
        for v in col.iter() {
            p.extend_from_slice(&v.to_le_bytes());
        }
    }
    p
}

fn ramp(n: usize) -> RawSamples {
    let mut s = RawSamples::default();
    for i in 0..n {
        s.t.push(41230.322878 + i as f64 * 0.000313);
        s.x.push((i as f64 * 0.37).sin() * 300.0);
        s.y.push((i as f64 * 0.11).cos() * 250.0);
        s.z.push(-9806.022374 + (i % 7) as f64);
    }
    s
}

/// The decompressed payload of a sample file.
fn payload(bytes: &[u8]) -> Vec<u8> {
    use std::io::Read;
    let mut out = Vec::new();
    structured_zstd::decoding::StreamingDecoder::new(bytes)
        .read_to_end(&mut out)
        .unwrap();
    out
}

const PLAIN: u8 = 0;
const TABLE: u8 = 1;
const MICROSECONDS: u8 = 2;

/// The form byte of each column of a version 2 file, in the order `t`, `x`, `y`, `z`.
fn forms(bytes: &[u8]) -> [u8; 4] {
    let p = payload(bytes);
    assert_eq!(p[8..12], 2u32.to_le_bytes());
    let n = u64::from_le_bytes(p[12..20].try_into().unwrap()) as usize;
    let mut at = 20;
    let forms = std::array::from_fn(|_| {
        let form = p[at];
        at += 1 + match form {
            PLAIN => 8 * n,
            TABLE => {
                let entries = u32::from_le_bytes(p[at + 1..at + 5].try_into().unwrap());
                4 + 8 * entries as usize + 2 * n
            }
            MICROSECONDS => 8 + 4 * (n - 1),
            other => panic!("form {other}"),
        };
        form
    });
    assert_eq!(at, p.len());
    forms
}

/// The columns of a version 1 payload, read without the decoder under test.
fn columns_of_version_1(payload: &[u8]) -> RawSamples {
    assert_eq!(payload[8..12], 1u32.to_le_bytes());
    let (values, _) = payload[20..].as_chunks::<8>();
    let values: Vec<f64> = values.iter().map(|c| f64::from_le_bytes(*c)).collect();
    let n = values.len() / 4;
    RawSamples {
        t: values[..n].to_vec(),
        x: values[n..2 * n].to_vec(),
        y: values[2 * n..3 * n].to_vec(),
        z: values[3 * n..].to_vec(),
    }
}

fn assert_bits(a: &RawSamples, b: &RawSamples) {
    let bits = |c: &[f64]| c.iter().map(|v| v.to_bits()).collect::<Vec<_>>();
    assert!(bits(&a.t) == bits(&b.t), "t differs");
    assert!(bits(&a.x) == bits(&b.x), "x differs");
    assert!(bits(&a.y) == bits(&b.y), "y differs");
    assert!(bits(&a.z) == bits(&b.z), "z differs");
}

/// Encodes `s`, checks that it decodes to the same bits, and returns the form of each column.
fn round_trip(s: &RawSamples) -> [u8; 4] {
    let bytes = encode_samples(s).unwrap();
    assert_bits(&decode_samples(&bytes).unwrap(), s);
    forms(&bytes)
}

/// A recording with `x` as given, zeros on the other axes and whole-microsecond times.
fn with_x(x: Vec<f64>) -> RawSamples {
    let n = x.len();
    RawSamples {
        t: (0..n).map(|i| (1_000_000 + 313 * i) as f64 / 1e6).collect(),
        x,
        y: vec![0.0; n],
        z: vec![0.0; n],
    }
}

/// A recording of zeros at the times `t`.
fn with_t(t: &[f64]) -> RawSamples {
    let zeros = vec![0.0; t.len()];
    RawSamples {
        t: t.to_vec(),
        x: zeros.clone(),
        y: zeros.clone(),
        z: zeros,
    }
}

/// Both zeros, both infinities and two NaNs that differ in their bits.
fn special_values() -> [f64; 6] {
    [
        0.0,
        -0.0,
        f64::INFINITY,
        f64::NEG_INFINITY,
        f64::from_bits(0x7ff8_0000_0000_0001),
        f64::from_bits(0xfff8_0000_0000_0002),
    ]
}

parity_test! {
    fn six_decimal_klipper_values_round_trip_bit_exactly() {
        let s = parse_csv(
            "#time,accel_x,accel_y,accel_z\n\
             41230.322878,148.041188,296.082377,-9806.022374\n\
             41230.323190,222.061783,0.000000,-9729.412825\n",
        );
        let back = decode_samples(&encode_samples(&s).unwrap()).unwrap();
        assert_bits(&back, &s);
        assert_eq!(back.z[0], -9806.022374);
    }
}

parity_test! {
    fn real_capture_round_trips_equal() {
        let s = real("ws_x_adxl345");
        let bytes = encode_samples(&s).unwrap();
        let raw = 20 + 32 * s.len();
        log(&format!(
            "ws_x_adxl345: {} samples, {raw} payload bytes -> {} compressed ({:.2}x)",
            s.len(),
            bytes.len(),
            raw as f64 / bytes.len() as f64
        ));
        assert_eq!(decode_samples(&bytes).unwrap(), s);
    }
}

parity_test! {
    fn zero_samples_round_trip_to_empty() {
        let back = decode_samples(&encode_samples(&RawSamples::default()).unwrap()).unwrap();
        assert!(back.is_empty());
    }
}

parity_test! {
    fn unequal_column_lengths_fail_to_encode() {
        let mut s = ramp(10);
        s.x.pop();
        assert!(matches!(encode_samples(&s), Err(SessionError::MismatchedColumns)));
    }
}

parity_test! {
    fn wrong_magic_is_rejected() {
        let mut p = payload_of(&ramp(4));
        p[7] = b'X';
        assert!(matches!(decode_samples(&frame(&p)), Err(SessionError::BadMagic)));
    }
}

parity_test! {
    fn newer_sample_version_is_rejected_with_the_version() {
        let mut p = payload_of(&ramp(4));
        p[8..12].copy_from_slice(&3u32.to_le_bytes());
        assert!(matches!(
            decode_samples(&frame(&p)),
            Err(SessionError::UnsupportedSampleVersion { found: 3 })
        ));
    }
}

parity_test! {
    fn absurd_claimed_counts_are_rejected_before_any_column_is_read() {
        for n in [u64::MAX, MAX_SAMPLES as u64 + 1] {
            let p = header(b"WSSAMPLE", 1, n);
            assert!(
                matches!(decode_samples(&frame(&p)), Err(SessionError::TooManySamples { claimed }) if claimed == n),
                "n = {n}"
            );
        }
    }
}

parity_test! {
    fn truncated_files_are_errors_never_ok() {
        let bytes = encode_samples(&ramp(1000)).unwrap();
        for cut in [0, 10, bytes.len() / 2, bytes.len() - 1] {
            assert!(decode_samples(&bytes[..cut]).is_err(), "cut at {cut}");
        }
    }
}

parity_test! {
    fn a_flipped_byte_is_an_error() {
        let mut bytes = encode_samples(&ramp(1000)).unwrap();
        let mid = bytes.len() / 2;
        bytes[mid] ^= 0xFF;
        assert!(decode_samples(&bytes).is_err());
    }
}

parity_test! {
    fn bytes_after_the_last_column_are_trailing_data() {
        let mut p = payload_of(&ramp(10));
        p.extend_from_slice(&[0u8; 8]);
        assert!(matches!(decode_samples(&frame(&p)), Err(SessionError::TrailingData)));
    }
}

parity_test! {
    fn a_payload_one_sample_short_is_truncated() {
        let mut p = payload_of(&ramp(1000));
        p.truncate(p.len() - 8);
        assert!(matches!(decode_samples(&frame(&p)), Err(SessionError::Truncated)));
    }
}

parity_test! {
    fn csv_text_is_not_a_sample_file() {
        assert!(decode_samples(b"#time,accel_x,accel_y,accel_z\n1.0,2.0,3.0,4.0\n").is_err());
    }
}

parity_test! {
    fn a_frame_after_the_frame_is_trailing_data() {
        let mut bytes = encode_samples(&ramp(10)).unwrap();
        bytes.extend_from_slice(&encode_samples(&ramp(10)).unwrap());
        assert!(decode_samples(&bytes).is_err());
    }
}

parity_test! {
    fn a_frame_declaring_a_huge_window_is_rejected_before_decoding() {
        // magic, descriptor (checksum flag, not single-segment), window descriptor for 128 MiB,
        // one empty last raw block, and a zero checksum.
        let hostile = [
            0x28, 0xB5, 0x2F, 0xFD, 0x04, 0x88, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        ];
        assert!(matches!(
            decode_samples(&hostile),
            Err(SessionError::WindowTooLarge { requested, .. }) if requested == 128 << 20
        ));
    }
}

parity_test! {
    fn a_damaged_checksum_trailer_is_an_error() {
        let mut bytes = encode_samples(&ramp(1000)).unwrap();
        let last = bytes.len() - 1;
        bytes[last] ^= 0x01;
        assert!(matches!(decode_samples(&bytes), Err(SessionError::Corrupt(_))));
    }
}

parity_test! {
    fn a_frame_without_a_content_checksum_is_rejected() {
        let mut fc = FrameCompressor::new(CompressionLevel::Default);
        fc.set_content_checksum(false);
        let payload = payload_of(&ramp(100));
        fc.set_source(payload.as_slice());
        fc.set_drain(Vec::new());
        fc.compress();
        let unchecked = fc.take_drain().unwrap();
        assert!(matches!(decode_samples(&unchecked), Err(SessionError::MissingChecksum)));
    }
}

/// Compresses `payload` as one frame, with or without the content checksum.
fn frame_with(payload: &[u8], checksum: bool) -> Vec<u8> {
    let mut fc = FrameCompressor::new(CompressionLevel::Default);
    fc.set_content_checksum(checksum);
    fc.set_source(payload);
    fc.set_drain(Vec::new());
    fc.compress();
    fc.take_drain().unwrap()
}

parity_test! {
    fn a_skippable_frame_prefix_cannot_hide_a_missing_checksum() {
        let mut bytes = vec![0x50, 0x2A, 0x4D, 0x18, 0, 0, 0, 0];
        bytes.extend(frame_with(&payload_of(&ramp(100)), false));
        assert!(decode_samples(&bytes).is_err());
    }
}

parity_test! {
    fn an_appended_empty_frame_is_rejected() {
        let mut bytes = encode_samples(&ramp(10)).unwrap();
        bytes.extend(frame_with(&[], true));
        assert!(decode_samples(&bytes).is_err());
    }
}

parity_test! {
    fn columns_in_a_second_unchecked_frame_are_rejected() {
        let payload = payload_of(&ramp(100));
        let mut bytes = frame_with(&payload[..20], true);
        bytes.extend(frame_with(&payload[20..], false));
        assert!(decode_samples(&bytes).is_err());
    }
}

parity_test! {
    fn new_files_are_version_2() {
        let p = payload(&encode_samples(&ramp(10)).unwrap());
        assert_eq!(p[8..12], 2u32.to_le_bytes());
    }
}

parity_test! {
    fn a_version_1_file_from_an_older_daemon_still_decodes() {
        for file in beacon() {
            let expected = columns_of_version_1(&payload(file));
            assert!(expected.len() > 6000);
            assert_bits(&decode_samples(file).unwrap(), &expected);
        }
    }
}

parity_test! {
    fn real_captures_use_the_compact_forms() {
        for name in ["ws_x_adxl345", "ws_x_ebb36"] {
            assert_eq!(round_trip(&real(name)), [MICROSECONDS, TABLE, TABLE, TABLE], "{name}");
        }
    }
}

parity_test! {
    fn beacon_values_use_the_table_and_its_exact_times_stay_plain() {
        for file in beacon() {
            let s = columns_of_version_1(&payload(file));
            assert_eq!(round_trip(&s), [PLAIN, TABLE, TABLE, TABLE]);
        }
    }
}

parity_test! {
    fn real_captures_take_at_most_40_percent_of_version_1() {
        let sizes = |s: &RawSamples| (encode_samples(s).unwrap().len(), frame(&payload_of(s)).len());
        let (new, old) = sizes(&real("ws_x_adxl345"));
        log(&format!("ws_x_adxl345: {old} -> {new} bytes"));
        assert!(new * 100 <= old * 40, "{old} -> {new}");

        let (mut new, mut old) = (0, 0);
        for file in beacon() {
            let mut s = columns_of_version_1(&payload(file));
            for t in &mut s.t {
                *t = (*t * 1e6).round() / 1e6;
            }
            let (a, b) = sizes(&s);
            new += a;
            old += b;
        }
        log(&format!("beacon: {old} -> {new} bytes"));
        assert!(new * 100 <= old * 40, "{old} -> {new}");
    }
}

parity_test! {
    fn the_table_holds_65536_distinct_values() {
        // Neighbouring samples jump between the two ends of the table.
        let x = (0..131_072).map(|i| f64::from(if i % 2 == 0 { i / 2 } else { 65_535 - i / 2 }));
        assert_eq!(round_trip(&with_x(x.collect()))[1], TABLE);
    }
}

parity_test! {
    fn one_more_distinct_value_is_stored_plain() {
        // The table would still be the smaller form here, so only the limit rules it out.
        let x = (0..140_000).map(|i| f64::from((i / 2) % 65_537));
        assert_eq!(round_trip(&with_x(x.collect()))[1], PLAIN);
    }
}

parity_test! {
    fn a_few_distinct_samples_are_stored_plain() {
        assert_eq!(round_trip(&with_x(vec![1.5, 2.5, 3.5]))[1], PLAIN);
    }
}

parity_test! {
    fn special_values_round_trip_through_the_table() {
        assert_eq!(round_trip(&with_x(special_values().repeat(100)))[1], TABLE);
    }
}

parity_test! {
    fn special_values_round_trip_plain() {
        assert_eq!(round_trip(&with_x(special_values().to_vec()))[1], PLAIN);
    }
}

parity_test! {
    fn a_stuck_sensor_round_trips() {
        assert_eq!(round_trip(&with_x(vec![0.0; 1000]))[1], TABLE);
    }
}

parity_test! {
    fn times_that_need_plain() {
        for t in [[1.000_000_1, 1.000_313], [1.0, 3000.0], [-0.0, 1.0], [f64::NAN, 1.0]] {
            assert_eq!(round_trip(&with_t(&t))[0], PLAIN, "{t:?}");
        }
    }
}

parity_test! {
    fn backward_and_late_times_use_microseconds() {
        for t in [&[2.0, 1.5, 1.75][..], &[10_000_000.000_001, 10_000_000.000_314], &[1.0]] {
            assert_eq!(round_trip(&with_t(t))[0], MICROSECONDS, "{t:?}");
        }
    }
}

fn assert_corrupt(payload: &[u8]) {
    let result = decode_samples(&frame(payload));
    assert!(
        matches!(result, Err(SessionError::Corrupt(_))),
        "{result:?}"
    );
}

/// A version 2 payload of `n` samples up to the end of a plain `t` column of zeros.
fn up_to_x(n: usize) -> Vec<u8> {
    let mut p = header(b"WSSAMPLE", 2, n as u64);
    p.push(PLAIN);
    p.extend(vec![0; 8 * n]);
    p
}

parity_test! {
    fn an_unknown_form_is_corrupt() {
        let mut p = header(b"WSSAMPLE", 2, 1);
        p.push(9);
        assert_corrupt(&p);
    }
}

parity_test! {
    fn a_form_the_column_does_not_allow_is_corrupt() {
        let mut t = header(b"WSSAMPLE", 2, 1);
        t.push(TABLE);
        assert_corrupt(&t);
        let mut x = up_to_x(1);
        x.push(MICROSECONDS);
        assert_corrupt(&x);
    }
}

parity_test! {
    fn microseconds_without_samples_is_corrupt() {
        let mut p = header(b"WSSAMPLE", 2, 0);
        p.push(MICROSECONDS);
        assert_corrupt(&p);
    }
}

parity_test! {
    fn a_table_size_out_of_range_is_corrupt() {
        for entries in [0u32, 65_537] {
            let mut p = up_to_x(1);
            p.push(TABLE);
            p.extend(entries.to_le_bytes());
            assert_corrupt(&p);
        }
    }
}

parity_test! {
    fn an_index_outside_the_table_is_corrupt() {
        let mut p = up_to_x(1);
        p.push(TABLE);
        p.extend(1u32.to_le_bytes());
        p.extend(1.5f64.to_le_bytes());
        p.extend(2u16.to_le_bytes());
        assert_corrupt(&p);
    }
}

parity_test! {
    fn a_running_time_that_overflows_is_corrupt() {
        let mut p = header(b"WSSAMPLE", 2, 2);
        p.push(MICROSECONDS);
        p.extend(i64::MAX.to_le_bytes());
        p.extend(2u32.to_le_bytes());
        assert_corrupt(&p);
    }
}

parity_test! {
    fn version_2_cut_anywhere_is_truncated() {
        let bytes = encode_samples(&with_x([1.0, 2.0].repeat(5))).unwrap();
        assert_eq!(forms(&bytes), [MICROSECONDS, TABLE, TABLE, TABLE]);
        let p = payload(&bytes);
        for cut in 20..p.len() {
            let result = decode_samples(&frame(&p[..cut]));
            assert!(matches!(result, Err(SessionError::Truncated)), "cut at {cut}: {result:?}");
        }
    }
}
