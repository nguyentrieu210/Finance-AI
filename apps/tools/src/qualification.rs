//! Small native replacements for qualification/deployment shell helpers.
//! Successful secret-producing commands print only their value for substitution;
//! failures contain static messages, never credential values or command output.
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

pub type Checked<T> = Result<T, &'static str>;
const MAX_GIT_OUTPUT: usize = 8 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Scope {
    pub backend: bool,
    pub frontend: bool,
}
impl Scope {
    fn both() -> Self {
        Self {
            backend: true,
            frontend: true,
        }
    }
    fn output(self) -> String {
        format!("backend={}\nfrontend={}\n", self.backend, self.frontend)
    }
}
/// NUL-delimited Git paths need not be Unicode. Prefix comparisons are bytewise
/// like the previous surrogateescape implementation, retaining unusual names.
pub fn classify_paths(raw: &[u8]) -> Scope {
    if raw.is_empty() || raw.len() > MAX_GIT_OUTPUT || !raw.ends_with(&[0]) {
        return Scope::both();
    }
    let paths: Vec<&[u8]> = raw[..raw.len() - 1].split(|b| *b == 0).collect();
    if paths.is_empty() || paths.iter().any(|p| p.is_empty()) {
        return Scope::both();
    }
    if paths.iter().all(|p| p.starts_with(b"apps/web/")) {
        return Scope {
            backend: false,
            frontend: true,
        };
    }
    let rust = |p: &&[u8]| {
        [
            b"apps/api/".as_slice(),
            b"apps/worker/",
            b"apps/migrate/",
            b"crates/",
            b"migrations/",
        ]
        .iter()
        .any(|prefix| p.starts_with(prefix))
            || *p == b"Cargo.toml"
            || *p == b"Cargo.lock"
    };
    if paths.iter().all(rust) {
        Scope {
            backend: true,
            frontend: false,
        }
    } else {
        Scope::both()
    }
}
fn revision(value: &str) -> bool {
    matches!(value.len(), 40 | 64) && value.bytes().all(|b| b.is_ascii_hexdigit())
}
fn changed_paths(before: &str, head: &str) -> Option<Vec<u8>> {
    if !revision(before) || !revision(head) {
        return None;
    }
    let mut child = Command::new("git")
        .args([
            "diff",
            "--name-only",
            "--no-renames",
            "--no-ext-diff",
            "--no-textconv",
            "-z",
            before,
            head,
            "--",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let stdout = child.stdout.take()?;
    let reader = std::thread::spawn(move || {
        let mut raw = Vec::new();
        stdout
            .take(MAX_GIT_OUTPUT as u64 + 1)
            .read_to_end(&mut raw)
            .ok()?;
        (raw.len() <= MAX_GIT_OUTPUT).then_some(raw)
    });
    let deadline = Instant::now() + Duration::from_secs(10);
    let success = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status.success(),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                break false;
            }
        }
    };
    let raw = reader.join().ok().flatten()?;
    success.then_some(raw)
}
pub fn ci_scope() -> Checked<()> {
    let before = std::env::var("BEFORE").unwrap_or_default();
    let head = std::env::var("HEAD").unwrap_or_default();
    let scope = changed_paths(&before, &head)
        .as_deref()
        .map(classify_paths)
        .unwrap_or_else(Scope::both);
    let path = std::env::var_os("GITHUB_OUTPUT").ok_or("missing CI output path")?;
    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .map_err(|_| "CI output open failed")?;
    file.write_all(scope.output().as_bytes())
        .map_err(|_| "CI output write failed")
}
pub fn free_port() -> Checked<u16> {
    let socket = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
        .map_err(|_| "loopback port allocation failed")?;
    socket
        .local_addr()
        .map(|a| a.port())
        .map_err(|_| "loopback port query failed")
}
pub fn clamd_fixture(path: &Path) -> Checked<()> {
    let hex = b"FINANCE_SYNTHETIC_SCAN_PROBE_2026"
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>();
    fs::write(path, format!("Finance.SyntheticProbe:0:*:{hex}\n"))
        .map_err(|_| "synthetic signature write failed")
}
pub fn clamd_ready(port: u16) -> Checked<()> {
    if port == 0 {
        return Err("invalid loopback port");
    }
    let address = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let deadline = Instant::now() + Duration::from_secs(60);
    for _ in 0..60 {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            break;
        }
        let timeout = remaining.min(Duration::from_secs(1));
        if let Ok(mut socket) = TcpStream::connect_timeout(&address, timeout) {
            let result = (|| {
                socket.set_read_timeout(Some(timeout))?;
                socket.set_write_timeout(Some(timeout))?;
                socket.write_all(b"zPING\0")?;
                let mut response = [0; 32];
                let n = socket.read(&mut response)?;
                Ok::<bool, std::io::Error>(&response[..n] == b"PONG\0")
            })();
            if matches!(result, Ok(true)) {
                return Ok(());
            }
        }
        let delay = deadline
            .saturating_duration_since(Instant::now())
            .min(Duration::from_secs(1));
        if !delay.is_zero() {
            std::thread::sleep(delay);
        }
    }
    Err("isolated clamd failed readiness")
}
pub fn percent_encode(value: &str) -> String {
    let mut encoded = String::new();
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || b"-._~".contains(&byte) {
            encoded.push(char::from(byte));
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    encoded
}
pub fn database_url(user: &str, password: &str, database: &str, port: &str) -> Checked<String> {
    if [user, password, database].iter().any(|s| s.len() > 8192) {
        return Err("database configuration bound");
    }
    if port.is_empty()
        || !port.bytes().all(|b| b.is_ascii_digit())
        || port.parse::<u16>().ok().filter(|p| *p > 0).is_none()
    {
        return Err("invalid database port");
    }
    Ok(format!(
        "postgres://{}:{}@127.0.0.1:{}/{}",
        percent_encode(user),
        percent_encode(password),
        port,
        percent_encode(database)
    ))
}
fn database_url_from_env() -> Checked<String> {
    let user = std::env::var("POSTGRES_USER").map_err(|_| "missing database user")?;
    let password = std::env::var("POSTGRES_PASSWORD").map_err(|_| "missing database password")?;
    let database = std::env::var("POSTGRES_DB").map_err(|_| "missing database name")?;
    let port = std::env::var("FINANCE_DB_PORT").map_err(|_| "missing database port")?;
    database_url(&user, &password, &database, &port)
}
pub fn random_hex(bytes: usize) -> Checked<String> {
    if !(1..=4096).contains(&bytes) {
        return Err("random byte count must be 1..4096");
    }
    let mut raw = vec![0; bytes];
    getrandom::getrandom(&mut raw).map_err(|_| "OS entropy unavailable")?;
    Ok(raw.iter().map(|byte| format!("{byte:02x}")).collect())
}
pub fn cli() -> Checked<()> {
    let mut args = std::env::args_os().skip(1);
    let command = args.next().ok_or("missing qualification subcommand")?;
    let value = args.next();
    if args.next().is_some() {
        return Err("unexpected extra argument");
    }
    match command.to_str() {
        Some("ci-scope") if value.is_none() => ci_scope(),
        Some("free-port") if value.is_none() => {
            println!("{}", free_port()?);
            Ok(())
        }
        Some("clamd-fixture") => {
            clamd_fixture(Path::new(&value.ok_or("clamd-fixture requires PATH")?))
        }
        Some("clamd-ready") => {
            let port = value
                .and_then(|s| s.to_str().and_then(|s| s.parse::<u16>().ok()))
                .ok_or("clamd-ready requires PORT")?;
            clamd_ready(port)
        }
        Some("database-url") if value.is_none() => {
            println!("{}", database_url_from_env()?);
            Ok(())
        }
        Some("random-hex") => {
            let count = value
                .and_then(|s| s.to_str().and_then(|s| s.parse::<usize>().ok()))
                .ok_or("random-hex requires byte count")?;
            println!("{}", random_hex(count)?);
            Ok(())
        }
        _ => Err("unknown qualification subcommand or arguments"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn scope_matches_original_conservative_rules_for_nul_delimited_paths() {
        assert_eq!(
            classify_paths(b"apps/web/a.ts\0apps/web/unicode-\xff.ts\0"),
            Scope {
                backend: false,
                frontend: true
            }
        );
        assert_eq!(
            classify_paths(b"apps/api/a.rs\0Cargo.lock\0crates/a.rs\0migrations/001.sql\0"),
            Scope {
                backend: true,
                frontend: false
            }
        );
        for paths in [
            b"".as_slice(),
            b"apps/web/a.ts",
            b"apps/web/a.ts\0crates/a.rs\0",
            b"README.md\0",
            b"contracts/openapi.yaml\0",
            b".github/workflows/targeted.yml\0",
            b"apps/tools/a.rs\0",
            b"\0",
        ] {
            assert_eq!(classify_paths(paths), Scope::both());
        }
        assert!(!revision("--output=secret"));
        assert!(!revision("main"));
        assert!(revision(&"a".repeat(40)));
        assert_eq!(Scope::both().output(), "backend=true\nfrontend=true\n");
    }
    #[test]
    fn database_url_encodes_every_reserved_byte_and_utf8_without_echoing_errors() {
        assert_eq!(
            database_url("u:@/", "secret&?#% ", "cơ sở/~", "5432").unwrap(),
            "postgres://u%3A%40%2F:secret%26%3F%23%25%20@127.0.0.1:5432/c%C6%A1%20s%E1%BB%9F%2F~"
        );
        assert_eq!(percent_encode("AZaz09-._~"), "AZaz09-._~");
        for port in ["0", "65536", "secret", "1\n", "-1"] {
            assert_eq!(
                database_url("u", "secret", "d", port).unwrap_err(),
                "invalid database port"
            );
        }
    }
    #[test]
    fn synthetic_signature_is_exact_and_secret_entropy_is_bounded() {
        let directory = tempfile::tempdir().unwrap();
        let file = directory.path().join("synthetic.ndb");
        clamd_fixture(&file).unwrap();
        assert_eq!(
            fs::read_to_string(file).unwrap(),
            "Finance.SyntheticProbe:0:*:46494e414e43455f53594e5448455449435f5343414e5f50524f42455f32303236\n"
        );
        let a = random_hex(24).unwrap();
        let b = random_hex(24).unwrap();
        assert_eq!(a.len(), 48);
        assert!(
            a.bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        );
        assert_ne!(a, b);
        assert!(random_hex(0).is_err());
        assert!(random_hex(4097).is_err());
    }
    #[test]
    fn clamd_readiness_uses_exact_nul_framed_loopback_ping() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let (mut socket, remote) = listener.accept().unwrap();
            assert!(remote.ip().is_loopback());
            socket
                .set_read_timeout(Some(Duration::from_secs(2)))
                .unwrap();
            let mut ping = [0; 6];
            socket.read_exact(&mut ping).unwrap();
            assert_eq!(&ping, b"zPING\0");
            socket.write_all(b"PONG\0").unwrap();
        });
        clamd_ready(port).unwrap();
        server.join().unwrap();
        assert_eq!(clamd_ready(0).unwrap_err(), "invalid loopback port");
    }
}
