//! E22 redacted audit export; company pages are not full tenant chain proofs.
use crate::{EVENT_FIELDS, Event, decode_event};
use finance_core::prototype::{Error, recheck_authenticated, scoped_transaction};
use finance_identity::AuthenticatedCommand;
use finance_permissions::{GrantError, Role, require_role};
use finance_shared::{contracts::Principal, ids::ResourceScope};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use uuid::Uuid;

pub struct Export {
    pub receipt: Uuid,
    pub rows: usize,
    pub digest: String,
    pub csv: String,
}

fn csv(events: &[Event]) -> Result<String, Error> {
    use std::fmt::Write;
    let mut output = String::from("sequence,occurred_unix_micros,action,event_digest\r\n");
    for e in events {
        if e.sequence <= 0
            || e.unix_micros < 0
            || e.action.is_empty()
            || e.action.len() > 128
            || !e
                .action
                .bytes()
                .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')
            || e.calculate_digest() != e.digest
        {
            return Err(Error::Conflict);
        }
        let mut hash = String::with_capacity(64);
        for b in e.digest {
            write!(hash, "{b:02x}").map_err(|_| Error::Conflict)?;
        }
        write!(
            output,
            "{},{},{},{}\r\n",
            e.sequence, e.unix_micros, e.action, hash
        )
        .map_err(|_| Error::Conflict)?;
    }
    Ok(output)
}

/// Explicit upper cutoff; reject oversized exports instead of silently truncating.
/// Includes access events. No actor/resource IDs, document text or raw secrets.
pub async fn export(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
    after: i64,
    through: i64,
) -> Result<Export, Error> {
    if after < 0 || through <= after || through > 9_007_199_254_740_991 {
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
    let max: Option<i64> = sqlx::query_scalar(
        "SELECT max(sequence) FROM finance.audit_event WHERE (tenant_id,company_id)=($1,$2)",
    )
    .bind(t)
    .bind(c)
    .fetch_one(&mut *tx)
    .await?;
    if max.is_none_or(|v| through > v) {
        return Err(Error::InvalidInput);
    }
    let sql = format!(
        "SELECT {EVENT_FIELDS} FROM finance.audit_event WHERE (tenant_id,company_id)=($1,$2) AND sequence>$3 AND sequence<=$4 ORDER BY sequence LIMIT 1001"
    );
    let raw = sqlx::query(&sql)
        .bind(t)
        .bind(c)
        .bind(after)
        .bind(through)
        .fetch_all(&mut *tx)
        .await?;
    if raw.len() > 1000 {
        return Err(Error::InvalidInput);
    }
    let events = raw
        .iter()
        .map(decode_event)
        .collect::<Result<Vec<_>, _>>()?;
    let csv = csv(&events)?;
    let digest = Sha256::digest(csv.as_bytes());
    let cmd: Uuid = ctx.command.into();
    let corr: Uuid = ctx.correlation.into();
    sqlx::query("INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action) VALUES($1,$2,$3,$4,$3,$5,$3,'AUDIT_EXPORTED')")
        .bind(t).bind(c).bind(cmd).bind(a).bind(corr).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO finance.audit_export_receipt(tenant_id,company_id,id,actor_id,after_sequence,through_sequence,row_count,content_digest) VALUES($1,$2,$3,$4,$5,$6,$7,$8)")
        .bind(t).bind(c).bind(cmd).bind(a).bind(after).bind(through).bind(events.len() as i32).bind(digest.as_slice()).execute(&mut *tx).await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(Export {
        receipt: cmd,
        rows: events.len(),
        digest: format!("{digest:x}"),
        csv,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn redacted_csv_rejects_untrusted_action_and_tampering() {
        let mut e = Event {
            tenant: Uuid::from_u128(1),
            company: Uuid::from_u128(2),
            id: Uuid::from_u128(3),
            actor: Uuid::from_u128(4),
            command: Uuid::from_u128(5),
            correlation: Uuid::from_u128(6),
            resource: Uuid::from_u128(7),
            sequence: 1,
            unix_micros: 123,
            action: "AUDIT_READ".into(),
            previous: [0; 32],
            digest: [0; 32],
        };
        e.digest = e.calculate_digest();
        let result = csv(&[e.clone()]).unwrap();
        assert!(result.contains("1,123,AUDIT_READ,"));
        assert!(!result.contains(&e.actor.to_string()));
        e.action = "=1+1".into();
        e.digest = e.calculate_digest();
        assert!(csv(&[e.clone()]).is_err());
        e.action = "AUDIT_READ".into();
        assert!(csv(&[e]).is_err());
    }
}
