use super::{Lease, Receipt, RunFailure, preflight_error};
use finance_documents::{
    Binding,
    s3::{Object, Phase, S3},
};
use finance_shared::{
    contracts::Version,
    ids::{ResourceId, RevisionId},
    upload_contract::{DeclaredMime, Sha256Digest},
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use std::collections::{BTreeMap, BTreeSet};
use uuid::Uuid;

const MAX_TEMPLATE: i64 = 25 * 1024 * 1024;
const MAX_ORIGINAL_TOTAL: i64 = 24 * 1024 * 1024;
const MAX_ORIGINALS: usize = 64;
const MAX_HEADER: usize = 4 * 1024 * 1024;

#[derive(sqlx::FromRow)]
struct Blob {
    document_id: Uuid,
    revision_id: Uuid,
    generation: i64,
    mime: String,
    sha256: String,
    byte_count: i64,
    object_version: Option<String>,
    content: Option<Vec<u8>>,
}

#[derive(sqlx::FromRow)]
struct Source {
    material: Value,
    #[sqlx(flatten)]
    blob: Blob,
    format: String,
}

#[derive(sqlx::FromRow)]
struct AdditionalSource {
    template_id: Uuid,
    template_version: i64,
    format: String,
    #[sqlx(flatten)]
    blob: Blob,
}

struct Expected {
    name: String,
    sha256: String,
    bytes: u64,
}

pub(super) struct Material {
    header: Vec<u8>,
    blobs: Vec<Blob>,
    originals: Vec<Expected>,
    manifests: Vec<Expected>,
    format: String,
    additional_names: Vec<String>,
}

impl Material {
    /// Worker-side comparison against trusted sealed source metadata. The
    /// adapter cannot omit an original or replace its expected digest.
    pub fn check_receipt(&self, receipt: &Receipt) -> Result<(), RunFailure> {
        let by_name: BTreeMap<_, _> = receipt
            .artifacts
            .iter()
            .map(|a| (a.name.as_str(), a))
            .collect();
        if by_name.len() != receipt.artifacts.len()
            || ![
                "request.pdf",
                "evidence-manifest.json",
                "originals-index.json",
                "bundle.zip",
            ]
            .iter()
            .all(|n| by_name.contains_key(n))
            || by_name.len()
                != self.originals.len()
                    + self.manifests.len()
                    + 2
                    + usize::from(self.format != "PDF")
                    + self.additional_names.len()
            || (self.format != "PDF"
                && !by_name
                    .contains_key(format!("request.{}", self.format.to_ascii_lowercase()).as_str()))
            || receipt
                .artifacts
                .iter()
                .filter(|a| a.name.starts_with("original-"))
                .count()
                != self.originals.len()
            || self
                .additional_names
                .iter()
                .any(|n| !by_name.contains_key(n.as_str()))
            || self.originals.iter().chain(&self.manifests).any(|e| {
                by_name.get(e.name.as_str()).is_none_or(|a| {
                    a.expected_sha256 != e.sha256
                        || a.observed_sha256 != e.sha256
                        || a.bytes != e.bytes
                })
            })
        {
            return Err(RunFailure::Permanent);
        }
        Ok(())
    }
}

fn extension(mime: &str) -> Result<&'static str, RunFailure> {
    match DeclaredMime::parse(mime).map_err(|_| RunFailure::Permanent)? {
        DeclaredMime::Pdf => Ok("pdf"),
        DeclaredMime::Jpeg => Ok("jpg"),
        DeclaredMime::Png => Ok("png"),
        DeclaredMime::Doc => Ok("doc"),
        DeclaredMime::Docx => Ok("docx"),
        DeclaredMime::Xlsx => Ok("xlsx"),
    }
}

async fn write_blob(
    scope: finance_shared::ids::CompanyScope,
    blob: Blob,
    out: &mut tokio::process::ChildStdin,
) -> Result<(), RunFailure> {
    use tokio::io::AsyncWriteExt;
    if !(1..=MAX_TEMPLATE).contains(&blob.byte_count) {
        return Err(RunFailure::Permanent);
    }
    if let Some(version) = blob.object_version {
        let storage = S3::from_env()
            .map_err(|_| RunFailure::Permanent)?
            .ok_or(RunFailure::Permanent)?;
        let object = Object {
            binding: Binding {
                scope,
                document: ResourceId::try_from(blob.document_id)
                    .map_err(|_| RunFailure::Permanent)?,
                revision: RevisionId::try_from(blob.revision_id)
                    .map_err(|_| RunFailure::Permanent)?,
            },
            generation: Version::try_from(blob.generation).map_err(|_| RunFailure::Permanent)?,
            mime: DeclaredMime::parse(&blob.mime).map_err(|_| RunFailure::Permanent)?,
            size: blob.byte_count as u64,
            digest: Sha256Digest::parse(&blob.sha256).map_err(|_| RunFailure::Permanent)?,
        };
        let mut reader = storage
            .open_verified(
                &object,
                Phase::Quarantine,
                &version,
                chrono::DateTime::<chrono::Utc>::from(std::time::SystemTime::now()),
            )
            .await
            .map_err(storage_failure)?;
        while let Some(chunk) = reader.next_chunk().await.map_err(storage_failure)? {
            out.write_all(&chunk)
                .await
                .map_err(|_| RunFailure::Transient)?;
        }
    } else {
        let bytes = blob.content.ok_or(RunFailure::Permanent)?;
        if bytes.len() != blob.byte_count as usize
            || format!("{:x}", Sha256::digest(&bytes)) != blob.sha256
        {
            return Err(RunFailure::Permanent);
        }
        for chunk in bytes.chunks(65536) {
            out.write_all(chunk)
                .await
                .map_err(|_| RunFailure::Transient)?;
        }
    }
    Ok(())
}

fn storage_failure(e: finance_documents::s3::Error) -> RunFailure {
    use finance_documents::s3::Error;
    match e {
        Error::Transport | Error::Provider => RunFailure::Transient,
        _ => RunFailure::Permanent,
    }
}

impl Material {
    pub async fn send(
        &mut self,
        scope: finance_shared::ids::CompanyScope,
        out: &mut tokio::process::ChildStdin,
    ) -> Result<(), RunFailure> {
        use tokio::io::AsyncWriteExt;
        out.write_all(b"FEX2")
            .await
            .map_err(|_| RunFailure::Transient)?;
        out.write_all(&(self.header.len() as u32).to_be_bytes())
            .await
            .map_err(|_| RunFailure::Transient)?;
        out.write_all(&self.header)
            .await
            .map_err(|_| RunFailure::Transient)?;
        for blob in std::mem::take(&mut self.blobs) {
            write_blob(scope, blob, out).await?;
        }
        // Converter must receive this only after every object passes EOF integrity.
        out.write_all(b"DONE")
            .await
            .map_err(|_| RunFailure::Transient)?;
        out.shutdown().await.map_err(|_| RunFailure::Transient)
    }
}

pub(super) async fn load(pool: &PgPool, lease: Lease) -> Result<Material, RunFailure> {
    let scope = lease.scope();
    let (t, c): (Uuid, Uuid) = (scope.tenant.into(), scope.company.into());
    let mut tx = pool.begin().await.map_err(preflight_error)?;
    sqlx::query(
        "SELECT set_config('finance.tenant_id',$1,true),set_config('finance.company_id',$2,true)",
    )
    .bind(t.to_string())
    .bind(c.to_string())
    .execute(&mut *tx)
    .await
    .map_err(preflight_error)?;
    let row = sqlx::query_as::<_, Source>(
        "SELECT * FROM finance.runtime_export_material($1,$2,$3,$4,$5)",
    )
    .bind(t)
    .bind(c)
    .bind(lease.job_id)
    .bind(lease.fence)
    .bind(lease.worker_id())
    .fetch_optional(&mut *tx)
    .await
    .map_err(preflight_error)?
    .ok_or(RunFailure::Permanent)?;
    let docs = row
        .material
        .get("documents")
        .and_then(Value::as_array)
        .ok_or(RunFailure::Permanent)?;
    if docs.len() > MAX_ORIGINALS {
        return Err(RunFailure::Permanent);
    }
    let mut sealed = BTreeMap::new();
    let mut total = 0_i64;
    for doc in docs {
        let id = doc
            .get("id")
            .and_then(Value::as_str)
            .and_then(|s| Uuid::parse_str(s).ok())
            .ok_or(RunFailure::Permanent)?;
        let bytes = doc
            .get("bytes")
            .and_then(Value::as_i64)
            .ok_or(RunFailure::Permanent)?;
        let hash = doc
            .get("sha256")
            .and_then(Value::as_str)
            .ok_or(RunFailure::Permanent)?;
        let mime = doc
            .get("mime")
            .and_then(Value::as_str)
            .ok_or(RunFailure::Permanent)?;
        if !(1..=MAX_ORIGINAL_TOTAL).contains(&bytes)
            || Sha256Digest::parse(hash).is_err()
            || id.is_nil()
            || sealed
                .insert(id, (bytes, hash.to_owned(), mime.to_owned()))
                .is_some()
        {
            return Err(RunFailure::Permanent);
        }
        extension(mime)?;
        total = total.checked_add(bytes).ok_or(RunFailure::Permanent)?;
    }
    if total > MAX_ORIGINAL_TOTAL {
        return Err(RunFailure::Permanent);
    }
    let sources =
        sqlx::query_as::<_, Blob>("SELECT * FROM finance.runtime_export_originals($1,$2,$3,$4,$5)")
            .bind(t)
            .bind(c)
            .bind(lease.job_id)
            .bind(lease.fence)
            .bind(lease.worker_id())
            .fetch_all(&mut *tx)
            .await
            .map_err(preflight_error)?;
    let plan = row.material.get("template_plan").and_then(Value::as_array);
    let expected_additional = plan.map_or(0, |p| p.len().saturating_sub(1));
    if let Some(p) = plan {
        if p.is_empty()
            || p.len() > 32
            || p[0]["id"] != row.material["template"]
            || p[0]["sha256"] != row.material["template_digest"]
            || p[0]["format"] != row.format
        {
            return Err(RunFailure::Permanent);
        }
    }
    let extra = if expected_additional > 0 {
        sqlx::query_as::<_, AdditionalSource>(
            "SELECT * FROM finance.runtime_export_additional_templates($1,$2,$3,$4,$5)",
        )
        .bind(t)
        .bind(c)
        .bind(lease.job_id)
        .bind(lease.fence)
        .bind(lease.worker_id())
        .fetch_all(&mut *tx)
        .await
        .map_err(preflight_error)?
    } else {
        Vec::new()
    };
    if extra.len() != expected_additional {
        return Err(RunFailure::Permanent);
    }
    tx.commit().await.map_err(preflight_error)?;
    if sources.len() != sealed.len() {
        return Err(RunFailure::Permanent);
    }
    let template_digest = row.blob.sha256.clone();
    let template_bytes = row.blob.byte_count;
    let mut blobs = vec![row.blob];
    let mut additional_names = Vec::new();
    let mut additional_packets = Vec::new();
    let mut template_total = template_bytes;
    for (i, source) in extra.into_iter().enumerate() {
        let pin = &plan.ok_or(RunFailure::Permanent)?[i + 1];
        if pin["id"].as_str() != Some(source.template_id.to_string().as_str())
            || pin["version"].as_i64() != Some(source.template_version)
            || pin["format"] != source.format
            || pin["sha256"] != source.blob.sha256
            || !matches!(source.format.as_str(), "DOCX" | "XLSX" | "PDF")
            || !(1..=MAX_TEMPLATE).contains(&source.blob.byte_count)
        {
            return Err(RunFailure::Permanent);
        }
        template_total = template_total
            .checked_add(source.blob.byte_count)
            .ok_or(RunFailure::Permanent)?;
        if template_total > 64 * 1024 * 1024 {
            return Err(RunFailure::Permanent);
        }
        let stem = format!("template-{:02}", i + 2);
        additional_names.push(format!("{stem}.{}", source.format.to_ascii_lowercase()));
        if source.format != "PDF" {
            additional_names.push(format!("{stem}.pdf"));
        }
        additional_packets.push(json!({"id":source.template_id,"version":source.template_version,"format":source.format,"sha256":source.blob.sha256,"bytes":source.blob.byte_count}));
        blobs.push(source.blob);
    }
    if expected_additional > 0 {
        additional_names.push("bundle-manifest.json".into());
    }
    let mut seen = BTreeSet::new();
    let mut originals = Vec::new();
    let mut packets = Vec::new();
    let mut index = Vec::new();
    for blob in sources {
        let id = blob.document_id;
        let Some((size, digest, mime)) = sealed.get(&id) else {
            return Err(RunFailure::Permanent);
        };
        if !seen.insert(id)
            || blob.byte_count != *size
            || blob.sha256 != *digest
            || blob.mime != *mime
        {
            return Err(RunFailure::Permanent);
        }
        let name = format!("original-{id}.{}", extension(mime)?);
        packets.push(json!({"id":id,"name":name,"sha256":digest,"bytes":size}));
        blobs.push(blob);
        let doc = docs
            .iter()
            .find(|doc| doc.get("id").and_then(Value::as_str) == Some(id.to_string().as_str()))
            .ok_or(RunFailure::Permanent)?;
        index.push(json!({"document_id":id,"name":name,"kind":doc.get("kind").ok_or(RunFailure::Permanent)?,
            "mime":mime,"bytes":size,"sha256":digest}));
        originals.push(Expected {
            name,
            sha256: digest.clone(),
            bytes: *size as u64,
        });
    }
    index.sort_by(|a, b| a["document_id"].as_str().cmp(&b["document_id"].as_str()));
    let index_value = json!({"schema":"finance.export.originals.v1","snapshot":row.material["snapshot"],"documents":index});
    let mut manifests = Vec::new();
    for (name, value) in [
        ("evidence-manifest.json", &row.material),
        ("originals-index.json", &index_value),
    ] {
        let bytes = serde_json::to_vec(value).map_err(|_| RunFailure::Permanent)?;
        manifests.push(Expected {
            name: name.into(),
            sha256: format!("{:x}", Sha256::digest(&bytes)),
            bytes: bytes.len() as u64,
        });
    }
    let format = row.format.clone();
    let header = serde_json::to_vec(&json!({"material":row.material,"format":row.format,
        "template_bytes":template_bytes,"template_sha256":template_digest,"additional_templates":additional_packets,"originals":packets}))
    .map_err(|_| RunFailure::Permanent)?;
    if header.len() > MAX_HEADER || !(1..=MAX_TEMPLATE).contains(&template_bytes) {
        return Err(RunFailure::Permanent);
    }
    Ok(Material {
        header,
        blobs,
        originals,
        manifests,
        format,
        additional_names,
    })
}
