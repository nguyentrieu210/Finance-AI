//! Fixed-diagnostic external execution for synthetic probes. Linux only; fail
//! closed elsewhere. The enclosing qualification container MUST also disable
//! network, capabilities, host mounts and writes outside its capped tmpfs.
use std::{
    ffi::OsStr,
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::Path,
    process::{Command, Stdio},
};

pub struct Budget {
    pub seconds: u32,
    pub cpu_seconds: u32,
    pub address_bytes: u64,
    pub file_bytes: u64,
    pub stdout_bytes: usize,
}

pub fn read_bounded(path: &Path, cap: usize) -> Result<Vec<u8>, &'static str> {
    let input = File::open(path).map_err(|_| "external output unavailable")?;
    let mut bytes = vec![];
    input
        .take(cap as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "external output unreadable")?;
    if bytes.len() > cap {
        return Err("external output limit exceeded");
    }
    Ok(bytes)
}

pub fn run<I, S>(
    executable: &Path,
    args: I,
    directory: &Path,
    budget: &Budget,
) -> Result<Vec<u8>, &'static str>
where
    I: IntoIterator<Item = S>,
    S: AsRef<OsStr>,
{
    if !cfg!(target_os = "linux") {
        return Err("Linux resource sandbox required");
    }
    if !executable.is_absolute() {
        return Err("absolute engine path required");
    }
    let mut output = tempfile::tempfile_in(directory).map_err(|_| "external spool unavailable")?;
    let errors = tempfile::tempfile_in(directory).map_err(|_| "external spool unavailable")?;
    let status = Command::new("/usr/bin/timeout")
        .args([
            "--kill-after=2s",
            &format!("{}s", budget.seconds),
            "/usr/bin/prlimit",
        ])
        .args([
            format!("--cpu={}:{}", budget.cpu_seconds, budget.cpu_seconds),
            format!("--as={}:{}", budget.address_bytes, budget.address_bytes),
            format!("--fsize={}:{}", budget.file_bytes, budget.file_bytes),
            "--core=0:0".to_owned(),
            "--".to_owned(),
        ])
        .arg(executable)
        .args(args)
        .current_dir(directory)
        .env_clear()
        .env("PATH", "/usr/bin:/bin")
        .env("LC_ALL", "C.UTF-8")
        .env("HOME", directory)
        .env("TMPDIR", directory)
        .env("OMP_THREAD_LIMIT", "1")
        .env("OMP_NUM_THREADS", "1")
        .env("OPENBLAS_NUM_THREADS", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::from(
            output
                .try_clone()
                .map_err(|_| "external spool unavailable")?,
        ))
        .stderr(Stdio::from(errors))
        .status()
        .map_err(|_| "external execution failed")?;
    if !status.success() {
        return Err(match status.code() {
            Some(124 | 137) => "external engine exceeded time limit",
            Some(65) => "native probe rejected argument contract",
            Some(66) => "native Paddle runtime version mismatch",
            Some(67) => "synthetic raster load or dimensions failed",
            Some(68) => "native inference returned empty or oversized result",
            Some(69) => "native inference row validation failed",
            Some(70) => "native inference text limit exceeded",
            Some(71) => "native inference geometry validation failed",
            Some(72) => "native inference output size limit exceeded",
            Some(73) => "native inference result write failed",
            _ => "external engine failed outside recognized probe stages",
        });
    }
    output
        .seek(SeekFrom::Start(0))
        .map_err(|_| "external spool unreadable")?;
    let mut bytes = vec![];
    output
        .take(budget.stdout_bytes as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "external spool unreadable")?;
    if bytes.len() > budget.stdout_bytes {
        return Err("external metadata limit exceeded");
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bounded_read_never_returns_oversized_content() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("input");
        std::fs::write(&path, b"12345").unwrap();
        assert_eq!(read_bounded(&path, 5).unwrap(), b"12345");
        assert!(read_bounded(&path, 4).is_err());
    }
}
