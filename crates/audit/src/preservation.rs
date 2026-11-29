//! E22 preservation requests. D08 release and deletion authorization are
//! deliberately unavailable. A request is not a formal legal decision.
use finance_core::prototype::{Error, recheck_authenticated, scoped_transaction};
use finance_identity::AuthenticatedCommand;
use finance_permissions::{GrantError, Role, require_role};
use finance_shared::{contracts::Principal, http_contract::IdempotencyKey, ids::ResourceScope};
use sqlx::PgPool;
use uuid::Uuid;

#[derive(Clone, Debug, Eq, PartialEq, sqlx::FromRow)]
pub struct Request {
    pub id: Uuid,
    pub reason: String,
}

pub async fn request(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
    key: &IdempotencyKey,
    reason: &str,
) -> Result<Request, Error> {
    if reason.trim().is_empty() || reason.len() > 4096 || reason.chars().any(char::is_control) {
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
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
        .bind(format!(
            "finance.audit.preserve/v1/{t}/{c}/{a}/{}",
            key.as_str()
        ))
        .execute(&mut *tx)
        .await?;
    let prior=sqlx::query_as::<_,Request>("SELECT id,reason FROM finance.audit_preservation_request WHERE (tenant_id,company_id,actor_id,idem_key)=($1,$2,$3,$4)")
        .bind(t).bind(c).bind(a).bind(key.as_str()).fetch_optional(&mut *tx).await?;
    let receipt = if let Some(old) = prior {
        if old.reason != reason {
            return Err(Error::Conflict);
        }
        old
    } else {
        let id: Uuid = ctx.command.into();
        let corr: Uuid = ctx.correlation.into();
        sqlx::query("INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action) VALUES($1,$2,$3,$4,$3,$5,$2,'AUDIT_PRESERVATION_REQUESTED')")
            .bind(t).bind(c).bind(id).bind(a).bind(corr).execute(&mut *tx).await?;
        sqlx::query("INSERT INTO finance.audit_preservation_request(tenant_id,company_id,id,actor_id,reason,idem_key) VALUES($1,$2,$3,$4,$5,$6)")
            .bind(t).bind(c).bind(id).bind(a).bind(reason).bind(key.as_str()).execute(&mut *tx).await?;
        Request {
            id,
            reason: reason.into(),
        }
    };
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(receipt)
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RetentionBlock {
    PolicyNotApproved,
    PreservationRequested,
    MissingIndependentEvidence,
}
/// An explicit no-delete boundary until D08 is approved. No caller boolean
/// may confer authorization. Active requests always require owner resolution.
pub fn retention_block(preservation_requested: bool) -> RetentionBlock {
    if preservation_requested {
        RetentionBlock::PreservationRequested
    } else {
        RetentionBlock::PolicyNotApproved
    }
}
