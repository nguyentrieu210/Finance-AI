//! E23 signed callback verification for the proposed synthetic bridge.
//! Verification does not mutate a handoff or release a reservation.
//! Persist event identity/sequence atomically before enabling any ingress.
use crate::{Observation, reconcile::Event};
use finance_shared::{
    ids::{CompanyScope, ResourceId, RevisionId},
    upload_contract::Sha256Digest,
};
use hmac::{Hmac, Mac};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use uuid::Uuid;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Error {
    Disabled,
    InvalidEnvelope,
    WrongBinding,
    InvalidSignature,
    Stale,
    UnsupportedStatus,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Payload {
    tenant_id: Uuid,
    company_id: Uuid,
    handoff_id: Uuid,
    revision_id: Uuid,
    event_id: Uuid,
    external_reference_id: Uuid,
    sequence: u64,
    occurred_unix_s: u64,
    status: String,
}

pub struct Expected {
    pub scope: CompanyScope,
    pub handoff: ResourceId,
    pub revision: RevisionId,
    pub external_reference: ResourceId,
}

pub fn verify(
    enabled: bool,
    key: &[u8],
    expected: &Expected,
    now: u64,
    body: &[u8],
    signature: &[u8],
) -> Result<Event, Error> {
    if !enabled {
        return Err(Error::Disabled);
    }
    if !(32..=128).contains(&key.len())
        || signature.len() != 32
        || body.is_empty()
        || body.len() > 65_536
    {
        return Err(Error::InvalidEnvelope);
    }
    let mut mac = Hmac::<Sha256>::new_from_slice(key).map_err(|_| Error::InvalidEnvelope)?;
    mac.update(b"finance.bridge.callback/v1\0");
    mac.update(Uuid::from(expected.scope.tenant).as_bytes());
    mac.update(Uuid::from(expected.scope.company).as_bytes());
    mac.update(body);
    mac.verify_slice(signature)
        .map_err(|_| Error::InvalidSignature)?;
    let p: Payload = serde_json::from_slice(body).map_err(|_| Error::InvalidEnvelope)?;
    if p.tenant_id != Uuid::from(expected.scope.tenant)
        || p.company_id != Uuid::from(expected.scope.company)
        || p.handoff_id != Uuid::from(expected.handoff)
        || p.revision_id != Uuid::from(expected.revision)
        || p.external_reference_id != Uuid::from(expected.external_reference)
    {
        return Err(Error::WrongBinding);
    }
    if p.sequence == 0
        || p.occurred_unix_s > now.saturating_add(30)
        || now.saturating_sub(p.occurred_unix_s) > 300
    {
        return Err(Error::Stale);
    }
    let observation = match p.status.as_str() {
        "ACKNOWLEDGED" => Observation::ManualReceipt,
        "APPROVED" => Observation::VerifiedApproval,
        "REJECTED" => Observation::VerifiedRejection,
        _ => return Err(Error::UnsupportedStatus),
    };
    let digest = format!("{:x}", Sha256::digest(body));
    Ok(Event {
        scope: expected.scope,
        handoff: expected.handoff,
        revision: expected.revision,
        external_id: ResourceId::try_from(p.event_id).map_err(|_| Error::InvalidEnvelope)?,
        sequence: p.sequence,
        source_digest: Sha256Digest::parse(&digest).map_err(|_| Error::InvalidEnvelope)?,
        observation,
        independently_verified: true,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use finance_shared::ids::{CompanyId, TenantId};
    #[test]
    fn callback_requires_signature_binding_and_freshness() {
        let id = |n| Uuid::from_u128(n);
        let expected = Expected {
            scope: CompanyScope {
                tenant: TenantId::try_from(id(1)).unwrap(),
                company: CompanyId::try_from(id(2)).unwrap(),
            },
            handoff: ResourceId::try_from(id(3)).unwrap(),
            revision: RevisionId::try_from(id(4)).unwrap(),
            external_reference: ResourceId::try_from(id(5)).unwrap(),
        };
        let body = format!(
            r#"{{"tenant_id":"{}","company_id":"{}","handoff_id":"{}","revision_id":"{}","event_id":"{}","external_reference_id":"{}","sequence":1,"occurred_unix_s":1000,"status":"ACKNOWLEDGED"}}"#,
            id(1),
            id(2),
            id(3),
            id(4),
            id(6),
            id(5)
        );
        let key = [42; 32];
        let mut mac = Hmac::<Sha256>::new_from_slice(&key).unwrap();
        mac.update(b"finance.bridge.callback/v1\0");
        mac.update(id(1).as_bytes());
        mac.update(id(2).as_bytes());
        mac.update(body.as_bytes());
        let sig = mac.finalize().into_bytes();
        let event = verify(true, &key, &expected, 1001, body.as_bytes(), &sig).unwrap();
        assert_eq!(event.sequence, 1);
        assert_eq!(event.observation, Observation::ManualReceipt);
        assert!(matches!(
            verify(false, &key, &expected, 1001, body.as_bytes(), &sig),
            Err(Error::Disabled)
        ));
        assert!(matches!(
            verify(true, &key, &expected, 1400, body.as_bytes(), &sig),
            Err(Error::Stale)
        ));
        assert!(matches!(
            verify(true, &key, &expected, 1001, body.as_bytes(), &[0; 32]),
            Err(Error::InvalidSignature)
        ));
        let changed = Expected {
            external_reference: ResourceId::try_from(id(7)).unwrap(),
            ..expected
        };
        assert!(matches!(
            verify(true, &key, &changed, 1001, body.as_bytes(), &sig),
            Err(Error::WrongBinding)
        ));
    }
}

/// Internal worker adapter. No public route, no automatic handoff state
/// mutation. Verification and persistence are paired here so callers
/// cannot pass an unsigned DTO directly to this Rust port.
pub async fn verify_and_record(
    pool: &sqlx::PgPool,
    enabled: bool,
    key: &[u8],
    expected: &Expected,
    now: u64,
    body: &[u8],
    signature: &[u8],
) -> Result<String, RecordError> {
    let event =
        verify(enabled, key, expected, now, body, signature).map_err(RecordError::Verify)?;
    let sequence =
        i64::try_from(event.sequence).map_err(|_| RecordError::Verify(Error::InvalidEnvelope))?;
    let status = match event.observation {
        Observation::ManualReceipt => "ACKNOWLEDGED",
        Observation::VerifiedApproval => "APPROVED",
        Observation::VerifiedRejection => "REJECTED",
        Observation::Timeout => return Err(RecordError::Verify(Error::UnsupportedStatus)),
    };
    let t = Uuid::from(event.scope.tenant);
    let c = Uuid::from(event.scope.company);
    let mut tx = pool.begin().await.map_err(RecordError::Database)?;
    sqlx::query(
        "SELECT set_config('finance.tenant_id',$1,true),set_config('finance.company_id',$2,true)",
    )
    .bind(t.to_string())
    .bind(c.to_string())
    .execute(&mut *tx)
    .await
    .map_err(RecordError::Database)?;
    let result: String = sqlx::query_scalar(
        "SELECT finance.runtime_record_bridge_observation($1,$2,$3,$4,$5,$6,$7,$8,$9)",
    )
    .bind(t)
    .bind(c)
    .bind(Uuid::from(event.handoff))
    .bind(Uuid::from(event.revision))
    .bind(Uuid::from(expected.external_reference))
    .bind(Uuid::from(event.external_id))
    .bind(sequence)
    .bind(status)
    .bind(event.source_digest.as_bytes().as_slice())
    .fetch_one(&mut *tx)
    .await
    .map_err(RecordError::Database)?;
    if !matches!(result.as_str(), "RECORDED" | "REPLAYED") {
        return Err(RecordError::Verify(Error::InvalidEnvelope));
    }
    tx.commit().await.map_err(RecordError::Database)?;
    Ok(result)
}

#[derive(Debug)]
pub enum RecordError {
    Verify(Error),
    Database(sqlx::Error),
}
