//! Independent real loopback MinIO qualification; no production activation.
use base64::{Engine, engine::general_purpose::STANDARD};
use chrono::Utc;
use hmac::{Hmac, Mac};
use reqwest::{
    Client, Method, Url,
    header::{HeaderMap, HeaderName, HeaderValue},
};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, time::Duration};
use uuid::Uuid;
type Checked<T> = Result<T, &'static str>;
const STAGING: &str = "finance-synthetic-staging";
const QUARANTINE: &str = "finance-synthetic-quarantine";
const MIME: &str = "application/pdf";
const DATA: &[u8] = b"%PDF-1.7\nSynthetic provider probe, not a parsed PDF.\n";
const MAX_BYTES: usize = 25 * 1024 * 1024;
fn require(ok: bool, label: &'static str) -> Checked<()> {
    if ok { Ok(()) } else { Err(label) }
}
fn hex(b: &[u8]) -> String {
    crate::audit_anchor::hex(b)
}
fn encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-._~".contains(&b) {
            out.push(char::from(b));
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}
fn mac(k: &[u8], m: &str) -> Vec<u8> {
    let mut h = Hmac::<Sha256>::new_from_slice(k).expect("HMAC key");
    h.update(m.as_bytes());
    h.finalize().into_bytes().to_vec()
}
fn checksum(b: &[u8]) -> String {
    STANDARD.encode(Sha256::digest(b))
}
pub fn loopback(url: &str) -> Checked<Url> {
    let u = Url::parse(url).map_err(|_| "invalid endpoint")?;
    require(
        u.scheme() == "http"
            && u.host_str() == Some("127.0.0.1")
            && u.port().is_some()
            && u.username().is_empty()
            && u.password().is_none()
            && u.fragment().is_none(),
        "non-loopback URL",
    )?;
    Ok(u)
}
fn scoped_key(phase: &str, ids: &[Uuid; 4], generation: u64) -> Checked<String> {
    require(
        ["staging", "quarantine"].contains(&phase)
            && ids.iter().all(|u| !u.is_nil())
            && (1..=9_007_199_254_740_991).contains(&generation),
        "invalid key scope or generation",
    )?;
    Ok(format!(
        "{phase}/{}/{}/{}/{}/{generation}",
        ids[0], ids[1], ids[2], ids[3]
    ))
}
fn version(headers: &HeaderMap) -> Checked<String> {
    let s = headers
        .get("x-amz-version-id")
        .and_then(|v| v.to_str().ok())
        .ok_or("missing immutable version ID")?;
    require(
        !s.is_empty()
            && s.len() <= 1024
            && s != "null"
            && s.bytes().all(|b| (33..=126).contains(&b)),
        "missing immutable version ID",
    )?;
    Ok(s.into())
}
#[derive(Clone)]
struct Probe {
    endpoint: Url,
    access: String,
    secret: String,
    client: Client,
}
impl Probe {
    fn new(endpoint: &str, access: String, secret: String) -> Checked<Self> {
        let endpoint = loopback(endpoint)?;
        require(
            endpoint.path() == "/" && endpoint.query().is_none(),
            "invalid endpoint",
        )?;
        require(
            !access.is_empty()
                && !secret.is_empty()
                && access.len() <= 256
                && secret.len() <= 1024
                && access.bytes().all(|b| (33..=126).contains(&b))
                && secret.bytes().all(|b| (33..=126).contains(&b)),
            "invalid disposable credentials",
        )?;
        let client = Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(10))
            .build()
            .map_err(|_| "client configuration")?;
        Ok(Self {
            endpoint,
            access,
            secret,
            client,
        })
    }
    fn presign(
        &self,
        method: &Method,
        path: &str,
        query: BTreeMap<String, String>,
        mut headers: BTreeMap<String, String>,
        ttl: u16,
        stamp: &str,
    ) -> Checked<(Url, HeaderMap)> {
        require(
            (1..=300).contains(&ttl) && stamp.len() == 16,
            "invalid grant bounds",
        )?;
        let host = format!("127.0.0.1:{}", self.endpoint.port().ok_or("provider port")?);
        headers.insert("host".into(), host);
        let names = headers.keys().cloned().collect::<Vec<_>>().join(";");
        use std::fmt::Write as _;
        let mut canonical_headers = String::new();
        for (k, v) in &headers {
            writeln!(canonical_headers, "{k}:{}", v.trim()).expect("write to string");
        }
        let date = &stamp[..8];
        let scope = format!("{date}/us-east-1/s3/aws4_request");
        let mut q = query;
        q.insert("X-Amz-Algorithm".into(), "AWS4-HMAC-SHA256".into());
        q.insert(
            "X-Amz-Credential".into(),
            format!("{}/{scope}", self.access),
        );
        q.insert("X-Amz-Date".into(), stamp.into());
        q.insert("X-Amz-Expires".into(), ttl.to_string());
        q.insert("X-Amz-SignedHeaders".into(), names.clone());
        let canonical_query = q
            .iter()
            .map(|(k, v)| format!("{}={}", encode(k), encode(v)))
            .collect::<Vec<_>>()
            .join("&");
        let canonical_path = path.split('/').map(encode).collect::<Vec<_>>().join("/");
        let canonical = format!(
            "{}\n{canonical_path}\n{canonical_query}\n{canonical_headers}\n{names}\nUNSIGNED-PAYLOAD",
            method.as_str()
        );
        let to_sign = format!(
            "AWS4-HMAC-SHA256\n{stamp}\n{scope}\n{}",
            hex(&Sha256::digest(canonical.as_bytes()))
        );
        let key = mac(
            &mac(
                &mac(
                    &mac(format!("AWS4{}", self.secret).as_bytes(), date),
                    "us-east-1",
                ),
                "s3",
            ),
            "aws4_request",
        );
        let signature = hex(&mac(&key, &to_sign));
        let mut url = self.endpoint.clone();
        url.set_path(&canonical_path);
        url.set_query(Some(&format!(
            "{canonical_query}&X-Amz-Signature={signature}"
        )));
        let mut out = HeaderMap::new();
        for (k, v) in headers {
            out.insert(
                HeaderName::from_bytes(k.as_bytes()).map_err(|_| "header")?,
                HeaderValue::from_str(&v).map_err(|_| "header")?,
            );
        }
        Ok((url, out))
    }
    async fn raw(
        &self,
        url: Url,
        method: Method,
        headers: HeaderMap,
        body: Vec<u8>,
        cap: usize,
    ) -> Checked<(u16, HeaderMap, Vec<u8>)> {
        let checked = loopback(url.as_str())?;
        require(
            checked.port() == self.endpoint.port(),
            "unexpected provider address",
        )?;
        let mut r = self
            .client
            .request(method, url)
            .headers(headers)
            .body(body)
            .send()
            .await
            .map_err(|_| "provider transport")?;
        let status = r.status().as_u16();
        let headers = r.headers().clone();
        let mut bytes = Vec::new();
        while let Some(c) = r.chunk().await.map_err(|_| "provider body")? {
            if c.len() > cap.saturating_sub(bytes.len()) {
                return Err("provider response bound");
            }
            bytes.extend_from_slice(&c);
        }
        Ok((status, headers, bytes))
    }
    async fn request(
        &self,
        method: Method,
        path: &str,
        query: BTreeMap<String, String>,
        headers: BTreeMap<String, String>,
        body: Vec<u8>,
        cap: usize,
    ) -> Checked<(u16, HeaderMap, Vec<u8>)> {
        let stamp = Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
        let (url, h) = self.presign(&method, path, query, headers, 60, &stamp)?;
        self.raw(url, method, h, body, cap).await
    }
    fn upload(&self, key: &str, data: &[u8], ttl: u16) -> Checked<(Url, HeaderMap)> {
        require(
            (1..=MAX_BYTES).contains(&data.len()),
            "invalid upload bounds",
        )?;
        let headers = BTreeMap::from([
            ("content-length".into(), data.len().to_string()),
            ("content-type".into(), MIME.into()),
            ("x-amz-checksum-sha256".into(), checksum(data)),
            ("if-none-match".into(), "*".into()),
        ]);
        self.presign(
            &Method::PUT,
            &format!("/{STAGING}/{key}"),
            BTreeMap::new(),
            headers,
            ttl,
            &Utc::now().format("%Y%m%dT%H%M%SZ").to_string(),
        )
    }
    async fn versions(&self, bucket: &str, key: &str) -> Checked<Vec<String>> {
        let (status, _, xml) = self
            .request(
                Method::GET,
                &format!("/{bucket}"),
                BTreeMap::from([
                    ("versions".into(), String::new()),
                    ("prefix".into(), key.into()),
                ]),
                BTreeMap::new(),
                vec![],
                131072,
            )
            .await?;
        require(status == 200, "list versions rejected")?;
        xml_values(&xml, b"VersionId")
    }
    async fn read_verified(
        &self,
        bucket: &str,
        key: &str,
        v: &str,
        data: &[u8],
    ) -> Checked<Vec<u8>> {
        require(
            !v.is_empty()
                && v != "null"
                && v.len() <= 1024
                && (1..=MAX_BYTES).contains(&data.len()),
            "invalid read bound or version",
        )?;
        let (s, h, b) = self
            .request(
                Method::GET,
                &format!("/{bucket}/{key}"),
                BTreeMap::from([("versionId".into(), v.into())]),
                BTreeMap::new(),
                vec![],
                data.len() + 1,
            )
            .await?;
        require(
            s == 200 && version(&h)? == v,
            "provider returned wrong version",
        )?;
        require(
            h.get("content-length")
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.parse::<usize>().ok())
                == Some(data.len()),
            "provider length mismatch",
        )?;
        require(
            h.get("content-type").and_then(|v| v.to_str().ok()) == Some(MIME),
            "provider MIME metadata mismatch",
        )?;
        require(
            b.len() == data.len()
                && Sha256::digest(&b) == Sha256::digest(data)
                && b.starts_with(b"%PDF-"),
            "actual length digest or signature mismatch",
        )?;
        Ok(b)
    }
    async fn put(
        &self,
        bucket: &str,
        key: &str,
        data: &[u8],
        conditional: bool,
    ) -> Checked<(u16, HeaderMap)> {
        let mut h = BTreeMap::from([
            ("content-length".into(), data.len().to_string()),
            ("content-type".into(), MIME.into()),
            ("x-amz-checksum-sha256".into(), checksum(data)),
        ]);
        if conditional {
            h.insert("if-none-match".into(), "*".into());
        }
        let (s, h, _) = self
            .request(
                Method::PUT,
                &format!("/{bucket}/{key}"),
                BTreeMap::new(),
                h,
                data.to_vec(),
                8192,
            )
            .await?;
        Ok((s, h))
    }
}
fn xml_values(raw: &[u8], tag: &[u8]) -> Checked<Vec<String>> {
    use quick_xml::{Reader, events::Event};
    let mut reader = Reader::from_reader(raw);
    let mut out = Vec::new();
    let mut active = false;
    loop {
        match reader.read_event().map_err(|_| "invalid provider XML")? {
            Event::Start(e) => active = e.local_name().as_ref() == tag,
            Event::Text(t) if active => {
                out.push(t.unescape().map_err(|_| "provider XML text")?.into_owned())
            }
            Event::End(_) => active = false,
            Event::DocType(_) => return Err("provider XML DTD forbidden"),
            Event::Eof => return Ok(out),
            _ => {}
        }
    }
}
fn random_id() -> Checked<Uuid> {
    let mut b = [0; 16];
    getrandom::getrandom(&mut b).map_err(|_| "OS entropy")?;
    b[6] = (b[6] & 15) | 64;
    b[8] = (b[8] & 63) | 128;
    Ok(Uuid::from_bytes(b))
}
pub async fn run() -> Checked<()> {
    let p = Probe::new(
        &std::env::var("FINANCE_S3_PROBE_ENDPOINT").map_err(|_| "missing loopback endpoint")?,
        std::env::var("MINIO_ROOT_USER").map_err(|_| "missing disposable user")?,
        std::env::var("MINIO_ROOT_PASSWORD").map_err(|_| "missing disposable password")?,
    )?;
    for bucket in [STAGING, QUARANTINE] {
        let (s, _, _) = p
            .request(
                Method::PUT,
                &format!("/{bucket}"),
                BTreeMap::new(),
                BTreeMap::new(),
                vec![],
                8192,
            )
            .await?;
        require(s == 200, "bucket creation rejected")?;
        let (s,_,_)=p.request(Method::PUT,&format!("/{bucket}"),BTreeMap::from([("versioning".into(),String::new())]),BTreeMap::new(),br#"<VersioningConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Status>Enabled</Status></VersioningConfiguration>"#.to_vec(),8192).await?;
        require(s == 200, "versioning enable rejected")?;
        let (s, _, b) = p
            .request(
                Method::GET,
                &format!("/{bucket}"),
                BTreeMap::from([("versioning".into(), String::new())]),
                BTreeMap::new(),
                vec![],
                8192,
            )
            .await?;
        require(
            s == 200 && xml_values(&b, b"Status")? == ["Enabled"],
            "versioning disabled",
        )?;
    }
    let ids = [random_id()?, random_id()?, random_id()?, random_id()?];
    let key = scoped_key("staging", &ids, 1)?;
    let next = scoped_key("staging", &ids, 2)?;
    let original = scoped_key("quarantine", &ids, 1)?;
    require(key != next && key != original, "generation phase alias")?;
    let mut other = DATA.to_vec();
    let n = other.len();
    other[n - 2] = b'!';
    let (url, h) = p.upload(&key, DATA, 60)?;
    let signed = url
        .query_pairs()
        .find(|(k, _)| k == "X-Amz-SignedHeaders")
        .map(|(_, v)| v.into_owned())
        .ok_or("missing signed constraints")?;
    for name in [
        "content-length",
        "content-type",
        "host",
        "x-amz-checksum-sha256",
        "if-none-match",
    ] {
        require(
            signed.split(';').any(|s| s == name),
            "signed grant missing required constraints",
        )?;
    }
    let mut too_long = DATA.to_vec();
    too_long.push(b'x');
    let mut length_h = h.clone();
    length_h.insert(
        "content-length",
        HeaderValue::from_str(&too_long.len().to_string()).map_err(|_| "length header")?,
    );
    let mut mime_h = h.clone();
    mime_h.insert("content-type", HeaderValue::from_static("text/plain"));
    for (b, bh) in [
        (other.clone(), h.clone()),
        (too_long, length_h),
        (DATA.to_vec(), mime_h),
    ] {
        let (s, _, _) = p.raw(url.clone(), Method::PUT, bh, b, 8192).await?;
        require(
            (400..500).contains(&s),
            "provider accepted invalid signed upload",
        )?;
    }
    require(
        p.versions(STAGING, &key).await?.is_empty(),
        "invalid upload persisted a version",
    )?;
    let (s, r, _) = p
        .raw(url.clone(), Method::PUT, h.clone(), DATA.to_vec(), 8192)
        .await?;
    require(s == 200, "valid signed upload rejected")?;
    let first = version(&r)?;
    let (s, _, _) = p.raw(url, Method::PUT, h, DATA.to_vec(), 8192).await?;
    require([409, 412].contains(&s), "same grant overwrote object")?;
    let private = |bucket: &str, key: &str| -> Checked<Url> {
        p.endpoint
            .join(&format!("/{bucket}/{key}"))
            .map_err(|_| "private URL")
    };
    let (s, _, _) = p
        .raw(
            private(STAGING, &key)?,
            Method::GET,
            HeaderMap::new(),
            vec![],
            8192,
        )
        .await?;
    require([403, 404].contains(&s), "anonymous staging read allowed")?;
    let verified = p.read_verified(STAGING, &key, &first, DATA).await?;
    let (s, h) = p.put(STAGING, &key, &other, false).await?;
    require(
        s == 200 && version(&h)? != first,
        "provider reused version ID",
    )?;
    require(
        p.read_verified(STAGING, &key, &first, DATA).await? == verified,
        "staged version changed after alias overwrite",
    )?;
    let (a, b) = tokio::join!(
        p.put(QUARANTINE, &original, &verified, true),
        p.put(QUARANTINE, &original, &verified, true)
    );
    let outcomes = [a?, b?];
    require(
        outcomes.iter().filter(|(s, _)| *s == 200).count() == 1
            && outcomes
                .iter()
                .filter(|(s, _)| [409, 412].contains(s))
                .count()
                == 1,
        "concurrent original creation was not exclusive",
    )?;
    let original_version = version(
        &outcomes
            .iter()
            .find(|(s, _)| *s == 200)
            .ok_or("no promotion")?
            .1,
    )?;
    require(
        p.read_verified(QUARANTINE, &original, &original_version, DATA)
            .await?
            == DATA,
        "original read-back mismatch",
    )?;
    let (s, _) = p.put(QUARANTINE, &original, &other, true).await?;
    require([409, 412].contains(&s), "original overwrite allowed")?;
    require(
        p.versions(QUARANTINE, &original).await? == [original_version],
        "unexpected quarantine versions",
    )?;
    let (s, _, _) = p
        .raw(
            private(QUARANTINE, &original)?,
            Method::GET,
            HeaderMap::new(),
            vec![],
            8192,
        )
        .await?;
    require([403, 404].contains(&s), "anonymous quarantine read allowed")?;
    let (u, h) = p.upload(&next, DATA, 1)?;
    tokio::time::sleep(Duration::from_secs(3)).await;
    let (s, _, _) = p.raw(u, Method::PUT, h, DATA.to_vec(), 8192).await?;
    require((400..500).contains(&s), "expired grant accepted")?;
    require(
        p.versions(STAGING, &next).await?.is_empty(),
        "expired grant persisted a version",
    )?;
    println!(
        "PASS: real S3-compatible provider signed bounds/checksum, private buckets, exact version reads, concurrent conditional quarantine, expiry"
    );
    println!(
        "No production authorization, object-lock, scanner, DB attachment, or deletion/retention tested."
    );
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn loopback_and_scope_boundaries() {
        for bad in [
            "https://127.0.0.1:9000/",
            "http://localhost:9000/",
            "http://127.0.0.2:9000/",
            "http://u:p@127.0.0.1:9000/",
            "http://127.0.0.1:9000/#x",
        ] {
            assert!(loopback(bad).is_err());
        }
        let ids = [Uuid::from_u128(1); 4];
        assert!(scoped_key("staging", &ids, 1).is_ok());
        assert!(scoped_key("other", &ids, 1).is_err());
        assert!(scoped_key("staging", &ids, 0).is_err());
        assert!(scoped_key("staging", &[Uuid::nil(); 4], 1).is_err());
    }
    #[test]
    fn signature_binds_all_constraints_and_version_query() {
        let p = Probe::new(
            "http://127.0.0.1:9000/",
            "synthetic".into(),
            "synthetic-secret".into(),
        )
        .unwrap();
        let h = BTreeMap::from([
            ("content-type".into(), MIME.into()),
            ("content-length".into(), DATA.len().to_string()),
            ("if-none-match".into(), "*".into()),
            ("x-amz-checksum-sha256".into(), checksum(DATA)),
        ]);
        let (u, _) = p
            .presign(
                &Method::PUT,
                "/bucket/key",
                BTreeMap::new(),
                h.clone(),
                60,
                "20261129T000000Z",
            )
            .unwrap();
        let mut bad = h;
        bad.insert("content-type".into(), "text/plain".into());
        let (changed, _) = p
            .presign(
                &Method::PUT,
                "/bucket/key",
                BTreeMap::new(),
                bad,
                60,
                "20261129T000000Z",
            )
            .unwrap();
        assert_ne!(u.query(), changed.query());
        assert!(u.query().unwrap().contains(
            "content-length%3Bcontent-type%3Bhost%3Bif-none-match%3Bx-amz-checksum-sha256"
        ));
        assert!(xml_values(b"<!DOCTYPE x><x/>", b"VersionId").is_err());
        assert_eq!(
            xml_values(
                b"<List><Version><VersionId>abc</VersionId></Version></List>",
                b"VersionId"
            )
            .unwrap(),
            ["abc"]
        );
    }
}
