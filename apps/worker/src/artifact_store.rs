//! Independent local artifact readback for the configured export adapter.
//! All path components below the private root are typed IDs or validated
//! names. The root must be owned by the isolated renderer/worker trust domain;
//! never point it at a directory writable by users or other applications.
use super::{Lease, OwnedArtifact, RunFailure};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs::{self, File},
    io::{Read, Seek},
    path::{Path, PathBuf},
};

const MAX_TOTAL: u64 = 512 * 1024 * 1024;

fn private_directory(path: &Path) -> bool {
    let Ok(metadata) = fs::symlink_metadata(path) else {
        return false;
    };
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if metadata.permissions().mode() & 0o077 != 0 {
            return false;
        }
    }
    true
}

pub(super) fn valid_root(root: &Path) -> bool {
    root.is_absolute()
        && private_directory(root)
        && root.canonicalize().is_ok_and(|path| path == root)
}

fn job_directory(root: &Path, lease: Lease) -> Result<PathBuf, RunFailure> {
    if !valid_root(root) || lease.fence < 1 {
        return Err(RunFailure::Permanent);
    }
    let scope = lease.scope();
    let mut path = root.to_path_buf();
    for component in [
        scope.tenant.to_string(),
        scope.company.to_string(),
        lease.job_id.to_string(),
        lease.fence.to_string(),
    ] {
        path.push(component);
        if !private_directory(&path) {
            return Err(RunFailure::Permanent);
        }
    }
    Ok(path)
}

fn verified_file(directory: &Path, item: &OwnedArtifact) -> Result<(), RunFailure> {
    if item.name.is_empty()
        || item.name.len() > 128
        || item.name.starts_with('.')
        || !item
            .name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        || item.bytes == 0
        || item.bytes > 100 * 1024 * 1024
    {
        return Err(RunFailure::Permanent);
    }
    let path = directory.join(&item.name);
    let metadata = fs::symlink_metadata(&path).map_err(|_| RunFailure::Permanent)?;
    if !metadata.is_file() || metadata.file_type().is_symlink() || metadata.len() != item.bytes {
        return Err(RunFailure::Permanent);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if metadata.nlink() != 1 || metadata.mode() & 0o077 != 0 {
            return Err(RunFailure::Permanent);
        }
    }
    let file = File::open(&path).map_err(|_| RunFailure::Transient)?;
    let mut reader = file.take(item.bytes + 1);
    let mut total = 0_u64;
    let mut hash = Sha256::new();
    let mut buffer = [0_u8; 65536];
    loop {
        let n = reader
            .read(&mut buffer)
            .map_err(|_| RunFailure::Transient)?;
        if n == 0 {
            break;
        }
        total += n as u64;
        hash.update(&buffer[..n]);
    }
    let observed: [u8; 32] = hash.finalize().into();
    if total != item.bytes
        || observed != item.expected.as_bytes()
        || observed != item.observed.as_bytes()
    {
        return Err(RunFailure::Permanent);
    }
    Ok(())
}

// Deliberately accept only the adapter's bounded ZIP32 STORE subset.
// No decompression, file extraction, ZIP64, data descriptors, extra fields,
// multi-disk records, or path interpretation. Compare both local and central
// metadata and independently hash every archived member.
fn le16(bytes: &[u8], at: usize) -> u16 {
    u16::from_le_bytes([bytes[at], bytes[at + 1]])
}
fn le32(bytes: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]])
}
fn read_exact<const N: usize>(file: &mut File) -> Result<[u8; N], RunFailure> {
    let mut bytes = [0; N];
    file.read_exact(&mut bytes)
        .map_err(|_| RunFailure::Permanent)?;
    Ok(bytes)
}
fn name(file: &mut File, n: u16) -> Result<String, RunFailure> {
    if !(1..=128).contains(&n) {
        return Err(RunFailure::Permanent);
    }
    let mut bytes = vec![0; n as usize];
    file.read_exact(&mut bytes)
        .map_err(|_| RunFailure::Permanent)?;
    String::from_utf8(bytes).map_err(|_| RunFailure::Permanent)
}
fn crc32_table() -> [u32; 256] {
    let mut table = [0; 256];
    for (i, entry) in table.iter_mut().enumerate() {
        let mut n = i as u32;
        for _ in 0..8 {
            n = if n & 1 != 0 {
                (n >> 1) ^ 0xedb88320
            } else {
                n >> 1
            };
        }
        *entry = n;
    }
    table
}
#[derive(Clone, Copy)]
struct Local {
    offset: u32,
    bytes: u32,
    crc: u32,
}
fn verify_bundle(directory: &Path, artifacts: &[OwnedArtifact]) -> Result<(), RunFailure> {
    let mut expected: BTreeMap<_, _> = artifacts
        .iter()
        .filter(|a| a.name != "bundle.zip")
        .map(|a| (a.name.as_str(), a))
        .collect();
    if expected.is_empty() || expected.len() + 1 != artifacts.len() {
        return Err(RunFailure::Permanent);
    }
    let mut file = File::open(directory.join("bundle.zip")).map_err(|_| RunFailure::Permanent)?;
    let length = file.metadata().map_err(|_| RunFailure::Permanent)?.len();
    let mut locals = BTreeMap::new();
    let mut buffer = [0_u8; 65536];
    let crc_table = crc32_table();
    let central_start = loop {
        let offset = file.stream_position().map_err(|_| RunFailure::Permanent)?;
        let signature = read_exact::<4>(&mut file)?;
        if signature == *b"PK\x01\x02" {
            file.seek(std::io::SeekFrom::Start(offset))
                .map_err(|_| RunFailure::Permanent)?;
            break u32::try_from(offset).map_err(|_| RunFailure::Permanent)?;
        }
        if signature != *b"PK\x03\x04" || locals.len() >= 255 {
            return Err(RunFailure::Permanent);
        }
        let h = read_exact::<26>(&mut file)?;
        let flags = le16(&h, 2);
        let method = le16(&h, 4);
        let crc = le32(&h, 10);
        let bytes = le32(&h, 18);
        if flags != 0 || method != 0 || le32(&h, 14) != bytes || le16(&h, 24) != 0 || bytes == 0 {
            return Err(RunFailure::Permanent);
        }
        let n = name(&mut file, le16(&h, 22))?;
        let item = expected.remove(n.as_str()).ok_or(RunFailure::Permanent)?;
        if u64::from(bytes) != item.bytes {
            return Err(RunFailure::Permanent);
        }
        let mut hash = Sha256::new();
        let mut remaining = bytes as usize;
        let mut observed_crc = u32::MAX;
        while remaining > 0 {
            let take = remaining.min(buffer.len());
            file.read_exact(&mut buffer[..take])
                .map_err(|_| RunFailure::Permanent)?;
            hash.update(&buffer[..take]);
            for &b in &buffer[..take] {
                observed_crc =
                    (observed_crc >> 8) ^ crc_table[((observed_crc ^ u32::from(b)) & 255) as usize];
            }
            remaining -= take;
        }
        let digest: [u8; 32] = hash.finalize().into();
        if digest != item.expected.as_bytes() || !observed_crc != crc {
            return Err(RunFailure::Permanent);
        }
        locals.insert(
            n,
            Local {
                offset: u32::try_from(offset).map_err(|_| RunFailure::Permanent)?,
                bytes,
                crc,
            },
        );
    };
    if !expected.is_empty() {
        return Err(RunFailure::Permanent);
    }
    let count = locals.len();
    let central_end = loop {
        let offset = file.stream_position().map_err(|_| RunFailure::Permanent)?;
        let signature = read_exact::<4>(&mut file)?;
        if signature == *b"PK\x05\x06" {
            break offset;
        }
        if signature != *b"PK\x01\x02" {
            return Err(RunFailure::Permanent);
        }
        let h = read_exact::<42>(&mut file)?;
        if le16(&h, 4) != 0
            || le16(&h, 6) != 0
            || le16(&h, 26) != 0
            || le16(&h, 28) != 0
            || le16(&h, 30) != 0
            || (le32(&h, 34) >> 16) & 0xf000 == 0xa000
        {
            return Err(RunFailure::Permanent);
        }
        let n = name(&mut file, le16(&h, 24))?;
        let local = locals.remove(&n).ok_or(RunFailure::Permanent)?;
        if le32(&h, 12) != local.crc
            || le32(&h, 16) != local.bytes
            || le32(&h, 20) != local.bytes
            || le32(&h, 38) != local.offset
        {
            return Err(RunFailure::Permanent);
        }
    };
    let end = read_exact::<18>(&mut file)?;
    if !locals.is_empty()
        || le16(&end, 0) != 0
        || le16(&end, 2) != 0
        || usize::from(le16(&end, 4)) != count
        || usize::from(le16(&end, 6)) != count
        || u64::from(le32(&end, 8)) != central_end - u64::from(central_start)
        || le32(&end, 12) != central_start
        || le16(&end, 16) != 0
        || file.stream_position().map_err(|_| RunFailure::Permanent)? != length
    {
        return Err(RunFailure::Permanent);
    }
    Ok(())
}

pub(super) fn verify(
    root: &Path,
    lease: Lease,
    artifacts: &[OwnedArtifact],
) -> Result<(), RunFailure> {
    let total = artifacts
        .iter()
        .try_fold(0_u64, |total, item| total.checked_add(item.bytes));
    if artifacts.is_empty() || artifacts.len() > 256 || total.is_none_or(|n| n > MAX_TOTAL) {
        return Err(RunFailure::Permanent);
    }
    let directory = job_directory(root, lease)?;
    for artifact in artifacts {
        verified_file(&directory, artifact)?;
    }
    verify_bundle(&directory, artifacts)
}

#[cfg(test)]
mod tests {
    use super::*;
    use finance_shared::upload_contract::Sha256Digest;

    #[test]
    #[cfg(unix)]
    fn rehashes_real_bytes_and_rejects_paths_and_tampering() {
        use std::io::Write;
        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt, symlink};

        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root =
            std::env::temp_dir().join(format!("finance-artifact-{}-{nonce}", std::process::id()));
        fs::create_dir(&root).unwrap();
        fs::set_permissions(&root, fs::Permissions::from_mode(0o700)).unwrap();
        let payload = b"%PDF-1.7 synthetic";
        let mut f = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(root.join("request.pdf"))
            .unwrap();
        f.write_all(payload).unwrap();
        drop(f);
        let digest = Sha256Digest::parse(&format!("{:x}", Sha256::digest(payload))).unwrap();
        let mut artifact = OwnedArtifact {
            name: "request.pdf".into(),
            expected: digest,
            observed: digest,
            bytes: payload.len() as u64,
        };
        assert_eq!(verified_file(&root, &artifact), Ok(()));
        fs::write(root.join("request.pdf"), b"%PDF-1.7 tampered!").unwrap();
        assert_eq!(verified_file(&root, &artifact), Err(RunFailure::Permanent));
        symlink(root.join("request.pdf"), root.join("link.pdf")).unwrap();
        artifact.name = "link.pdf".into();
        assert_eq!(verified_file(&root, &artifact), Err(RunFailure::Permanent));
        artifact.name = "../request.pdf".into();
        assert_eq!(verified_file(&root, &artifact), Err(RunFailure::Permanent));
        fs::remove_dir_all(root).unwrap();
    }
}

#[cfg(test)]
mod bundle_tests {
    use super::*;
    use finance_shared::upload_contract::Sha256Digest;

    fn fixture(name: &str, bytes: &[u8]) -> Vec<u8> {
        let table = crc32_table();
        let crc = !bytes.iter().fold(u32::MAX, |acc, b| {
            (acc >> 8) ^ table[((acc ^ u32::from(*b)) & 255) as usize]
        });
        let size = bytes.len() as u32;
        let mut out = Vec::new();
        let mut local = [0_u8; 26];
        local[0..2].copy_from_slice(&20_u16.to_le_bytes());
        local[10..14].copy_from_slice(&crc.to_le_bytes());
        local[14..18].copy_from_slice(&size.to_le_bytes());
        local[18..22].copy_from_slice(&size.to_le_bytes());
        local[22..24].copy_from_slice(&(name.len() as u16).to_le_bytes());
        out.extend(b"PK\x03\x04");
        out.extend(local);
        out.extend(name.as_bytes());
        out.extend(bytes);
        let start = out.len() as u32;
        let mut central = [0_u8; 42];
        central[0..2].copy_from_slice(&20_u16.to_le_bytes());
        central[2..4].copy_from_slice(&20_u16.to_le_bytes());
        central[12..16].copy_from_slice(&crc.to_le_bytes());
        central[16..20].copy_from_slice(&size.to_le_bytes());
        central[20..24].copy_from_slice(&size.to_le_bytes());
        central[24..26].copy_from_slice(&(name.len() as u16).to_le_bytes());
        out.extend(b"PK\x01\x02");
        out.extend(central);
        out.extend(name.as_bytes());
        let central_size = out.len() as u32 - start;
        let mut end = [0_u8; 18];
        end[4..6].copy_from_slice(&1_u16.to_le_bytes());
        end[6..8].copy_from_slice(&1_u16.to_le_bytes());
        end[8..12].copy_from_slice(&central_size.to_le_bytes());
        end[12..16].copy_from_slice(&start.to_le_bytes());
        out.extend(b"PK\x05\x06");
        out.extend(end);
        out
    }

    fn artifact(name: &str, bytes: &[u8]) -> OwnedArtifact {
        let digest = Sha256Digest::parse(&format!("{:x}", Sha256::digest(bytes))).unwrap();
        OwnedArtifact {
            name: name.into(),
            expected: digest,
            observed: digest,
            bytes: bytes.len() as u64,
        }
    }

    #[test]
    fn independent_bundle_verifier_rejects_tampering_and_missing_members() {
        let path = {
            let nonce = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            std::env::temp_dir().join(format!("finance-zip-{}-{nonce}", std::process::id()))
        };
        fs::create_dir(&path).unwrap();
        let bytes = b"synthetic original";
        let name = "original-test.pdf";
        let bundle = fixture(name, bytes);
        let artifacts = vec![artifact(name, bytes), artifact("bundle.zip", &bundle)];
        fs::write(path.join("bundle.zip"), &bundle).unwrap();
        assert_eq!(verify_bundle(&path, &artifacts), Ok(()));
        let wrong = fixture(name, b"synthetic altered!");
        fs::write(path.join("bundle.zip"), &wrong).unwrap();
        assert_eq!(verify_bundle(&path, &artifacts), Err(RunFailure::Permanent));
        let mut corrupt = bundle.clone();
        corrupt[14] ^= 1;
        fs::write(path.join("bundle.zip"), corrupt).unwrap();
        assert_eq!(verify_bundle(&path, &artifacts), Err(RunFailure::Permanent));
        fs::write(path.join("bundle.zip"), &bundle).unwrap();
        let extra = vec![
            artifact(name, bytes),
            artifact("extra.pdf", bytes),
            artifact("bundle.zip", &bundle),
        ];
        assert_eq!(verify_bundle(&path, &extra), Err(RunFailure::Permanent));
        fs::remove_dir_all(&path).unwrap();
    }
}

fn reclaim_fence(
    root: &Path,
    t: uuid::Uuid,
    c: uuid::Uuid,
    j: uuid::Uuid,
    fence: i64,
) -> Result<(), RunFailure> {
    if !valid_root(root) || !(1..=3).contains(&fence) || j.is_nil() {
        return Err(RunFailure::Permanent);
    }
    let mut parent = root.to_path_buf();
    for part in [t.to_string(), c.to_string(), j.to_string()] {
        parent.push(part);
        match fs::symlink_metadata(&parent) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(_) => return Err(RunFailure::Transient),
            Ok(_) => {
                if !private_directory(&parent) {
                    return Err(RunFailure::Permanent);
                }
            }
        }
    }
    let path = parent.join(fence.to_string());
    match fs::symlink_metadata(&path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return Err(RunFailure::Transient),
        Ok(_) => {
            if !private_directory(&path) {
                return Err(RunFailure::Permanent);
            }
            let tombstone = parent.join(format!(".failed-{fence}-{}", uuid::Uuid::new_v4()));
            match fs::rename(&path, &tombstone) {
                Ok(()) => fs::remove_dir_all(&tombstone).map_err(|_| RunFailure::Transient)?,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(_) => return Err(RunFailure::Transient),
            }
        }
    }
    // A crash between rename and deletion may leave a tombstone. Reclaim
    // only names generated by this routine and the same authorized fence.
    let prefix = format!(".failed-{fence}-");
    for item in fs::read_dir(&parent).map_err(|_| RunFailure::Transient)? {
        let item = item.map_err(|_| RunFailure::Transient)?;
        let name = item.file_name();
        let Some(suffix) = name.to_str().and_then(|n| n.strip_prefix(&prefix)) else {
            continue;
        };
        let Ok(id) = uuid::Uuid::parse_str(suffix) else {
            continue;
        };
        if id.is_nil() || id.to_string() != suffix {
            continue;
        }
        let path = item.path();
        if !private_directory(&path) {
            continue;
        }
        match fs::remove_dir_all(&path) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => return Err(RunFailure::Transient),
        }
    }
    Ok(())
}

pub(super) async fn cleanup_failed(
    pool: &sqlx::PgPool,
    root: &Path,
    lease: Lease,
) -> Result<(), RunFailure> {
    let scope = lease.scope();
    let (t, c): (uuid::Uuid, uuid::Uuid) = (scope.tenant.into(), scope.company.into());
    let mut tx = pool.begin().await.map_err(super::preflight_error)?;
    sqlx::query(
        "SELECT set_config('finance.tenant_id',$1,true),set_config('finance.company_id',$2,true)",
    )
    .bind(t.to_string())
    .bind(c.to_string())
    .execute(&mut *tx)
    .await
    .map_err(super::preflight_error)?;
    let fences: Vec<i64> =
        sqlx::query_scalar("SELECT fence FROM finance.runtime_export_cleanup_fences($1,$2,$3)")
            .bind(t)
            .bind(c)
            .bind(lease.job_id)
            .fetch_all(&mut *tx)
            .await
            .map_err(super::preflight_error)?;
    tx.commit().await.map_err(super::preflight_error)?;
    let root = root.to_path_buf();
    tokio::task::spawn_blocking(move || {
        for fence in fences {
            reclaim_fence(&root, t, c, lease.job_id, fence)?;
        }
        Ok(())
    })
    .await
    .map_err(|_| RunFailure::Transient)?
}

#[derive(Default)]
pub(super) struct Janitor {
    cursor: (uuid::Uuid, i64),
}
impl Janitor {
    pub async fn sweep(
        &mut self,
        pool: &sqlx::PgPool,
        root: &Path,
        scope: finance_shared::ids::CompanyScope,
    ) -> Result<(), RunFailure> {
        let (t, c): (uuid::Uuid, uuid::Uuid) = (scope.tenant.into(), scope.company.into());
        let mut tx = pool.begin().await.map_err(super::preflight_error)?;
        sqlx::query("SELECT set_config('finance.tenant_id',$1,true),set_config('finance.company_id',$2,true)")
            .bind(t.to_string()).bind(c.to_string()).execute(&mut *tx).await.map_err(super::preflight_error)?;
        let candidates: Vec<(uuid::Uuid, i64)> = sqlx::query_as(
            "SELECT job_id,fence FROM finance.runtime_export_janitor($1,$2,$3,$4,$5)",
        )
        .bind(t)
        .bind(c)
        .bind(self.cursor.0)
        .bind(self.cursor.1)
        .bind(32_i32)
        .fetch_all(&mut *tx)
        .await
        .map_err(super::preflight_error)?;
        tx.commit().await.map_err(super::preflight_error)?;
        self.cursor = if candidates.len() == 32 {
            *candidates.last().ok_or(RunFailure::Permanent)?
        } else {
            (uuid::Uuid::nil(), 0)
        };
        let root = root.to_path_buf();
        tokio::task::spawn_blocking(move || {
            let mut failed = false;
            for (job, fence) in candidates {
                if reclaim_fence(&root, t, c, job, fence).is_err() {
                    failed = true;
                }
            }
            if failed {
                Err(RunFailure::Transient)
            } else {
                Ok(())
            }
        })
        .await
        .map_err(|_| RunFailure::Transient)?
    }
}

#[cfg(test)]
mod janitor_tests {
    use super::*;
    #[cfg(unix)]
    #[test]
    fn reclaims_only_selected_fence_and_its_tombstones() {
        use std::os::unix::fs::PermissionsExt;
        let root = {
            let nonce = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            std::env::temp_dir().join(format!("finance-janitor-{}-{nonce}", std::process::id()))
        };
        let t = uuid::Uuid::new_v4();
        let c = uuid::Uuid::new_v4();
        let j = uuid::Uuid::new_v4();
        let parent = root
            .join(t.to_string())
            .join(c.to_string())
            .join(j.to_string());
        for path in [
            &root,
            &root.join(t.to_string()),
            &root.join(t.to_string()).join(c.to_string()),
            &parent,
        ] {
            fs::create_dir(path).unwrap();
            fs::set_permissions(path, fs::Permissions::from_mode(0o700)).unwrap();
        }
        let old = parent.join("1");
        let current = parent.join("2");
        let tomb = parent.join(format!(".failed-1-{}", uuid::Uuid::new_v4()));
        let other = parent.join(format!(".failed-2-{}", uuid::Uuid::new_v4()));
        for path in [&old, &current, &tomb, &other] {
            fs::create_dir(path).unwrap();
            fs::set_permissions(path, fs::Permissions::from_mode(0o700)).unwrap();
        }
        assert!(reclaim_fence(&root, t, c, j, 1).is_ok());
        assert!(!old.exists() && !tomb.exists() && current.exists() && other.exists());
        fs::remove_dir_all(root).unwrap();
    }
}
