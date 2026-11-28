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
const MAX_PAYLOAD: usize = 120 * 1024 * 1024;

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

struct Expected {
    name: String,
    sha256: String,
    bytes: u64,
}

pub(super) struct Material {
    pub payload: Vec<u8>,
    originals: Vec<Expected>,
    manifests: Vec<Expected>,
    format: String,
}

impl Material {
    /// Worker-side comparison against trusted sealed source metadata. The
    /// adapter cannot omit an original or replace its expected digest.
    pub fn check_receipt(&self, receipt: &Receipt) -> Result<(), RunFailure> {
        let by_name: BTreeMap<_, _> = receipt.artifacts.iter().map(|a|(a.name.as_str(),a)).collect();
        if by_name.len()!=receipt.artifacts.len()
            || !["request.pdf","evidence-manifest.json","originals-index.json","bundle.zip"].iter().all(|n|by_name.contains_key(n))
            || by_name.len()!=self.originals.len()+self.manifests.len()+2+usize::from(self.format!="PDF")
            || (self.format!="PDF" && !by_name.contains_key(format!("request.{}",self.format.to_ascii_lowercase()).as_str()))
            || receipt.artifacts.iter().filter(|a|a.name.starts_with("original-")).count()!=self.originals.len()
            || self.originals.iter().chain(&self.manifests).any(|e|by_name.get(e.name.as_str()).is_none_or(|a|
                a.expected_sha256!=e.sha256 || a.observed_sha256!=e.sha256 || a.bytes!=e.bytes))
        {
            return Err(RunFailure::Permanent);
        }
        Ok(())
    }
}

fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write;
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes { write!(out, "{b:02x}").expect("write to string"); }
    out
}

fn extension(mime:&str)->Result<&'static str,RunFailure>{
    match DeclaredMime::parse(mime).map_err(|_|RunFailure::Permanent)? {
        DeclaredMime::Pdf=>Ok("pdf"),
        DeclaredMime::Jpeg=>Ok("jpg"),
        DeclaredMime::Png=>Ok("png"),
        DeclaredMime::Docx=>Ok("docx"),
        DeclaredMime::Xlsx=>Ok("xlsx"),
    }
}

async fn read_blob(scope:finance_shared::ids::CompanyScope, blob:Blob) -> Result<Vec<u8>,RunFailure>{
    if !(1..=MAX_TEMPLATE).contains(&blob.byte_count) {return Err(RunFailure::Permanent);}
    let bytes=if let Some(version)=blob.object_version {
        let storage=S3::from_env().map_err(|_|RunFailure::Permanent)?.ok_or(RunFailure::Permanent)?;
        let object=Object {
            binding:Binding {
                scope,
                document:ResourceId::try_from(blob.document_id).map_err(|_|RunFailure::Permanent)?,
                revision:RevisionId::try_from(blob.revision_id).map_err(|_|RunFailure::Permanent)?,
            },
            generation:Version::try_from(blob.generation).map_err(|_|RunFailure::Permanent)?,
            mime:DeclaredMime::parse(&blob.mime).map_err(|_|RunFailure::Permanent)?,
            size:blob.byte_count as u64,
            digest:Sha256Digest::parse(&blob.sha256).map_err(|_|RunFailure::Permanent)?,
        };
        storage.read_verified(&object,Phase::Quarantine,&version,
            chrono::DateTime::<chrono::Utc>::from(std::time::SystemTime::now())).await
            .map_err(|_|RunFailure::Transient)?
    } else {blob.content.ok_or(RunFailure::Permanent)?};
    if bytes.len()!=blob.byte_count as usize || format!("{:x}",Sha256::digest(&bytes))!=blob.sha256 {
        return Err(RunFailure::Permanent);
    }
    Ok(bytes)
}

pub(super) async fn load(pool:&PgPool,lease:Lease)->Result<Material,RunFailure>{
    let scope=lease.scope();
    let (t,c):(Uuid,Uuid)=(scope.tenant.into(),scope.company.into());
    let mut tx=pool.begin().await.map_err(preflight_error)?;
    sqlx::query("SELECT set_config('finance.tenant_id',$1,true),set_config('finance.company_id',$2,true)")
        .bind(t.to_string()).bind(c.to_string()).execute(&mut *tx).await.map_err(preflight_error)?;
    let row=sqlx::query_as::<_,Source>("SELECT * FROM finance.runtime_export_material($1,$2,$3,$4,$5)")
        .bind(t).bind(c).bind(lease.job_id).bind(lease.fence).bind(lease.worker_id())
        .fetch_optional(&mut *tx).await.map_err(preflight_error)?.ok_or(RunFailure::Permanent)?;
    let docs=row.material.get("documents").and_then(Value::as_array).ok_or(RunFailure::Permanent)?;
    if docs.len()>MAX_ORIGINALS {return Err(RunFailure::Permanent);}
    let mut sealed=BTreeMap::new();
    let mut total=0_i64;
    for doc in docs {
        let id=doc.get("id").and_then(Value::as_str).and_then(|s|Uuid::parse_str(s).ok()).ok_or(RunFailure::Permanent)?;
        let bytes=doc.get("bytes").and_then(Value::as_i64).ok_or(RunFailure::Permanent)?;
        let hash=doc.get("sha256").and_then(Value::as_str).ok_or(RunFailure::Permanent)?;
        let mime=doc.get("mime").and_then(Value::as_str).ok_or(RunFailure::Permanent)?;
        if !(1..=MAX_ORIGINAL_TOTAL).contains(&bytes)||Sha256Digest::parse(hash).is_err()||id.is_nil()
            ||sealed.insert(id,(bytes,hash.to_owned(),mime.to_owned())).is_some() {
            return Err(RunFailure::Permanent);
        }
        extension(mime)?;
        total=total.checked_add(bytes).ok_or(RunFailure::Permanent)?;
    }
    if total>MAX_ORIGINAL_TOTAL{return Err(RunFailure::Permanent);}
    let sources=sqlx::query_as::<_,Blob>("SELECT * FROM finance.runtime_export_originals($1,$2,$3,$4,$5)")
        .bind(t).bind(c).bind(lease.job_id).bind(lease.fence).bind(lease.worker_id())
        .fetch_all(&mut *tx).await.map_err(preflight_error)?;
    tx.commit().await.map_err(preflight_error)?;
    if sources.len()!=sealed.len(){return Err(RunFailure::Permanent);}
    let template_digest=row.blob.sha256.clone();
    let template=read_blob(scope,row.blob).await?;
    let mut seen=BTreeSet::new();
    let mut originals=Vec::new();
    let mut packets=Vec::new();
    let mut index=Vec::new();
    for blob in sources {
        let id=blob.document_id;
        let Some((size,digest,mime))=sealed.get(&id) else {return Err(RunFailure::Permanent);};
        if !seen.insert(id)||blob.byte_count!=*size||blob.sha256!=*digest||blob.mime!=*mime {
            return Err(RunFailure::Permanent);
        }
        let name=format!("original-{id}.{}",extension(mime)?);
        let bytes=read_blob(scope,blob).await?;
        packets.push(json!({"id":id,"name":name,"sha256":digest,"bytes":size,"content_hex":hex(&bytes)}));
        let doc=docs.iter().find(|doc|doc.get("id").and_then(Value::as_str)==Some(id.to_string().as_str())).ok_or(RunFailure::Permanent)?;
        index.push(json!({"document_id":id,"name":name,"kind":doc.get("kind").ok_or(RunFailure::Permanent)?,
            "mime":mime,"bytes":size,"sha256":digest}));
        originals.push(Expected{name,sha256:digest.clone(),bytes:*size as u64});
    }
    index.sort_by(|a,b|a["document_id"].as_str().cmp(&b["document_id"].as_str()));
    let index_value=json!({"schema":"finance.export.originals.v1","snapshot":row.material["snapshot"],"documents":index});
    let mut manifests=Vec::new();
    for (name,value) in [("evidence-manifest.json",&row.material),("originals-index.json",&index_value)] {
        let bytes=serde_json::to_vec(value).map_err(|_|RunFailure::Permanent)?;
        manifests.push(Expected{name:name.into(),sha256:format!("{:x}",Sha256::digest(&bytes)),bytes:bytes.len() as u64});
    }
    let format=row.format.clone();
    let payload=serde_json::to_vec(&json!({"material":row.material,"format":row.format,
        "template_hex":hex(&template),"template_sha256":template_digest,"originals":packets}))
        .map_err(|_|RunFailure::Permanent)?;
    if payload.len()>MAX_PAYLOAD{return Err(RunFailure::Permanent);}
    Ok(Material{payload,originals,manifests,format})
}
