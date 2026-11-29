//! Public read port for analytics; keeps E24 from querying workflow tables directly.
use finance_core::prototype::{Error, recheck_authenticated, scoped_transaction};
use finance_identity::AuthenticatedCommand;
use finance_permissions::{GrantError, Role, require_role};
use finance_shared::{
    contracts::Principal,
    ids::{CompanyScope, ResourceScope},
};
use sqlx::PgPool;
use uuid::Uuid;

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, sqlx::FromRow)]
pub struct StateCounts {
    pub total: i64,
    pub draft: i64,
    pub processing: i64,
    pub needs_input: i64,
    pub reviewable: i64,
    pub ready: i64,
    pub exported: i64,
    pub handed_off: i64,
    pub accounting_review: i64,
    pub accepted: i64,
    pub returned: i64,
    pub cancelled: i64,
}

pub async fn state_counts(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
) -> Result<StateCounts, Error> {
    let ResourceScope::Company(CompanyScope { tenant, company }) = proof.context().scope else {
        return Err(Error::Forbidden);
    };
    let Principal::User(actor) = proof.context().actor else {
        return Err(Error::Forbidden);
    };
    let (t, c, a): (Uuid, Uuid, Uuid) = (tenant.into(), company.into(), actor.into());
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::Requester)
        .await
        .map_err(|e| match e {
            GrantError::Forbidden => Error::Forbidden,
            GrantError::Database(e) => Error::Database(e),
        })?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let counts = sqlx::query_as::<_, StateCounts>(
        "SELECT count(*)::bigint AS total,count(*) FILTER (WHERE status='DRAFT')::bigint AS draft,count(*) FILTER (WHERE status='PROCESSING')::bigint AS processing,count(*) FILTER (WHERE status='NEEDS_INPUT')::bigint AS needs_input,count(*) FILTER (WHERE status='REVIEWABLE')::bigint AS reviewable,count(*) FILTER (WHERE status='READY')::bigint AS ready,count(*) FILTER (WHERE status='EXPORTED')::bigint AS exported,count(*) FILTER (WHERE status='HANDED_OFF')::bigint AS handed_off,count(*) FILTER (WHERE status='ACCOUNTING_REVIEW')::bigint AS accounting_review,count(*) FILTER (WHERE status='ACCEPTED')::bigint AS accepted,count(*) FILTER (WHERE status='RETURNED')::bigint AS returned,count(*) FILTER (WHERE status='CANCELLED')::bigint AS cancelled FROM finance.dossier WHERE tenant_id=$1 AND company_id=$2 AND owner_id=$3",
    )
    .bind(t)
    .bind(c)
    .bind(a)
    .fetch_one(&mut *tx)
    .await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(counts)
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, sqlx::FromRow)]
pub struct ReviewHistoryCounts {
    pub accepted: i64,
    pub first_pass: i64,
    pub returned_cases: i64,
    pub unknown_accepted: i64,
}

/// Read an immutable review-history projection. Cases without a matched
/// decision are explicitly excluded from first-pass KPI, not treated as zero.
pub async fn review_history_counts(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
) -> Result<ReviewHistoryCounts, Error> {
    let ResourceScope::Company(CompanyScope { tenant, company }) = proof.context().scope else {
        return Err(Error::Forbidden);
    };
    let Principal::User(actor) = proof.context().actor else {
        return Err(Error::Forbidden);
    };
    let (t, c, a): (Uuid, Uuid, Uuid) = (tenant.into(), company.into(), actor.into());
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::Requester)
        .await
        .map_err(|e| match e {
            GrantError::Forbidden => Error::Forbidden,
            GrantError::Database(e) => Error::Database(e),
        })?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let counts = sqlx::query_as::<_, ReviewHistoryCounts>(
        "SELECT * FROM finance.runtime_review_history_counts($1,$2,$3)",
    )
    .bind(t)
    .bind(c)
    .bind(a)
    .fetch_one(&mut *tx)
    .await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(counts)
}

#[derive(sqlx::FromRow)]
struct DashboardCounts {
    #[sqlx(flatten)]
    state: StateCounts,
    review_accepted: i64,
    first_pass: i64,
    returned_cases: i64,
    unknown_accepted: i64,
}

pub async fn dashboard_counts(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
) -> Result<(StateCounts, ReviewHistoryCounts), Error> {
    let ResourceScope::Company(CompanyScope { tenant, company }) = proof.context().scope else {
        return Err(Error::Forbidden);
    };
    let Principal::User(actor) = proof.context().actor else {
        return Err(Error::Forbidden);
    };
    let (t, c, a): (Uuid, Uuid, Uuid) = (tenant.into(), company.into(), actor.into());
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::Requester)
        .await
        .map_err(|e| match e {
            GrantError::Forbidden => Error::Forbidden,
            GrantError::Database(e) => Error::Database(e),
        })?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    // Both projections share one PostgreSQL statement snapshot.
    let counts = sqlx::query_as::<_, DashboardCounts>(
        "SELECT state.*,review.accepted AS review_accepted,review.first_pass,review.returned_cases,review.unknown_accepted FROM (SELECT count(*)::bigint AS total,count(*) FILTER (WHERE status='DRAFT')::bigint AS draft,count(*) FILTER (WHERE status='PROCESSING')::bigint AS processing,count(*) FILTER (WHERE status='NEEDS_INPUT')::bigint AS needs_input,count(*) FILTER (WHERE status='REVIEWABLE')::bigint AS reviewable,count(*) FILTER (WHERE status='READY')::bigint AS ready,count(*) FILTER (WHERE status='EXPORTED')::bigint AS exported,count(*) FILTER (WHERE status='HANDED_OFF')::bigint AS handed_off,count(*) FILTER (WHERE status='ACCOUNTING_REVIEW')::bigint AS accounting_review,count(*) FILTER (WHERE status='ACCEPTED')::bigint AS accepted,count(*) FILTER (WHERE status='RETURNED')::bigint AS returned,count(*) FILTER (WHERE status='CANCELLED')::bigint AS cancelled FROM finance.dossier WHERE tenant_id=$1 AND company_id=$2 AND owner_id=$3) state CROSS JOIN finance.runtime_review_history_counts($1,$2,$3) review",
    )
    .bind(t)
    .bind(c)
    .bind(a)
    .fetch_one(&mut *tx)
    .await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok((
        counts.state,
        ReviewHistoryCounts {
            accepted: counts.review_accepted,
            first_pass: counts.first_pass,
            returned_cases: counts.returned_cases,
            unknown_accepted: counts.unknown_accepted,
        },
    ))
}

#[derive(Clone, Debug, Eq, PartialEq, sqlx::FromRow)]
pub struct OperationalCounts {
    pub as_of: String,
    pub pending_cases: i64,
    pub oldest_pending_update_seconds: Option<i64>,
    pub current_check_cases: i64,
    pub missing_current_check_cases: i64,
    pub applicable_rules: i64,
    pub evidenced_decisive_rules: i64,
    pub unknown_or_error_rules: i64,
    pub not_applicable_rules: i64,
}

/// Owner-scoped operational read. Age is time since the last dossier
/// update, not active handling time. Missing current checks are explicit.
pub async fn operational_counts(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
) -> Result<OperationalCounts, Error> {
    let ResourceScope::Company(CompanyScope { tenant, company }) = proof.context().scope else {
        return Err(Error::Forbidden);
    };
    let Principal::User(actor) = proof.context().actor else {
        return Err(Error::Forbidden);
    };
    let (t, c, a): (Uuid, Uuid, Uuid) = (tenant.into(), company.into(), actor.into());
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::Requester)
        .await
        .map_err(|e| match e {
            GrantError::Forbidden => Error::Forbidden,
            GrantError::Database(e) => Error::Database(e),
        })?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let counts = sqlx::query_as::<_, OperationalCounts>(
        "WITH owned AS (
          SELECT d.id,d.status,d.updated_at,d.version,dr.id AS revision_id
          FROM finance.dossier d JOIN finance.dossier_revision dr
            ON (dr.tenant_id,dr.company_id,dr.dossier_id,dr.number)=(d.tenant_id,d.company_id,d.id,d.revision)
          WHERE (d.tenant_id,d.company_id,d.owner_id)=($1,$2,$3)
          AND d.status IN ('DRAFT','PROCESSING','NEEDS_INPUT','REVIEWABLE')
        ), latest AS (
          SELECT o.*,run.id AS run_id FROM owned o LEFT JOIN LATERAL (
           SELECT cr.id FROM finance.check_run cr
           WHERE (cr.tenant_id,cr.company_id,cr.dossier_id,cr.revision_id,cr.dossier_version,cr.actor_id)=($1,$2,o.id,o.revision_id,o.version,$3)
           ORDER BY cr.created_at DESC,cr.id DESC LIMIT 1
          ) run ON true
        ), queue AS (
          SELECT count(*) AS pending_cases,
            max(greatest(0,extract(epoch FROM statement_timestamp()-updated_at)::bigint)) AS oldest_pending_update_seconds,
            count(run_id) AS current_check_cases,count(*) FILTER (WHERE run_id IS NULL) AS missing_current_check_cases
          FROM latest
        ), rules AS (
          SELECT count(*) FILTER (WHERE x.outcome<>'NOT_APPLICABLE') AS applicable_rules,
            count(*) FILTER (WHERE x.outcome IN ('PASS','FAIL') AND cardinality(x.evidence_ids)>0) AS evidenced_decisive_rules,
            count(*) FILTER (WHERE x.outcome IN ('UNKNOWN','ERROR') OR (x.outcome IN ('PASS','FAIL') AND cardinality(x.evidence_ids)=0)) AS unknown_or_error_rules,
            count(*) FILTER (WHERE x.outcome='NOT_APPLICABLE') AS not_applicable_rules
          FROM latest l JOIN finance.check_result x
           ON (x.tenant_id,x.company_id,x.run_id)=($1,$2,l.run_id)
          WHERE x.rule_key LIKE 'dsl.%'
        ) SELECT to_char(statement_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS as_of,
          queue.*,rules.* FROM queue CROSS JOIN rules",
    ).bind(t).bind(c).bind(a).fetch_one(&mut *tx).await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(counts)
}

#[derive(Clone, Debug, Eq, PartialEq, serde::Serialize, sqlx::FromRow)]
pub struct ReviewPeriod {
    pub accepted_cases: i64,
    pub returned_cases: i64,
    pub accepted_without_recorded_return: i64,
    pub accepted_after_recorded_return: i64,
}

/// Report recorded decisions in [start,end). Does not infer complete
/// historical first-pass KPI or actual working time.
pub async fn company_review_period(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
    start: chrono::DateTime<chrono::Utc>,
    end: chrono::DateTime<chrono::Utc>,
) -> Result<ReviewPeriod, Error> {
    if start >= end || end - start > chrono::Duration::days(366) {
        return Err(Error::InvalidInput);
    }
    let ctx = proof.context();
    let ResourceScope::Company(scope) = ctx.scope else {
        return Err(Error::Forbidden);
    };
    let Principal::User(actor) = ctx.actor else {
        return Err(Error::Forbidden);
    };
    let (t, c, a): (Uuid, Uuid, Uuid) = (scope.tenant.into(), scope.company.into(), actor.into());
    let mut tx = scoped_transaction(pool, ctx).await?;
    require_role(&mut tx, ctx, Role::Auditor)
        .await
        .map_err(|e| match e {
            GrantError::Forbidden => Error::Forbidden,
            GrantError::Database(e) => Error::Database(e),
        })?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let report=sqlx::query_as::<_,ReviewPeriod>("SELECT * FROM finance.runtime_company_review_period($1,$2,$3,$4::text::timestamptz,$5::text::timestamptz)")
        .bind(t).bind(c).bind(a).bind(start.to_rfc3339()).bind(end.to_rfc3339()).fetch_one(&mut *tx).await
        .map_err(|e|match e.as_database_error().and_then(|db|db.code()).as_deref(){Some("42501")=>Error::Forbidden,Some("22023")=>Error::InvalidInput,_=>Error::Database(e)})?;
    let cmd: Uuid = ctx.command.into();
    let corr: Uuid = ctx.correlation.into();
    sqlx::query("INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action) VALUES($1,$2,$3,$4,$3,$5,$2,'AUDIT_READ')")
        .bind(t).bind(c).bind(cmd).bind(a).bind(corr).execute(&mut *tx).await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(report)
}

pub async fn company_operations(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
) -> Result<serde_json::Value, Error> {
    let ctx = proof.context();
    let ResourceScope::Company(scope) = ctx.scope else {
        return Err(Error::Forbidden);
    };
    let Principal::User(actor) = ctx.actor else {
        return Err(Error::Forbidden);
    };
    let (t, c, a): (Uuid, Uuid, Uuid) = (scope.tenant.into(), scope.company.into(), actor.into());
    let mut tx = scoped_transaction(pool, ctx).await?;
    require_role(&mut tx, ctx, Role::Auditor)
        .await
        .map_err(|e| match e {
            GrantError::Forbidden => Error::Forbidden,
            GrantError::Database(e) => Error::Database(e),
        })?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let report: serde_json::Value =
        sqlx::query_scalar("SELECT finance.runtime_company_operations($1,$2,$3)")
            .bind(t)
            .bind(c)
            .bind(a)
            .fetch_one(&mut *tx)
            .await?;
    let cmd: Uuid = ctx.command.into();
    let corr: Uuid = ctx.correlation.into();
    sqlx::query("INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action) VALUES($1,$2,$3,$4,$3,$5,$2,'AUDIT_READ')")
        .bind(t).bind(c).bind(cmd).bind(a).bind(corr).execute(&mut *tx).await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(report)
}

pub struct PeriodExport {
    pub receipt: Uuid,
    pub sha256: String,
    pub csv: String,
}
fn period_csv(
    start: chrono::DateTime<chrono::Utc>,
    end: chrono::DateTime<chrono::Utc>,
    report: &ReviewPeriod,
) -> Result<String, Error> {
    let rows = [
        ("accepted_cases", report.accepted_cases),
        ("returned_cases", report.returned_cases),
        (
            "accepted_without_recorded_return",
            report.accepted_without_recorded_return,
        ),
        (
            "accepted_after_recorded_return",
            report.accepted_after_recorded_return,
        ),
    ];
    if rows.iter().any(|(_, n)| *n < 0)
        || report
            .accepted_without_recorded_return
            .checked_add(report.accepted_after_recorded_return)
            != Some(report.accepted_cases)
    {
        return Err(Error::Conflict);
    }
    // Only constant ASCII metric names, canonical UTC timestamps and nonnegative
    // integers. No user-provided strings or raw PII enter the CSV.
    let mut csv = String::from("definition,start_utc,end_exclusive_utc,metric,count\r\n");
    for (name, value) in rows {
        use std::fmt::Write;
        write!(
            csv,
            "recorded_review_decisions_v1,{},{},{},{}\r\n",
            start.to_rfc3339(),
            end.to_rfc3339(),
            name,
            value
        )
        .map_err(|_| Error::Conflict)?;
    }
    Ok(csv)
}
pub async fn export_company_review_period(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
    start: chrono::DateTime<chrono::Utc>,
    end: chrono::DateTime<chrono::Utc>,
) -> Result<PeriodExport, Error> {
    use sha2::{Digest, Sha256};
    if start >= end || end - start > chrono::Duration::days(366) {
        return Err(Error::InvalidInput);
    }
    let ctx = proof.context();
    let ResourceScope::Company(scope) = ctx.scope else {
        return Err(Error::Forbidden);
    };
    let Principal::User(actor) = ctx.actor else {
        return Err(Error::Forbidden);
    };
    let (t, c, a): (Uuid, Uuid, Uuid) = (scope.tenant.into(), scope.company.into(), actor.into());
    let mut tx = scoped_transaction(pool, ctx).await?;
    require_role(&mut tx, ctx, Role::Auditor)
        .await
        .map_err(|e| match e {
            GrantError::Forbidden => Error::Forbidden,
            GrantError::Database(e) => Error::Database(e),
        })?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let report=sqlx::query_as::<_,ReviewPeriod>("SELECT * FROM finance.runtime_company_review_period($1,$2,$3,$4::text::timestamptz,$5::text::timestamptz)")
        .bind(t).bind(c).bind(a).bind(start.to_rfc3339()).bind(end.to_rfc3339()).fetch_one(&mut *tx).await?;
    let csv = period_csv(start, end, &report)?;
    let digest = Sha256::digest(csv.as_bytes());
    let cmd: Uuid = ctx.command.into();
    let corr: Uuid = ctx.correlation.into();
    sqlx::query("INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action) VALUES($1,$2,$3,$4,$3,$5,$2,'KPI_EXPORTED')")
        .bind(t).bind(c).bind(cmd).bind(a).bind(corr).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO finance.kpi_export_receipt(tenant_id,company_id,id,actor_id,start_at,end_exclusive,definition,counts,content_digest) VALUES($1,$2,$3,$4,$5::text::timestamptz,$6::text::timestamptz,'recorded_review_decisions_v1',$7,$8)")
        .bind(t).bind(c).bind(cmd).bind(a).bind(start.to_rfc3339()).bind(end.to_rfc3339())
        .bind(serde_json::to_value(report).map_err(|_|Error::Conflict)?).bind(digest.as_slice()).execute(&mut *tx).await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(PeriodExport {
        receipt: cmd,
        sha256: format!("{digest:x}"),
        csv,
    })
}
#[cfg(test)]
mod period_export_tests {
    use super::*;
    #[test]
    fn stable_numeric_csv_and_invalid_counts() {
        let start = chrono::DateTime::<chrono::Utc>::from_timestamp(1000, 0).unwrap();
        let end = chrono::DateTime::<chrono::Utc>::from_timestamp(2000, 0).unwrap();
        let mut counts = ReviewPeriod {
            accepted_cases: 3,
            returned_cases: 2,
            accepted_without_recorded_return: 1,
            accepted_after_recorded_return: 2,
        };
        let csv = period_csv(start, end, &counts).unwrap();
        assert_eq!(csv.lines().count(), 5);
        assert!(csv.contains(",accepted_cases,3\r\n"));
        assert!(!csv.contains('='));
        counts.accepted_after_recorded_return = 3;
        assert!(period_csv(start, end, &counts).is_err());
    }
}

#[derive(Clone, Debug, Eq, PartialEq, serde::Serialize, sqlx::FromRow)]
pub struct AttributionRow {
    pub group_key: String,
    pub department_code: Option<String>,
    pub review_episodes: i64,
    pub distinct_cases: i64,
    pub accepted_episodes: i64,
    pub returned_episodes: i64,
    pub elapsed_review_seconds: i64,
    pub measured_episodes: i64,
}
pub async fn review_attribution_period(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
    start: chrono::DateTime<chrono::Utc>,
    end: chrono::DateTime<chrono::Utc>,
    dimension: &str,
    after: Option<&str>,
    limit: i32,
) -> Result<Vec<AttributionRow>, Error> {
    if start >= end
        || end - start > chrono::Duration::days(366)
        || !matches!(dimension, "reviewer" | "department")
        || !(1..=100).contains(&limit)
        || after.is_some_and(|v| v.len() > 64)
    {
        return Err(Error::InvalidInput);
    }
    let ctx = proof.context();
    let ResourceScope::Company(scope) = ctx.scope else {
        return Err(Error::Forbidden);
    };
    let Principal::User(actor) = ctx.actor else {
        return Err(Error::Forbidden);
    };
    let (t, c, a): (Uuid, Uuid, Uuid) = (scope.tenant.into(), scope.company.into(), actor.into());
    let mut tx = scoped_transaction(pool, ctx).await?;
    require_role(&mut tx, ctx, Role::Auditor)
        .await
        .map_err(|e| match e {
            GrantError::Forbidden => Error::Forbidden,
            GrantError::Database(e) => Error::Database(e),
        })?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let rows=sqlx::query_as::<_,AttributionRow>("SELECT * FROM finance.runtime_review_attribution_period($1,$2,$3,$4::text::timestamptz,$5::text::timestamptz,$6,$7,$8)")
        .bind(t).bind(c).bind(a).bind(start.to_rfc3339()).bind(end.to_rfc3339()).bind(dimension).bind(after).bind(limit)
        .fetch_all(&mut *tx).await.map_err(|e|match e.as_database_error().and_then(|db|db.code()).as_deref(){Some("42501")=>Error::Forbidden,Some("22023")=>Error::InvalidInput,_=>Error::Database(e)})?;
    let cmd: Uuid = ctx.command.into();
    let corr: Uuid = ctx.correlation.into();
    sqlx::query("INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action) VALUES($1,$2,$3,$4,$3,$5,$2,'AUDIT_READ')")
        .bind(t).bind(c).bind(cmd).bind(a).bind(corr).execute(&mut *tx).await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(rows)
}

pub async fn processing_period(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
    start: chrono::DateTime<chrono::Utc>,
    end: chrono::DateTime<chrono::Utc>,
) -> Result<serde_json::Value, Error> {
    if start >= end || end - start > chrono::Duration::days(366) {
        return Err(Error::InvalidInput);
    }
    let ctx = proof.context();
    let ResourceScope::Company(scope) = ctx.scope else {
        return Err(Error::Forbidden);
    };
    let Principal::User(actor) = ctx.actor else {
        return Err(Error::Forbidden);
    };
    let (t, c, a): (Uuid, Uuid, Uuid) = (scope.tenant.into(), scope.company.into(), actor.into());
    let mut tx = scoped_transaction(pool, ctx).await?;
    require_role(&mut tx, ctx, Role::Auditor)
        .await
        .map_err(|e| match e {
            GrantError::Forbidden => Error::Forbidden,
            GrantError::Database(e) => Error::Database(e),
        })?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let report:serde_json::Value=sqlx::query_scalar("SELECT finance.runtime_processing_period($1,$2,$3,$4::text::timestamptz,$5::text::timestamptz)")
        .bind(t).bind(c).bind(a).bind(start.to_rfc3339()).bind(end.to_rfc3339()).fetch_one(&mut *tx).await.map_err(|e|match e.as_database_error().and_then(|db|db.code()).as_deref(){Some("42501")=>Error::Forbidden,Some("22023")=>Error::InvalidInput,_=>Error::Database(e)})?;
    let cmd: Uuid = ctx.command.into();
    let corr: Uuid = ctx.correlation.into();
    sqlx::query("INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action) VALUES($1,$2,$3,$4,$3,$5,$2,'AUDIT_READ')")
        .bind(t).bind(c).bind(cmd).bind(a).bind(corr).execute(&mut *tx).await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(report)
}

#[derive(serde::Serialize, sqlx::FromRow)]
pub struct ReturnCategory {
    pub category: String,
    pub episodes: i64,
    pub distinct_cases: i64,
}
pub async fn return_categories(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
    start: chrono::DateTime<chrono::Utc>,
    end: chrono::DateTime<chrono::Utc>,
) -> Result<Vec<ReturnCategory>, Error> {
    if start >= end || end - start > chrono::Duration::days(366) {
        return Err(Error::InvalidInput);
    }
    let ctx = proof.context();
    let ResourceScope::Company(scope) = ctx.scope else {
        return Err(Error::Forbidden);
    };
    let Principal::User(actor) = ctx.actor else {
        return Err(Error::Forbidden);
    };
    let (t, c, a): (Uuid, Uuid, Uuid) = (scope.tenant.into(), scope.company.into(), actor.into());
    let mut tx = scoped_transaction(pool, ctx).await?;
    require_role(&mut tx, ctx, Role::Auditor)
        .await
        .map_err(|e| match e {
            GrantError::Forbidden => Error::Forbidden,
            GrantError::Database(e) => Error::Database(e),
        })?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let report=sqlx::query_as::<_,ReturnCategory>("SELECT * FROM finance.runtime_return_categories($1,$2,$3,$4::text::timestamptz,$5::text::timestamptz)")
        .bind(t).bind(c).bind(a).bind(start.to_rfc3339()).bind(end.to_rfc3339()).fetch_all(&mut *tx).await.map_err(|e|match e.as_database_error().and_then(|db|db.code()).as_deref(){Some("42501")=>Error::Forbidden,Some("22023")=>Error::InvalidInput,_=>Error::Database(e)})?;
    let cmd: Uuid = ctx.command.into();
    let corr: Uuid = ctx.correlation.into();
    sqlx::query("INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action) VALUES($1,$2,$3,$4,$3,$5,$2,'AUDIT_READ')")
        .bind(t).bind(c).bind(cmd).bind(a).bind(corr).execute(&mut *tx).await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(report)
}

pub async fn classify_return(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
    review: Uuid,
    category: &str,
) -> Result<Uuid, Error> {
    if review.is_nil()
        || !matches!(
            category,
            "MISSING_DOCUMENT"
                | "DATA_MISMATCH"
                | "POLICY_REQUIREMENT"
                | "FINANCIAL_CONTROL"
                | "EXTERNAL_RECONCILIATION"
                | "OTHER"
        )
    {
        return Err(Error::InvalidInput);
    }
    let ctx = proof.context();
    let ResourceScope::Company(scope) = ctx.scope else {
        return Err(Error::Forbidden);
    };
    let Principal::User(actor) = ctx.actor else {
        return Err(Error::Forbidden);
    };
    let (t, c, a): (Uuid, Uuid, Uuid) = (scope.tenant.into(), scope.company.into(), actor.into());
    let mut tx = scoped_transaction(pool, ctx).await?;
    require_role(&mut tx, ctx, Role::Accountant)
        .await
        .map_err(|e| match e {
            GrantError::Forbidden => Error::Forbidden,
            GrantError::Database(e) => Error::Database(e),
        })?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let cmd: Uuid = ctx.command.into();
    let corr: Uuid = ctx.correlation.into();
    let receipt: Uuid =
        sqlx::query_scalar("SELECT finance.runtime_classify_review_return($1,$2,$3,$4,$5,$6,$7)")
            .bind(t)
            .bind(c)
            .bind(a)
            .bind(review)
            .bind(category)
            .bind(cmd)
            .bind(corr)
            .fetch_one(&mut *tx)
            .await
            .map_err(
                |e| match e.as_database_error().and_then(|db| db.code()).as_deref() {
                    Some("42501") => Error::Forbidden,
                    Some("22023") => Error::InvalidInput,
                    Some("23514") => Error::Conflict,
                    _ => Error::Database(e),
                },
            )?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(receipt)
}

pub async fn review_work(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
    review: Uuid,
    session: Uuid,
    operation: &str,
) -> Result<serde_json::Value, Error> {
    if review.is_nil() || session.is_nil() || !matches!(operation, "START" | "STOP") {
        return Err(Error::InvalidInput);
    }
    let ctx = proof.context();
    let ResourceScope::Company(scope) = ctx.scope else {
        return Err(Error::Forbidden);
    };
    let Principal::User(actor) = ctx.actor else {
        return Err(Error::Forbidden);
    };
    let (t, c, a): (Uuid, Uuid, Uuid) = (scope.tenant.into(), scope.company.into(), actor.into());
    let mut tx = scoped_transaction(pool, ctx).await?;
    require_role(&mut tx, ctx, Role::Accountant)
        .await
        .map_err(|e| match e {
            GrantError::Forbidden => Error::Forbidden,
            GrantError::Database(e) => Error::Database(e),
        })?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let cmd: Uuid = ctx.command.into();
    let corr: Uuid = ctx.correlation.into();
    let receipt: serde_json::Value =
        sqlx::query_scalar("SELECT finance.runtime_review_work($1,$2,$3,$4,$5,$6,$7,$8)")
            .bind(t)
            .bind(c)
            .bind(a)
            .bind(review)
            .bind(session)
            .bind(operation)
            .bind(cmd)
            .bind(corr)
            .fetch_one(&mut *tx)
            .await
            .map_err(
                |e| match e.as_database_error().and_then(|db| db.code()).as_deref() {
                    Some("42501") => Error::Forbidden,
                    Some("23514" | "23505") => Error::Conflict,
                    _ => Error::Database(e),
                },
            )?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(receipt)
}

pub async fn control_period(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
    start: chrono::DateTime<chrono::Utc>,
    end: chrono::DateTime<chrono::Utc>,
) -> Result<serde_json::Value, Error> {
    if start >= end || end - start > chrono::Duration::days(366) {
        return Err(Error::InvalidInput);
    }
    let ctx = proof.context();
    let ResourceScope::Company(scope) = ctx.scope else {
        return Err(Error::Forbidden);
    };
    let Principal::User(actor) = ctx.actor else {
        return Err(Error::Forbidden);
    };
    let (t, c, a): (Uuid, Uuid, Uuid) = (scope.tenant.into(), scope.company.into(), actor.into());
    let mut tx = scoped_transaction(pool, ctx).await?;
    require_role(&mut tx, ctx, Role::Auditor)
        .await
        .map_err(|e| match e {
            GrantError::Forbidden => Error::Forbidden,
            GrantError::Database(e) => Error::Database(e),
        })?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let report:serde_json::Value=sqlx::query_scalar("SELECT finance.runtime_control_period($1,$2,$3,$4::text::timestamptz,$5::text::timestamptz)")
        .bind(t).bind(c).bind(a).bind(start.to_rfc3339()).bind(end.to_rfc3339()).fetch_one(&mut *tx).await.map_err(|e|match e.as_database_error().and_then(|db|db.code()).as_deref(){Some("42501")=>Error::Forbidden,Some("22023")=>Error::InvalidInput,_=>Error::Database(e)})?;
    let cmd: Uuid = ctx.command.into();
    let corr: Uuid = ctx.correlation.into();
    sqlx::query("INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action) VALUES($1,$2,$3,$4,$3,$5,$2,'AUDIT_READ')")
        .bind(t).bind(c).bind(cmd).bind(a).bind(corr).execute(&mut *tx).await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(report)
}
