//! Local, read-only transport for owner-private export bundles.
//! The API authorizes the dossier/package before calling this transport.
//! The socket is restricted by OS permissions; the reader is scoped to one company.
use crate::export::{Bundle, read_bundle};
use finance_shared::ids::CompanyScope;
use sha2::{Digest, Sha256};
use std::{
    io::{self, Read, Write},
    os::unix::net::UnixStream,
    path::Path,
    time::Duration,
};
use uuid::Uuid;

const MAX_BYTES: i64 = 100 * 1024 * 1024;
const REQUEST_BYTES: usize = 128;
const TIMEOUT: Duration = Duration::from_secs(15);

fn valid(bundle: &Bundle) -> bool {
    !bundle.job_id.is_nil()
        && bundle.artifact_fence > 0
        && (1..=MAX_BYTES).contains(&bundle.byte_count)
        && bundle.sha256.len() == 64
        && bundle
            .sha256
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn request(scope: CompanyScope, bundle: &Bundle) -> Option<[u8; REQUEST_BYTES]> {
    if !valid(bundle) {
        return None;
    }
    let mut bytes = [0; REQUEST_BYTES];
    bytes[..16].copy_from_slice(Uuid::from(scope.tenant).as_bytes());
    bytes[16..32].copy_from_slice(Uuid::from(scope.company).as_bytes());
    bytes[32..48].copy_from_slice(bundle.job_id.as_bytes());
    bytes[48..56].copy_from_slice(&bundle.artifact_fence.to_be_bytes());
    bytes[56..64].copy_from_slice(&bundle.byte_count.to_be_bytes());
    bytes[64..].copy_from_slice(bundle.sha256.as_bytes());
    Some(bytes)
}

fn decode(scope: CompanyScope, bytes: &[u8; REQUEST_BYTES]) -> Option<Bundle> {
    if bytes[..16] != *Uuid::from(scope.tenant).as_bytes()
        || bytes[16..32] != *Uuid::from(scope.company).as_bytes()
    {
        return None;
    }
    let bundle = Bundle {
        job_id: Uuid::from_slice(&bytes[32..48]).ok()?,
        artifact_fence: i64::from_be_bytes(bytes[48..56].try_into().ok()?),
        byte_count: i64::from_be_bytes(bytes[56..64].try_into().ok()?),
        sha256: std::str::from_utf8(&bytes[64..]).ok()?.to_owned(),
    };
    valid(&bundle).then_some(bundle)
}

fn configure(stream: &UnixStream) -> io::Result<()> {
    stream.set_read_timeout(Some(TIMEOUT))?;
    stream.set_write_timeout(Some(TIMEOUT))
}

/// Process one bounded request. Never accept a filesystem path from the client.
pub fn serve(mut stream: UnixStream, root: &Path, scope: CompanyScope) -> io::Result<()> {
    configure(&stream)?;
    let mut frame = [0; REQUEST_BYTES];
    stream.read_exact(&mut frame)?;
    let bytes = decode(scope, &frame).and_then(|bundle| read_bundle(root, scope, &bundle));
    match bytes {
        Some(bytes) => {
            stream.write_all(&(bytes.len() as u64).to_be_bytes())?;
            stream.write_all(&bytes)
        }
        None => stream.write_all(&0u64.to_be_bytes()),
    }
}

pub fn read_remote(socket: &Path, scope: CompanyScope, bundle: &Bundle) -> Option<Vec<u8>> {
    if !socket.is_absolute() {
        return None;
    }
    let frame = request(scope, bundle)?;
    let mut stream = UnixStream::connect(socket).ok()?;
    configure(&stream).ok()?;
    stream.write_all(&frame).ok()?;
    let mut header = [0; 8];
    stream.read_exact(&mut header).ok()?;
    let size = u64::from_be_bytes(header);
    if size != bundle.byte_count as u64 {
        return None;
    }
    let mut bytes = vec![0; size as usize];
    stream.read_exact(&mut bytes).ok()?;
    if !bytes.starts_with(b"PK\x03\x04") || format!("{:x}", Sha256::digest(&bytes)) != bundle.sha256
    {
        return None;
    }
    Some(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use finance_shared::ids::{CompanyId, TenantId};
    use std::{
        fs,
        os::unix::{fs::PermissionsExt, net::UnixListener},
        thread,
    };

    fn scope(company: u128) -> CompanyScope {
        CompanyScope {
            tenant: TenantId::try_from(Uuid::from_u128(1)).unwrap(),
            company: CompanyId::try_from(Uuid::from_u128(company)).unwrap(),
        }
    }

    #[test]
    fn private_socket_roundtrip_and_denials() {
        let root = std::env::temp_dir().join(format!(
            "finance-reader-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&root).unwrap();
        fs::set_permissions(&root, fs::Permissions::from_mode(0o700)).unwrap();
        let s = scope(2);
        let job = Uuid::from_u128(3);
        let mut dir = root.clone();
        for name in [
            Uuid::from(s.tenant).to_string(),
            Uuid::from(s.company).to_string(),
            job.to_string(),
            "1".into(),
        ] {
            dir.push(name);
            fs::create_dir(&dir).unwrap();
            fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).unwrap();
        }
        let bytes = b"PK\x03\x04synthetic test";
        let file = dir.join("bundle.zip");
        fs::write(&file, bytes).unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o600)).unwrap();
        let socket = root.join("test.sock");
        let listener = UnixListener::bind(&socket).unwrap();
        let server_root = root.clone();
        let server = thread::spawn(move || {
            for _ in 0..5 {
                let (stream, _) = listener.accept().unwrap();
                serve(stream, &server_root, s).unwrap();
            }
        });
        let bundle = Bundle {
            job_id: job,
            artifact_fence: 1,
            sha256: format!("{:x}", Sha256::digest(bytes)),
            byte_count: bytes.len() as i64,
        };
        assert_eq!(read_remote(&socket, s, &bundle).unwrap(), bytes);
        assert!(read_remote(&socket, scope(4), &bundle).is_none());
        let wrong = Bundle {
            sha256: "0".repeat(64),
            ..bundle
        };
        assert!(read_remote(&socket, s, &wrong).is_none());
        let bundle = Bundle {
            sha256: format!("{:x}", Sha256::digest(bytes)),
            ..wrong
        };
        fs::set_permissions(&file, fs::Permissions::from_mode(0o644)).unwrap();
        assert!(read_remote(&socket, s, &bundle).is_none());
        fs::set_permissions(&file, fs::Permissions::from_mode(0o600)).unwrap();
        fs::remove_file(&file).unwrap();
        std::os::unix::fs::symlink("/etc/passwd", &file).unwrap();
        assert!(read_remote(&socket, s, &bundle).is_none());
        server.join().unwrap();
        fs::remove_dir_all(root).unwrap();
    }
}
