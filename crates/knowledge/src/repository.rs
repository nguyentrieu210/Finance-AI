//! Authenticated E17 retrieval over approved policy chunks.
//! No generation, rule mutation, or publication occurs here.
use chrono::NaiveDate;
use finance_core::prototype::{Error, recheck_authenticated, scoped_transaction};
use finance_identity::AuthenticatedCommand;
use finance_permissions::{GrantError, Role, lock_roles, require_role};
use finance_shared::{
    contracts::Principal,
    ids::{CompanyScope, ResourceScope},
    upload_contract::Sha256Digest,
};
use serde::Serialize;
use sqlx::PgPool;
use uuid::Uuid;

#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
pub struct Hit {
    pub chunk_id: Uuid,
    pub policy_id: Uuid,
    pub clause_id: Uuid,
    pub excerpt: String,
    pub source_digest: String,
    pub source_page: i32,
    pub distance: f64,
}

// The effective-policy count is independent of chunk availability and LIMIT.
// A single statement snapshot prevents mixed-version retrieval.
#[derive(sqlx::FromRow)]
struct ScopedHit {
    effective_count: i64,
    resolved_policy_id: Option<Uuid>,
    resolved_version: Option<i64>,
    chunk_id: Option<Uuid>,
    policy_id: Option<Uuid>,
    clause_id: Option<Uuid>,
    excerpt: Option<String>,
    source_digest: Option<String>,
    source_page: Option<i32>,
    distance: Option<f64>,
}

#[derive(Debug, Serialize)]
pub struct RetrievalResult {
    pub policy_id: Option<Uuid>,
    pub policy_version: Option<i64>,
    pub hits: Vec<Hit>,
}

fn decode_hits(rows: Vec<ScopedHit>) -> Result<RetrievalResult, Error> {
    let first = rows.first().ok_or(Error::Conflict)?;
    let count = first.effective_count;
    let policy_id = first.resolved_policy_id;
    let policy_version = first.resolved_version;
    if !(0..=1).contains(&count) {
        return Err(Error::Conflict);
    }
    if count == 1 {
        if policy_id.is_none_or(|id| id.is_nil()) || policy_version.is_none_or(|v| v < 1) {
            return Err(Error::Conflict);
        }
    } else if policy_id.is_some() || policy_version.is_some() {
        return Err(Error::Conflict);
    }
    let mut hits = Vec::new();
    for row in rows {
        if row.effective_count != count
            || row.resolved_policy_id != policy_id
            || row.resolved_version != policy_version
        {
            return Err(Error::Conflict);
        }
        if row.chunk_id.is_none() {
            if row.policy_id.is_some()
                || row.clause_id.is_some()
                || row.excerpt.is_some()
                || row.source_digest.is_some()
                || row.source_page.is_some()
                || row.distance.is_some()
            {
                return Err(Error::Conflict);
            }
            continue;
        }
        if count != 1 || row.policy_id != policy_id {
            return Err(Error::Conflict);
        }
        hits.push(Hit {
            chunk_id: row.chunk_id.ok_or(Error::Conflict)?,
            policy_id: row.policy_id.ok_or(Error::Conflict)?,
            clause_id: row.clause_id.ok_or(Error::Conflict)?,
            excerpt: row.excerpt.ok_or(Error::Conflict)?,
            source_digest: row.source_digest.ok_or(Error::Conflict)?,
            source_page: row.source_page.ok_or(Error::Conflict)?,
            distance: row.distance.ok_or(Error::Conflict)?,
        });
    }
    if let Some(first) = hits.first() {
        crate::guidance::extractive(first.policy_id, &hits).map_err(|_| Error::Conflict)?;
    }
    Ok(RetrievalResult {
        policy_id,
        policy_version,
        hits,
    })
}

fn valid_kind(value: &str) -> bool {
    matches!(value, "PAYMENT" | "ADVANCE" | "SETTLEMENT")
}
fn vector_text(vector: [f32; 3]) -> Option<String> {
    if vector.iter().any(|n| !n.is_finite()) || vector.iter().all(|n| *n == 0.0) {
        return None;
    }
    Some(format!("[{},{},{}]", vector[0], vector[1], vector[2]))
}

pub struct Retrieval<'a> {
    pub kind: &'a str,
    pub day: NaiveDate,
    pub query: &'a str,
    pub model_sha256: &'a str,
    pub vector: [f32; 3],
    pub limit: i64,
}

pub async fn retrieve(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
    request: Retrieval<'_>,
) -> Result<Vec<Hit>, Error> {
    Ok(retrieve_with_policy(pool, proof, request).await?.hits)
}

pub async fn retrieve_with_policy(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
    request: Retrieval<'_>,
) -> Result<RetrievalResult, Error> {
    if !valid_kind(request.kind)
        || request.query.trim().is_empty()
        || request.query.len() > 256
        || !(1..=20).contains(&request.limit)
        || Sha256Digest::parse(request.model_sha256).is_err()
    {
        return Err(Error::InvalidInput);
    }
    let Some(vector) = vector_text(request.vector) else {
        return Err(Error::InvalidInput);
    };
    let ResourceScope::Company(CompanyScope { tenant, company }) = proof.context().scope else {
        return Err(Error::Forbidden);
    };
    let Principal::User(_) = proof.context().actor else {
        return Err(Error::Forbidden);
    };
    let (t, c): (Uuid, Uuid) = (tenant.into(), company.into());
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::Requester)
        .await
        .map_err(|e| match e {
            GrantError::Forbidden => Error::Forbidden,
            GrantError::Database(e) => Error::Database(e),
        })?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let rows = sqlx::query_as::<_, ScopedHit>(
        "WITH effective AS MATERIALIZED (
           SELECT id,aggregate_version FROM finance.policy_version
           WHERE tenant_id=$1 AND company_id=$2 AND state='PUBLISHED' AND dossier_kind=$3
             AND effective_from<=$4::text::date AND $4::text::date<effective_until
         ), resolved AS (
           SELECT count(*) AS effective_count,(array_agg(id))[1] AS policy_id,
                  (array_agg(aggregate_version))[1] AS policy_version FROM effective
         )
         SELECT r.effective_count,r.policy_id AS resolved_policy_id,r.policy_version AS resolved_version,h.*
         FROM resolved r LEFT JOIN LATERAL (
           SELECT x.id AS chunk_id,x.policy_id,x.clause_id,x.excerpt,
                  encode(cl.source_digest,'hex') AS source_digest,cl.source_page,
                  (x.embedding OPERATOR(finance.<=>) $7::text::finance.vector)::float8 AS distance,
                  (position(lower($6) in lower(x.excerpt))>0) AS lexical_match
           FROM finance.knowledge_chunk x
           JOIN finance.policy_clause cl ON (cl.tenant_id,cl.company_id,cl.policy_id,cl.id)=(x.tenant_id,x.company_id,x.policy_id,x.clause_id)
           WHERE r.effective_count=1 AND x.tenant_id=$1 AND x.company_id=$2
             AND x.policy_id=r.policy_id AND x.model_digest=decode($5,'hex')
           ORDER BY lexical_match DESC,distance,x.id
           LIMIT $8
         ) h ON true
         ORDER BY h.lexical_match DESC,h.distance,h.chunk_id",
    )
    .bind(t)
    .bind(c)
    .bind(request.kind)
    .bind(request.day.to_string())
    .bind(request.model_sha256)
    .bind(request.query)
    .bind(vector)
    .bind(request.limit)
    .fetch_all(&mut *tx)
    .await?;
    let rows = decode_hits(rows)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(rows)
}


pub struct SemanticRetrieval<'a> {
    pub kind: &'a str,
    pub day: NaiveDate,
    pub query: &'a str,
    pub model_sha256: &'a str,
    pub vector: &'a [f32],
    pub limit: i64,
}

/// Search precomputed vectors. No network provider calls, no default model,
/// and no authority to activate an approval or import a vector.
pub async fn retrieve_semantic(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
    request: SemanticRetrieval<'_>,
) -> Result<RetrievalResult, Error> {
    if !valid_kind(request.kind)
        || request.query.trim().is_empty()
        || request.query.len() > 256
        || request.query.contains('\0')
        || !(1..=20).contains(&request.limit)
        || Sha256Digest::parse(request.model_sha256).is_err()
    {
        return Err(Error::InvalidInput);
    }
    let vector = semantic_vector_text(request.vector).ok_or(Error::InvalidInput)?;
    let ResourceScope::Company(CompanyScope { tenant, company }) = proof.context().scope else {
        return Err(Error::Forbidden);
    };
    let Principal::User(_) = proof.context().actor else {
        return Err(Error::Forbidden);
    };
    let (t, c): (Uuid, Uuid) = (tenant.into(), company.into());
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    let roles = lock_roles(&mut tx, proof.context())
        .await
        .map_err(|e| match e {
            GrantError::Forbidden => Error::Forbidden,
            GrantError::Database(e) => Error::Database(e),
        })?;
    if !roles.contains(&Role::Requester)
        && !roles.contains(&Role::PolicyAdmin)
        && !roles.contains(&Role::FinanceApprover)
    {
        return Err(Error::Forbidden);
    }
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let dimensions: Option<i32> = sqlx::query_scalar(
        "SELECT dimensions FROM finance.knowledge_model_approval WHERE (tenant_id,company_id,model_digest)=($1,$2,decode($3,'hex'))",
    )
    .bind(t).bind(c).bind(request.model_sha256).fetch_optional(&mut *tx).await?;
    let Some(dimensions) = dimensions else {
        return Err(Error::Forbidden);
    };
    if dimensions as usize != request.vector.len() {
        return Err(Error::InvalidInput);
    }
    let rows = sqlx::query_as::<_, ScopedHit>(
        "WITH effective AS MATERIALIZED (
           SELECT id,aggregate_version FROM finance.policy_version
           WHERE tenant_id=$1 AND company_id=$2 AND state='PUBLISHED' AND dossier_kind=$3
             AND effective_from<=$4::text::date AND $4::text::date<effective_until
         ), resolved AS (
           SELECT count(*) AS effective_count,(array_agg(id))[1] AS policy_id,
                  (array_agg(aggregate_version))[1] AS policy_version FROM effective
         ), permitted AS MATERIALIZED (
           SELECT dimensions FROM finance.knowledge_model_approval
           WHERE (tenant_id,company_id,model_digest)=($1,$2,decode($5,'hex')) AND dimensions=$9
         )
         SELECT r.effective_count,r.policy_id AS resolved_policy_id,r.policy_version AS resolved_version,h.*
         FROM resolved r LEFT JOIN LATERAL (
           SELECT s.id AS chunk_id,s.policy_id,s.clause_id,x.excerpt,
                  encode(cl.source_digest,'hex') AS source_digest,cl.source_page,
                  CASE WHEN finance.vector_dims(s.embedding)=$9
                    THEN (s.embedding OPERATOR(finance.<=>) $7::text::finance.vector)::float8 END AS distance,
                  position(lower($6) in lower(x.excerpt))>0 AS lexical_match
           FROM finance.policy_semantic_chunk s
           JOIN finance.policy_lexical_chunk x ON
               (x.tenant_id,x.company_id,x.policy_id,x.clause_id,x.ordinal)=(s.tenant_id,s.company_id,s.policy_id,s.clause_id,s.ordinal)
           JOIN finance.policy_clause cl ON (cl.tenant_id,cl.company_id,cl.policy_id,cl.id)=(s.tenant_id,s.company_id,s.policy_id,s.clause_id)
           JOIN permitted m ON m.dimensions=finance.vector_dims(s.embedding)
           WHERE r.effective_count=1 AND (s.tenant_id,s.company_id,s.policy_id,s.model_digest)=($1,$2,r.policy_id,decode($5,'hex'))
             AND s.excerpt_digest=sha256(convert_to(x.excerpt,'UTF8'))
           ORDER BY lexical_match DESC,distance,s.id LIMIT $8
         ) h ON true
         ORDER BY h.lexical_match DESC,h.distance,h.chunk_id",
    )
    .bind(t).bind(c).bind(request.kind).bind(request.day.to_string())
    .bind(request.model_sha256).bind(request.query).bind(vector).bind(request.limit).bind(dimensions)
    .fetch_all(&mut *tx).await?;
    let result = decode_hits(rows)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(result)
}

fn semantic_vector_text(vector: &[f32]) -> Option<String> {
    if !(16..=4096).contains(&vector.len())
        || vector.iter().any(|n| !n.is_finite() || n.abs() > 1e6)
        || vector.iter().map(|&n| f64::from(n).powi(2)).sum::<f64>() < 1e-24
    {
        return None;
    }
    Some(format!(
        "[{}]",
        vector
            .iter()
            .map(ToString::to_string)
            .collect::<Vec<_>>()
            .join(",")
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semantic_vectors_fail_closed() {
        assert!(semantic_vector_text(&[1.0; 16]).is_some());
        assert!(semantic_vector_text(&[0.0; 16]).is_none());
        assert!(semantic_vector_text(&[f32::NAN; 16]).is_none());
        assert!(semantic_vector_text(&[1.0; 3]).is_none());
    }

    fn empty(count: i64) -> ScopedHit {
        ScopedHit {
            effective_count: count,
            resolved_policy_id: (count == 1).then(|| Uuid::from_u128(2)),
            resolved_version: (count == 1).then_some(1),
            chunk_id: None,
            policy_id: None,
            clause_id: None,
            excerpt: None,
            source_digest: None,
            source_page: None,
            distance: None,
        }
    }

    #[test]
    fn ambiguous_policy_is_not_hidden_by_empty_or_limited_hits() {
        assert!(matches!(decode_hits(vec![empty(2)]), Err(Error::Conflict)));
        assert!(matches!(decode_hits(vec![]), Err(Error::Conflict)));
        assert!(decode_hits(vec![empty(0)]).unwrap().hits.is_empty());
        assert!(decode_hits(vec![empty(1)]).unwrap().hits.is_empty());
    }

    #[test]
    fn partial_database_row_fails_closed() {
        let mut row = empty(1);
        row.chunk_id = Some(Uuid::from_u128(1));
        assert!(matches!(decode_hits(vec![row]), Err(Error::Conflict)));
    }
}
