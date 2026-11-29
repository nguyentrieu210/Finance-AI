//! E23 synthetic ERP snapshot staging. No live transport, no reference
//! activation and no payment or reservation effects.
use crate::ports::{ContractError, ErpEvent, ErpEventKind, ErpSnapshot, validate_erp_snapshot};
use finance_shared::{
    ids::{CompanyScope, ResourceId},
    money::Money,
    upload_contract::Sha256Digest,
};
use hmac::{Hmac, Mac};
use serde::Deserialize;
use serde_json::json;
use sha2::{Digest, Sha256};
use uuid::Uuid;

#[derive(Debug)]
pub enum Error {
    Disabled,
    InvalidEnvelope,
    InvalidSignature,
    WrongScope,
    Contract(ContractError),
    Database(sqlx::Error),
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Wire {
    schema: String,
    tenant_id: Uuid,
    company_id: Uuid,
    snapshot_id: Uuid,
    as_of_unix_s: u64,
    fresh_until_unix_s: u64,
    complete: bool,
    events: Vec<WireEvent>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WireEvent {
    id: Uuid,
    sequence: u64,
    kind: String,
    amount: Money,
    digest: String,
    reverses: Option<Uuid>,
}

pub fn verify_snapshot(
    enabled: bool,
    key: &[u8],
    scope: CompanyScope,
    now: u64,
    body: &[u8],
    signature: &[u8],
) -> Result<ErpSnapshot, Error> {
    if !enabled {
        return Err(Error::Disabled);
    }
    if !(32..=128).contains(&key.len())
        || signature.len() != 32
        || body.is_empty()
        || body.len() > 2 * 1024 * 1024
    {
        return Err(Error::InvalidEnvelope);
    }
    let mut mac = Hmac::<Sha256>::new_from_slice(key).map_err(|_| Error::InvalidEnvelope)?;
    mac.update(b"finance.erp.snapshot/v1\0");
    mac.update(Uuid::from(scope.tenant).as_bytes());
    mac.update(Uuid::from(scope.company).as_bytes());
    mac.update(body);
    mac.verify_slice(signature)
        .map_err(|_| Error::InvalidSignature)?;
    let wire: Wire = serde_json::from_slice(body).map_err(|_| Error::InvalidEnvelope)?;
    if wire.schema != "finance.erp.snapshot.v1"
        || wire.events.len() > 2000
        || wire.as_of_unix_s == 0
        || wire.fresh_until_unix_s <= now
        || wire.fresh_until_unix_s.saturating_sub(wire.as_of_unix_s) > 86400
    {
        return Err(Error::InvalidEnvelope);
    }
    if wire.tenant_id != Uuid::from(scope.tenant) || wire.company_id != Uuid::from(scope.company) {
        return Err(Error::WrongScope);
    }
    let mut events = Vec::with_capacity(wire.events.len());
    for e in wire.events {
        let kind = match e.kind.as_str() {
            "PAYMENT" => ErpEventKind::Payment,
            "SETTLEMENT" => ErpEventKind::Settlement,
            "REVERSAL" => ErpEventKind::Reversal,
            _ => return Err(Error::InvalidEnvelope),
        };
        events.push(ErpEvent {
            external_id: ResourceId::try_from(e.id).map_err(|_| Error::InvalidEnvelope)?,
            sequence: e.sequence,
            kind,
            amount: e.amount,
            source_digest: Sha256Digest::parse(&e.digest).map_err(|_| Error::InvalidEnvelope)?,
            reverses: e
                .reverses
                .map(ResourceId::try_from)
                .transpose()
                .map_err(|_| Error::InvalidEnvelope)?,
        });
    }
    let mut snapshot = ErpSnapshot {
        scope,
        snapshot_id: ResourceId::try_from(wire.snapshot_id).map_err(|_| Error::InvalidEnvelope)?,
        source_digest: Sha256Digest::parse(&format!("{:x}", Sha256::digest(body)))
            .map_err(|_| Error::InvalidEnvelope)?,
        as_of_unix_s: wire.as_of_unix_s,
        fresh_until_unix_s: wire.fresh_until_unix_s,
        complete: wire.complete,
        events,
    };
    snapshot.events = validate_erp_snapshot(scope, now, &snapshot).map_err(Error::Contract)?;
    // This synthetic import is full history beginning at sequence 1.
    if snapshot
        .events
        .iter()
        .enumerate()
        .any(|(i, e)| e.sequence != i as u64 + 1)
    {
        return Err(Error::Contract(ContractError::SequenceRegression));
    }
    Ok(snapshot)
}

pub async fn verify_and_stage(
    pool: &sqlx::PgPool,
    enabled: bool,
    key: &[u8],
    scope: CompanyScope,
    now: u64,
    body: &[u8],
    signature: &[u8],
) -> Result<String, Error> {
    let snapshot = verify_snapshot(enabled, key, scope, now, body, signature)?;
    let rows: Vec<_> = snapshot
        .events
        .iter()
        .map(|e| {
            use std::fmt::Write;
            let mut digest = String::with_capacity(64);
            for b in e.source_digest.as_bytes() {
                write!(digest, "{b:02x}").expect("write to String");
            }
            json!({
                "id": Uuid::from(e.external_id),
                "sequence": e.sequence,
                "kind": match e.kind {
                    ErpEventKind::Payment => "PAYMENT",
                    ErpEventKind::Settlement => "SETTLEMENT",
                    ErpEventKind::Reversal => "REVERSAL",
                },
                "amount": e.amount.amount.decimal().to_string(),
                "currency": e.amount.currency.as_str(),
                "digest": digest,
                "reverses": e.reverses.map(Uuid::from),
            })
        })
        .collect();
    let (t, c) = (Uuid::from(scope.tenant), Uuid::from(scope.company));
    let mut tx = pool.begin().await.map_err(Error::Database)?;
    sqlx::query(
        "SELECT set_config('finance.tenant_id',$1,true),set_config('finance.company_id',$2,true)",
    )
    .bind(t.to_string())
    .bind(c.to_string())
    .execute(&mut *tx)
    .await
    .map_err(Error::Database)?;
    let result: String =
        sqlx::query_scalar("SELECT finance.runtime_stage_erp_snapshot($1,$2,$3,$4,$5,$6,$7)")
            .bind(t)
            .bind(c)
            .bind(Uuid::from(snapshot.snapshot_id))
            .bind(i64::try_from(snapshot.as_of_unix_s).map_err(|_| Error::InvalidEnvelope)?)
            .bind(i64::try_from(snapshot.fresh_until_unix_s).map_err(|_| Error::InvalidEnvelope)?)
            .bind(snapshot.source_digest.as_bytes().to_vec())
            .bind(serde_json::Value::Array(rows))
            .fetch_one(&mut *tx)
            .await
            .map_err(Error::Database)?;
    if !matches!(result.as_str(), "STAGED" | "REPLAYED") {
        return Err(Error::InvalidEnvelope);
    }
    tx.commit().await.map_err(Error::Database)?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use finance_shared::ids::{CompanyId, TenantId};
    #[test]
    fn synthetic_signature_and_full_history() {
        let t = Uuid::from_u128(1);
        let c = Uuid::from_u128(2);
        let scope = CompanyScope {
            tenant: TenantId::try_from(t).unwrap(),
            company: CompanyId::try_from(c).unwrap(),
        };
        let key = [9; 32];
        let mut wire = json!({"schema":"finance.erp.snapshot.v1","tenant_id":t,"company_id":c,
         "snapshot_id":Uuid::from_u128(3),"as_of_unix_s":100,"fresh_until_unix_s":200,
         "complete":true,"events":[{"id":Uuid::from_u128(4),"sequence":1,"kind":"PAYMENT",
         "amount":{"amount":"123.45","currency":"VND"},"digest":"ab".repeat(32),"reverses":null}]});
        let sign = |v: &serde_json::Value| {
            let body = serde_json::to_vec(v).unwrap();
            let mut mac = Hmac::<Sha256>::new_from_slice(&key).unwrap();
            mac.update(b"finance.erp.snapshot/v1\0");
            mac.update(t.as_bytes());
            mac.update(c.as_bytes());
            mac.update(&body);
            (body, mac.finalize().into_bytes())
        };
        let (body, sig) = sign(&wire);
        assert!(verify_snapshot(true, &key, scope, 110, &body, &sig).is_ok());
        assert!(matches!(
            verify_snapshot(false, &key, scope, 110, &body, &sig),
            Err(Error::Disabled)
        ));
        assert!(matches!(
            verify_snapshot(true, &key, scope, 110, &body, &[0; 32]),
            Err(Error::InvalidSignature)
        ));
        assert!(verify_snapshot(true, &key, scope, 200, &body, &sig).is_err());
        wire["events"][0]["sequence"] = json!(2);
        let (body, sig) = sign(&wire);
        assert!(matches!(
            verify_snapshot(true, &key, scope, 110, &body, &sig),
            Err(Error::Contract(ContractError::SequenceRegression))
        ));
    }
}
