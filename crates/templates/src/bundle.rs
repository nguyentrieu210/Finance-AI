//! Assemble complete bundles from trusted, independently read-back artifacts.
//! Does not grant download authority, render templates, or mark a job complete.
use crate::bundle_spec::{self, Output};
use finance_shared::ids::{CompanyScope, ResourceId, RevisionId};
use finance_shared::upload_contract::Sha256Digest;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    io::{Cursor, Write},
};
use zip::{ZipWriter, write::SimpleFileOptions};

const MAX_BYTES: usize = 64 * 1024 * 1024;
const MAX_ORIGINALS: usize = 64;
const MANIFEST: &str = "bundle-manifest.json";

pub struct Pin<'a> {
    pub scope: CompanyScope,
    pub dossier: ResourceId,
    pub revision: RevisionId,
    pub snapshot: ResourceId,
    pub outputs: &'a [Output<'a>],
}
/// Artifact material must be obtained using authorized immutable storage readback.
pub struct Rendered<'a> {
    pub scope: CompanyScope,
    pub snapshot: ResourceId,
    pub template: ResourceId,
    pub version: u64,
    pub filename: &'a str,
    pub expected: Sha256Digest,
    pub bytes: &'a [u8],
}
pub struct Original<'a> {
    pub scope: CompanyScope,
    pub revision: RevisionId,
    pub document: ResourceId,
    pub filename: &'a str,
    pub expected: Sha256Digest,
    pub bytes: &'a [u8],
}
/// Sealed authorization projection for originals, not a client-provided flag.
pub struct OriginalPin<'a> {
    pub document: ResourceId,
    pub filename: &'a str,
    pub expected: Sha256Digest,
    pub bytes: u64,
}

#[derive(Debug, Eq, PartialEq)]
pub enum Error {
    InvalidPlan,
    Missing,
    Unexpected,
    Duplicate,
    Integrity,
    Limit,
    Archive,
}
#[derive(Debug)]
pub struct Bundle {
    pub bytes: Vec<u8>,
    pub sha256: [u8; 32],
    pub manifest_sha256: [u8; 32],
}
#[derive(Serialize)]
struct Member<'a> {
    order: usize,
    filename: &'a str,
    source: &'static str,
    source_id: ResourceId,
    template_version: Option<u64>,
    sha256: String,
    bytes: usize,
}
#[derive(Serialize)]
struct Manifest<'a> {
    schema: &'static str,
    dossier: ResourceId,
    revision: RevisionId,
    snapshot: ResourceId,
    members: Vec<Member<'a>>,
}
fn digest(bytes: &[u8]) -> [u8; 32] {
    Sha256::digest(bytes).into()
}
fn verified(expected: Sha256Digest, bytes: &[u8]) -> bool {
    !bytes.is_empty() && expected.as_bytes() == digest(bytes)
}
fn safe_original(name: &str) -> bool {
    name.starts_with("original-")
        && name.len() <= 128
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        && [".pdf", ".jpg", ".png", ".docx", ".xlsx"]
            .iter()
            .any(|ext| name.ends_with(ext))
}
fn add_size(total: &mut usize, len: usize) -> Result<(), Error> {
    *total = total.checked_add(len).ok_or(Error::Limit)?;
    if *total > MAX_BYTES {
        return Err(Error::Limit);
    }
    Ok(())
}

pub fn assemble(
    pin: &Pin<'_>,
    rendered: &[Rendered<'_>],
    original_pins: &[OriginalPin<'_>],
    originals: &[Original<'_>],
) -> Result<Bundle, Error> {
    if !bundle_spec::valid(pin.scope, pin.outputs)
        || original_pins.len() > MAX_ORIGINALS
        || originals.len() > MAX_ORIGINALS
        || rendered.len() > 64
    {
        return Err(Error::InvalidPlan);
    }
    if rendered.len() < pin.outputs.len() || originals.len() < original_pins.len() {
        return Err(Error::Missing);
    }
    if rendered.len() > pin.outputs.len() || originals.len() > original_pins.len() {
        return Err(Error::Unexpected);
    }
    let mut by_name = BTreeMap::new();
    for r in rendered {
        if r.scope != pin.scope || r.snapshot != pin.snapshot {
            return Err(Error::Unexpected);
        }
        if by_name.insert(r.filename, r).is_some() {
            return Err(Error::Duplicate);
        }
    }
    let mut by_id = BTreeMap::new();
    for r in originals {
        if r.scope != pin.scope || r.revision != pin.revision {
            return Err(Error::Unexpected);
        }
        if by_id.insert(r.document, r).is_some() {
            return Err(Error::Duplicate);
        }
    }
    let mut names = BTreeSet::from([MANIFEST.to_owned()]);
    let mut members = Vec::new();
    let mut files = Vec::new();
    let mut total = 0;
    for output in pin.outputs {
        let r = by_name.remove(output.filename).ok_or(Error::Missing)?;
        if r.template != output.template || r.version != output.version {
            return Err(Error::Unexpected);
        }
        if !names.insert(r.filename.to_ascii_lowercase()) {
            return Err(Error::Duplicate);
        }
        if !verified(r.expected, r.bytes) {
            return Err(Error::Integrity);
        }
        add_size(&mut total, r.bytes.len())?;
        members.push(Member {
            order: members.len() + 1,
            filename: r.filename,
            source: "template",
            source_id: r.template,
            template_version: Some(r.version),
            sha256: format!("{:x}", Sha256::digest(r.bytes)),
            bytes: r.bytes.len(),
        });
        files.push((r.filename, r.bytes));
    }
    for p in original_pins {
        let r = by_id.remove(&p.document).ok_or(Error::Missing)?;
        if !safe_original(p.filename) || r.filename != p.filename {
            return Err(Error::Unexpected);
        }
        if !names.insert(r.filename.to_ascii_lowercase()) {
            return Err(Error::Duplicate);
        }
        if r.expected != p.expected
            || r.bytes.len() as u64 != p.bytes
            || !verified(p.expected, r.bytes)
        {
            return Err(Error::Integrity);
        }
        add_size(&mut total, r.bytes.len())?;
        members.push(Member {
            order: members.len() + 1,
            filename: r.filename,
            source: "original",
            source_id: r.document,
            template_version: None,
            sha256: format!("{:x}", Sha256::digest(r.bytes)),
            bytes: r.bytes.len(),
        });
        files.push((r.filename, r.bytes));
    }
    if !by_name.is_empty() || !by_id.is_empty() {
        return Err(Error::Unexpected);
    }
    let manifest = serde_json::to_vec(&Manifest {
        schema: "finance.bundle.manifest.v1",
        dossier: pin.dossier,
        revision: pin.revision,
        snapshot: pin.snapshot,
        members,
    })
    .map_err(|_| Error::Archive)?;
    add_size(&mut total, manifest.len())?;
    let mut archive = ZipWriter::new(Cursor::new(Vec::new()));
    // Office/PDF files are already compressed. Stored entries give bounded cost
    // and deterministic bytes; no filesystem extraction or path traversal.
    let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    for (name, bytes) in files {
        archive
            .start_file(name, options)
            .map_err(|_| Error::Archive)?;
        archive.write_all(bytes).map_err(|_| Error::Archive)?;
    }
    archive
        .start_file(MANIFEST, options)
        .map_err(|_| Error::Archive)?;
    archive.write_all(&manifest).map_err(|_| Error::Archive)?;
    let bytes = archive.finish().map_err(|_| Error::Archive)?.into_inner();
    if bytes.len() > MAX_BYTES {
        return Err(Error::Limit);
    }
    Ok(Bundle {
        sha256: digest(&bytes),
        manifest_sha256: digest(&manifest),
        bytes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bundle_spec::Format;
    use std::io::Read;
    use uuid::Uuid;
    fn id(n: u128) -> ResourceId {
        Uuid::from_u128(n).try_into().unwrap()
    }
    fn hash(bytes: &[u8]) -> Sha256Digest {
        Sha256Digest::parse(&format!("{:x}", Sha256::digest(bytes))).unwrap()
    }
    #[test]
    fn complete_bundle_preserves_order_and_pinned_provenance() {
        let scope = CompanyScope {
            tenant: Uuid::from_u128(1).try_into().unwrap(),
            company: Uuid::from_u128(2).try_into().unwrap(),
        };
        let revision = Uuid::from_u128(3).try_into().unwrap();
        let outputs = [
            Output {
                scope,
                template: id(4),
                version: 2,
                format: Format::Docx,
                filename: "request.docx",
            },
            Output {
                scope,
                template: id(5),
                version: 3,
                format: Format::Xlsx,
                filename: "details.xlsx",
            },
            Output {
                scope,
                template: id(6),
                version: 1,
                format: Format::Pdf,
                filename: "summary.pdf",
            },
        ];
        let pin = Pin {
            scope,
            dossier: id(7),
            revision,
            snapshot: id(8),
            outputs: &outputs,
        };
        let a = b"synthetic docx";
        let b = b"synthetic xlsx";
        let c = b"synthetic pdf";
        let rendered = [
            Rendered {
                scope,
                snapshot: pin.snapshot,
                template: id(5),
                version: 3,
                filename: "details.xlsx",
                expected: hash(b),
                bytes: b,
            },
            Rendered {
                scope,
                snapshot: pin.snapshot,
                template: id(4),
                version: 2,
                filename: "request.docx",
                expected: hash(a),
                bytes: a,
            },
            Rendered {
                scope,
                snapshot: pin.snapshot,
                template: id(6),
                version: 1,
                filename: "summary.pdf",
                expected: hash(c),
                bytes: c,
            },
        ];
        let source = b"original evidence";
        let pins = [OriginalPin {
            document: id(9),
            filename: "original-9.pdf",
            expected: hash(source),
            bytes: source.len() as u64,
        }];
        let originals = [Original {
            scope,
            revision,
            document: id(9),
            filename: "original-9.pdf",
            expected: hash(source),
            bytes: source,
        }];
        let bundle = assemble(&pin, &rendered, &pins, &originals).unwrap();
        assert_eq!(bundle.sha256, digest(&bundle.bytes));
        assert_eq!(
            bundle.sha256,
            assemble(&pin, &rendered, &pins, &originals).unwrap().sha256
        );
        let mut archive = zip::ZipArchive::new(Cursor::new(bundle.bytes)).unwrap();
        assert_eq!(archive.len(), 5);
        assert_eq!(archive.by_index(0).unwrap().name(), "request.docx");
        assert_eq!(archive.by_index(1).unwrap().name(), "details.xlsx");
        let mut raw = Vec::new();
        archive
            .by_name(MANIFEST)
            .unwrap()
            .read_to_end(&mut raw)
            .unwrap();
        assert_eq!(bundle.manifest_sha256, digest(&raw));
        let manifest: serde_json::Value = serde_json::from_slice(&raw).unwrap();
        assert_eq!(manifest["members"][1]["template_version"], 3);
        assert_eq!(manifest["members"][3]["source"], "original");
        assert_eq!(
            assemble(&pin, &rendered[..2], &pins, &originals).unwrap_err(),
            Error::Missing
        );
        assert_eq!(
            assemble(&pin, &rendered, &pins, &[]).unwrap_err(),
            Error::Missing
        );
        let mut invalid = rendered;
        invalid[0].expected = hash(a);
        assert_eq!(
            assemble(&pin, &invalid, &pins, &originals).unwrap_err(),
            Error::Integrity
        );
        invalid[0].expected = hash(b);
        invalid[0].version = 4;
        assert_eq!(
            assemble(&pin, &invalid, &pins, &originals).unwrap_err(),
            Error::Unexpected
        );
    }
}
