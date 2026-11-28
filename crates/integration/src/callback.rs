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
    if !(32..=128).contains(&key.len()) || signature.len() != 32
        || body.is_empty() || body.len() > 65_536
    {
        return Err(Error::InvalidEnvelope);
    }
    let mut mac = Hmac::<Sha256>::new_from_slice(key).map_err(|_| Error::InvalidEnvelope)?;
    mac.update(b"finance.bridge.callback/v1\0");
    mac.update(Uuid::from(expected.scope.tenant).as_bytes());
    mac.update(Uuid::from(expected.scope.company).as_bytes());
    mac.update(body);
    mac.verify_slice(signature).map_err(|_| Error::InvalidSignature)?;
    let p: Payload = serde_json::from_slice(body).map_err(|_| Error::InvalidEnvelope)?;
    if p.tenant_id != Uuid::from(expected.scope.tenant)
        || p.company_id != Uuid::from(expected.scope.company)
        || p.handoff_id != Uuid::from(expected.handoff)
        || p.revision_id != Uuid::from(expected.revision)
        || p.external_reference_id != Uuid::from(expected.external_reference)
    {
        return Err(Error::WrongBinding);
    }
    if p.sequence == 0 || p.occurred_unix_s > now.saturating_add(30)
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
