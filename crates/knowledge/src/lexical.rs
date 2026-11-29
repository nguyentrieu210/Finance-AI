//! Scoped source-clause search without an embedding or generative provider.
use chrono::NaiveDate;
use finance_core::prototype::{Error, recheck_authenticated, scoped_transaction};
use finance_identity::AuthenticatedCommand;
use finance_permissions::{GrantError, Role, require_role};
use finance_shared::{
    contracts::Principal,
    ids::{CompanyScope, ResourceScope},
    upload_contract::Sha256Digest,
};
use serde::Serialize;
use sqlx::PgPool;
use uuid::Uuid;

#[derive(Debug, Serialize)]
pub struct ClauseHit {
    pub clause_id: Uuid,
    pub clause_key: String,
    pub excerpt: String,
    pub source_digest: String,
    pub source_page: i32,
    pub match_kind: &'static str,
    pub distance: Option<f64>,
}

#[derive(Serialize)]
pub struct LexicalResult {
    pub policy_id: Option<Uuid>,
    pub policy_version: Option<i64>,
    pub hits: Vec<ClauseHit>,
}

#[derive(sqlx::FromRow)]
struct Row {
    effective_count: i64,
    policy_id: Option<Uuid>,
    policy_version: Option<i64>,
    clause_id: Option<Uuid>,
    clause_key: Option<String>,
    excerpt: Option<String>,
    source_digest: Option<String>,
    source_page: Option<i32>,
    exact_match: Option<bool>,
    text_match: Option<bool>,
    distance: Option<f64>,
}

pub async fn search(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
    kind: &str,
    day: NaiveDate,
    query: &str,
    limit: i64,
) -> Result<LexicalResult, Error> {
    if !matches!(kind, "PAYMENT" | "ADVANCE" | "SETTLEMENT")
        || query.trim().is_empty()
        || query.len() > 256
        || query.contains('\0')
        || !(1..=20).contains(&limit)
    {
        return Err(Error::InvalidInput);
    }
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
    let rows = sqlx::query_as::<_, Row>(
        "WITH effective AS MATERIALIZED (
            SELECT id,aggregate_version FROM finance.policy_version
            WHERE tenant_id=$1 AND company_id=$2 AND dossier_kind=$3
              AND state='PUBLISHED' AND effective_from<=$4::text::date
              AND effective_until>$4::text::date
         ), resolved AS (
            SELECT count(*) AS effective_count,(array_agg(id))[1] AS policy_id,
                   (array_agg(aggregate_version))[1] AS policy_version FROM effective
         )
         SELECT r.*,h.* FROM resolved r LEFT JOIN LATERAL (
           SELECT ranked.* FROM (
             SELECT cl.id AS clause_id,cl.clause_key,cl.excerpt,
                    encode(cl.source_digest,'hex') AS source_digest,cl.source_page,
                    position(lower($5) in lower(cl.excerpt))>0 AS exact_match,
                    to_tsvector('pg_catalog.simple'::regconfig,cl.excerpt)
                       @@ plainto_tsquery('pg_catalog.simple'::regconfig,$5) AS text_match,
                    (SELECT min(x.lexical_vector_v1 OPERATOR(finance.<=>) finance.lexical_vector_v1($5))
                     FROM finance.policy_lexical_chunk x WHERE
                     (x.tenant_id,x.company_id,x.policy_id,x.clause_id)=(cl.tenant_id,cl.company_id,cl.policy_id,cl.id)) AS distance
             FROM finance.policy_clause cl WHERE r.effective_count=1
               AND cl.tenant_id=$1 AND cl.company_id=$2 AND cl.policy_id=r.policy_id
           ) ranked
           WHERE ranked.exact_match OR ranked.text_match OR ranked.distance<=0.35
           ORDER BY ranked.exact_match DESC,ranked.text_match DESC,ranked.distance ASC NULLS LAST,ranked.clause_key,ranked.clause_id
           LIMIT $6
         ) h ON true
         ORDER BY h.exact_match DESC NULLS LAST,h.text_match DESC NULLS LAST,h.distance ASC NULLS LAST,h.clause_key,h.clause_id",
    )
    .bind(t)
    .bind(c)
    .bind(kind)
    .bind(day.to_string())
    .bind(query.trim())
    .bind(limit)
    .fetch_all(&mut *tx)
    .await?;
    let first = rows.first().ok_or(Error::Conflict)?;
    let policy_id = first.policy_id;
    let policy_version = first.policy_version;
    if !(0..=1).contains(&first.effective_count)
        || (first.effective_count == 1
            && (policy_id.is_none_or(|id| id.is_nil()) || policy_version.is_none_or(|v| v < 1)))
        || (first.effective_count == 0 && (policy_id.is_some() || policy_version.is_some()))
    {
        return Err(Error::Conflict);
    }
    let mut hits = Vec::new();
    for row in rows {
        if row.policy_id != policy_id
            || row.policy_version != policy_version
            || !(0..=1).contains(&row.effective_count)
        {
            return Err(Error::Conflict);
        }
        if let Some(clause_id) = row.clause_id {
            let digest = row.source_digest.ok_or(Error::Conflict)?;
            let page = row.source_page.ok_or(Error::Conflict)?;
            if clause_id.is_nil() || page < 1 || Sha256Digest::parse(&digest).is_err() {
                return Err(Error::Conflict);
            }
            if policy_id.is_none()
                || row
                    .distance
                    .is_some_and(|v| !v.is_finite() || !(0.0..=2.000001).contains(&v))
            {
                return Err(Error::Conflict);
            }
            let match_kind = classify_match(
                row.exact_match.ok_or(Error::Conflict)?,
                row.text_match.ok_or(Error::Conflict)?,
                row.distance,
            )
            .ok_or(Error::Conflict)?;
            hits.push(ClauseHit {
                clause_id,
                clause_key: row.clause_key.ok_or(Error::Conflict)?,
                excerpt: row.excerpt.ok_or(Error::Conflict)?,
                source_digest: digest,
                source_page: page,
                match_kind,
                distance: row.distance,
            });
        }
    }
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(LexicalResult {
        policy_id,
        policy_version,
        hits,
    })
}

fn classify_match(exact: bool, lexical: bool, distance: Option<f64>) -> Option<&'static str> {
    if exact {
        Some("EXACT")
    } else if lexical {
        Some("FULL_TEXT")
    } else if distance.is_some_and(|d| d.is_finite() && (0.0..=0.35).contains(&d)) {
        Some("LOCAL_VECTOR")
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::classify_match;

    #[test]
    fn lexical_and_vector_matches_are_distinguished() {
        assert_eq!(classify_match(true, true, Some(0.9)), Some("EXACT"));
        assert_eq!(classify_match(false, true, None), Some("FULL_TEXT"));
        assert_eq!(
            classify_match(false, false, Some(0.35)),
            Some("LOCAL_VECTOR")
        );
        assert_eq!(classify_match(false, false, Some(0.36)), None);
        assert_eq!(classify_match(false, false, Some(f64::NAN)), None);
    }
}
