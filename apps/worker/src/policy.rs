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
