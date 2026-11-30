#![allow(dead_code)]

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

pub const MAGIC: &[u8; 8] = b"AURUMPK1";
pub const TRAILER: u64 = 24;

pub struct Payload {
    pub stub_len: u64,
    pub payload_len: u64,
    pub total: u64,
}

pub fn read(exe: &Path) -> Option<Payload> {
    let mut file = File::open(exe).ok()?;
    let len = file.metadata().ok()?.len();
    if len < TRAILER {
        return None;
    }
    file.seek(SeekFrom::Start(len - TRAILER)).ok()?;
    let mut tail = [0u8; 24];
    file.read_exact(&mut tail).ok()?;
    if &tail[16..24] != MAGIC {
        return None;
    }
    let payload_len = u64::from_le_bytes(tail[0..8].try_into().ok()?);
    let total = u64::from_le_bytes(tail[8..16].try_into().ok()?);
    if payload_len + TRAILER > len {
        return None;
    }
    Some(Payload { stub_len: len - TRAILER - payload_len, payload_len, total })
}

pub fn trailer(payload_len: u64, total: u64) -> [u8; 24] {
    let mut out = [0u8; 24];
    out[0..8].copy_from_slice(&payload_len.to_le_bytes());
    out[8..16].copy_from_slice(&total.to_le_bytes());
    out[16..24].copy_from_slice(MAGIC);
    out
}
