//! Immutable administrative dossier-type metadata; not a policy selector.
use crate::approval_chain::{self, Stage};
use finance_core::prototype::{Error, recheck_authenticated, scoped_transaction};
use finance_documents::requirements::{Rule, Scalar, valid_rules};
use finance_identity::AuthenticatedCommand;
use finance_permissions::{GrantError, Role, require_role};
use finance_shared::{
    contracts::Principal,
    http_contract::IdempotencyKey,
    ids::{CompanyScope, ResourceScope},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use uuid::Uuid;

#[derive(Clone, Debug, Serialize, Deserialize, Eq, PartialEq, sqlx::FromRow)]
pub struct Entry {
    pub id: Uuid,
    pub code: String,
    pub version: i64,
    pub name: String,
    pub description: String,
    pub kind: String,
    pub policy_id: Uuid,
    pub archived: bool,
    pub form_version_id: Option<Uuid>,
    pub workflow_version_id: Option<Uuid>,
    pub template_version_ids: Vec<Uuid>,
    #[sqlx(json)]
    pub document_rules: Vec<Rule>,
    #[sqlx(json)]
    pub approval_stages: Vec<Stage>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Change {
    pub code: String,
    pub expected_version: i64,
    pub name: String,
    pub description: String,
    pub kind: String,
    pub policy_id: Uuid,
    pub archived: bool,
    #[serde(default)]
    pub form_version_id: Option<Uuid>,
    #[serde(default)]
    pub workflow_version_id: Option<Uuid>,
    #[serde(default)]
    pub template_version_ids: Vec<Uuid>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub document_rules: Vec<Rule>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub approval_stages: Vec<Stage>,
}
impl Change {
    fn valid(&self) -> bool {
        let code = self.code.as_bytes();
        !code.is_empty()
            && code.len() <= 64
            && code[0].is_ascii_uppercase()
            && code
                .iter()
                .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b"._-".contains(b))
            && (0..9_007_199_254_740_991).contains(&self.expected_version)
            && !self.name.trim().is_empty()
            && self.name.len() <= 200
            && !self.name.chars().any(char::is_control)
            && self.description.len() <= 2048
            && !self.description.chars().any(char::is_control)
            && matches!(self.kind.as_str(), "PAYMENT" | "ADVANCE" | "SETTLEMENT")
            && self.form_version_id.is_none_or(|id| !id.is_nil())
            && self.workflow_version_id.is_none_or(|id| !id.is_nil())
            && self.template_version_ids.len() <= 32
            && self.template_version_ids.iter().all(|id| !id.is_nil())
            && self
                .template_version_ids
                .iter()
                .collect::<std::collections::BTreeSet<_>>()
                .len()
                == self.template_version_ids.len()
            && valid_rules(&self.document_rules)
            && approval_chain::valid(&self.approval_stages)
            && (self.approval_stages.is_empty() || self.workflow_version_id.is_some())
            && (self.form_version_id.is_some()
                || self.document_rules.iter().all(|r| r.condition.is_none()))
            && !self.policy_id.is_nil()
            && (!self.archived || self.expected_version > 0)
    }
}
const PROJECTION: &str = "id,code,version,name,description,kind,policy_id,archived,form_version_id,workflow_version_id,template_version_ids,document_rules,approval_stages";
fn binding(proof: &AuthenticatedCommand) -> Result<(Uuid, Uuid, Uuid), Error> {
    let ResourceScope::Company(CompanyScope { tenant, company }) = proof.context().scope else {
        return Err(Error::Forbidden);
    };
    let Principal::User(actor) = proof.context().actor else {
        return Err(Error::Forbidden);
    };
    Ok((tenant.into(), company.into(), actor.into()))
}
fn grant(error: GrantError) -> Error {
    match error {
        GrantError::Forbidden => Error::Forbidden,
        GrantError::Database(e) => Error::Database(e),
    }
}
pub async fn list(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
    after: &str,
    limit: i64,
) -> Result<Vec<Entry>, Error> {
    if after.len() > 64 || !(1..=100).contains(&limit) {
        return Err(Error::InvalidInput);
    }
    let (t, c, _) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::PolicyAdmin)
        .await
        .map_err(grant)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let entries = sqlx::query_as::<_,Entry>(&format!("SELECT DISTINCT ON (code) {PROJECTION} FROM finance.dossier_type_version WHERE tenant_id=$1 AND company_id=$2 AND code>$3 ORDER BY code,version DESC LIMIT $4"))
        .bind(t).bind(c).bind(after).bind(limit).fetch_all(&mut *tx).await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(entries)
}

pub async fn save(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
    key: &IdempotencyKey,
    id: Uuid,
    change: &Change,
) -> Result<Entry, Error> {
    if id.is_nil() || !change.valid() {
        return Err(Error::InvalidInput);
    }
    let (t, c, a) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::PolicyAdmin)
        .await
        .map_err(grant)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let payload = serde_json::to_vec(change).map_err(|_| Error::InvalidInput)?;
    let hash = Sha256::digest(payload).to_vec();
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
        .bind(format!(
            "finance.dossier-type.request/{t}/{c}/{a}/{}",
            key.as_str()
        ))
        .execute(&mut *tx)
        .await?;
    let prior: Option<(Uuid,Vec<u8>)> = sqlx::query_as("SELECT id,request_hash FROM finance.dossier_type_version WHERE tenant_id=$1 AND company_id=$2 AND author_id=$3 AND request_key=$4")
        .bind(t).bind(c).bind(a).bind(key.as_str()).fetch_optional(&mut *tx).await?;
    if let Some((id, old_hash)) = prior {
        if old_hash != hash {
            return Err(Error::Conflict);
        }
        let receipt=sqlx::query_as::<_,Entry>(&format!("SELECT {PROJECTION} FROM finance.dossier_type_version WHERE tenant_id=$1 AND company_id=$2 AND id=$3"))
            .bind(t).bind(c).bind(id).fetch_one(&mut *tx).await?;
        recheck_authenticated(&mut tx, Some(proof)).await?;
        tx.commit().await?;
        return Ok(receipt);
    }
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
        .bind(format!("finance.dossier-type.code/{t}/{c}/{}", change.code))
        .execute(&mut *tx)
        .await?;
    let current=sqlx::query_as::<_,Entry>(&format!("SELECT {PROJECTION} FROM finance.dossier_type_version WHERE tenant_id=$1 AND company_id=$2 AND code=$3 ORDER BY version DESC LIMIT 1"))
        .bind(t).bind(c).bind(&change.code).fetch_optional(&mut *tx).await?;
    if current.as_ref().map_or(0, |v| v.version) != change.expected_version
        || current.as_ref().is_some_and(|v| v.kind != change.kind)
    {
        return Err(Error::Conflict);
    }
    let allowed: bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM finance.policy_version WHERE tenant_id=$1 AND company_id=$2 AND id=$3 AND dossier_kind=$4 AND author_id=$5 AND state='DRAFT')")
        .bind(t).bind(c).bind(change.policy_id).bind(&change.kind).bind(a).fetch_one(&mut *tx).await?;
    if !allowed {
        return Err(Error::Conflict);
    }
    // Resolve every exact row against the selected policy under the transaction.
    let components = components_in_tx(&mut tx, t, c, a, change.policy_id).await?;
    let has = |id: Uuid, role: &str| components.iter().any(|v| v.id == id && v.role == role);
    if change.form_version_id.is_some_and(|id| !has(id, "FORM"))
        || change
            .workflow_version_id
            .is_some_and(|id| !has(id, "WORKFLOW"))
        || change
            .template_version_ids
            .iter()
            .any(|id| !has(*id, "TEMPLATE"))
    {
        return Err(Error::Conflict);
    }
    if change.document_rules.iter().any(|r| r.condition.is_some()) {
        let schema: Option<serde_json::Value>=sqlx::query_scalar("SELECT schema_json FROM finance.form_version WHERE tenant_id=$1 AND company_id=$2 AND id=$3 AND policy_id=$4 AND author_id=$5 AND state='DRAFT'")
            .bind(t).bind(c).bind(change.form_version_id).bind(change.policy_id).bind(a).fetch_optional(&mut *tx).await?;
        let schema = schema.ok_or(Error::Conflict)?;
        let fields = schema["fields"].as_array().ok_or(Error::Conflict)?;
        for condition in change
            .document_rules
            .iter()
            .filter_map(|r| r.condition.as_ref())
        {
            let field = fields
                .iter()
                .find(|f| f["key"].as_str() == Some(condition.field.as_str()))
                .ok_or(Error::InvalidInput)?;
            let valid = match &condition.equals {
                Scalar::Boolean(_) => field["type"] == "boolean",
                Scalar::Text(value) => {
                    field["type"] == "text"
                        || (field["type"] == "enum"
                            && field["options"].as_array().is_some_and(|opts| {
                                opts.iter().any(|o| o.as_str() == Some(value.as_str()))
                            }))
                }
            };
            if !valid {
                return Err(Error::InvalidInput);
            }
        }
    }
    if !change.approval_stages.is_empty() {
        let refs = sqlx::query_as::<_, DirectoryItem>(
            "SELECT * FROM finance.approval_directory($1,$2,$3)",
        )
        .bind(t)
        .bind(c)
        .bind(a)
        .fetch_all(&mut *tx)
        .await?;
        if refs.len() > 1000
            || change.approval_stages.iter().any(|stage| {
                !refs
                    .iter()
                    .any(|r| r.kind == "POSITION" && r.id == stage.position_id)
                    || stage.department_id.is_some_and(|id| {
                        !refs.iter().any(|r| r.kind == "DEPARTMENT" && r.id == id)
                    })
            })
        {
            return Err(Error::InvalidInput);
        }
    }
    let next = change.expected_version + 1;
    let receipt=sqlx::query_as::<_,Entry>(&format!("INSERT INTO finance.dossier_type_version(tenant_id,company_id,id,code,version,name,description,kind,policy_id,archived,author_id,request_key,request_hash,form_version_id,workflow_version_id,template_version_ids,document_rules,approval_stages) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING {PROJECTION}"))
        .bind(t).bind(c).bind(id).bind(&change.code).bind(next).bind(&change.name).bind(&change.description).bind(&change.kind).bind(change.policy_id).bind(change.archived).bind(a).bind(key.as_str()).bind(hash).bind(change.form_version_id).bind(change.workflow_version_id).bind(&change.template_version_ids).bind(sqlx::types::Json(&change.document_rules)).bind(sqlx::types::Json(&change.approval_stages)).fetch_one(&mut *tx).await?;
    let command: Uuid = proof.context().command.into();
    let correlation: Uuid = proof.context().correlation.into();
    sqlx::query("INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action) VALUES($1,$2,$3,$4,$3,$5,$6,'DOSSIER_TYPE_VERSION_CREATED')")
        .bind(t).bind(c).bind(command).bind(a).bind(correlation).bind(id).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO finance.outbox(tenant_id,company_id,id,command_id,resource_id,event_type) VALUES($1,$2,$3,$3,$4,'DOSSIER_TYPE_VERSION_CREATED')")
        .bind(t).bind(c).bind(command).bind(id).execute(&mut *tx).await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(receipt)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_invalid_codes_and_implicit_archive() {
        let mut c = Change {
            code: "TRAVEL-01".into(),
            expected_version: 0,
            name: "Travel".into(),
            description: "".into(),
            kind: "ADVANCE".into(),
            policy_id: Uuid::from_u128(1),
            archived: false,
            form_version_id: None,
            workflow_version_id: None,
            template_version_ids: vec![],
            document_rules: vec![],
            approval_stages: vec![],
        };
        assert!(c.valid());
        c.archived = true;
        assert!(!c.valid());
        c.expected_version = 1;
        assert!(c.valid());
        c.code = "travel".into();
        assert!(!c.valid());
        c.code = "TRAVEL-01".into();
        c.template_version_ids = vec![Uuid::from_u128(2), Uuid::from_u128(2)];
        assert!(!c.valid());
        c.template_version_ids = vec![Uuid::from_u128(2)];
        c.form_version_id = Some(Uuid::nil());
        assert!(!c.valid());
        c.form_version_id = Some(Uuid::from_u128(3));
        assert!(c.valid());
    }
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct Component {
    pub id: Uuid,
    pub family_id: Uuid,
    pub role: String,
    pub name: String,
    pub version: i64,
    pub format: Option<String>,
}

async fn components_in_tx(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    t: Uuid,
    c: Uuid,
    a: Uuid,
    policy: Uuid,
) -> Result<Vec<Component>, Error> {
    let rows = sqlx::query_as::<_,Component>(
        "SELECT id,family_id,role,name,version,format FROM (
            SELECT id,form_id AS family_id,'FORM'::text AS role,name,version,NULL::text AS format FROM finance.form_version WHERE tenant_id=$1 AND company_id=$2 AND author_id=$3 AND policy_id=$4 AND state='DRAFT'
            UNION ALL
            SELECT id,workflow_id,'WORKFLOW',name,version,NULL::text FROM finance.workflow_version WHERE tenant_id=$1 AND company_id=$2 AND author_id=$3 AND policy_id=$4 AND state='DRAFT'
            UNION ALL
            SELECT id,template_id,'TEMPLATE',name,version,format FROM finance.template_version WHERE tenant_id=$1 AND company_id=$2 AND author_id=$3 AND policy_id=$4 AND state='DRAFT'
        ) q ORDER BY role,name,version DESC,id LIMIT 1001"
    ).bind(t).bind(c).bind(a).bind(policy).fetch_all(&mut **tx).await?;
    // Fail closed rather than silently dropping selectable versions.
    if rows.len() > 1000 {
        return Err(Error::Conflict);
    }
    Ok(rows)
}

pub async fn components(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
    policy: Uuid,
) -> Result<Vec<Component>, Error> {
    if policy.is_nil() {
        return Err(Error::InvalidInput);
    }
    let (t, c, a) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::PolicyAdmin)
        .await
        .map_err(grant)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let allowed: bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM finance.policy_version WHERE tenant_id=$1 AND company_id=$2 AND id=$3 AND author_id=$4 AND state='DRAFT')")
        .bind(t).bind(c).bind(policy).bind(a).fetch_one(&mut *tx).await?;
    if !allowed {
        return Err(Error::Conflict);
    }
    let rows = components_in_tx(&mut tx, t, c, a, policy).await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(rows)
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct DirectoryItem {
    pub id: Uuid,
    pub name: String,
    pub kind: String,
}

pub async fn approval_directory(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
) -> Result<Vec<DirectoryItem>, Error> {
    let (t, c, a) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::PolicyAdmin)
        .await
        .map_err(grant)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let rows =
        sqlx::query_as::<_, DirectoryItem>("SELECT * FROM finance.approval_directory($1,$2,$3)")
            .bind(t)
            .bind(c)
            .bind(a)
            .fetch_all(&mut *tx)
            .await?;
    if rows.len() > 1000 {
        return Err(Error::Conflict);
    }
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(rows)
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct RuntimeType {
    pub id: Uuid,
    pub code: String,
    pub name: String,
    pub kind: String,
    pub version: i64,
    pub active: bool,
    pub compatible: bool,
    pub configuration: Option<serde_json::Value>,
}
pub async fn runtime_catalog(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
    checker: bool,
) -> Result<Vec<RuntimeType>, Error> {
    let (t, c, a) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(
        &mut tx,
        proof.context(),
        if checker {
            Role::FinanceApprover
        } else {
            Role::Requester
        },
    )
    .await
    .map_err(grant)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let rows = sqlx::query_as::<_, RuntimeType>(
        "SELECT * FROM finance.runtime_dossier_type_catalog($1,$2,$3,$4)",
    )
    .bind(t)
    .bind(c)
    .bind(a)
    .bind(checker)
    .fetch_all(&mut *tx)
    .await?;
    if rows.len() > 1000 {
        return Err(Error::Conflict);
    }
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(rows)
}
pub async fn activate(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
    id: Uuid,
) -> Result<Uuid, Error> {
    if id.is_nil() {
        return Err(Error::InvalidInput);
    }
    let (t, c, a) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::FinanceApprover)
        .await
        .map_err(grant)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let cmd: Uuid = proof.context().command.into();
    let corr: Uuid = proof.context().correlation.into();
    let result =
        sqlx::query_scalar("SELECT finance.runtime_activate_dossier_type($1,$2,$3,$4,$5,$6)")
            .bind(t)
            .bind(c)
            .bind(a)
            .bind(id)
            .bind(cmd)
            .bind(corr)
            .fetch_one(&mut *tx)
            .await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(result)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ApprovalDecision {
    pub digest: String,
    pub stage_code: String,
    pub decision: String,
    pub reason: String,
}
fn approval_error(e: sqlx::Error) -> Error {
    match e.as_database_error().and_then(|e| e.code()).as_deref() {
        Some("42501") => Error::Forbidden,
        Some("22023") => Error::InvalidInput,
        Some("23505" | "23514") => Error::Conflict,
        _ => Error::Database(e),
    }
}
pub async fn approval_queue(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
    after: Uuid,
    limit: i32,
) -> Result<serde_json::Value, Error> {
    if !(1..=100).contains(&limit) {
        return Err(Error::InvalidInput);
    }
    let (t, c, a) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::FinanceApprover)
        .await
        .map_err(grant)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let page = sqlx::query_scalar("SELECT finance.runtime_approval_queue($1,$2,$3,$4,$5)")
        .bind(t)
        .bind(c)
        .bind(a)
        .bind(after)
        .bind(limit)
        .fetch_one(&mut *tx)
        .await
        .map_err(approval_error)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(page)
}
pub async fn approval_decide(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
    dossier: Uuid,
    id: Uuid,
    key: &IdempotencyKey,
    change: &ApprovalDecision,
) -> Result<Uuid, Error> {
    if dossier.is_nil() || id.is_nil() {
        return Err(Error::InvalidInput);
    }
    let (t, c, a) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::FinanceApprover)
        .await
        .map_err(grant)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let cmd: Uuid = proof.context().command.into();
    let corr: Uuid = proof.context().correlation.into();
    let result = sqlx::query_scalar(
        "SELECT finance.runtime_approval_decide($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",
    )
    .bind(t)
    .bind(c)
    .bind(a)
    .bind(dossier)
    .bind(&change.digest)
    .bind(&change.stage_code)
    .bind(&change.decision)
    .bind(&change.reason)
    .bind(key.as_str())
    .bind(id)
    .bind(cmd)
    .bind(corr)
    .fetch_one(&mut *tx)
    .await
    .map_err(approval_error)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(result)
}

pub async fn approval_detail(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
    dossier: Uuid,
    digest: &str,
) -> Result<serde_json::Value, Error> {
    if dossier.is_nil() || digest.len() != 64 {
        return Err(Error::InvalidInput);
    }
    let (t, c, a) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::FinanceApprover)
        .await
        .map_err(grant)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let detail = sqlx::query_scalar("SELECT finance.runtime_approval_detail($1,$2,$3,$4,$5)")
        .bind(t)
        .bind(c)
        .bind(a)
        .bind(dossier)
        .bind(digest)
        .fetch_one(&mut *tx)
        .await
        .map_err(approval_error)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(detail)
}

/// Live structural checklist preview, not a replacement for the sealed check.
pub async fn document_requirements(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
    dossier: Uuid,
) -> Result<serde_json::Value, Error> {
    if dossier.is_nil() {
        return Err(Error::InvalidInput);
    }
    let (t, c, a) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::Requester)
        .await
        .map_err(grant)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let view = sqlx::query_scalar("SELECT finance.runtime_type_document_requirements($1,$2,$3,$4)")
        .bind(t)
        .bind(c)
        .bind(a)
        .bind(dossier)
        .fetch_one(&mut *tx)
        .await
        .map_err(approval_error)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(view)
}

/// Simulation only. Never enters financial facts, preflight, or reservations.
pub async fn financial_preview(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
    input: &finance_financial::operations::PreviewRequest,
) -> Result<finance_financial::operations::Preview, Error> {
    binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::Requester)
        .await
        .map_err(grant)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let result = finance_financial::operations::preview(input).map_err(|_| Error::InvalidInput)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(result)
}

/// The latest stored calculation is a historical check result, not live funds.
pub async fn dossier_calculation(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
    dossier: Uuid,
) -> Result<serde_json::Value, Error> {
    if dossier.is_nil() {
        return Err(Error::InvalidInput);
    }
    let (t, c, a) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::Requester)
        .await
        .map_err(grant)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let view = sqlx::query_scalar("SELECT finance.runtime_dossier_calculation($1,$2,$3,$4)")
        .bind(t)
        .bind(c)
        .bind(a)
        .bind(dossier)
        .fetch_one(&mut *tx)
        .await
        .map_err(approval_error)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(view)
}
