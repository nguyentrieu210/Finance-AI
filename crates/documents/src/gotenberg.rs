//! Private Office-to-PDF transport (SIGN-005, SIGN-021, SIGN-034).
//! Call only from an authorized worker with a CLEAN, version-pinned original.
//! Returned bytes are a quarantine candidate; never a sealed/signable artifact.
use crate::{Availability, Original, hash};
use finance_shared::upload_contract::{DeclaredMime, Sha256Digest};
use reqwest::{Client, Url, header::CONTENT_TYPE};
use std::time::Duration;

const MAX_BYTES: usize = 25 * 1024 * 1024;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Error {
    Configuration,
    Input,
    Unsupported,
    Transport,
    Provider,
    TooLarge,
    InvalidPdf,
}

pub struct Converter {
    endpoint: Url,
    client: Client,
    configured_version: String,
    max_output: usize,
}

pub struct Candidate {
    pub bytes: Vec<u8>,
    pub original: Sha256Digest,
    pub digest: Sha256Digest,
    /// Deployment pin; not a version claim authenticated by the provider.
    pub configured_converter_version: String,
}

fn endpoint(base: &str) -> Result<Url, Error> {
    let mut url = Url::parse(base).map_err(|_| Error::Configuration)?;
    // Only the dedicated private service alias or local sidecar. Never
    // accept a tenant-supplied host, external converter, or arbitrary route.
    if !matches!(url.scheme(), "http" | "https")
        || !matches!(
            url.host_str(),
            Some("gotenberg" | "localhost" | "127.0.0.1")
        )
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path() != "/"
    {
        return Err(Error::Configuration);
    }
    url.set_path("/forms/libreoffice/convert");
    Ok(url)
}

fn office_name(mime: DeclaredMime) -> Result<&'static str, Error> {
    match mime {
        DeclaredMime::Docx => Ok("source.docx"),
        DeclaredMime::Xlsx => Ok("source.xlsx"),
        _ => Err(Error::Unsupported),
    }
}

fn multipart(name: &str, boundary: &str, bytes: &[u8]) -> Result<Vec<u8>, Error> {
    if bytes.is_empty() || bytes.len() > MAX_BYTES || !bytes.starts_with(b"PK\x03\x04") {
        return Err(Error::Input);
    }
    if boundary.is_empty()
        || bytes
            .windows(boundary.len())
            .any(|s| s == boundary.as_bytes())
    {
        return Err(Error::Input);
    }
    let mut body = format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"files\"; filename=\"{name}\"\r\nContent-Type: application/octet-stream\r\n\r\n"
    ).into_bytes();
    body.extend_from_slice(bytes);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    Ok(body)
}

impl Converter {
    pub fn new(base: &str, configured_version: &str, max_output: usize) -> Result<Self, Error> {
        if configured_version.is_empty()
            || configured_version.len() > 128
            || !configured_version
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b".-_:".contains(&b))
            || max_output == 0
            || max_output > MAX_BYTES
        {
            return Err(Error::Configuration);
        }
        let client = Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(90))
            .build()
            .map_err(|_| Error::Configuration)?;
        Ok(Self {
            endpoint: endpoint(base)?,
            client,
            configured_version: configured_version.to_owned(),
            max_output,
        })
    }

    pub async fn convert_clean_office(
        &self,
        original: Original,
        bytes: &[u8],
    ) -> Result<Candidate, Error> {
        if original.availability != Availability::Clean
            || original.bytes != bytes.len() as u64
            || bytes.is_empty()
            || bytes.len() > MAX_BYTES
            || hash(bytes).map_err(|_| Error::Input)? != original.digest
        {
            return Err(Error::Input);
        }
        let name = office_name(original.mime)?;
        let boundary = format!(
            "finance-{}",
            original
                .digest
                .as_bytes()
                .iter()
                .take(16)
                .map(|b| format!("{b:02x}"))
                .collect::<Vec<_>>()
                .join("")
        );
        let body = multipart(name, &boundary, bytes)?;
        let mut response = self
            .client
            .post(self.endpoint.clone())
            .header(
                CONTENT_TYPE,
                format!("multipart/form-data; boundary={boundary}"),
            )
            .body(body)
            .send()
            .await
            .map_err(|_| Error::Transport)?;
        if !response.status().is_success() {
            return Err(Error::Provider);
        }
        let mime = response
            .headers()
            .get(CONTENT_TYPE)
            .and_then(|v| v.to_str().ok());
        if !mime.is_some_and(|v| {
            v.split(';')
                .next()
                .is_some_and(|s| s.trim().eq_ignore_ascii_case("application/pdf"))
        }) {
            return Err(Error::InvalidPdf);
        }
        if response
            .content_length()
            .is_some_and(|n| n > self.max_output as u64)
        {
            return Err(Error::TooLarge);
        }
        let mut output = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| Error::Transport)? {
            if chunk.len() > self.max_output.saturating_sub(output.len()) {
                return Err(Error::TooLarge);
            }
            output.extend_from_slice(&chunk);
        }
        if !output.starts_with(b"%PDF-") {
            return Err(Error::InvalidPdf);
        }
        let digest = hash(&output).map_err(|_| Error::InvalidPdf)?;
        Ok(Candidate {
            bytes: output,
            original: original.digest,
            digest,
            configured_converter_version: self.configured_version.clone(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn private_route_only() {
        assert_eq!(
            endpoint("http://gotenberg:3000").unwrap().path(),
            "/forms/libreoffice/convert"
        );
        for bad in [
            "https://example.org/",
            "http://gotenberg/health",
            "http://gotenberg/?url=other",
            "http://user@gotenberg/",
            "file:///tmp/source",
        ] {
            assert_eq!(endpoint(bad), Err(Error::Configuration));
        }
    }

    #[test]
    fn safe_fixed_filename_and_boundary() {
        assert_eq!(office_name(DeclaredMime::Pdf), Err(Error::Unsupported));
        let body = multipart("source.docx", "unique", b"PK\x03\x04data").unwrap();
        assert!(body.starts_with(b"--unique\r\n"));
        assert!(body.ends_with(b"\r\n--unique--\r\n"));
        assert_eq!(
            multipart("source.docx", "unique", b"PK\x03\x04unique"),
            Err(Error::Input)
        );
    }
}
