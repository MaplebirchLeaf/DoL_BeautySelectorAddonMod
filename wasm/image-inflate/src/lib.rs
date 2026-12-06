use std::{iter, slice};

const FIELDS: usize = 6;

/// Reserve the reusable workspace for the browser's lifetime.
#[no_mangle]
pub extern "C" fn reserve(size: usize) -> *mut u8 {
    Box::into_raw(vec![0u32; size.div_ceil(4)].into_boxed_slice()) as *mut u8
}

/// Each row contains input offset/length, output offset/length, CRC32, and status.
///
/// # Safety
/// Supply disjoint, initialized buffers within the reserved workspace: `count * FIELDS`
/// aligned `u32` values for `rows`, and byte slices of `input_len` and `output_len`.
#[no_mangle]
pub unsafe extern "C" fn inflate_batch(
    rows: *mut u32,
    count: usize,
    input: *const u8,
    input_len: usize,
    output: *mut u8,
    output_len: usize,
) {
    let rows = slice::from_raw_parts_mut(rows, count * FIELDS);
    let input = slice::from_raw_parts(input, input_len);
    let output = slice::from_raw_parts_mut(output, output_len);
    for row in rows.chunks_exact_mut(FIELDS) {
        row[5] = 0;
        let [start, size, dest, capacity, crc, ..] = row else {
            continue;
        };
        let (start, size, dest, capacity) = (
            *start as usize,
            *size as usize,
            *dest as usize,
            *capacity as usize,
        );
        let Some(source) = input.get(start..start.saturating_add(size)) else {
            continue;
        };
        let Some(target) = output.get_mut(dest..dest.saturating_add(capacity)) else {
            continue;
        };
        let length = miniz_oxide::inflate::decompress_slice_iter_to_slice(
            target,
            iter::once(source),
            false,
            false,
        );
        if length == Ok(capacity) && crc32fast::hash(target) == *crc {
            row[5] = 1;
        }
    }
}
