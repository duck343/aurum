use std::fs::{self, File};
use std::io::{self, BufReader, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

use crate::payload::Payload;
use crate::system;

pub struct Options {
    pub dir: PathBuf,
    pub system: bool,
}

struct Counting<R, F: FnMut(u64)> {
    inner: R,
    seen: u64,
    report: F,
}

impl<R: Read, F: FnMut(u64)> Read for Counting<R, F> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let n = self.inner.read(buf)?;
        self.seen += n as u64;
        (self.report)(self.seen);
        Ok(n)
    }
}

fn retry<T>(mut run: impl FnMut() -> io::Result<T>) -> io::Result<T> {
    let mut last = None;
    for attempt in 0..20 {
        match run() {
            Ok(value) => return Ok(value),
            Err(error) => last = Some(error),
        }
        std::thread::sleep(Duration::from_millis(150 + attempt * 50));
    }
    Err(last.unwrap_or_else(|| io::Error::other("retry")))
}

fn sibling(dir: &Path, suffix: &str) -> PathBuf {
    let name = dir.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "Aurum".into());
    dir.with_file_name(format!("{name}.{suffix}"))
}

fn dir_size(dir: &Path) -> u64 {
    let mut total = 0;
    let mut stack = vec![dir.to_path_buf()];
    while let Some(next) = stack.pop() {
        if let Ok(entries) = fs::read_dir(&next) {
            for entry in entries.flatten() {
                match entry.metadata() {
                    Ok(meta) if meta.is_dir() => stack.push(entry.path()),
                    Ok(meta) => total += meta.len(),
                    Err(_) => {}
                }
            }
        }
    }
    total
}

pub fn install(exe: &Path, payload: &Payload, options: &Options, mut progress: impl FnMut(f32)) -> io::Result<()> {
    let target = &options.dir;
    if target.is_dir() && !target.join(system::APP_EXE).exists() && fs::read_dir(target)?.next().is_some() {
        return Err(io::Error::other("target folder is in use by something else"));
    }
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    let staging = sibling(target, "new");
    if staging.exists() {
        retry(|| fs::remove_dir_all(&staging))?;
    }
    fs::create_dir_all(&staging)?;
    let mut file = File::open(exe)?;
    file.seek(SeekFrom::Start(payload.stub_len))?;
    let compressed = BufReader::with_capacity(1 << 20, file.take(payload.payload_len));
    let mut decoder = zstd::stream::read::Decoder::with_buffer(compressed)?;
    decoder.window_log_max(27)?;
    let total = payload.total.max(1) as f32;
    let mut last = -1i32;
    let counting = Counting {
        inner: decoder,
        seen: 0,
        report: |seen| {
            let step = ((seen as f32 / total).min(1.0) * 900.0) as i32;
            if step != last {
                last = step;
                progress(step as f32 / 1000.0);
            }
        },
    };
    let mut archive = tar::Archive::new(counting);
    archive.set_preserve_permissions(false);
    archive.set_overwrite(true);
    archive.unpack(&staging)?;
    drop(archive);
    if !staging.join(system::APP_EXE).exists() {
        return Err(io::Error::other("payload without Aurum.exe"));
    }
    let mut stub = File::open(exe)?.take(payload.stub_len);
    let mut uninstaller = File::create(staging.join(system::UNINSTALLER))?;
    io::copy(&mut stub, &mut uninstaller)?;
    uninstaller.flush()?;
    drop(uninstaller);
    progress(0.93);
    let old = sibling(target, "old");
    if old.exists() {
        retry(|| fs::remove_dir_all(&old))?;
    }
    if target.exists() {
        retry(|| fs::rename(target, &old))?;
    }
    retry(|| fs::rename(&staging, target))?;
    if old.exists() {
        let _ = retry(|| fs::remove_dir_all(&old));
    }
    progress(0.96);
    if options.system {
        let size_kb = (dir_size(target) / 1024).min(u32::MAX as u64) as u32;
        system::register(target, size_kb)?;
        let app = target.join(system::APP_EXE);
        for link in system::shortcut_paths() {
            system::create_shortcut(&link, &app)?;
        }
        let legacy = system::legacy_dir();
        if legacy != *target && legacy.join(system::APP_EXE).exists() {
            let _ = retry(|| fs::remove_dir_all(&legacy));
        }
    }
    progress(1.0);
    Ok(())
}

pub fn uninstall(options: &Options, mut progress: impl FnMut(f32)) -> io::Result<()> {
    let target = &options.dir;
    if !target.join(system::APP_EXE).exists() {
        return Err(io::Error::other("Aurum.exe not found"));
    }
    progress(0.1);
    if options.system {
        for link in system::shortcut_paths() {
            let _ = fs::remove_file(link);
        }
        system::unregister();
    }
    progress(0.3);
    let gone = sibling(target, "old");
    if gone.exists() {
        let _ = fs::remove_dir_all(&gone);
    }
    retry(|| fs::rename(target, &gone))?;
    progress(0.5);
    retry(|| fs::remove_dir_all(&gone))?;
    progress(1.0);
    Ok(())
}
