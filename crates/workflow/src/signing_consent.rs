//! SIGN-050/051/052: domain-separated intent and consent evidence.
//! Trusted server creates challenge, derives current binding and authenticates
//! the actual actor. Persist consumption and receipt in one transaction.
//! This digest is NOT a personal digital signature or a proof of authentication.
use finance_shared::ids::{ActorId, CommandId, CompanyScope, CorrelationId, ResourceId};
use sha2::{Digest, Sha256};
use uuid::Uuid;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Action {
    Approve,
    ElectronicSign,
    DigitalSign,
}

impl Action {
    fn tag(self) -> u8 {
        match self {
            Self::Approve => 1,
            Self::ElectronicSign => 2,
            Self::DigitalSign => 3,
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Assurance {
    Authenticated,
    StepUp,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Binding {
    pub scope: CompanyScope,
    pub envelope: ResourceId,
    pub revision: ResourceId,
    pub activation: ResourceId,
    pub obligation: ResourceId,
    pub workflow_version: ResourceId,
    pub policy_version: ResourceId,
    pub actor: ActorId,
    pub represented_actor: ActorId,
    pub action: Action,
    pub business_hash: [u8; 32],
    pub document_manifest_hash: [u8; 32],
    pub field_values_hash: [u8; 32],
    pub consent_text_hash: [u8; 32],
    pub authority_hash: [u8; 32],
    pub transaction: Option<ResourceId>,
    pub signing_request_hash: Option<[u8; 32]>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Challenge {
    pub id: ResourceId,
    pub binding: Binding,
    pub command: CommandId,
    pub correlation: CorrelationId,
    pub issued_at: u64,
    pub expires_at: u64,
    pub minimum_assurance: Assurance,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Confirmation {
    pub challenge: ResourceId,
    pub binding: Binding,
    pub command: CommandId,
    pub explicit_consent: bool,
    pub session_assurance: Assurance,
    // Opaque evidence reference, not an access token, OTP, or password.
    pub authentication_evidence_hash: [u8; 32],
    pub authenticated_at: u64,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Evidence {
    pub challenge: ResourceId,
    pub binding: Binding,
    pub command: CommandId,
    pub correlation: CorrelationId,
    pub session_assurance: Assurance,
    pub authentication_evidence_hash: [u8; 32],
    pub authenticated_at: u64,
    pub recorded_at: u64,
    pub reason_hash: [u8; 32],
    pub digest: [u8; 32],
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Error {
    Stale,
    Expired,
    Consumed,
    ConsentRequired,
    InsufficientAssurance,
    InvalidPurpose,
    InvalidEvidence,
}

fn id(h: &mut Sha256, value: impl Into<Uuid>) {
    h.update(value.into().as_bytes());
}

fn binding_digest(h: &mut Sha256, b: Binding) {
    id(h, b.scope.tenant);
    id(h, b.scope.company);
    id(h, b.envelope);
    id(h, b.revision);
    id(h, b.activation);
    id(h, b.obligation);
    id(h, b.workflow_version);
    id(h, b.policy_version);
    id(h, b.actor);
    id(h, b.represented_actor);
    h.update([b.action.tag()]);
    for digest in [
        b.business_hash,
        b.document_manifest_hash,
        b.field_values_hash,
        b.consent_text_hash,
        b.authority_hash,
    ] {
        h.update(digest);
    }
    match b.transaction {
        Some(transaction) => {
            h.update([1]);
            id(h, transaction);
        }
        None => h.update([0]),
    }
    match b.signing_request_hash {
        Some(digest) => {
            h.update([1]);
            h.update(digest);
        }
        None => h.update([0]),
    }
}

impl Evidence {
    pub fn calculate_digest(&self) -> [u8; 32] {
        let mut h = Sha256::new();
        h.update(b"finance.sign.consent/v1");
        binding_digest(&mut h, self.binding);
        id(&mut h, self.challenge);
        id(&mut h, self.command);
        id(&mut h, self.correlation);
        h.update([match self.session_assurance {
            Assurance::Authenticated => 1,
            Assurance::StepUp => 2,
        }]);
        h.update(self.authentication_evidence_hash);
        h.update(self.authenticated_at.to_be_bytes());
        h.update(self.recorded_at.to_be_bytes());
        h.update(self.reason_hash);
        h.finalize().into()
    }
}

/// Validate a single, explicit intent. All authority and authentication facts
/// must be established by the server, not copied from a client confirmation.
/// A returned evidence record is only a candidate until atomic DB consumption.
/// DigitalSign means intent to request CA signing, never CA success.
pub fn confirm(
    challenge: Challenge,
    current: Binding,
    confirmation: Confirmation,
    now: u64,
    consumed: bool,
    reason: &str,
) -> Result<Evidence, Error> {
    if consumed {
        return Err(Error::Consumed);
    }
    if challenge.binding != current
        || confirmation.binding != current
        || confirmation.challenge != challenge.id
        || confirmation.command != challenge.command
    {
        return Err(Error::Stale);
    }
    if now < challenge.issued_at
        || now >= challenge.expires_at
        || challenge.expires_at.saturating_sub(challenge.issued_at) > 600
    {
        return Err(Error::Expired);
    }
    if !confirmation.explicit_consent {
        return Err(Error::ConsentRequired);
    }
    if confirmation.authenticated_at == 0
        || confirmation.authenticated_at > now
        || (challenge.minimum_assurance == Assurance::StepUp
            && (confirmation.session_assurance != Assurance::StepUp
                || confirmation.authenticated_at < challenge.issued_at))
    {
        return Err(Error::InsufficientAssurance);
    }
    if (current.action == Action::DigitalSign)
        != (current.transaction.is_some() && current.signing_request_hash.is_some())
        || (current.action != Action::DigitalSign
            && (current.transaction.is_some() || current.signing_request_hash.is_some()))
    {
        return Err(Error::InvalidPurpose);
    }
    if reason.len() > 2048
        || reason.chars().any(char::is_control)
        || (current.action == Action::Approve && reason.trim().is_empty())
        || confirmation.authentication_evidence_hash == [0; 32]
        || [
            current.business_hash,
            current.document_manifest_hash,
            current.field_values_hash,
            current.consent_text_hash,
            current.authority_hash,
        ]
        .contains(&[0; 32])
        || current.signing_request_hash == Some([0; 32])
    {
        return Err(Error::InvalidEvidence);
    }
    let mut evidence = Evidence {
        challenge: challenge.id,
        binding: current,
        command: challenge.command,
        correlation: challenge.correlation,
        session_assurance: confirmation.session_assurance,
        authentication_evidence_hash: confirmation.authentication_evidence_hash,
        authenticated_at: confirmation.authenticated_at,
        recorded_at: now,
        reason_hash: Sha256::digest(reason.as_bytes()).into(),
        digest: [0; 32],
    };
    evidence.digest = evidence.calculate_digest();
    Ok(evidence)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key<T: TryFrom<Uuid>>(n: u128) -> T {
        T::try_from(Uuid::from_u128(n)).ok().unwrap()
    }

    fn fixture() -> (Challenge, Confirmation) {
        let binding = Binding {
            scope: CompanyScope {
                tenant: key(1),
                company: key(2),
            },
            envelope: key(3),
            revision: key(4),
            activation: key(5),
            obligation: key(6),
            workflow_version: key(7),
            policy_version: key(8),
            actor: key(9),
            represented_actor: key(9),
            action: Action::Approve,
            business_hash: [1; 32],
            document_manifest_hash: [2; 32],
            field_values_hash: [3; 32],
            consent_text_hash: [4; 32],
            authority_hash: [5; 32],
            transaction: None,
            signing_request_hash: None,
        };
        let challenge = Challenge {
            id: key(10),
            binding,
            command: key(11),
            correlation: key(12),
            issued_at: 1000,
            expires_at: 1100,
            minimum_assurance: Assurance::StepUp,
        };
        let confirmation = Confirmation {
            challenge: challenge.id,
            binding,
            command: challenge.command,
            explicit_consent: true,
            session_assurance: Assurance::StepUp,
            authentication_evidence_hash: [6; 32],
            authenticated_at: 1001,
        };
        (challenge, confirmation)
    }

    #[test]
    fn evidence_binds_purpose_and_revision() {
        let (c, p) = fixture();
        let receipt = confirm(c, c.binding, p, 1005, false, "Reviewed").unwrap();
        assert_eq!(receipt.calculate_digest(), receipt.digest);
        let altered = Evidence {
            binding: Binding {
                revision: key(99),
                ..receipt.binding
            },
            ..receipt
        };
        assert_ne!(altered.calculate_digest(), receipt.digest);
        let altered = Evidence {
            binding: Binding {
                action: Action::ElectronicSign,
                ..receipt.binding
            },
            ..receipt
        };
        assert_ne!(altered.calculate_digest(), receipt.digest);
        assert_eq!(
            confirm(c, altered.binding, p, 1005, false, "Reviewed"),
            Err(Error::Stale)
        );
    }

    #[test]
    fn fails_on_replay_expiry_and_missing_step_up() {
        let (c, p) = fixture();
        assert_eq!(
            confirm(c, c.binding, p, 1005, true, "Reviewed"),
            Err(Error::Consumed)
        );
        assert_eq!(
            confirm(c, c.binding, p, 1100, false, "Reviewed"),
            Err(Error::Expired)
        );
        let old = Confirmation {
            authenticated_at: 999,
            ..p
        };
        assert_eq!(
            confirm(c, c.binding, old, 1005, false, "Reviewed"),
            Err(Error::InsufficientAssurance)
        );
        let no = Confirmation {
            explicit_consent: false,
            ..p
        };
        assert_eq!(
            confirm(c, c.binding, no, 1005, false, "Reviewed"),
            Err(Error::ConsentRequired)
        );
    }

    #[test]
    fn digital_intent_requires_bound_transaction_and_digest() {
        let (c, p) = fixture();
        let b = Binding {
            action: Action::DigitalSign,
            ..c.binding
        };
        let c = Challenge { binding: b, ..c };
        let p = Confirmation { binding: b, ..p };
        assert_eq!(
            confirm(c, b, p, 1005, false, ""),
            Err(Error::InvalidPurpose)
        );
        let b = Binding {
            transaction: Some(key(14)),
            signing_request_hash: Some([9; 32]),
            ..b
        };
        assert!(
            confirm(
                Challenge { binding: b, ..c },
                b,
                Confirmation { binding: b, ..p },
                1005,
                false,
                ""
            )
            .is_ok()
        );
    }
}
