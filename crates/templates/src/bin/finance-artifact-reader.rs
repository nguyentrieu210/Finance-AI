#![forbid(unsafe_code)]
#[cfg(unix)]
fn run() -> Result<(), &'static str> {
    use finance_shared::ids::{CompanyId, CompanyScope, TenantId};
    use std::{
        env, fs,
        os::unix::{fs::PermissionsExt, net::UnixListener},
        path::PathBuf,
    };
    use uuid::Uuid;
    let uuid = |key| {
        env::var(key)
            .ok()
            .and_then(|s| Uuid::parse_str(&s).ok())
            .ok_or("scope missing")
    };
    let scope = CompanyScope {
        tenant: TenantId::try_from(uuid("FINANCE_WORKER_TENANT_ID")?)
            .map_err(|_| "tenant invalid")?,
        company: CompanyId::try_from(uuid("FINANCE_WORKER_COMPANY_ID")?)
            .map_err(|_| "company invalid")?,
    };
    let root = PathBuf::from(env::var_os("FINANCE_EXPORT_ARTIFACT_ROOT").ok_or("root missing")?);
    let meta = fs::symlink_metadata(&root).map_err(|_| "root unavailable")?;
    if !root.is_absolute()
        || !meta.is_dir()
        || meta.permissions().mode() & 0o077 != 0
        || root.canonicalize().ok().as_ref() != Some(&root)
    {
        return Err("root invalid");
    }
    let socket = PathBuf::from("/run/namviet-finance-artifact/bundle.sock");
    // RuntimeDirectory is created/cleaned by systemd. Never unlink arbitrary files.
    let listener = UnixListener::bind(&socket).map_err(|_| "socket bind failed")?;
    fs::set_permissions(&socket, fs::Permissions::from_mode(0o660))
        .map_err(|_| "socket mode failed")?;
    for incoming in listener.incoming() {
        match incoming {
            Ok(stream) => {
                let _ = finance_templates::artifact_reader::serve(stream, &root, scope);
            }
            Err(_) => return Err("socket accept failed"),
        }
    }
    Ok(())
}

#[cfg(unix)]
fn main() {
    if let Err(message) = run() {
        eprintln!("Finance artifact reader: {message}");
        std::process::exit(78);
    }
}
#[cfg(not(unix))]
fn main() {
    std::process::exit(78);
}
