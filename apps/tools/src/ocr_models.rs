//! Offline digest-pinned Paddle model provisioning. No network or credentials.
//! A reviewed manifest is mandatory; unpinned downloads are not qualification.
use super::process::read_bounded;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, OpenOptions},
    io::{Cursor, Read, Write},
    path::{Component, Path},
};

pub const CAP: usize = 100 * 1024 * 1024;
pub const MODEL_NAMES: [&str; 3] = [
    "PP-OCRv5_mobile_det",
    "latin_PP-OCRv5_mobile_rec",
    "latin_PP-OCRv3_mobile_rec",
];
const FILE_NAMES: [&str; 4] = [
    "inference.json",
    "inference.pdiparams",
    "inference.yml",
    "inference.pdmodel",
];

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FilePin {
    pub name: String,
    pub sha256: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ModelPin {
    pub name: String,
    pub archive_sha256: String,
    pub files: Vec<FilePin>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Manifest {
    pub schema: String,
    pub models: Vec<ModelPin>,
}

fn digest_valid(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

pub fn parse_manifest(bytes: &[u8]) -> Result<Manifest, &'static str> {
    if bytes.len() > 65_536 {
        return Err("model manifest limit");
    }
    let manifest: Manifest = serde_json::from_slice(bytes).map_err(|_| "invalid model manifest")?;
    if manifest.schema != "finance.ocr.model-pins.v1" || manifest.models.len() != MODEL_NAMES.len()
    {
        return Err("invalid model manifest scope");
    }
    let mut names = BTreeSet::new();
    for model in &manifest.models {
        if !MODEL_NAMES.contains(&model.name.as_str())
            || !names.insert(&model.name)
            || !digest_valid(&model.archive_sha256)
        {
            return Err("invalid model identity");
        }
        let mut files = BTreeSet::new();
        for pin in &model.files {
            if !FILE_NAMES.contains(&pin.name.as_str())
                || !files.insert(pin.name.as_str())
                || !digest_valid(&pin.sha256)
            {
                return Err("invalid model file pin");
            }
        }
        if !files.contains("inference.yml")
            || !files.contains("inference.pdiparams")
            || !(files.contains("inference.json") || files.contains("inference.pdmodel"))
        {
            return Err("missing model artifacts");
        }
    }
    Ok(manifest)
}

fn extract(reader: impl Read, destination: &Path, pin: &ModelPin) -> Result<(), &'static str> {
    let mut archive = tar::Archive::new(reader);
    let entries = archive
        .entries()
        .map_err(|_| "invalid model archive")?
        .raw(true);
    let expected: BTreeMap<_, _> = pin
        .files
        .iter()
        .map(|p| (p.name.as_str(), p.sha256.as_str()))
        .collect();
    let mut seen = BTreeSet::new();
    let mut total = 0u64;
    for (index, entry) in entries.enumerate() {
        if index >= 1000 {
            return Err("model archive entry limit");
        }
        let mut entry = entry.map_err(|_| "invalid model archive")?;
        let kind = entry.header().entry_type();
        if !kind.is_dir() && !kind.is_file() {
            return Err("unexpected model archive member");
        }
        let size = entry.size();
        total = total
            .checked_add(size)
            .ok_or("expanded model archive too large")?;
        if total > CAP as u64 {
            return Err("expanded model archive too large");
        }
        let path = entry.path().map_err(|_| "invalid model member path")?;
        if path
            .components()
            .any(|part| !matches!(part, Component::Normal(_)))
        {
            return Err("unsafe model member path");
        }
        if kind.is_dir() {
            if size != 0 {
                return Err("invalid model directory");
            }
            continue;
        }
        let name = path
            .file_name()
            .and_then(|p| p.to_str())
            .ok_or("invalid model member name")?
            .to_owned();
        if !FILE_NAMES.contains(&name.as_str()) {
            continue;
        }
        let expected_digest = expected
            .get(name.as_str())
            .ok_or("unreviewed model artifact")?;
        if !seen.insert(name.clone()) {
            return Err("duplicate model artifact");
        }
        let mut target = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(destination.join(&name))
            .map_err(|_| "model destination unavailable")?;
        let mut digest = Sha256::new();
        let mut bytes = [0; 65_536];
        let mut count = 0u64;
        loop {
            let n = entry
                .read(&mut bytes)
                .map_err(|_| "invalid model archive")?;
            if n == 0 {
                break;
            }
            count += n as u64;
            if count > size || count > CAP as u64 {
                return Err("model file limit");
            }
            digest.update(&bytes[..n]);
            target
                .write_all(&bytes[..n])
                .map_err(|_| "model destination unavailable")?;
        }
        if count != size || format!("{:x}", digest.finalize()) != *expected_digest {
            return Err("model artifact digest mismatch");
        }
        target
            .sync_all()
            .map_err(|_| "model destination unavailable")?;
    }
    if seen.len() != expected.len() {
        return Err("missing model artifacts");
    }
    Ok(())
}

pub fn provision(
    manifest_path: &Path,
    archives: &Path,
    destination: &Path,
) -> Result<(), &'static str> {
    let bytes = read_bounded(manifest_path, 65_536)?;
    let manifest = parse_manifest(&bytes)?;
    if destination.exists() {
        return Err("model destination already exists");
    }
    let parent = destination
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let staging = tempfile::Builder::new()
        .prefix(".finance-models-")
        .tempdir_in(parent)
        .map_err(|_| "model staging unavailable")?;
    for pin in &manifest.models {
        let archive_path = archives.join(format!("{}.tar", pin.name));
        let metadata =
            fs::symlink_metadata(&archive_path).map_err(|_| "model archive unavailable")?;
        if !metadata.is_file() || metadata.len() > CAP as u64 {
            return Err("model archive too large or not regular");
        }
        let archive = read_bounded(&archive_path, CAP)?;
        if format!("{:x}", Sha256::digest(&archive)) != pin.archive_sha256 {
            return Err("model archive digest mismatch");
        }
        let target = staging.path().join(&pin.name);
        fs::create_dir(&target).map_err(|_| "model destination unavailable")?;
        if archive.starts_with(&[0x1f, 0x8b]) {
            extract(
                flate2::read::GzDecoder::new(Cursor::new(archive)),
                &target,
                pin,
            )?;
        } else {
            extract(Cursor::new(archive), &target, pin)?;
        }
    }
    fs::write(staging.path().join("finance-model-pins.json"), &bytes)
        .map_err(|_| "model manifest unavailable")?;
    // The destination is new, so no currently configured model is replaced.
    fs::rename(staging.path(), destination).map_err(|_| "atomic model publication failed")?;
    Ok(())
}

/// Revalidate installed files against the reviewed manifest before inference.
pub fn verify_installed(root: &Path, recognizer: &str) -> Result<String, &'static str> {
    if !MODEL_NAMES[1..].contains(&recognizer) {
        return Err("unsupported recognition baseline");
    }
    let manifest = parse_manifest(&read_bounded(
        &root.join("finance-model-pins.json"),
        65_536,
    )?)?;
    let mut paths = BTreeMap::new();
    for pin in manifest
        .models
        .iter()
        .filter(|p| p.name == MODEL_NAMES[0] || p.name == recognizer)
    {
        let allowed: BTreeSet<_> = pin.files.iter().map(|p| p.name.as_str()).collect();
        for member in
            fs::read_dir(root.join(&pin.name)).map_err(|_| "installed model unavailable")?
        {
            let member = member.map_err(|_| "installed model unavailable")?;
            let name = member
                .file_name()
                .into_string()
                .map_err(|_| "invalid installed model artifact")?;
            if !allowed.contains(name.as_str()) {
                return Err("unreviewed installed model artifact");
            }
        }
        for file in &pin.files {
            let path = root.join(&pin.name).join(&file.name);
            let metadata =
                fs::symlink_metadata(&path).map_err(|_| "installed model unavailable")?;
            if !metadata.is_file() || metadata.len() > CAP as u64 {
                return Err("invalid installed model artifact");
            }
            let bytes = read_bounded(&path, CAP)?;
            let digest = Sha256::digest(&bytes);
            if format!("{digest:x}") != file.sha256 {
                return Err("installed model digest mismatch");
            }
            paths.insert(format!("{}/{}", pin.name, file.name), digest);
        }
    }
    let mut digest = Sha256::new();
    for (path, hash) in paths {
        digest.update((path.len() as u32).to_be_bytes());
        digest.update(path.as_bytes());
        digest.update(hash);
    }
    Ok(format!("{:x}", digest.finalize()))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn pins() -> Vec<FilePin> {
        ["inference.yml", "inference.pdiparams", "inference.json"]
            .into_iter()
            .map(|name| FilePin {
                name: name.to_owned(),
                sha256: format!("{:x}", Sha256::digest(name.as_bytes())),
            })
            .collect()
    }
    fn archive(extra: Option<(&str, u8)>) -> Vec<u8> {
        let mut tar = tar::Builder::new(Vec::new());
        for pin in pins() {
            let mut header = tar::Header::new_gnu();
            header.set_size(pin.name.len() as u64);
            header.set_mode(0o600);
            header.set_cksum();
            tar.append_data(&mut header, &pin.name, pin.name.as_bytes())
                .unwrap();
        }
        if let Some((name, kind)) = extra {
            let mut header = tar::Header::new_gnu();
            header.set_entry_type(tar::EntryType::new(kind));
            header.set_size(0);
            header.set_mode(0o600);
            header.set_link_name("inference.yml").unwrap();
            header.set_cksum();
            tar.append_data(&mut header, name, std::io::empty())
                .unwrap();
        }
        tar.into_inner().unwrap()
    }
    #[test]
    fn valid_archive_and_missing_duplicate_link_rejections() {
        let pin = ModelPin {
            name: MODEL_NAMES[0].to_owned(),
            archive_sha256: "0".repeat(64),
            files: pins(),
        };
        let root = tempfile::tempdir().unwrap();
        assert!(extract(Cursor::new(archive(None)), root.path(), &pin).is_ok());
        let other = tempfile::tempdir().unwrap();
        assert_eq!(
            extract(
                Cursor::new(archive(Some(("inference.yml", b'0')))),
                other.path(),
                &pin
            ),
            Err("duplicate model artifact")
        );
        let other = tempfile::tempdir().unwrap();
        assert_eq!(
            extract(
                Cursor::new(archive(Some(("link", b'2')))),
                other.path(),
                &pin
            ),
            Err("unexpected model archive member")
        );
        let other = tempfile::tempdir().unwrap();
        let mut wrong = pin;
        wrong.files[0].sha256 = "0".repeat(64);
        assert_eq!(
            extract(Cursor::new(archive(None)), other.path(), &wrong),
            Err("model artifact digest mismatch")
        );
    }
    #[test]
    fn pins_required_and_recognizer_allowlist() {
        assert!(
            parse_manifest(b"{\"schema\":\"finance.ocr.model-pins.v1\",\"models\":[]}").is_err()
        );
        assert!(
            parse_manifest(
                b"{\"schema\":\"finance.ocr.model-pins.v1\",\"schema\":\"other\",\"models\":[]}"
            )
            .is_err()
        );
        assert!(verify_installed(Path::new("/not-used"), "unreviewed").is_err());
    }
    #[test]
    fn complete_offline_pins_atomic_publication_and_tamper_detection() {
        let root = tempfile::tempdir().unwrap();
        let archives = root.path().join("archives");
        fs::create_dir(&archives).unwrap();
        let archive = archive(None);
        let hash = format!("{:x}", Sha256::digest(&archive));
        for name in MODEL_NAMES {
            fs::write(archives.join(format!("{name}.tar")), &archive).unwrap();
        }
        let model_rows: Vec<_> = MODEL_NAMES.into_iter().map(|name| serde_json::json!({"name":name,"archive_sha256":hash,"files":pins().into_iter().map(|pin| serde_json::json!({"name":pin.name,"sha256":pin.sha256})).collect::<Vec<_>>()})).collect();
        let manifest = root.path().join("pins.json");
        fs::write(
            &manifest,
            serde_json::to_vec(
                &serde_json::json!({"schema":"finance.ocr.model-pins.v1","models":model_rows}),
            )
            .unwrap(),
        )
        .unwrap();
        let destination = root.path().join("models");
        provision(&manifest, &archives, &destination).unwrap();
        let digest = verify_installed(&destination, MODEL_NAMES[1]).unwrap();
        assert!(digest_valid(&digest));
        assert_eq!(
            provision(&manifest, &archives, &destination),
            Err("model destination already exists")
        );
        fs::write(
            destination.join(MODEL_NAMES[0]).join("inference.yml"),
            b"tampered",
        )
        .unwrap();
        assert_eq!(
            verify_installed(&destination, MODEL_NAMES[1]),
            Err("installed model digest mismatch")
        );
        fs::write(
            archives.join(format!("{}.tar", MODEL_NAMES[0])),
            b"tampered",
        )
        .unwrap();
        let other = root.path().join("not-published");
        assert_eq!(
            provision(&manifest, &archives, &other),
            Err("model archive digest mismatch")
        );
        assert!(!other.exists());
    }
    #[test]
    fn traversal_and_missing_required_artifacts_fail_closed() {
        let pin = ModelPin {
            name: MODEL_NAMES[0].to_owned(),
            archive_sha256: "0".repeat(64),
            files: pins(),
        };
        let root = tempfile::tempdir().unwrap();
        let mut header = tar::Header::new_gnu();
        header.set_size(0);
        header.set_mode(0o600);
        header.as_mut_bytes()[..7].copy_from_slice(b"../evil");
        header.set_cksum();
        let mut tar = tar::Builder::new(Vec::new());
        tar.append(&header, std::io::empty()).unwrap();
        assert_eq!(
            extract(Cursor::new(tar.into_inner().unwrap()), root.path(), &pin),
            Err("unsafe model member path")
        );
        let tar = tar::Builder::new(Vec::new()).into_inner().unwrap();
        assert_eq!(
            extract(Cursor::new(tar), root.path(), &pin),
            Err("missing model artifacts")
        );
    }
}
