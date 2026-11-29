//! Fenced policy publication and change-event processor.
use super::{Lease, RunFailure, preflight_error};
use sqlx::PgPool;
use uuid::Uuid;

pub(super) const EVENTS: [&str; 3] = ["POLICY_PUBLISHED", "POLICY_RETIRED", "POLICY_REVOKED"];

pub(super) async fn process(pool: &PgPool, lease: Lease) -> Result<(), RunFailure> {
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
    sqlx::query("SELECT finance.complete_policy_event($1,$2,$3,$4,$5)")
        .bind(t)
        .bind(c)
        .bind(lease.job_id)
        .bind(lease.fence)
        .bind(lease.worker_id())
        .execute(&mut *tx)
        .await
        .map_err(preflight_error)?;
    tx.commit().await.map_err(preflight_error)?;
    Ok(())
}

pub(super) async fn assess_pending(
    pool: &PgPool,
    scope: finance_shared::ids::CompanyScope,
) -> Result<bool, RunFailure> {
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
    let count: i32 = sqlx::query_scalar("SELECT finance.assess_pending_policy_rechecks($1,$2,20)")
        .bind(t)
        .bind(c)
        .fetch_one(&mut *tx)
        .await
        .map_err(preflight_error)?;
    let indexed: i32 =
        sqlx::query_scalar("SELECT finance.backfill_policy_lexical_chunks($1,$2,20)")
            .bind(t)
            .bind(c)
            .fetch_one(&mut *tx)
            .await
            .map_err(preflight_error)?;
    tx.commit().await.map_err(preflight_error)?;
    Ok(count > 0 || indexed > 0)
}

pub(super) async fn preview_pending(
    pool: &PgPool,
    scope: finance_shared::ids::CompanyScope,
) -> Result<bool, RunFailure> {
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
    let row: Option<(Uuid, Uuid, serde_json::Value)> =
        sqlx::query_as("SELECT * FROM finance.next_policy_rule_preview($1,$2)")
            .bind(t)
            .bind(c)
            .fetch_optional(&mut *tx)
            .await
            .map_err(preflight_error)?;
    let Some((event, dossier, preview)) = row else {
        tx.commit().await.map_err(preflight_error)?;
        return Ok(false);
    };
    let results = match preview.get("status").and_then(|v| v.as_str()) {
        Some("EVALUATED") => {
            let material = preview.get("material").ok_or(RunFailure::Permanent)?;
            match finance_rule_engine::preflight::evaluate(material) {
                Ok(rows) => serde_json::to_value(rows).map_err(|_| RunFailure::Permanent)?,
                Err(_) => {
                    sqlx::query("SELECT finance.fail_policy_rule_preview($1,$2,$3,$4,$5)")
                        .bind(t)
                        .bind(c)
                        .bind(event)
                        .bind(dossier)
                        .bind(preview)
                        .execute(&mut *tx)
                        .await
                        .map_err(preflight_error)?;
                    tx.commit().await.map_err(preflight_error)?;
                    return Ok(true);
                }
            }
        }
        Some("STALE" | "RECONCILE_REQUIRED" | "NO_POLICY" | "NO_REQUESTER" | "MATERIAL_LIMIT") => {
            serde_json::json!([])
        }
        _ => return Err(RunFailure::Permanent),
    };
    sqlx::query("SELECT finance.complete_policy_rule_preview($1,$2,$3,$4,$5,$6)")
        .bind(t)
        .bind(c)
        .bind(event)
        .bind(dossier)
        .bind(preview)
        .bind(results)
        .execute(&mut *tx)
        .await
        .map_err(preflight_error)?;
    tx.commit().await.map_err(preflight_error)?;
    Ok(true)
}
