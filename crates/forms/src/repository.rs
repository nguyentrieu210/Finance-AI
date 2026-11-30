//! E19 immutable form aggregate repository.
use finance_core::prototype::{Error, recheck_authenticated, scoped_transaction};
use finance_identity::AuthenticatedCommand;
use finance_permissions::{GrantError, Role, lock_roles, require_role};
use finance_shared::{
    contracts::Principal,
    http_contract::IdempotencyKey,
    ids::{CompanyScope, ResourceScope},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{Postgres, Transaction};
use std::collections::BTreeMap;
use uuid::Uuid;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct DraftField {
    pub path: String,
    pub label: String,
    #[serde(rename = "type")]
    pub field_type: String,
    pub required: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub options: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub layout_row: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub layout_column: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub layout_width: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub condition_ref: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub table: Option<crate::schema::TableSpec>,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, sqlx::FromRow)]
pub struct Form {
    pub id: Uuid,
    pub policy_id: Uuid,
    pub version: i64,
    pub name: String,
    pub schema_hash: String,
    pub state: String,
}

fn binding(proof: &AuthenticatedCommand) -> Result<(Uuid, Uuid, Uuid), Error> {
    let ResourceScope::Company(CompanyScope { tenant, company }) = proof.context().scope else {
        return Err(Error::Forbidden);
    };
    let Principal::User(actor) = proof.context().actor else {
        return Err(Error::Forbidden);
    };
    Ok((tenant.into(), company.into(), actor.into()))
}

fn schema(fields: &[DraftField], version: i64) -> Result<Value, Error> {
    if fields.is_empty() || fields.len() > 256 || !(1..=9_007_199_254_740_991).contains(&version) {
        return Err(Error::InvalidInput);
    }
    let mut known = BTreeMap::<String, String>::new();
    let mut normalized = Vec::with_capacity(fields.len());
    for (index, field) in fields.iter().enumerate() {
        if field.label.trim().is_empty()
            || field.label.len() > 200
            || field.label.chars().any(char::is_control)
            || !matches!(
                field.field_type.as_str(),
                "text" | "date" | "decimal" | "money" | "boolean" | "enum" | "table"
            )
        {
            return Err(Error::InvalidInput);
        }
        if field.field_type == "enum" {
            let Some(options) = field.options.as_ref() else {
                return Err(Error::InvalidInput);
            };
            if options.is_empty() || options.len() > 64 {
                return Err(Error::InvalidInput);
            }
        } else if field.options.is_some() {
            return Err(Error::InvalidInput);
        }
        if let Some(control) = field.condition_ref.as_ref() {
            if known.get(control).map(String::as_str) != Some("boolean") {
                return Err(Error::InvalidInput);
            }
        }
        if known
            .insert(field.path.clone(), field.field_type.clone())
            .is_some()
        {
            return Err(Error::InvalidInput);
        }
        let layout = match (field.layout_row, field.layout_column, field.layout_width) {
            (None, None, None) => json!({"row":index,"column":0,"width":12}),
            (Some(row), Some(column), Some(width)) => {
                json!({"row":row,"column":column,"width":width})
            }
            _ => return Err(Error::InvalidInput),
        };
        let source_path = field.source_path.as_deref().unwrap_or(&field.path);
        let visible = field
            .condition_ref
            .as_ref()
            .map(|control| json!({"field":control,"equals":true}));
        let mut item = json!({
            "key": field.path,
            "label": field.label,
            "type": field.field_type,
            "required": field.required && field.condition_ref.is_none(),
            "required_when_visible": field.required && field.condition_ref.is_some(),
            "visible_if": visible,
            "options": field.options,
            "source_path": source_path,
            "layout": layout
        });
        if let Some(table) = &field.table {
            item["table"] = serde_json::to_value(table).map_err(|_| Error::InvalidInput)?;
        }
        normalized.push(item);
    }
    let value = json!({"version":version,"fields":normalized});
    let bytes = serde_json::to_vec(&value).map_err(|_| Error::InvalidInput)?;
    crate::schema::compile(&bytes).map_err(|_| Error::InvalidInput)?;
    Ok(value)
}

const SELECT_FORM: &str = "SELECT form_id AS id,policy_id,version,name,encode(sha256(convert_to(schema_json::text,'UTF8')),'hex') AS schema_hash,CASE WHEN state='REVOKED' THEN 'RETIRED' ELSE state END AS state FROM finance.form_version";

async fn allowed_read(
    tx: &mut Transaction<'_, Postgres>,
    proof: &AuthenticatedCommand,
) -> Result<(), Error> {
    let roles = lock_roles(tx, proof.context()).await.map_err(|e| match e {
        GrantError::Forbidden => Error::Forbidden,
        GrantError::Database(e) => Error::Database(e),
    })?;
    if roles.contains(&Role::Requester) || roles.contains(&Role::PolicyAdmin) {
        Ok(())
    } else {
        Err(Error::Forbidden)
    }
}

fn request_hash(parts: &[&[u8]]) -> Vec<u8> {
    let mut hash = Sha256::new();
    hash.update(b"finance.form.command/v1");
    for part in parts {
        hash.update((part.len() as u64).to_be_bytes());
        hash.update(part);
    }
    hash.finalize().to_vec()
}

async fn latest(
    tx: &mut Transaction<'_, Postgres>,
    t: Uuid,
    c: Uuid,
    form: Uuid,
) -> Result<Form, Error> {
    Ok(sqlx::query_as::<_, Form>(&format!(
        "{SELECT_FORM} WHERE tenant_id=$1 AND company_id=$2 AND form_id=$3 ORDER BY version DESC LIMIT 1"
    ))
    .bind(t)
    .bind(c)
    .bind(form)
    .fetch_one(&mut **tx)
    .await?)
}

async fn draft_receipt(
    tx: &mut Transaction<'_, Postgres>,
    t: Uuid,
    c: Uuid,
    form: Uuid,
    version: i64,
) -> Result<Form, Error> {
    let mut receipt = sqlx::query_as::<_, Form>(&format!(
        "{SELECT_FORM} WHERE tenant_id=$1 AND company_id=$2 AND form_id=$3 AND version=$4"
    ))
    .bind(t)
    .bind(c)
    .bind(form)
    .bind(version)
    .fetch_one(&mut **tx)
    .await?;
    // Creation/revision receipts describe the immutable version at command time.
    receipt.state = "DRAFT".into();
    Ok(receipt)
}

pub struct CreateDraft<'a> {
    pub policy: Uuid,
    pub form: Uuid,
    pub row: Uuid,
    pub name: &'a str,
    pub fields: &'a [DraftField],
}

pub async fn create(
    pool: &sqlx::PgPool,
    proof: &AuthenticatedCommand,
    key: &IdempotencyKey,
    draft: CreateDraft<'_>,
) -> Result<Form, Error> {
    let CreateDraft {
        policy,
        form,
        row,
        name,
        fields,
    } = draft;
    if policy.is_nil()
        || form.is_nil()
        || row.is_nil()
        || form == row
        || name.trim().is_empty()
        || name.len() > 200
        || name.chars().any(char::is_control)
        || proof.context().expected_version.is_some()
    {
        return Err(Error::InvalidInput);
    }
    let schema = schema(fields, 1)?;
    let payload = schema.to_string();
    let hash = request_hash(&[policy.as_bytes(), name.as_bytes(), payload.as_bytes()]);
    let (t, c, a) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::PolicyAdmin)
        .await
        .map_err(|e| match e {
            GrantError::Forbidden => Error::Forbidden,
            GrantError::Database(e) => Error::Database(e),
        })?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
        .bind(format!("{t}/{c}/{a}/form.create/{}", key.as_str()))
        .execute(&mut *tx)
        .await?;
    let prior: Option<(Vec<u8>, Uuid)> = sqlx::query_as(
        "SELECT request_hash,result_id FROM finance.idempotency_record WHERE tenant_id=$1 AND company_id=$2 AND actor_id=$3 AND operation_id='form.create' AND key=$4",
    )
    .bind(t).bind(c).bind(a).bind(key.as_str()).fetch_optional(&mut *tx).await?;
    if let Some((old, result)) = prior {
        if old != hash {
            return Err(Error::Conflict);
        }
        let receipt = draft_receipt(&mut tx, t, c, result, 1).await?;
        recheck_authenticated(&mut tx, Some(proof)).await?;
        tx.commit().await?;
        return Ok(receipt);
    }
    let policy_ok: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM finance.policy_version WHERE tenant_id=$1 AND company_id=$2 AND id=$3 AND author_id=$4 AND state='DRAFT')",
    )
    .bind(t).bind(c).bind(policy).bind(a).fetch_one(&mut *tx).await?;
    if !policy_ok {
        return Err(Error::Conflict);
    }
    sqlx::query(
        "INSERT INTO finance.form_version(tenant_id,company_id,id,form_id,policy_id,name,version,state,schema_json,author_id) VALUES($1,$2,$3,$4,$5,$6,1,'DRAFT',$7::text::jsonb,$8)",
    )
    .bind(t).bind(c).bind(row).bind(form).bind(policy).bind(name).bind(&payload).bind(a)
    .execute(&mut *tx).await?;
    let command: Uuid = proof.context().command.into();
    let correlation: Uuid = proof.context().correlation.into();
    sqlx::query("INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action) VALUES($1,$2,$3,$4,$3,$5,$6,'FORM_DRAFT_CREATED')")
        .bind(t).bind(c).bind(command).bind(a).bind(correlation).bind(form).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO finance.outbox(tenant_id,company_id,id,command_id,resource_id,event_type) VALUES($1,$2,$3,$3,$4,'FORM_DRAFT_CREATED')")
        .bind(t).bind(c).bind(command).bind(form).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO finance.idempotency_record(tenant_id,company_id,actor_id,operation_id,key,request_hash,result_id) VALUES($1,$2,$3,'form.create',$4,$5,$6)")
        .bind(t).bind(c).bind(a).bind(key.as_str()).bind(hash).bind(form).execute(&mut *tx).await?;
    let receipt = draft_receipt(&mut tx, t, c, form, 1).await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(receipt)
}

pub struct ReviseDraft<'a> {
    pub form: Uuid,
    pub row: Uuid,
    pub name: &'a str,
    pub fields: &'a [DraftField],
    pub reason: &'a str,
}

pub async fn revise(
    pool: &sqlx::PgPool,
    proof: &AuthenticatedCommand,
    key: &IdempotencyKey,
    draft: ReviseDraft<'_>,
) -> Result<Form, Error> {
    let ReviseDraft {
        form,
        row,
        name,
        fields,
        reason,
    } = draft;
    let Some(expected) = proof.context().expected_version else {
        return Err(Error::InvalidInput);
    };
    let expected = i64::from(expected);
    if form.is_nil()
        || row.is_nil()
        || name.trim().is_empty()
        || name.len() > 200
        || reason.trim().is_empty()
        || reason.len() > 2048
    {
        return Err(Error::InvalidInput);
    }
    let next = expected.checked_add(1).ok_or(Error::Conflict)?;
    let schema = schema(fields, next)?;
    let payload = schema.to_string();
    let hash = request_hash(&[
        form.as_bytes(),
        &expected.to_be_bytes(),
        name.as_bytes(),
        payload.as_bytes(),
        reason.as_bytes(),
    ]);
    let (t, c, a) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::PolicyAdmin)
        .await
        .map_err(|e| match e {
            GrantError::Forbidden => Error::Forbidden,
            GrantError::Database(e) => Error::Database(e),
        })?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
        .bind(format!("{t}/{c}/{a}/form.revise/{}", key.as_str()))
        .execute(&mut *tx)
        .await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
        .bind(format!("finance.form/v1/{t}/{c}/{form}"))
        .execute(&mut *tx)
        .await?;
    let prior: Option<(Vec<u8>, Uuid)> = sqlx::query_as(
        "SELECT request_hash,result_id FROM finance.idempotency_record WHERE tenant_id=$1 AND company_id=$2 AND actor_id=$3 AND operation_id='form.revise' AND key=$4",
    )
    .bind(t).bind(c).bind(a).bind(key.as_str()).fetch_optional(&mut *tx).await?;
    if let Some((old, result)) = prior {
        if old != hash || result != form {
            return Err(Error::Conflict);
        }
        let receipt = draft_receipt(&mut tx, t, c, form, next).await?;
        recheck_authenticated(&mut tx, Some(proof)).await?;
        tx.commit().await?;
        return Ok(receipt);
    }
    let current = latest(&mut tx, t, c, form).await?;
    if current.version != expected || current.state != "DRAFT" {
        return Err(Error::Conflict);
    }
    let inserted = sqlx::query(
        "INSERT INTO finance.form_version(tenant_id,company_id,id,form_id,policy_id,name,version,state,schema_json,author_id) SELECT tenant_id,company_id,$4,form_id,policy_id,$5,$6,'DRAFT',$7::text::jsonb,author_id FROM finance.form_version WHERE tenant_id=$1 AND company_id=$2 AND form_id=$3 AND version=$8 AND author_id=$9",
    )
    .bind(t).bind(c).bind(form).bind(row).bind(name).bind(next).bind(&payload).bind(expected).bind(a)
    .execute(&mut *tx).await?;
    if inserted.rows_affected() != 1 {
        return Err(Error::Conflict);
    }
    let command: Uuid = proof.context().command.into();
    let correlation: Uuid = proof.context().correlation.into();
    sqlx::query("INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action) VALUES($1,$2,$3,$4,$3,$5,$6,'FORM_DRAFT_REVISED')")
        .bind(t).bind(c).bind(command).bind(a).bind(correlation).bind(form).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO finance.outbox(tenant_id,company_id,id,command_id,resource_id,event_type) VALUES($1,$2,$3,$3,$4,'FORM_DRAFT_REVISED')")
        .bind(t).bind(c).bind(command).bind(form).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO finance.idempotency_record(tenant_id,company_id,actor_id,operation_id,key,request_hash,result_id) VALUES($1,$2,$3,'form.revise',$4,$5,$6)")
        .bind(t).bind(c).bind(a).bind(key.as_str()).bind(hash).bind(form).execute(&mut *tx).await?;
    let receipt = draft_receipt(&mut tx, t, c, form, next).await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(receipt)
}

pub async fn list(
    pool: &sqlx::PgPool,
    proof: &AuthenticatedCommand,
    after: Uuid,
    limit: i64,
) -> Result<Vec<Form>, Error> {
    if !(1..=100).contains(&limit) {
        return Err(Error::InvalidInput);
    }
    let (t, c, _) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    allowed_read(&mut tx, proof).await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let rows=sqlx::query_as::<_,Form>(
        "SELECT id,policy_id,version,name,schema_hash,state FROM (SELECT DISTINCT ON(form_id) form_id AS id,policy_id,version,name,encode(sha256(convert_to(schema_json::text,'UTF8')),'hex') AS schema_hash,CASE WHEN state='REVOKED' THEN 'RETIRED' ELSE state END AS state FROM finance.form_version WHERE tenant_id=$1 AND company_id=$2 AND form_id>$3 ORDER BY form_id,version DESC) f ORDER BY id LIMIT $4"
    ).bind(t).bind(c).bind(after).bind(limit).fetch_all(&mut *tx).await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(rows)
}

pub async fn get(
    pool: &sqlx::PgPool,
    proof: &AuthenticatedCommand,
    form: Uuid,
) -> Result<Option<Form>, Error> {
    if form.is_nil() {
        return Err(Error::InvalidInput);
    }
    let (t, c, _) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    allowed_read(&mut tx, proof).await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let row=sqlx::query_as::<_,Form>(&format!(
        "{SELECT_FORM} WHERE tenant_id=$1 AND company_id=$2 AND form_id=$3 ORDER BY version DESC LIMIT 1"
    )).bind(t).bind(c).bind(form).fetch_optional(&mut *tx).await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(row)
}

#[derive(Serialize)]
pub struct DesignerPreview {
    pub schema: Value,
    pub validation: crate::schema::ValidationReport,
}

async fn require_designer(
    tx: &mut Transaction<'_, Postgres>,
    proof: &AuthenticatedCommand,
) -> Result<(), Error> {
    require_role(tx, proof.context(), Role::PolicyAdmin)
        .await
        .map_err(|e| match e {
            GrantError::Forbidden => Error::Forbidden,
            GrantError::Database(e) => Error::Database(e),
        })
}

/// Authenticated preview of a repeatable table, without saving user values.
pub async fn preview_table(
    pool: &sqlx::PgPool,
    proof: &AuthenticatedCommand,
    input: &crate::table_preview::Request,
) -> Result<crate::table_preview::Preview, Error> {
    binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_designer(&mut tx, proof).await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let result = crate::table_preview::preview(input).map_err(|_| Error::InvalidInput)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(result)
}

fn compile_stored(value: &Value) -> Result<crate::schema::Schema, Error> {
    crate::schema::compile(&serde_json::to_vec(value).map_err(|_| Error::InvalidInput)?)
        .map_err(|_| Error::InvalidInput)
}

pub async fn preview_draft(
    pool: &sqlx::PgPool,
    proof: &AuthenticatedCommand,
    fields: &[DraftField],
    values: &BTreeMap<String, Value>,
) -> Result<DesignerPreview, Error> {
    binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_designer(&mut tx, proof).await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let normalized = schema(fields, 1)?;
    if values.len() > 256
        || serde_json::to_vec(values)
            .map_err(|_| Error::InvalidInput)?
            .len()
            > 262144
    {
        return Err(Error::InvalidInput);
    }
    let validation = compile_stored(&normalized)?.inspect(values);
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(DesignerPreview {
        schema: normalized,
        validation,
    })
}

#[derive(Serialize, sqlx::FromRow)]
pub struct ExactVersion {
    pub row_id: Uuid,
    pub id: Uuid,
    pub policy_id: Uuid,
    pub version: i64,
    pub name: String,
    pub state: String,
    pub schema_hash: String,
    pub schema: Value,
}

async fn read_version(
    tx: &mut Transaction<'_, Postgres>,
    t: Uuid,
    c: Uuid,
    id: Uuid,
    version: i64,
) -> Result<Option<ExactVersion>, Error> {
    Ok(sqlx::query_as::<_,ExactVersion>(
        "SELECT id AS row_id,form_id AS id,policy_id,version,name,state,encode(sha256(convert_to(schema_json::text,'UTF8')),'hex') AS schema_hash,schema_json AS schema FROM finance.form_version WHERE (tenant_id,company_id,form_id,version)=($1,$2,$3,$4)",
    ).bind(t).bind(c).bind(id).bind(version).fetch_optional(&mut **tx).await?)
}

pub async fn exact_version(
    pool: &sqlx::PgPool,
    proof: &AuthenticatedCommand,
    id: Uuid,
    version: i64,
) -> Result<Option<ExactVersion>, Error> {
    if id.is_nil() || !(1..=9_007_199_254_740_991).contains(&version) {
        return Err(Error::InvalidInput);
    }
    let (t, c, _) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    allowed_read(&mut tx, proof).await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let row = read_version(&mut tx, t, c, id, version).await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(row)
}

pub async fn migration_preview(
    pool: &sqlx::PgPool,
    proof: &AuthenticatedCommand,
    id: Uuid,
    from: i64,
    to: i64,
    values: &BTreeMap<String, Value>,
) -> Result<crate::schema::MigrationPreview, Error> {
    if id.is_nil()
        || from < 1
        || to <= from
        || to > 9_007_199_254_740_991
        || values.len() > 256
        || serde_json::to_vec(values)
            .map_err(|_| Error::InvalidInput)?
            .len()
            > 262144
    {
        return Err(Error::InvalidInput);
    }
    let (t, c, _) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_designer(&mut tx, proof).await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let old = read_version(&mut tx, t, c, id, from)
        .await?
        .ok_or(Error::Conflict)?;
    let new = read_version(&mut tx, t, c, id, to)
        .await?
        .ok_or(Error::Conflict)?;
    if old.policy_id != new.policy_id {
        return Err(Error::Conflict);
    }
    let old = compile_stored(&old.schema)?;
    let new = compile_stored(&new.schema)?;
    if old.version() != from as u64 || new.version() != to as u64 {
        return Err(Error::Conflict);
    }
    let preview =
        crate::schema::preview_migration(&old, &new, values).map_err(|_| Error::InvalidInput)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(preview)
}

#[derive(Serialize, sqlx::FromRow)]
pub struct SealedForm {
    pub snapshot_id: Uuid,
    pub revision_id: Uuid,
    pub policy_id: Uuid,
    pub form_version_id: Uuid,
    pub schema_hash: String,
    pub schema: Value,
    pub sealed_at: String,
}

/// Read the exact immutable schema embedded in the sealed snapshot, not the
/// current registry version. Older snapshots without embedded schema are
/// deliberately unavailable, never reconstructed from a newer form.
pub async fn sealed_form(
    pool: &sqlx::PgPool,
    proof: &AuthenticatedCommand,
    dossier: Uuid,
    snapshot: Uuid,
) -> Result<Option<SealedForm>, Error> {
    if dossier.is_nil() || snapshot.is_nil() {
        return Err(Error::InvalidInput);
    }
    let (t, c, a) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::Requester)
        .await
        .map_err(|e| match e {
            GrantError::Forbidden => Error::Forbidden,
            GrantError::Database(e) => Error::Database(e),
        })?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let row=sqlx::query_as::<_,SealedForm>(
        "SELECT s.id AS snapshot_id,s.revision_id,s.policy_id,s.form_version_id,encode(m.digest,'hex') AS schema_hash,
         s.export_material->'form' AS schema,s.sealed_at::text AS sealed_at
         FROM finance.dossier_snapshot s JOIN finance.dossier d ON (d.tenant_id,d.company_id,d.id)=(s.tenant_id,s.company_id,s.dossier_id)
         JOIN finance.snapshot_member m ON (m.tenant_id,m.company_id,m.snapshot_id,m.resource_id)=(s.tenant_id,s.company_id,s.id,s.form_version_id)
         WHERE (s.tenant_id,s.company_id,s.dossier_id,s.id,d.owner_id)=($1,$2,$3,$4,$5)
         AND s.policy_id IS NOT NULL AND m.kind='FORM' AND jsonb_typeof(s.export_material->'form')='object'
         AND m.digest=sha256(convert_to((s.export_material->'form')::text,'UTF8'))",
    ).bind(t).bind(c).bind(dossier).bind(snapshot).bind(a).fetch_optional(&mut *tx).await?;
    if let Some(ref form) = row {
        compile_stored(&form.schema).map_err(|_| Error::Conflict)?;
    }
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(row)
}

#[derive(Serialize, sqlx::FromRow)]
pub struct RevisionForm {
    pub revision_id: Uuid,
    pub policy_id: Uuid,
    pub form_version_id: Uuid,
    pub schema_hash: String,
    pub schema: Value,
    pub origin: String,
    pub bound_on: String,
    pub policy_current: bool,
}

pub async fn revision_form(
    pool: &sqlx::PgPool,
    proof: &AuthenticatedCommand,
    dossier: Uuid,
    revision_number: Option<i64>,
) -> Result<Option<RevisionForm>, Error> {
    if dossier.is_nil()
        || revision_number.is_some_and(|n| !(0..=9_007_199_254_740_991).contains(&n))
    {
        return Err(Error::InvalidInput);
    }
    let (t, c, a) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::Requester)
        .await
        .map_err(|e| match e {
            GrantError::Forbidden => Error::Forbidden,
            GrantError::Database(e) => Error::Database(e),
        })?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let revision: Option<Uuid> = sqlx::query_scalar(
        "SELECT dr.id FROM finance.dossier d JOIN finance.dossier_revision dr
        ON (dr.tenant_id,dr.company_id,dr.dossier_id)=(d.tenant_id,d.company_id,d.id)
        WHERE (d.tenant_id,d.company_id,d.id,d.owner_id)=($1,$2,$3,$4)
        AND dr.number=COALESCE($5,d.revision)",
    )
    .bind(t)
    .bind(c)
    .bind(dossier)
    .bind(a)
    .bind(revision_number)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(revision) = revision else {
        return Err(Error::Forbidden);
    };
    let row = sqlx::query_as::<_, RevisionForm>(
        "SELECT * FROM finance.runtime_revision_form($1,$2,$3,$4,$5)",
    )
    .bind(t)
    .bind(c)
    .bind(a)
    .bind(dossier)
    .bind(revision)
    .fetch_optional(&mut *tx)
    .await?;
    if let Some(ref pin) = row {
        compile_stored(&pin.schema).map_err(|_| Error::Conflict)?;
    }
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(row)
}

#[derive(Serialize, sqlx::FromRow)]
pub struct SavedValues {
    pub id: Uuid,
    pub revision_id: Uuid,
    pub dossier_version: i64,
    pub schema_hash: String,
    pub values_hash: String,
    pub values_json: Value,
}

pub struct SaveValues<'a> {
    pub dossier: Uuid,
    pub revision: Uuid,
    pub schema_hash: &'a str,
    pub values: &'a BTreeMap<String, Value>,
}

fn values_error(e: sqlx::Error) -> Error {
    match e.as_database_error().and_then(|db| db.code()).as_deref() {
        Some("42501") => Error::Forbidden,
        Some("22023") => Error::InvalidInput,
        Some("23514" | "23505") => Error::Conflict,
        _ => Error::Database(e),
    }
}

pub async fn save_values(
    pool: &sqlx::PgPool,
    proof: &AuthenticatedCommand,
    key: &IdempotencyKey,
    input: SaveValues<'_>,
) -> Result<SavedValues, Error> {
    let version = i64::from(
        proof
            .context()
            .expected_version
            .ok_or(Error::InvalidInput)?,
    );
    if input.dossier.is_nil()
        || input.revision.is_nil()
        || finance_shared::upload_contract::Sha256Digest::parse(input.schema_hash).is_err()
        || input.values.len() > 256
        || serde_json::to_vec(input.values)
            .map_err(|_| Error::InvalidInput)?
            .len()
            > 262144
    {
        return Err(Error::InvalidInput);
    }
    let (t, c, a) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::Requester)
        .await
        .map_err(|e| match e {
            GrantError::Forbidden => Error::Forbidden,
            GrantError::Database(e) => Error::Database(e),
        })?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    // Validate against immutable schema, not mutable policy state. Exact
    // replay remains possible after policy retirement; SQL checks new saves.
    let pin = sqlx::query_as::<_, RevisionForm>(
        "SELECT * FROM finance.runtime_revision_form($1,$2,$3,$4,$5)",
    )
    .bind(t)
    .bind(c)
    .bind(a)
    .bind(input.dossier)
    .bind(input.revision)
    .fetch_optional(&mut *tx)
    .await
    .map_err(values_error)?
    .ok_or(Error::Conflict)?;
    if pin.schema_hash != input.schema_hash {
        return Err(Error::Conflict);
    }
    let compiled = compile_stored(&pin.schema)?;
    compiled
        .validate(input.values)
        .map_err(|_| Error::InvalidInput)?;
    let command: Uuid = proof.context().command.into();
    let correlation: Uuid = proof.context().correlation.into();
    let saved=sqlx::query_as::<_,SavedValues>("SELECT * FROM finance.runtime_save_revision_form($1,$2,$3,$4,$5,$6,decode($7,'hex'),$8::text::jsonb,$9,$10,$11)")
        .bind(t).bind(c).bind(a).bind(input.dossier).bind(input.revision).bind(version).bind(input.schema_hash)
        .bind(serde_json::to_string(input.values).map_err(|_|Error::InvalidInput)?).bind(key.as_str()).bind(command).bind(correlation)
        .fetch_one(&mut *tx).await.map_err(values_error)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(saved)
}

pub async fn read_values(
    pool: &sqlx::PgPool,
    proof: &AuthenticatedCommand,
    dossier: Uuid,
    revision: Uuid,
) -> Result<Option<SavedValues>, Error> {
    if dossier.is_nil() || revision.is_nil() {
        return Err(Error::InvalidInput);
    }
    let (t, c, a) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::Requester)
        .await
        .map_err(|e| match e {
            GrantError::Forbidden => Error::Forbidden,
            GrantError::Database(e) => Error::Database(e),
        })?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let saved = sqlx::query_as::<_, SavedValues>(
        "SELECT * FROM finance.runtime_revision_values($1,$2,$3,$4,$5)",
    )
    .bind(t)
    .bind(c)
    .bind(a)
    .bind(dossier)
    .bind(revision)
    .fetch_optional(&mut *tx)
    .await
    .map_err(values_error)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(saved)
}
