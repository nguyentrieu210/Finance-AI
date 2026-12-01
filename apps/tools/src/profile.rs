//! Loopback-only profile service. Session and OIDC tokens stay on the server.
use axum::{
    Router,
    body::{Body, to_bytes},
    extract::{Request, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    response::Response,
};
use image::{DynamicImage, ImageFormat, ImageReader, imageops::FilterType};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    io::{Cursor, Write},
    path::PathBuf,
    sync::Arc,
    time::Duration,
};
const ORIGIN: &str = "https://namviet.gpcds.site";
const LIMIT: usize = 2 * 1024 * 1024;
const PIXELS: u64 = 12_000_000;
type Checked<T> = Result<T, &'static str>;
#[derive(Clone)]
pub struct Config {
    root: PathBuf,
    client: reqwest::Client,
    decode: Arc<tokio::sync::Semaphore>,
    kanidm: Option<KanidmProfile>,
}
#[derive(Clone)]
struct KanidmProfile {
    origin: String,
    userinfo: String,
}
impl KanidmProfile {
    fn from_issuer(issuer: &str, client: &str) -> Checked<Self> {
        let url = reqwest::Url::parse(issuer).map_err(|_| "invalid Kanidm issuer")?;
        if url.scheme() != "https"
            || url.host_str().is_none()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
            || client.is_empty()
            || url.path() != format!("/oauth2/openid/{client}")
        {
            return Err("invalid Kanidm issuer");
        }
        Ok(Self {
            origin: url.origin().ascii_serialization(),
            userinfo: format!("{issuer}/userinfo"),
        })
    }
    fn action_url(&self, action: &str) -> Checked<String> {
        let path = match action {
            "UPDATE_PROFILE" => "/ui/profile",
            "UPDATE_PASSWORD" => "/ui/update_credentials",
            _ => return Err("unknown account action"),
        };
        Ok(format!("{}{path}", self.origin))
    }
}
impl Config {
    pub fn new(root: PathBuf) -> Checked<Self> {
        std::fs::create_dir_all(&root).map_err(|_| "profile directory")?;
        if std::fs::symlink_metadata(&root)
            .map_err(|_| "profile directory")?
            .file_type()
            .is_symlink()
        {
            return Err("profile directory symlink");
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&root, std::fs::Permissions::from_mode(0o700))
                .map_err(|_| "profile permissions")?;
        }
        let client = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(2))
            .timeout(Duration::from_secs(5))
            .build()
            .map_err(|_| "profile HTTP client")?;
        Ok(Self {
            root,
            client,
            decode: Arc::new(tokio::sync::Semaphore::new(4)),
            kanidm: None,
        })
    }
    fn request(&self, url: &str, cookies: &str) -> reqwest::RequestBuilder {
        self.client
            .get(url)
            .header("Host", "namviet.gpcds.site")
            .header("X-Forwarded-Host", "namviet.gpcds.site")
            .header("X-Forwarded-Proto", "https")
            .header("X-Forwarded-Port", "443")
            .header("Cookie", cookies)
    }
    async fn identity(&self, cookie: &str) -> Checked<String> {
        let r = self
            .request("http://127.0.0.1:18191/auth/userinfo", cookie)
            .send()
            .await
            .map_err(|_| "session unavailable")?;
        if !r.status().is_success() {
            return Err("unauthenticated");
        }
        let d = bounded_json(r).await?;
        let user = d["user"].as_str().ok_or("unauthenticated")?;
        if user.is_empty() || user.chars().count() > 512 {
            return Err("unauthenticated");
        }
        Ok(crate::audit_anchor::hex(&Sha256::digest(
            format!("namviet:{user}").as_bytes(),
        )))
    }
    async fn info(&self, cookie: &str, cookies: &mut Vec<HeaderValue>) -> Checked<Value> {
        let r = self
            .request("http://127.0.0.1:18191/auth/auth", cookie)
            .header("X-Original-URI", "/profile-api/me")
            .send()
            .await
            .map_err(|_| "session unavailable")?;
        *cookies = r
            .headers()
            .get_all(header::SET_COOKIE)
            .iter()
            .cloned()
            .collect();
        if r.status().as_u16() != 202 {
            return Err("unauthenticated");
        }
        let token = r
            .headers()
            .get("X-Auth-Request-Access-Token")
            .ok_or("missing access token")?
            .clone();
        let mut bearer = b"Bearer ".to_vec();
        bearer.extend_from_slice(token.as_bytes());
        let bearer = HeaderValue::from_bytes(&bearer).map_err(|_| "invalid token header")?;
        let request = if let Some(provider) = &self.kanidm {
            // Never forward the application session cookie or proxy host to the external IdP.
            self.client.get(&provider.userinfo)
        } else {
            self.request(
                "http://127.0.0.1:18080/realms/namviet/protocol/openid-connect/userinfo",
                "",
            )
        };
        let r = request
            .header(header::AUTHORIZATION, bearer)
            .header(header::ACCEPT, "application/json")
            .send()
            .await
            .map_err(|_| "issuer unavailable")?;
        if r.status() != StatusCode::OK {
            return Err("issuer rejected");
        }
        let d = bounded_json(r).await?;
        let mut name = ["family_name", "given_name"]
            .into_iter()
            .filter_map(|k| d[k].as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join(" ");
        if name.is_empty() {
            name = d["name"]
                .as_str()
                .filter(|s| !s.contains('@'))
                .unwrap_or("")
                .trim()
                .into();
        }
        let mut profile = json!({"name":name,"email":d["email"].as_str().unwrap_or("")});
        if self.kanidm.is_some() {
            profile["account_action_mode"] = json!("external");
        }
        Ok(profile)
    }
    async fn action(&self, cookie: &str, action: &str) -> Checked<(String, Vec<HeaderValue>)> {
        if let Some(provider) = &self.kanidm {
            return Ok((provider.action_url(action)?, vec![]));
        }
        let r = self
            .request(
                "http://127.0.0.1:18191/auth/start?rd=%2Fprofile-api%2Factions%2Fcomplete",
                cookie,
            )
            .timeout(Duration::from_secs(8))
            .send()
            .await
            .map_err(|_| "authentication start failed")?;
        if ![302, 303].contains(&r.status().as_u16()) {
            return Err("authentication start failed");
        }
        let destination = action_redirect(
            r.headers()
                .get(header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .ok_or("authorization endpoint")?,
            action,
        )?;
        let cookies: Vec<_> = r
            .headers()
            .get_all(header::SET_COOKIE)
            .iter()
            .cloned()
            .collect();
        if cookies.is_empty() {
            return Err("missing authentication state");
        }
        Ok((destination, cookies))
    }
}
async fn bounded_json(mut r: reqwest::Response) -> Checked<Value> {
    let mut b = Vec::new();
    while let Some(c) = r.chunk().await.map_err(|_| "identity response")? {
        if c.len() > 32768usize.saturating_sub(b.len()) {
            return Err("identity response bound");
        }
        b.extend_from_slice(&c);
    }
    crate::audit_anchor::parse(&b).map_err(|_| "identity JSON")
}
pub fn action_redirect(location: &str, action: &str) -> Checked<String> {
    let mut u = reqwest::Url::parse(location).map_err(|_| "unexpected authorization endpoint")?;
    if !location.starts_with("https://namviet.gpcds.site/realms/")
        || u.scheme() != "https"
        || u.host_str() != Some("namviet.gpcds.site")
        || u.port().is_some()
        || !u.username().is_empty()
        || u.password().is_some()
        || u.path() != "/realms/namviet/protocol/openid-connect/auth"
    {
        return Err("unexpected authorization endpoint");
    }
    if !["UPDATE_PROFILE", "UPDATE_PASSWORD"].contains(&action) {
        return Err("unknown action");
    }
    let pairs: Vec<(String, String)> = u
        .query_pairs()
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    let get = |k: &str| {
        pairs
            .iter()
            .rev()
            .find(|(n, _)| n == k)
            .map(|(_, v)| v.as_str())
    };
    if get("client_id") != Some("finance-web")
        || get("redirect_uri") != Some("https://namviet.gpcds.site/auth/callback")
        || get("code_challenge_method") != Some("S256")
        || get("state").is_none_or(str::is_empty)
        || get("code_challenge").is_none_or(str::is_empty)
    {
        return Err("invalid authorization request");
    }
    // Reject ambiguous security parameters, retaining repeatable unrelated parameters.
    for key in [
        "client_id",
        "redirect_uri",
        "code_challenge_method",
        "state",
        "code_challenge",
    ] {
        if pairs.iter().filter(|(k, _)| k == key).count() != 1 {
            return Err("duplicate authorization parameter");
        }
    }
    u.set_query(None);
    u.set_fragment(None);
    {
        let mut q = u.query_pairs_mut();
        for (k, v) in pairs {
            if k != "kc_action" && k != "prompt" {
                q.append_pair(&k, &v);
            }
        }
        q.append_pair("kc_action", action);
        if action == "UPDATE_PASSWORD" {
            q.append_pair("prompt", "login");
        }
    }
    Ok(u.into())
}
fn response(status: StatusCode, body: Vec<u8>, kind: &str, cookies: Vec<HeaderValue>) -> Response {
    let mut r = Response::new(Body::from(body));
    *r.status_mut() = status;
    r.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_str(kind).expect("static MIME"),
    );
    r.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    r.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    for c in cookies {
        r.headers_mut().append(header::SET_COOKIE, c);
    }
    r
}
fn err(status: StatusCode, msg: &str, cookies: Vec<HeaderValue>) -> Response {
    response(
        status,
        serde_json::to_vec(&json!({"error":msg})).expect("JSON"),
        "application/json",
        cookies,
    )
}
fn cookie(h: &HeaderMap) -> &str {
    h.get(header::COOKIE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
}
async fn handle(State(s): State<Config>, req: Request) -> Response {
    let method = req.method().clone();
    let path = req
        .uri()
        .path_and_query()
        .map(|p| p.as_str())
        .unwrap_or("")
        .to_owned();
    let cookies = cookie(req.headers()).to_owned();
    if method == Method::GET && path == "/profile-api/me" {
        let mut refreshed = vec![];
        return match s.info(&cookies, &mut refreshed).await {
            Ok(d) => response(
                StatusCode::OK,
                serde_json::to_vec(&d).expect("JSON"),
                "application/json",
                refreshed,
            ),
            Err(_) => err(
                StatusCode::SERVICE_UNAVAILABLE,
                "Không tải được hồ sơ",
                refreshed,
            ),
        };
    }
    let key = match s.identity(&cookies).await {
        Ok(k) => k,
        Err(_) => return err(StatusCode::UNAUTHORIZED, "Unauthenticated", vec![]),
    };
    if method == Method::GET {
        let action = match path.as_str() {
            "/profile-api/actions/profile" => Some("UPDATE_PROFILE"),
            "/profile-api/actions/password" => Some("UPDATE_PASSWORD"),
            _ => None,
        };
        if let Some(action) = action {
            return match s.action(&cookies, action).await {
                Ok((to, cs)) => {
                    let mut r = response(StatusCode::SEE_OTHER, vec![], "application/json", cs);
                    if let Ok(v) = HeaderValue::from_str(&to) {
                        r.headers_mut().insert(header::LOCATION, v);
                    }
                    r.headers_mut().insert(
                        header::REFERRER_POLICY,
                        HeaderValue::from_static("no-referrer"),
                    );
                    r
                }
                Err(_) => err(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "Không thể mở phiên xác thực mới. Vui lòng thử lại.",
                    vec![],
                ),
            };
        }
        if path == "/profile-api/actions/complete" {
            return response(StatusCode::OK,b"<!doctype html><html lang=\"vi\"><meta charset=\"utf-8\"><title>Nam Viet</title><body data-nv-action-return=\"1\">Da tro ve ung dung.</body></html>".to_vec(),"text/html; charset=utf-8",vec![]);
        }
        if path != "/profile-api/avatar" {
            return err(StatusCode::NOT_FOUND, "Not found", vec![]);
        }
        let file = s.root.join(format!("{key}.png"));
        return match std::fs::symlink_metadata(&file) {
            Ok(m) if m.is_file() && m.len() <= LIMIT as u64 => {
                match crate::audit_anchor::read_bounded(&file, LIMIT) {
                    Ok(b) => response(StatusCode::OK, b, "image/png", vec![]),
                    Err(_) => err(StatusCode::NOT_FOUND, "No avatar", vec![]),
                }
            }
            _ => err(StatusCode::NOT_FOUND, "No avatar", vec![]),
        };
    }
    if method != Method::POST || path != "/profile-api/avatar" {
        return err(StatusCode::NOT_FOUND, "Not found", vec![]);
    }
    if req
        .headers()
        .get(header::ORIGIN)
        .and_then(|v| v.to_str().ok())
        != Some(ORIGIN)
    {
        return err(StatusCode::FORBIDDEN, "Origin denied", vec![]);
    }
    let n = match req
        .headers()
        .get(header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("0")
        .parse::<usize>()
    {
        Ok(n) => n,
        Err(_) => return err(StatusCode::BAD_REQUEST, "Invalid length", vec![]),
    };
    if !(1..=LIMIT).contains(&n) {
        return err(StatusCode::PAYLOAD_TOO_LARGE, "Ảnh tối đa 2 MB", vec![]);
    }
    let mime = req
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_owned();
    if !["image/png", "image/jpeg", "image/webp"].contains(&mime.as_str()) {
        return err(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "Chỉ hỗ trợ PNG, JPEG, WebP",
            vec![],
        );
    }
    let permit = match s.decode.clone().try_acquire_owned() {
        Ok(p) => p,
        Err(_) => {
            return err(
                StatusCode::SERVICE_UNAVAILABLE,
                "Image processing busy",
                vec![],
            );
        }
    };
    let b = match tokio::time::timeout(Duration::from_secs(5), to_bytes(req.into_body(), LIMIT))
        .await
    {
        Ok(Ok(b)) if b.len() == n => b,
        _ => return err(StatusCode::BAD_REQUEST, "Ảnh không hợp lệ", vec![]),
    };
    let result = tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let png = avatar(&b, &mime)?;
        let mut file =
            tempfile::NamedTempFile::new_in(&s.root).map_err(|_| "avatar temporary file")?;
        file.write_all(&png).map_err(|_| "avatar write")?;
        file.as_file().sync_all().map_err(|_| "avatar sync")?;
        file.persist(s.root.join(format!("{key}.png")))
            .map_err(|_| "avatar replace")?;
        #[cfg(unix)]
        std::fs::File::open(&s.root)
            .and_then(|d| d.sync_all())
            .map_err(|_| "avatar directory sync")?;
        Ok::<(), &'static str>(())
    })
    .await;
    match result {
        Ok(Ok(())) => response(
            StatusCode::OK,
            b"{\"ok\":true}".to_vec(),
            "application/json",
            vec![],
        ),
        _ => err(StatusCode::BAD_REQUEST, "Ảnh không hợp lệ", vec![]),
    }
}
pub fn router(s: Config) -> Router {
    Router::new().fallback(handle).with_state(s)
}
pub async fn serve() -> Checked<()> {
    let mut s = Config::new(
        std::env::var_os("NV_PROFILE_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|| "/var/lib/namviet-profile".into()),
    )?;
    if let Some(issuer) = std::env::var_os("NV_KANIDM_ISSUER") {
        let issuer = issuer
            .into_string()
            .map_err(|_| "invalid issuer encoding")?;
        let client = std::env::var("NV_KANIDM_CLIENT_ID").map_err(|_| "Kanidm client required")?;
        s.kanidm = Some(KanidmProfile::from_issuer(&issuer, &client)?);
    }
    let listener = tokio::net::TcpListener::bind("127.0.0.1:18192")
        .await
        .map_err(|_| "profile bind")?;
    axum::serve(listener, router(s))
        .await
        .map_err(|_| "profile server")
}
pub fn avatar(raw: &[u8], mime: &str) -> Checked<Vec<u8>> {
    if raw.is_empty() || raw.len() > LIMIT {
        return Err("image byte bound");
    }
    let guessed = image::guess_format(raw).map_err(|_| "image signature")?;
    if !matches!(
        guessed,
        ImageFormat::Png | ImageFormat::Jpeg | ImageFormat::WebP
    ) || !["image/png", "image/jpeg", "image/webp"].contains(&mime)
    {
        return Err("image format");
    }
    let (w, h) = ImageReader::with_format(Cursor::new(raw), guessed)
        .into_dimensions()
        .map_err(|_| "image dimensions")?;
    if w == 0 || h == 0 || u64::from(w) * u64::from(h) > PIXELS {
        return Err("image pixel bound");
    }
    let mut reader = ImageReader::with_format(Cursor::new(raw), guessed);
    let mut limits = image::Limits::default();
    limits.max_alloc = Some(128 * 1024 * 1024);
    limits.max_image_width = Some(w);
    limits.max_image_height = Some(h);
    reader.limits(limits);
    let decoded = reader.decode().map_err(|_| "image decode")?;
    let oriented = match orientation(raw, guessed) {
        2 => decoded.fliph(),
        3 => decoded.rotate180(),
        4 => decoded.flipv(),
        5 => decoded.rotate90().fliph(),
        6 => decoded.rotate90(),
        7 => decoded.rotate270().fliph(),
        8 => decoded.rotate270(),
        _ => decoded,
    };
    let out =
        DynamicImage::ImageRgb8(oriented.to_rgb8()).resize_to_fill(256, 256, FilterType::Lanczos3);
    let mut png = Cursor::new(Vec::new());
    out.write_to(&mut png, ImageFormat::Png)
        .map_err(|_| "PNG encode")?;
    Ok(png.into_inner())
}
// Read only TIFF orientation; never evaluate arbitrary metadata. Every offset is checked.
fn tiff_orientation(t: &[u8]) -> Option<u16> {
    let little = t.get(..2)? == b"II";
    if !little && t.get(..2)? != b"MM" {
        return None;
    }
    let u16at = |p: usize| -> Option<u16> {
        let a: [u8; 2] = t.get(p..p.checked_add(2)?)?.try_into().ok()?;
        Some(if little {
            u16::from_le_bytes(a)
        } else {
            u16::from_be_bytes(a)
        })
    };
    let u32at = |p: usize| -> Option<u32> {
        let a: [u8; 4] = t.get(p..p.checked_add(4)?)?.try_into().ok()?;
        Some(if little {
            u32::from_le_bytes(a)
        } else {
            u32::from_be_bytes(a)
        })
    };
    if u16at(2)? != 42 {
        return None;
    }
    let p = usize::try_from(u32at(4)?).ok()?;
    let count = usize::from(u16at(p)?);
    for i in 0..count.min(4096) {
        let at = p.checked_add(2)?.checked_add(i.checked_mul(12)?)?;
        if u16at(at)? == 0x112 && u16at(at + 2)? == 3 && u32at(at + 4)? == 1 {
            let v = u16at(at + 8)?;
            return (1..=8).contains(&v).then_some(v);
        }
    }
    None
}
fn orientation(raw: &[u8], format: ImageFormat) -> u16 {
    let tiff = match format {
        ImageFormat::Jpeg => {
            let mut p = 2;
            let mut found = None;
            while p + 4 <= raw.len() && raw[p] == 0xff {
                let marker = raw[p + 1];
                if marker == 0xda || marker == 0xd9 {
                    break;
                }
                let len = usize::from(u16::from_be_bytes([raw[p + 2], raw[p + 3]]));
                if len < 2 || p + 2 + len > raw.len() {
                    break;
                }
                let b = &raw[p + 4..p + 2 + len];
                if marker == 0xe1 && b.starts_with(b"Exif\0\0") {
                    found = Some(&b[6..]);
                    break;
                }
                p += len + 2;
            }
            found
        }
        ImageFormat::Png => {
            let mut p = 8;
            let mut found = None;
            while p + 12 <= raw.len() {
                let len =
                    u32::from_be_bytes(raw[p..p + 4].try_into().expect("four bytes")) as usize;
                if len > raw.len() - p - 12 {
                    break;
                }
                if &raw[p + 4..p + 8] == b"eXIf" {
                    found = Some(&raw[p + 8..p + 8 + len]);
                    break;
                }
                p += len + 12;
            }
            found
        }
        ImageFormat::WebP => {
            let mut p = 12;
            let mut found = None;
            while p + 8 <= raw.len() {
                let len =
                    u32::from_le_bytes(raw[p + 4..p + 8].try_into().expect("four bytes")) as usize;
                if len > raw.len() - p - 8 {
                    break;
                }
                if &raw[p..p + 4] == b"EXIF" {
                    let b = &raw[p + 8..p + 8 + len];
                    found = Some(b.strip_prefix(b"Exif\0\0").unwrap_or(b));
                    break;
                }
                p += 8 + len + (len % 2);
            }
            found
        }
        _ => None,
    };
    tiff.and_then(tiff_orientation).unwrap_or(1)
}
#[cfg(test)]
mod tests {
    use super::*;
    fn location() -> String {
        let mut u = reqwest::Url::parse(
            "https://namviet.gpcds.site/realms/namviet/protocol/openid-connect/auth",
        )
        .unwrap();
        u.query_pairs_mut().extend_pairs([
            ("client_id", "finance-web"),
            ("redirect_uri", "https://namviet.gpcds.site/auth/callback"),
            ("code_challenge_method", "S256"),
            ("state", "synthetic"),
            ("code_challenge", "synthetic"),
            ("kc_action", "old"),
            ("prompt", "none"),
        ]);
        u.into()
    }
    #[test]
    fn kanidm_account_management_is_fixed_to_trusted_origin() {
        let provider = KanidmProfile::from_issuer(
            "https://identity.invalid/oauth2/openid/finance-web",
            "finance-web",
        )
        .unwrap();
        assert_eq!(
            provider.userinfo,
            "https://identity.invalid/oauth2/openid/finance-web/userinfo"
        );
        assert_eq!(
            provider.action_url("UPDATE_PROFILE").unwrap(),
            "https://identity.invalid/ui/profile"
        );
        assert_eq!(
            provider.action_url("UPDATE_PASSWORD").unwrap(),
            "https://identity.invalid/ui/update_credentials"
        );
        assert!(provider.action_url("unknown").is_err());
        for invalid in [
            "http://identity.invalid/oauth2/openid/finance-web",
            "https://identity.invalid/oauth2/openid/other",
            "https://identity.invalid/oauth2/openid/finance-web?redirect=evil",
            "https://user@identity.invalid/oauth2/openid/finance-web",
        ] {
            assert!(KanidmProfile::from_issuer(invalid, "finance-web").is_err());
        }
    }
    #[test]
    fn pkce_origin_endpoint_and_parameter_guards() {
        let s = location();
        let u = reqwest::Url::parse(&action_redirect(&s, "UPDATE_PASSWORD").unwrap()).unwrap();
        assert!(u.query_pairs().any(|(k, v)| k == "prompt" && v == "login"));
        assert_eq!(u.query_pairs().filter(|(k, _)| k == "kc_action").count(), 1);
        for bad in [
            s.replace("https:", "http:"),
            s.replace("namviet.gpcds.site/realms", "evil.invalid/realms"),
            s.replace("S256", "plain"),
            s.replace("finance-web", "evil"),
            format!("{s}&state=ambiguous"),
            s.replace("state=synthetic", "state="),
        ] {
            assert!(action_redirect(&bad, "UPDATE_PROFILE").is_err());
        }
        assert!(action_redirect(&s, "UNKNOWN").is_err());
    }
    #[test]
    fn bounded_decode_fit_and_exif() {
        let source = DynamicImage::new_rgb8(80, 40);
        let mut b = Cursor::new(Vec::new());
        source.write_to(&mut b, ImageFormat::Png).unwrap();
        let out = avatar(b.get_ref(), "image/png").unwrap();
        let im = image::load_from_memory(&out).unwrap();
        assert_eq!((im.width(), im.height()), (256, 256));
        assert!(avatar(b"garbage", "image/png").is_err());
        assert!(avatar(&vec![0; LIMIT + 1], "image/png").is_err());
        let t = b"II\x2a\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0\x06\0\0\0";
        assert_eq!(tiff_orientation(t), Some(6));
        assert_eq!(tiff_orientation(&t[..11]), None);
    }
}
