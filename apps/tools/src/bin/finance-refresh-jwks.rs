//! Refresh signing-only JWKS from the fixed local issuer, atomically on disk.
use serde_json::{Value, json};
use std::{
    error::Error,
    fs::{self, OpenOptions},
    io::Write,
    path::Path,
    process::{Command, ExitCode},
    time::{SystemTime, UNIX_EPOCH},
};
const LIMIT: usize = 131_072;
const URL: &str = "https://namviet.gpcds.site/realms/namviet/protocol/openid-connect/certs";
const TARGET: &str = "/var/lib/namviet-finance-jwks/jwks.json";
fn signing_keys(raw: &[u8]) -> Result<Vec<u8>, Box<dyn Error>> {
    if raw.len() > LIMIT {
        return Err("oversize JWKS".into());
    }
    let data: Value = serde_json::from_slice(raw)?;
    let keys: Vec<_> = data["keys"]
        .as_array()
        .ok_or("invalid JWKS")?
        .iter()
        .filter(|k| {
            let present = |field: &str| k[field].as_str().is_some_and(|s| !s.is_empty());
            let rsa = k["kty"] == "RSA" && k["alg"] == "RS256" && present("n") && present("e");
            let ec = k["kty"] == "EC"
                && k["alg"] == "ES256"
                && k["crv"] == "P-256"
                && present("x")
                && present("y");
            (rsa || ec) && k["use"] == "sig"
        })
        .collect();
    if keys.is_empty() {
        return Err("no acceptable signing key".into());
    }
    Ok(serde_json::to_vec(&json!({"keys":keys}))?)
}
fn atomic_write(target: &Path, data: &[u8]) -> Result<(), Box<dyn Error>> {
    let parent = target.parent().ok_or("target parent")?;
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos();
    let tmp = parent.join(format!(".jwks-{}-{stamp}.tmp", std::process::id()));
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&tmp)?;
    let result = (|| -> Result<(), Box<dyn Error>> {
        file.write_all(data)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            file.set_permissions(fs::Permissions::from_mode(0o644))?;
        }
        file.sync_all()?;
        drop(file);
        fs::rename(&tmp, target)?;
        #[cfg(unix)]
        fs::File::open(parent)?.sync_all()?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}
fn jwks_url() -> Result<String, Box<dyn Error>> {
    let value = std::env::var("FINANCE_OIDC_JWKS_URL").unwrap_or_else(|_| URL.to_owned());
    let parsed = reqwest::Url::parse(&value)?;
    if parsed.scheme() != "https"
        || parsed.host_str().is_none()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.query().is_some()
        || parsed.fragment().is_some()
    {
        return Err("invalid trusted JWKS URL".into());
    }
    Ok(value)
}
fn run() -> Result<(), Box<dyn Error>> {
    let url = jwks_url()?;
    let response = Command::new("/usr/bin/curl")
        .args([
            "--fail",
            "--silent",
            "--show-error",
            "--max-time",
            "8",
            "--max-filesize",
            "131072",
            "--noproxy",
            "*",
            "--resolve",
            "namviet.gpcds.site:443:127.0.0.1",
            &url,
        ])
        .output()?;
    if !response.status.success() {
        return Err("issuer fetch failed".into());
    }
    let keys = signing_keys(&response.stdout)?;
    atomic_write(Path::new(TARGET), &keys)
}
fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("JWKS refresh failed: {e}");
            ExitCode::FAILURE
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_signing_keys() {
        let src=br#"{"keys":[{"kty":"RSA","alg":"RS256","use":"sig","n":"n","e":"e","kid":"ok"},{"kty":"RSA","alg":"RS256","use":"enc","n":"n","e":"e"},{"kty":"RSA","alg":"RS256","use":"sig","n":"","e":"e"}]}"#;
        let v: Value = serde_json::from_slice(&signing_keys(src).unwrap()).unwrap();
        assert_eq!(v["keys"].as_array().unwrap().len(), 1);
        assert_eq!(v["keys"][0]["kid"], "ok");
    }
    #[test]
    fn filters_kanidm_ec_signing_keys() {
        let source = br#"{"keys":[{"kty":"EC","alg":"ES256","crv":"P-256","use":"sig","kid":"ok","x":"x","y":"y"},{"kty":"EC","alg":"ES256","crv":"P-384","kid":"wrong-curve","x":"x","y":"y"},{"kty":"EC","alg":"ES256","crv":"P-256","use":"enc","kid":"enc","x":"x","y":"y"}]}"#;
        let value: Value = serde_json::from_slice(&signing_keys(source).unwrap()).unwrap();
        assert_eq!(value["keys"].as_array().unwrap().len(), 1);
        assert_eq!(value["keys"][0]["kid"], "ok");
    }
    #[test]
    fn fail_closed() {
        assert!(signing_keys(br#"{"keys":[]}"#).is_err());
        assert!(signing_keys(b"invalid").is_err());
        assert!(signing_keys(&vec![b' '; LIMIT + 1]).is_err());
    }
    #[test]
    fn replaces_only_after_write() {
        let root = std::env::temp_dir().join(format!(
            "finance-jwks-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&root).unwrap();
        let target = root.join("jwks.json");
        fs::write(&target, b"old").unwrap();
        atomic_write(&target, b"new").unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"new");
        fs::remove_dir_all(root).unwrap();
    }
}
