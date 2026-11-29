//! Authenticated advisory proposal persistence. No policy or rule mutation.
use finance_core::prototype::{Error, recheck_authenticated, scoped_transaction};
use finance_identity::AuthenticatedCommand;
use finance_permissions::{GrantError, Role, lock_roles, require_role};
use finance_shared::{
    contracts::Principal,
    ids::{CompanyScope, ResourceScope},
};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Submission {
    pub id: Uuid,
    pub policy_id: Uuid,
    pub base_version: i64,
    pub target_clause: Uuid,
    pub kind: crate::proposal::ProposalKind,
    pub proposed_text: String,
    pub reason: String,
    pub quote: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum Verdict {
    AcceptForDraft,
    Reject,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Review {
    pub decision: Verdict,
    pub reason: String,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Item {
    pub id: Uuid,
    pub policy_id: Uuid,
    pub base_version: i64,
    pub target_clause: Uuid,
    pub maker_id: Uuid,
    pub kind: String,
    pub proposed_text: String,
    pub reason: String,
    pub source_quote: String,
    pub source_digest: String,
    pub source_page: i32,
    pub decision: String,
    pub reviewer_id: Option<Uuid>,
    pub review_reason: Option<String>,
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

fn grant(e: GrantError) -> Error {
    match e {
        GrantError::Forbidden => Error::Forbidden,
        GrantError::Database(e) => Error::Database(e),
    }
}

fn db(e: sqlx::Error) -> Error {
    match e.as_database_error().and_then(|e| e.code()).as_deref() {
        Some("42501") => Error::Forbidden,
        Some("22023") => Error::InvalidInput,
        Some("23514" | "23505") => Error::Conflict,
        _ => Error::Database(e),
    }
}

pub async fn submit(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
    input: Submission,
) -> Result<Uuid, Error> {
    let (t, c, a) = binding(proof)?;
    if input.id.is_nil() || input.policy_id.is_nil() || input.target_clause.is_nil() {
        return Err(Error::InvalidInput);
    }
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::PolicyAdmin)
        .await
        .map_err(grant)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let kind = match input.kind {
        crate::proposal::ProposalKind::ClauseRevision => "CLAUSE_REVISION",
        crate::proposal::ProposalKind::RuleDraft => "RULE_DRAFT",
    };
    let cmd: Uuid = proof.context().command.into();
    let corr: Uuid = proof.context().correlation.into();
    let id = sqlx::query_scalar(
        "SELECT finance.runtime_policy_proposal_submit($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)",
    )
    .bind(t)
    .bind(c)
    .bind(a)
    .bind(input.id)
    .bind(input.policy_id)
    .bind(input.base_version)
    .bind(input.target_clause)
    .bind(kind)
    .bind(input.proposed_text)
    .bind(input.reason)
    .bind(input.quote)
    .bind(cmd)
    .bind(corr)
    .fetch_one(&mut *tx)
    .await
    .map_err(db)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(id)
}

pub async fn review(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
    id: Uuid,
    input: Review,
) -> Result<Uuid, Error> {
    let (t, c, a) = binding(proof)?;
    if id.is_nil() {
        return Err(Error::InvalidInput);
    }
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::FinanceApprover)
        .await
        .map_err(grant)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let verdict = match input.decision {
        Verdict::AcceptForDraft => "ACCEPT_FOR_DRAFT",
        Verdict::Reject => "REJECT",
    };
    let cmd: Uuid = proof.context().command.into();
    let corr: Uuid = proof.context().correlation.into();
    let result = sqlx::query_scalar(
        "SELECT finance.runtime_policy_proposal_review($1,$2,$3,$4,$5,$6,$7,$8)",
    )
    .bind(t)
    .bind(c)
    .bind(a)
    .bind(id)
    .bind(verdict)
    .bind(input.reason)
    .bind(cmd)
    .bind(corr)
    .fetch_one(&mut *tx)
    .await
    .map_err(db)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(result)
}

pub async fn list(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
    after: Uuid,
    limit: i32,
) -> Result<Vec<Item>, Error> {
    if !(1..=100).contains(&limit) {
        return Err(Error::InvalidInput);
    }
    let (t, c, a) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    let roles = lock_roles(&mut tx, proof.context()).await.map_err(grant)?;
    if !roles.contains(&Role::PolicyAdmin) && !roles.contains(&Role::FinanceApprover) {
        return Err(Error::Forbidden);
    }
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let rows = sqlx::query_as::<_, Item>(
        "SELECT * FROM finance.runtime_policy_proposal_list($1,$2,$3,$4,$5)",
    )
    .bind(t)
    .bind(c)
    .bind(a)
    .bind(after)
    .bind(limit)
    .fetch_all(&mut *tx)
    .await
    .map_err(db)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(rows)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RagSubmission {
    pub id: Uuid,
    pub response: crate::rag::Response,
}

/// Explicit human command. The database checks all cited chunks against the
/// current approved policy and model, and persists the evidence atomically.
pub async fn submit_rag(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
    input: RagSubmission,
) -> Result<Uuid, Error> {
    let (t, c, a) = binding(proof)?;
    let response = input.response;
    let p = response.proposal;
    if input.id.is_nil()
        || p.policy_id.is_nil()
        || p.target_clause.is_nil()
        || p.base_version < 1
        || response.schema != crate::rag::SCHEMA
        || finance_shared::upload_contract::Sha256Digest::parse(&response.embedding_model_sha256)
            .is_err()
        || !(1..=20).contains(&p.citations.len())
        || p.proposed_text.trim().is_empty()
        || p.proposed_text.len() > 8192
        || p.reason.trim().is_empty()
        || p.reason.len() > 2048
        || p.citations
            .iter()
            .any(|x| x.chunk_id.is_nil() || x.quote.trim().is_empty() || x.quote.len() > 8192)
    {
        return Err(Error::InvalidInput);
    }
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::PolicyAdmin)
        .await
        .map_err(grant)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let kind = match p.kind {
        crate::proposal::ProposalKind::ClauseRevision => "CLAUSE_REVISION",
        crate::proposal::ProposalKind::RuleDraft => "RULE_DRAFT",
    };
    let cmd: Uuid = proof.context().command.into();
    let corr: Uuid = proof.context().correlation.into();
    let quotes: Vec<_> = p
        .citations
        .into_iter()
        .map(|x| (x.chunk_id, x.quote))
        .collect();
    let id = sqlx::query_scalar(
        "SELECT finance.runtime_rag_proposal_submit($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,decode($11,'hex'),
        (SELECT jsonb_agg(jsonb_build_object('chunk_id',x.id,'quote',x.quote) ORDER BY x.ord)
         FROM unnest($12::uuid[],$13::text[]) WITH ORDINALITY AS x(id,quote,ord)),$14,$15)",
    )
    .bind(t).bind(c).bind(a).bind(input.id).bind(p.policy_id).bind(p.base_version)
    .bind(p.target_clause).bind(kind).bind(p.proposed_text).bind(p.reason)
    .bind(response.embedding_model_sha256)
    .bind(quotes.iter().map(|x| x.0).collect::<Vec<_>>())
    .bind(quotes.into_iter().map(|x| x.1).collect::<Vec<_>>())
    .bind(cmd).bind(corr).fetch_one(&mut *tx).await.map_err(db)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(id)
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Provenance {
    pub model_sha256: String,
    pub citations: sqlx::types::JsonValue,
    pub created_at: String,
    pub model_current: bool,
}

pub async fn provenance(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
    id: Uuid,
) -> Result<Option<Provenance>, Error> {
    if id.is_nil() {
        return Err(Error::InvalidInput);
    }
    let (t, c, a) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    let roles = lock_roles(&mut tx, proof.context()).await.map_err(grant)?;
    if !roles.contains(&Role::PolicyAdmin) && !roles.contains(&Role::FinanceApprover) {
        return Err(Error::Forbidden);
    }
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let row = sqlx::query_as::<_, Provenance>(
        "SELECT * FROM finance.runtime_rag_provenance($1,$2,$3,$4)",
    )
    .bind(t)
    .bind(c)
    .bind(a)
    .bind(id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(db)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(row)
}
