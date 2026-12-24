//! The columns of a version 2 sample file. A sensor gives few distinct readings at an almost
//! steady rate, so an acceleration column is stored as a table of its values plus the change of
//! the table index from sample to sample, and the timestamps as steps in microseconds. Numbers
//! that do not suit that are stored plain, so every `f64` comes back with the same bits.

use std::io::Read;

use wobblescope_core::RawSamples;

use super::{map_io, read_column};
use crate::SessionError;

/// `n` values as `f64`.
const PLAIN: u8 = 0;
/// The entry count as `u32`, the entries as `f64`, then `n` index changes as `u16`.
const TABLE: u8 = 1;
/// The first timestamp in microseconds as `i64`, then `n - 1` steps as `u32`.
const MICROSECONDS: u8 = 2;

/// Every index of a table fits a `u16`.
const MAX_ENTRIES: usize = 1 << 16;
/// Up to here an `f64` holds every whole number.
const MAX_EXACT_MICROS: f64 = (1u64 << 53) as f64;

pub(super) fn write_columns(samples: &RawSamples, payload: &mut Vec<u8>) {
    match to_micros(&samples.t) {
        Some((first, steps)) => {
            payload.push(MICROSECONDS);
            payload.extend_from_slice(&first.to_le_bytes());
            write_grouped(steps.iter().map(|s| s.to_le_bytes()), payload);
        }
        None => write_plain(&samples.t, payload),
    }
    for column in [&samples.x, &samples.y, &samples.z] {
        match table_of(column) {
            Some(table) => write_table(column, &table, payload),
            None => write_plain(column, payload),
        }
    }
}

/// Reads the four columns of `n` samples each.
pub(super) fn read_columns(stream: &mut impl Read, n: usize) -> Result<RawSamples, SessionError> {
    let t = match read_array(stream)? {
        [PLAIN] => read_plain(stream, n)?,
        [MICROSECONDS] => read_micros(stream, n)?,
        [form] => return Err(unknown_form(form)),
    };
    let mut acceleration = || match read_array(stream)? {
        [PLAIN] => read_plain(stream, n),
        [TABLE] => read_table(stream, n),
        [form] => Err(unknown_form(form)),
    };
    Ok(RawSamples {
        t,
        x: acceleration()?,
        y: acceleration()?,
        z: acceleration()?,
    })
}

fn unknown_form(form: u8) -> SessionError {
    SessionError::Corrupt(format!("a column has the unknown form {form}"))
}

fn write_plain(column: &[f64], payload: &mut Vec<u8>) {
    payload.push(PLAIN);
    for v in column {
        payload.extend_from_slice(&v.to_le_bytes());
    }
}

fn read_plain(stream: &mut impl Read, n: usize) -> Result<Vec<f64>, SessionError> {
    let mut column = Vec::new();
    read_column(stream, n, &mut column)?;
    Ok(column)
}

/// The first timestamp in microseconds and the zigzag-coded steps after it. `None` when there is
/// no sample, a timestamp would not decode to the same bits, or a step does not fit.
fn to_micros(t: &[f64]) -> Option<(i64, Vec<u32>)> {
    let micros = t
        .iter()
        .map(|&t| whole_micros(t))
        .collect::<Option<Vec<i64>>>()?;
    let steps = micros
        .windows(2)
        .map(|w| {
            let step = w[1] - w[0];
            u32::try_from((step << 1) ^ (step >> 63)).ok()
        })
        .collect::<Option<Vec<u32>>>()?;
    Some((*micros.first()?, steps))
}

fn whole_micros(t: f64) -> Option<i64> {
    let nearest = (t * 1e6).round();
    if !nearest.is_finite() || nearest.abs() > MAX_EXACT_MICROS {
        return None;
    }
    // Compared through the integer, which cannot hold the sign of `-0.0`.
    let micros = nearest as i64;
    (from_micros(micros).to_bits() == t.to_bits()).then_some(micros)
}

fn from_micros(micros: i64) -> f64 {
    micros as f64 / 1e6
}

fn read_micros(stream: &mut impl Read, n: usize) -> Result<Vec<f64>, SessionError> {
    let Some(steps) = n.checked_sub(1) else {
        return Err(SessionError::Corrupt(
            "a time column in microseconds has no samples".to_owned(),
        ));
    };
    let mut now = i64::from_le_bytes(read_array(stream)?);
    let steps = read_grouped(stream, steps)?;
    let mut t = Vec::with_capacity(n);
    t.push(from_micros(now));
    for step in steps {
        let step = u32::from_le_bytes(step);
        let step = i64::from(step >> 1) ^ -i64::from(step & 1);
        now = now
            .checked_add(step)
            .ok_or_else(|| SessionError::Corrupt("a timestamp is out of range".to_owned()))?;
        t.push(from_micros(now));
    }
    Ok(t)
}

/// The distinct values of `column` in ascending order, by their bits. `None` when there are too
/// many, or when the table would take more space than the plain values.
fn table_of(column: &[f64]) -> Option<Vec<f64>> {
    let mut table = column.to_vec();
    table.sort_unstable_by(f64::total_cmp);
    table.dedup_by_key(|v| v.to_bits());
    let plain = 8 * column.len();
    let compact = 4 + 8 * table.len() + 2 * column.len();
    (table.len() <= MAX_ENTRIES && compact < plain).then_some(table)
}

fn write_table(column: &[f64], table: &[f64], payload: &mut Vec<u8>) {
    payload.push(TABLE);
    payload.extend_from_slice(&(table.len() as u32).to_le_bytes());
    for v in table {
        payload.extend_from_slice(&v.to_le_bytes());
    }
    let mut previous = 0u16;
    let changes: Vec<[u8; 2]> = column
        .iter()
        .map(|v| {
            let index = table
                .binary_search_by(|entry| entry.total_cmp(v))
                .expect("the table holds every value of the column") as u16;
            let change = index.wrapping_sub(previous) as i16;
            previous = index;
            (((change << 1) ^ (change >> 15)) as u16).to_le_bytes()
        })
        .collect();
    write_grouped(changes.iter().copied(), payload);
}

fn read_table(stream: &mut impl Read, n: usize) -> Result<Vec<f64>, SessionError> {
    let entries = u32::from_le_bytes(read_array(stream)?) as usize;
    if entries == 0 || entries > MAX_ENTRIES {
        return Err(SessionError::Corrupt(format!(
            "a value table has {entries} entries"
        )));
    }
    let table = read_plain(stream, entries)?;
    let mut index = 0u16;
    read_grouped(stream, n)?
        .map(|change| {
            let change = u16::from_le_bytes(change);
            index = index.wrapping_add((change >> 1) ^ (change & 1).wrapping_neg());
            table
                .get(usize::from(index))
                .copied()
                .ok_or_else(|| SessionError::Corrupt(format!("value {index} is outside its table")))
        })
        .collect()
}

/// Writes byte 0 of every value, then byte 1 of every value, and so on. The high bytes hardly
/// change, so side by side they compress to almost nothing.
fn write_grouped<const W: usize>(
    values: impl Iterator<Item = [u8; W]> + Clone,
    payload: &mut Vec<u8>,
) {
    for byte in 0..W {
        payload.extend(values.clone().map(|v| v[byte]));
    }
}

/// Reads `n` values written by [`write_grouped`]. The buffer grows only as data arrives.
fn read_grouped<const W: usize>(
    stream: &mut impl Read,
    n: usize,
) -> Result<impl Iterator<Item = [u8; W]>, SessionError> {
    let mut bytes = Vec::new();
    stream
        .take((W * n) as u64)
        .read_to_end(&mut bytes)
        .map_err(map_io)?;
    if bytes.len() < W * n {
        return Err(SessionError::Truncated);
    }
    Ok((0..n).map(move |i| std::array::from_fn(|byte| bytes[byte * n + i])))
}

fn read_array<const N: usize>(stream: &mut impl Read) -> Result<[u8; N], SessionError> {
    let mut bytes = [0; N];
    stream.read_exact(&mut bytes).map_err(map_io)?;
    Ok(bytes)
}
