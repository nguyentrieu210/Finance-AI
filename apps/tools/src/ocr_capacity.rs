//! Four real concurrent Tesseract dossiers of twenty pages, then the existing
//! Rust extraction assertions. Compilation MUST happen before this function.
use super::{
    fixture,
    process::{Budget, run},
};
use ab_glyph::FontArc;
use std::{
    fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{Arc, Barrier},
    thread,
    time::Instant,
};

pub fn capacity(
    font: &FontArc,
    extraction_test_binary: &Path,
) -> Result<serde_json::Value, &'static str> {
    if !cfg!(target_os = "linux") {
        return Err("Linux resource sandbox required");
    }
    let binary = extraction_test_binary
        .canonicalize()
        .map_err(|_| "capacity extraction executable unavailable")?;
    if !binary.is_file() {
        return Err("capacity extraction executable unavailable");
    }
    let root = tempfile::Builder::new()
        .prefix("finance-w5-ocr-")
        .tempdir()
        .map_err(|_| "capacity scratch unavailable")?;
    for dossier in 1..=4 {
        let target = root.path().join(dossier.to_string());
        fs::create_dir(&target).map_err(|_| "capacity scratch unavailable")?;
        for page in 1..=20 {
            fixture::page(font, Some(125000 + dossier * 100 + page))
                .save(target.join(format!("page-{page}.png")))
                .map_err(|_| "capacity fixture unavailable")?;
        }
    }
    let barrier = Arc::new(Barrier::new(4));
    let mut handles = vec![];
    for dossier in 1..=4 {
        let barrier = Arc::clone(&barrier);
        let target = root.path().join(dossier.to_string());
        let binary = binary.clone();
        handles.push(thread::spawn(move || -> Result<f64, &'static str> {
            let budget = Budget {
                seconds: 30,
                cpu_seconds: 30,
                address_bytes: 2 * 1024 * 1024 * 1024,
                file_bytes: 1024 * 1024,
                stdout_bytes: 1024 * 1024,
            };
            barrier.wait();
            let start = Instant::now();
            for page in 1..=20 {
                let stem = target.join(format!("page-{page}"));
                run(
                    Path::new("/usr/bin/tesseract"),
                    [
                        stem.with_extension("png").as_os_str(),
                        stem.as_os_str(),
                        std::ffi::OsStr::new("-l"),
                        std::ffi::OsStr::new("vie"),
                        std::ffi::OsStr::new("--psm"),
                        std::ffi::OsStr::new("6"),
                        std::ffi::OsStr::new("tsv"),
                    ],
                    &target,
                    &budget,
                )?;
                if fs::metadata(stem.with_extension("tsv"))
                    .map_err(|_| "capacity OCR output unavailable")?
                    .len()
                    >= 1024 * 1024
                {
                    return Err("capacity TSV limit");
                }
            }
            // Fixed original Rust test, no shell and no credentials passed onward.
            let status = Command::new("/usr/bin/timeout")
                .args([
                    "--kill-after=2s",
                    "30s",
                    "/usr/bin/prlimit",
                    "--cpu=30:30",
                    "--as=2147483648:2147483648",
                    "--fsize=1048576:1048576",
                    "--core=0:0",
                    "--",
                ])
                .arg(&binary)
                .args(["--ignored", "--exact", "twenty_page_candidates"])
                .env_clear()
                .env("PATH", "/usr/bin:/bin")
                .env("HOME", &target)
                .env("LC_ALL", "C.UTF-8")
                .env("FINANCE_W5_OCR_DIR", &target)
                .env("FINANCE_W5_OCR_DOSSIER", dossier.to_string())
                .current_dir(&target)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .map_err(|_| "capacity extraction execution failed")?;
            if !status.success() {
                return Err("capacity extraction assertions failed");
            }
            Ok(start.elapsed().as_secs_f64())
        }));
    }
    // Join every worker, including when one fails, before dropping the scratch dir.
    let mut times = vec![];
    let mut failed = None;
    for handle in handles {
        match handle.join() {
            Ok(Ok(time)) => times.push(time),
            Ok(Err(error)) => {
                failed.get_or_insert(error);
            }
            Err(_) => {
                failed.get_or_insert("capacity worker failed");
            }
        }
    }
    if let Some(error) = failed {
        return Err(error);
    }
    times.sort_by(f64::total_cmp);
    let p95 = times[3];
    Ok(
        serde_json::json!({"probe":"W5_OCR_CAPACITY","dossiers":4,"pages_per_dossier":20,"workers":4,"provider":"Tesseract vie CPU","samples_seconds":times,"p95_seconds":p95,"target_le_120s":p95<=120.0,"scope":"synthetic page OCR and local extraction; not staging acceptance"}),
    )
}

/// Read bounded Cargo JSON from a completed --no-run invocation. This command
/// never builds on VPS1 and does not include compilation in latency samples.
pub fn executable_from_cargo_json(path: &Path) -> Result<PathBuf, &'static str> {
    let bytes = super::process::read_bounded(path, 16 * 1024 * 1024)?;
    let text = std::str::from_utf8(&bytes).map_err(|_| "invalid Cargo output")?;
    let mut binaries = vec![];
    for line in text.lines() {
        let row: serde_json::Value =
            serde_json::from_str(line).map_err(|_| "invalid Cargo output")?;
        if row.get("reason").and_then(serde_json::Value::as_str) == Some("compiler-artifact")
            && row
                .pointer("/target/name")
                .and_then(serde_json::Value::as_str)
                == Some("wave5_ocr_capacity")
        {
            if let Some(executable) = row.get("executable").and_then(serde_json::Value::as_str) {
                binaries.push(PathBuf::from(executable));
            }
        }
    }
    if binaries.len() != 1 {
        return Err("expected one capacity test executable");
    }
    Ok(binaries.remove(0))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cargo_executable_selection_is_exact() {
        let root = tempfile::tempdir().unwrap();
        let file = root.path().join("build.json");
        fs::write(&file,"{\"reason\":\"compiler-artifact\",\"target\":{\"name\":\"wave5_ocr_capacity\"},\"executable\":\"/tmp/real-test\"}\n").unwrap();
        assert_eq!(
            executable_from_cargo_json(&file).unwrap(),
            PathBuf::from("/tmp/real-test")
        );
        fs::write(&file, b"{}\n").unwrap();
        assert!(executable_from_cargo_json(&file).is_err());
    }
}
