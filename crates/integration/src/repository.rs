//! E23 manual bridge and reconciliation repository. Live DO/ERP transport is deliberately absent.
use finance_core::prototype::{Error, recheck_authenticated, scoped_transaction};
use finance_identity::AuthenticatedCommand;
use finance_permissions::{GrantError, Role, lock_roles, require_role};
use finance_shared::{
    contracts::Principal,
    http_contract::IdempotencyKey,
    ids::{CompanyScope, ResourceScope},
};
use serde::Serialize;
use sha2::{Digest, Sha256};
use sqlx::{Postgres, Transaction};
use uuid::Uuid;

#[derive(Clone, Debug, Eq, PartialEq, Serialize, sqlx::FromRow)]
pub struct Handoff {
    pub id: Uuid,
    pub package_id: Uuid,
    pub channel: String,
    pub state: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub external_ref: Option<String>,
    pub evidence_ids: Vec<Uuid>,
    #[serde(skip)]
    pub dossier_id: Uuid,
    #[serde(skip)]
    pub dossier_version: i64,
}
#[derive(Clone, Debug, Eq, PartialEq, Serialize, sqlx::FromRow)]
pub struct Reconciliation {
    pub id: Uuid,
    pub channel: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub external_ref: Option<String>,
    pub state: String,
    pub reason: String,
    pub evidence_ids: Vec<Uuid>,
    #[serde(skip)]
    pub version: i64,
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
fn grant(error: GrantError) -> Error {
    match error {
        GrantError::Forbidden => Error::Forbidden,
        GrantError::Database(error) => Error::Database(error),
    }
}
fn request_hash(parts: &[&[u8]]) -> Vec<u8> {
    let mut hash = Sha256::new();
    hash.update(b"finance.integration.command/v1");
    for part in parts {
        hash.update((part.len() as u64).to_be_bytes());
        hash.update(part);
    }
    hash.finalize().to_vec()
}
fn validate_evidence(evidence: &[Uuid]) -> Result<Vec<Uuid>, Error> {
    if evidence.len() > 64 || evidence.iter().any(Uuid::is_nil) {
        return Err(Error::InvalidInput);
    }
    let mut sorted = evidence.to_vec();
    sorted.sort();
    sorted.dedup();
    if sorted.len() != evidence.len() {
        return Err(Error::InvalidInput);
    }
    Ok(sorted)
}
const SELECT_HANDOFF: &str = "SELECT h.id,h.package_id,h.channel,h.state,h.external_ref,h.evidence_ids,s.dossier_id,d.version AS dossier_version FROM finance.handoff h JOIN finance.dossier_snapshot s ON (s.tenant_id,s.company_id,s.id)=(h.tenant_id,h.company_id,h.snapshot_id) JOIN finance.dossier d ON (d.tenant_id,d.company_id,d.id)=(s.tenant_id,s.company_id,s.dossier_id)";
const SELECT_RECON: &str = "SELECT r.id,r.channel,h.external_ref,r.state,COALESCE(r.resolution_reason,r.reason) AS reason,CASE WHEN cardinality(r.resolution_evidence_ids)>0 THEN r.resolution_evidence_ids ELSE r.evidence_ids END AS evidence_ids,r.version FROM finance.reconciliation_case r JOIN finance.handoff h ON (h.tenant_id,h.company_id,h.id)=(r.tenant_id,r.company_id,r.handoff_id)";

pub struct ManualHandoffCommand<'a> {
    pub dossier: Uuid,
    pub handoff: Uuid,
    pub package: Uuid,
    pub external_ref: &'a str,
    pub evidence: &'a [Uuid],
}

async fn allowed_reconciliation_read(
    tx: &mut Transaction<'_, Postgres>,
    proof: &AuthenticatedCommand,
) -> Result<(), Error> {
    let roles = lock_roles(tx, proof.context()).await.map_err(grant)?;
    if roles.contains(&Role::Requester) || roles.contains(&Role::FinanceApprover) {
        Ok(())
    } else {
        Err(Error::Forbidden)
    }
}

pub async fn list_handoffs(
    pool: &sqlx::PgPool,
    proof: &AuthenticatedCommand,
    dossier: Uuid,
    after: Uuid,
    limit: i64,
) -> Result<Vec<Handoff>, Error> {
    if dossier.is_nil() || !(1..=100).contains(&limit) {
        return Err(Error::InvalidInput);
    }
    let (tenant, company, _) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::Requester)
        .await
        .map_err(grant)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let rows = sqlx::query_as::<_, Handoff>(&format!(
        "{SELECT_HANDOFF} WHERE h.tenant_id=$1 AND h.company_id=$2 AND s.dossier_id=$3 AND h.id>$4 ORDER BY h.id LIMIT $5"
    ))
    .bind(tenant)
    .bind(company)
    .bind(dossier)
    .bind(after)
    .bind(limit)
    .fetch_all(&mut *tx)
    .await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(rows)
}

pub async fn create_manual_handoff(
    pool: &sqlx::PgPool,
    proof: &AuthenticatedCommand,
    key: &IdempotencyKey,
    command: ManualHandoffCommand<'_>,
) -> Result<Handoff, Error> {
    let ManualHandoffCommand {
        dossier,
        handoff,
        package,
        external_ref,
        evidence,
    } = command;
    let Some(expected) = proof.context().expected_version else {
        return Err(Error::InvalidInput);
    };
    let expected = i64::from(expected);
    if dossier.is_nil()
        || handoff.is_nil()
        || package.is_nil()
        || external_ref.trim() != external_ref
        || external_ref.is_empty()
        || external_ref.len() > 256
        || external_ref.chars().any(char::is_control)
    {
        return Err(Error::InvalidInput);
    }
    let evidence = validate_evidence(evidence)?;
    let mut evidence_bytes = Vec::with_capacity(evidence.len() * 16);
    for id in &evidence {
        evidence_bytes.extend_from_slice(id.as_bytes());
    }
    let expected_bytes = expected.to_be_bytes();
    let digest = request_hash(&[
        dossier.as_bytes(),
        package.as_bytes(),
        &expected_bytes,
        external_ref.as_bytes(),
        &evidence_bytes,
    ]);
    let (tenant, company, actor) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::Requester)
        .await
        .map_err(grant)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
        .bind(format!(
            "{tenant}/{company}/{actor}/handoff.manual/{}",
            key.as_str()
        ))
        .execute(&mut *tx)
        .await?;
    let prior: Option<(Vec<u8>, Uuid)> = sqlx::query_as(
        "SELECT request_hash,result_id FROM finance.idempotency_record WHERE tenant_id=$1 AND company_id=$2 AND actor_id=$3 AND operation_id='handoff.manual' AND key=$4",
    )
    .bind(tenant)
    .bind(company)
    .bind(actor)
    .bind(key.as_str())
    .fetch_optional(&mut *tx)
    .await?;
    if let Some((old, result)) = prior {
        if old != digest {
            return Err(Error::Conflict);
        }
        let mut row = sqlx::query_as::<_, Handoff>(&format!(
            "{SELECT_HANDOFF} WHERE h.tenant_id=$1 AND h.company_id=$2 AND h.id=$3"
        ))
        .bind(tenant)
        .bind(company)
        .bind(result)
        .fetch_one(&mut *tx)
        .await?;
        if row.dossier_id != dossier {
            return Err(Error::Conflict);
        }
        row.dossier_version = expected.checked_add(1).ok_or(Error::Conflict)?;
        row.state = "ACKNOWLEDGED".into();
        recheck_authenticated(&mut tx, Some(proof)).await?;
        tx.commit().await?;
        return Ok(row);
    }
    let command: Uuid = proof.context().command.into();
    let correlation: Uuid = proof.context().correlation.into();
    let receipt_version = sqlx::query_scalar::<_, i64>(
        "SELECT finance.integration_manual_handoff($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
    )
    .bind(tenant)
    .bind(company)
    .bind(dossier)
    .bind(expected)
    .bind(actor)
    .bind(package)
    .bind(handoff)
    .bind(external_ref)
    .bind(&evidence)
    .bind(command)
    .bind(correlation)
    .fetch_one(&mut *tx)
    .await
    .map_err(|error| match &error {
        sqlx::Error::Database(db) => match db.code().as_deref() {
            Some("23514" | "23505") => Error::Conflict,
            Some("42501") => Error::Forbidden,
            Some("22023") => Error::InvalidInput,
            _ => Error::Database(error),
        },
        _ => Error::Database(error),
    })?;
    sqlx::query(
        "INSERT INTO finance.idempotency_record(tenant_id,company_id,actor_id,operation_id,key,request_hash,result_id) VALUES($1,$2,$3,'handoff.manual',$4,$5,$6)",
    )
    .bind(tenant)
    .bind(company)
    .bind(actor)
    .bind(key.as_str())
    .bind(digest)
    .bind(handoff)
    .execute(&mut *tx)
    .await?;
    let mut row = sqlx::query_as::<_, Handoff>(&format!(
        "{SELECT_HANDOFF} WHERE h.tenant_id=$1 AND h.company_id=$2 AND h.id=$3"
    ))
    .bind(tenant)
    .bind(company)
    .bind(handoff)
    .fetch_one(&mut *tx)
    .await?;
    row.dossier_version = receipt_version;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(row)
}

pub async fn list_reconciliations(
    pool: &sqlx::PgPool,
    proof: &AuthenticatedCommand,
    after: Uuid,
    limit: i64,
) -> Result<Vec<Reconciliation>, Error> {
    if !(1..=100).contains(&limit) {
        return Err(Error::InvalidInput);
    }
    let (tenant, company, _) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    allowed_reconciliation_read(&mut tx, proof).await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let rows = sqlx::query_as::<_, Reconciliation>(&format!(
        "{SELECT_RECON} WHERE r.tenant_id=$1 AND r.company_id=$2 AND r.id>$3 ORDER BY r.id LIMIT $4"
    ))
    .bind(tenant)
    .bind(company)
    .bind(after)
    .bind(limit)
    .fetch_all(&mut *tx)
    .await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(rows)
}
pub async fn get_reconciliation(
    pool: &sqlx::PgPool,
    proof: &AuthenticatedCommand,
    id: Uuid,
) -> Result<Option<Reconciliation>, Error> {
    if id.is_nil() {
        return Err(Error::InvalidInput);
    }
    let (tenant, company, _) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    allowed_reconciliation_read(&mut tx, proof).await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let row = sqlx::query_as::<_, Reconciliation>(&format!(
        "{SELECT_RECON} WHERE r.tenant_id=$1 AND r.company_id=$2 AND r.id=$3"
    ))
    .bind(tenant)
    .bind(company)
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(row)
}
pub async fn resolve_reconciliation(
    pool: &sqlx::PgPool,
    proof: &AuthenticatedCommand,
    key: &IdempotencyKey,
    id: Uuid,
    reason: &str,
    evidence: &[Uuid],
) -> Result<Reconciliation, Error> {
    let Some(expected) = proof.context().expected_version else {
        return Err(Error::InvalidInput);
    };
    let expected = i64::from(expected);
    if id.is_nil()
        || reason.trim().is_empty()
        || reason.len() > 4096
        || reason.chars().any(char::is_control)
    {
        return Err(Error::InvalidInput);
    }
    let evidence = validate_evidence(evidence)?;
    let mut evidence_bytes = Vec::with_capacity(evidence.len() * 16);
    for value in &evidence {
        evidence_bytes.extend_from_slice(value.as_bytes());
    }
    let expected_bytes = expected.to_be_bytes();
    let digest = request_hash(&[
        id.as_bytes(),
        &expected_bytes,
        reason.as_bytes(),
        &evidence_bytes,
    ]);
    let (tenant, company, actor) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::FinanceApprover)
        .await
        .map_err(grant)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
        .bind(format!(
            "{tenant}/{company}/{actor}/reconciliation.resolve/{}",
            key.as_str()
        ))
        .execute(&mut *tx)
        .await?;
    let prior: Option<(Vec<u8>, Uuid)> = sqlx::query_as(
        "SELECT request_hash,result_id FROM finance.idempotency_record WHERE tenant_id=$1 AND company_id=$2 AND actor_id=$3 AND operation_id='reconciliation.resolve' AND key=$4",
    )
    .bind(tenant)
    .bind(company)
    .bind(actor)
    .bind(key.as_str())
    .fetch_optional(&mut *tx)
    .await?;
    if let Some((old, result)) = prior {
        if old != digest || result != id {
            return Err(Error::Conflict);
        }
        let row = sqlx::query_as::<_, Reconciliation>(&format!(
            "{SELECT_RECON} WHERE r.tenant_id=$1 AND r.company_id=$2 AND r.id=$3"
        ))
        .bind(tenant)
        .bind(company)
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
        recheck_authenticated(&mut tx, Some(proof)).await?;
        tx.commit().await?;
        return Ok(row);
    }
    let affected = sqlx::query(
        "UPDATE finance.reconciliation_case SET state='RESOLVED',assigned_actor=$4,resolved_at=clock_timestamp(),resolution_reason=$5,resolution_evidence_ids=$6,version=version+1 WHERE tenant_id=$1 AND company_id=$2 AND id=$3 AND state='OPEN' AND version=$7",
    )
    .bind(tenant)
    .bind(company)
    .bind(id)
    .bind(actor)
    .bind(reason)
    .bind(&evidence)
    .bind(expected)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if affected != 1 {
        return Err(Error::Conflict);
    }
    let command: Uuid = proof.context().command.into();
    let correlation: Uuid = proof.context().correlation.into();
    sqlx::query(
        "INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action) VALUES($1,$2,$3,$4,$3,$5,$6,'RECONCILIATION_RESOLVED')",
    )
    .bind(tenant)
    .bind(company)
    .bind(command)
    .bind(actor)
    .bind(correlation)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO finance.outbox(tenant_id,company_id,id,command_id,resource_id,event_type) VALUES($1,$2,$3,$3,$4,'RECONCILIATION_RESOLVED')",
    )
    .bind(tenant)
    .bind(company)
    .bind(command)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO finance.idempotency_record(tenant_id,company_id,actor_id,operation_id,key,request_hash,result_id) VALUES($1,$2,$3,'reconciliation.resolve',$4,$5,$6)",
    )
    .bind(tenant)
    .bind(company)
    .bind(actor)
    .bind(key.as_str())
    .bind(digest)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    let row = sqlx::query_as::<_, Reconciliation>(&format!(
        "{SELECT_RECON} WHERE r.tenant_id=$1 AND r.company_id=$2 AND r.id=$3"
    ))
    .bind(tenant)
    .bind(company)
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(row)
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct Money {
    pub amount: String,
    pub currency: String,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct PaymentStatus {
    pub dossier_id: Uuid,
    pub state: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub confirmed_paid: Option<Money>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub as_of: Option<String>,
    pub evidence_ids: Vec<Uuid>,
    #[serde(skip)]
    pub dossier_version: i64,
}

#[derive(sqlx::FromRow)]
struct PaymentStatusRow {
    dossier_id: Uuid,
    state: String,
    amount: Option<String>,
    currency: Option<String>,
    as_of: Option<String>,
    evidence_ids: Vec<Uuid>,
}

#[derive(sqlx::FromRow)]
struct PaymentObservationRow {
    dossier_id: Uuid,
    state: String,
    amount: String,
    currency: String,
    as_of: String,
    evidence_ids: Vec<Uuid>,
    dossier_version: i64,
}

/// Fail closed until an approved payment-to-dossier mapping exists.
/// A manual DO receipt is not evidence of a financial settlement.
pub async fn payment_status(
    pool: &sqlx::PgPool,
    proof: &AuthenticatedCommand,
    dossier: Uuid,
) -> Result<Option<PaymentStatus>, Error> {
    if dossier.is_nil() {
        return Err(Error::InvalidInput);
    }
    let (t, c, a) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    let roles = lock_roles(&mut tx, proof.context()).await.map_err(grant)?;
    if !roles.contains(&Role::Requester) && !roles.contains(&Role::FinanceApprover) {
        return Err(Error::Forbidden);
    }
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let row = sqlx::query_as::<_, PaymentStatusRow>(
        "SELECT * FROM finance.runtime_payment_status($1,$2,$3,$4)",
    )
    .bind(t)
    .bind(c)
    .bind(a)
    .bind(dossier)
    .fetch_optional(&mut *tx)
    .await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(row.map(|r| PaymentStatus {
        dossier_id: r.dossier_id,
        state: r.state,
        confirmed_paid: r
            .amount
            .zip(r.currency)
            .map(|(amount, currency)| Money { amount, currency }),
        as_of: r.as_of,
        evidence_ids: r.evidence_ids,
        dossier_version: 0,
    }))
}

pub async fn record_payment_observation(
    pool: &sqlx::PgPool,
    proof: &AuthenticatedCommand,
    key: &IdempotencyKey,
    dossier: Uuid,
    reference_id: Uuid,
    evidence_ids: &[Uuid],
    reason: &str,
) -> Result<PaymentStatus, Error> {
    if dossier.is_nil()
        || reference_id.is_nil()
        || evidence_ids.is_empty()
        || evidence_ids.len() > 50
        || evidence_ids.iter().any(Uuid::is_nil)
        || reason.trim().is_empty()
        || reason.len() > 4096
    {
        return Err(Error::InvalidInput);
    }
    let expected = i64::from(
        proof
            .context()
            .expected_version
            .ok_or(Error::InvalidInput)?,
    );
    let (t, c, a) = binding(proof)?;
    let command: Uuid = proof.context().command.into();
    let correlation: Uuid = proof.context().correlation.into();
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::FinanceApprover)
        .await
        .map_err(grant)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let row = sqlx::query_as::<_, PaymentObservationRow>(
        "SELECT * FROM finance.runtime_record_payment_observation($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
    )
    .bind(t)
    .bind(c)
    .bind(a)
    .bind(dossier)
    .bind(expected)
    .bind(reference_id)
    .bind(evidence_ids)
    .bind(reason)
    .bind(key.as_str())
    .bind(command)
    .bind(correlation)
    .fetch_one(&mut *tx)
    .await
    .map_err(|error| match &error {
        sqlx::Error::Database(db) => match db.code().as_deref() {
            Some("22023") => Error::InvalidInput,
            Some("42501") => Error::Forbidden,
            Some("23505") => Error::Conflict,
            _ => Error::Database(error),
        },
        _ => Error::Database(error),
    })?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(PaymentStatus {
        dossier_id: row.dossier_id,
        state: row.state,
        confirmed_paid: Some(Money {
            amount: row.amount,
            currency: row.currency,
        }),
        as_of: Some(row.as_of),
        evidence_ids: row.evidence_ids,
        dossier_version: row.dossier_version,
    })
}

#[derive(Serialize, sqlx::FromRow)]
pub struct ErpStageReceipt {
    pub id: Uuid,
    pub as_of_unix_s: i64,
    pub fresh_until_unix_s: i64,
    pub event_count: i32,
    pub source_sha256: String,
    pub fresh: bool,
}
pub async fn erp_stage_receipts(
    pool: &sqlx::PgPool,
    proof: &AuthenticatedCommand,
    after: Option<i64>,
    limit: i32,
) -> Result<Vec<ErpStageReceipt>, Error> {
    if !(1..=100).contains(&limit) || after.is_some_and(|v| v <= 0) {
        return Err(Error::InvalidInput);
    }
    let (t, c, a) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::Auditor)
        .await
        .map_err(grant)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let rows = sqlx::query_as::<_, ErpStageReceipt>(
        "SELECT * FROM finance.runtime_erp_stage_receipts($1,$2,$3,$4,$5)",
    )
    .bind(t)
    .bind(c)
    .bind(a)
    .bind(after)
    .bind(limit)
    .fetch_all(&mut *tx)
    .await?;
    let cmd: Uuid = proof.context().command.into();
    let corr: Uuid = proof.context().correlation.into();
    sqlx::query("INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action) VALUES($1,$2,$3,$4,$3,$5,$2,'AUDIT_READ')")
        .bind(t).bind(c).bind(cmd).bind(a).bind(corr).execute(&mut *tx).await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(rows)
}
