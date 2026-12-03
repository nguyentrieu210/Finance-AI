//! Supplemental Finance Sign obligations, not a second approval engine.
//! SIGN-052, SIGN-080, SIGN-083, SIGN-084.
//! Trusted repositories must resolve the current policy, authority, receipts and
//! snapshot under the same transaction as the existing lifecycle command.
use finance_shared::ids::{ActorId, CompanyScope, DossierId, ResourceId};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Gate {
    Handoff,
    Accept,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Binding {
    pub scope: CompanyScope,
    pub dossier: DossierId,
    pub revision: u64,
    pub snapshot: ResourceId,
    pub snapshot_hash: [u8; 32],
    pub policy: ResourceId,
    pub envelope: ResourceId,
    pub workflow_version: ResourceId,
    pub gate: Gate,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Kind {
    Approval,
    ElectronicSignature,
    DigitalSignature,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Requirement {
    pub id: ResourceId,
    pub activation: ResourceId,
    pub assignee: ActorId,
    pub kind: Kind,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Receipt {
    pub id: ResourceId,
    pub binding: Binding,
    pub obligation: ResourceId,
    pub activation: ResourceId,
    pub actor: ActorId,
    pub represented_actor: ActorId,
    pub kind: Kind,
    // Only a trusted verifier can establish this status; client input cannot.
    pub evidence_verified: bool,
    pub authority_verified: bool,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Outcome {
    Satisfied,
    Outstanding,
    ReconciliationRequired,
    Stale,
    Invalid,
}

/// Supplemental gate only: a satisfied result is never sufficient by itself
/// to move the financial dossier or release a reservation.
pub fn evaluate(
    expected: Binding,
    current: Binding,
    requester: ActorId,
    requirements: &[Requirement],
    receipts: &[Receipt],
    unresolved_provider_attempt: bool,
    financial_inputs_current: bool,
) -> Outcome {
    if expected != current || !financial_inputs_current || expected.revision == 0 {
        return Outcome::Stale;
    }
    if unresolved_provider_attempt {
        return Outcome::ReconciliationRequired;
    }
    if requirements.is_empty() || requirements.len() > 256 || receipts.len() > 256 {
        return Outcome::Invalid;
    }
    let mut required = BTreeMap::new();
    for requirement in requirements {
        if (requirement.kind == Kind::Approval && requirement.assignee == requester)
            || required.insert(requirement.id, requirement).is_some()
        {
            return Outcome::Invalid;
        }
    }
    let mut receipt_ids = BTreeSet::new();
    let mut fulfilled = BTreeSet::new();
    for receipt in receipts {
        let Some(requirement) = required.get(&receipt.obligation) else {
            return Outcome::Invalid;
        };
        if receipt.binding != expected
            || receipt.activation != requirement.activation
            || receipt.kind != requirement.kind
            || receipt.represented_actor != requirement.assignee
            || (receipt.kind == Kind::Approval && receipt.actor == requester)
            || !receipt.evidence_verified
            || !receipt.authority_verified
            || !receipt_ids.insert(receipt.id)
            || !fulfilled.insert(receipt.obligation)
        {
            return Outcome::Invalid;
        }
    }
    if fulfilled.len() == required.len() {
        Outcome::Satisfied
    } else {
        Outcome::Outstanding
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    fn id<T: TryFrom<Uuid>>(n: u128) -> T {
        T::try_from(Uuid::from_u128(n)).ok().unwrap()
    }

    fn fixture() -> (Binding, ActorId, [Requirement; 2], [Receipt; 2]) {
        let binding = Binding {
            scope: CompanyScope {
                tenant: id(1),
                company: id(2),
            },
            dossier: id(3),
            revision: 1,
            snapshot: id(4),
            snapshot_hash: [7; 32],
            policy: id(5),
            envelope: id(6),
            workflow_version: id(7),
            gate: Gate::Handoff,
        };
        let requester = id(8);
        let requirements = [
            Requirement {
                id: id(9),
                activation: id(10),
                assignee: id(11),
                kind: Kind::Approval,
            },
            Requirement {
                id: id(12),
                activation: id(10),
                assignee: id(11),
                kind: Kind::DigitalSignature,
            },
        ];
        let receipts = requirements.map(|r| Receipt {
            id: if r.kind == Kind::Approval {
                id(13)
            } else {
                id(14)
            },
            binding,
            obligation: r.id,
            activation: r.activation,
            actor: r.assignee,
            represented_actor: r.assignee,
            kind: r.kind,
            evidence_verified: true,
            authority_verified: true,
        });
        (binding, requester, requirements, receipts)
    }

    #[test]
    fn approval_is_not_signature() {
        let (b, actor, requirements, receipts) = fixture();
        assert_eq!(
            evaluate(b, b, actor, &requirements, &receipts[..1], false, true),
            Outcome::Outstanding
        );
        assert_eq!(
            evaluate(b, b, actor, &requirements, &receipts, false, true),
            Outcome::Satisfied
        );
        assert_eq!(
            evaluate(b, b, actor, &requirements, &receipts, true, true),
            Outcome::ReconciliationRequired
        );
    }

    #[test]
    fn changed_revision_and_facts_fail_closed() {
        let (b, actor, requirements, receipts) = fixture();
        let current = Binding { revision: 2, ..b };
        assert_eq!(
            evaluate(b, current, actor, &requirements, &receipts, false, true),
            Outcome::Stale
        );
        assert_eq!(
            evaluate(b, b, actor, &requirements, &receipts, false, false),
            Outcome::Stale
        );
    }

    #[test]
    fn duplicate_or_unverified_receipts_and_self_approval_fail() {
        let (b, actor, requirements, mut receipts) = fixture();
        receipts[1].id = receipts[0].id;
        assert_eq!(
            evaluate(b, b, actor, &requirements, &receipts, false, true),
            Outcome::Invalid
        );
        receipts[0].actor = actor;
        assert_eq!(
            evaluate(b, b, actor, &requirements, &receipts[..1], false, true),
            Outcome::Invalid
        );
        receipts[0].actor = requirements[0].assignee;
        receipts[0].evidence_verified = false;
        assert_eq!(
            evaluate(b, b, actor, &requirements, &receipts[..1], false, true),
            Outcome::Invalid
        );
    }
}
