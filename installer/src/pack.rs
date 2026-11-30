mod payload;

use std::fs::{self, File};
use std::io::{self, BufWriter, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

fn tar_size(dir: &Path) -> io::Result<u64> {
    let mut total = 0u64;
    let mut stack = vec![dir.to_path_buf()];
    while let Some(next) = stack.pop() {
        for entry in fs::read_dir(&next)? {
            let entry = entry?;
            let meta = entry.metadata()?;
            total += 1024;
            if meta.is_dir() {
                stack.push(entry.path());
            } else {
                total += meta.len().div_ceil(512) * 512;
            }
        }
    }
    Ok(total + 1024)
}

fn main() -> io::Result<()> {
    let args: Vec<String> = std::env::args().collect();
    if args.len() != 5 {
        eprintln!("usage: aurum-pack <app-dir> <stub.exe> <out.exe> <level>");
        std::process::exit(2);
    }
    let dir = PathBuf::from(&args[1]);
    let stub = PathBuf::from(&args[2]);
    let out = PathBuf::from(&args[3]);
    let level: i32 = args[4].parse().unwrap_or(19);
    fs::copy(&stub, &out)?;
    let mut file = fs::OpenOptions::new().append(true).open(&out)?;
    let start = file.seek(SeekFrom::End(0))?;
    let total = tar_size(&dir)?;
    {
        let writer = BufWriter::with_capacity(1 << 20, &mut file);
        let mut encoder = zstd::stream::write::Encoder::new(writer, level)?;
        encoder.multithread(std::thread::available_parallelism().map(|n| n.get() as u32).unwrap_or(4))?;
        encoder.long_distance_matching(true)?;
        encoder.window_log(27)?;
        let mut builder = tar::Builder::new(encoder);
        builder.mode(tar::HeaderMode::Deterministic);
        builder.follow_symlinks(false);
        builder.append_dir_all(".", &dir)?;
        let encoder = builder.into_inner()?;
        let mut writer = encoder.finish()?;
        writer.flush()?;
    }
    let end = file.seek(SeekFrom::End(0))?;
    file.write_all(&payload::trailer(end - start, total))?;
    file.sync_all()?;
    drop(file);
    let size = File::open(&out)?.metadata()?.len();
    println!("{} {} bytes, payload {} bytes, tar estimate {} bytes", out.display(), size, end - start, total);
    Ok(())
}
