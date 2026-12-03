//! SIGN-024/025/074/075/076/077. Pure checks for revision-pinned documents,
//! publication and retention. No database grants, deletion or PDF rewriting.
use finance_shared::ids::{CompanyScope, ResourceId};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Revision {
    pub company: CompanyScope,
    pub document: ResourceId,
    pub revision: ResourceId,
    pub artifact_hash: [u8; 32],
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RelationKind {
    Annex,
    Acceptance,
    Invoice,
    PaymentEvidence,
    Supersedes,
    Related,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Relation {
    pub source: Revision,
    pub target: Revision,
    pub kind: RelationKind,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Error {
    Scope,
    Invalid,
    Stale,
    Unauthorized,
    Obligations,
    Unverified,
    Held,
}

impl Relation {
    pub fn validate(
        self,
        source_current: Revision,
        target_current: Revision,
        may_read_both: bool,
    ) -> Result<(), Error> {
        if self.source.company != self.target.company {
            return Err(Error::Scope);
        }
        if !may_read_both {
            return Err(Error::Unauthorized);
        }
        if self.source != source_current || self.target != target_current {
            return Err(Error::Stale);
        }
        if self.source.document == self.target.document
            || self.source.artifact_hash == [0; 32]
            || self.target.artifact_hash == [0; 32]
        {
            return Err(Error::Invalid);
        }
        Ok(())
    }
}

/// Search results are candidate projections only, not proof of access.
/// Recheck the exact resource and current ACL before returning even a count or snippet.
pub fn visible_search_hit(
    indexed: Revision,
    current: Revision,
    current_access: bool,
    retention_available: bool,
) -> bool {
    indexed == current && current_access && retention_available
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Lifecycle {
    Draft,
    InReview,
    InApproval,
    InSigning,
    Signed,
    Published,
    Effective,
    Superseded,
    Revoked,
    Expired,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Publication {
    pub revision: Revision,
    pub registry_number: ResourceId,
    pub number_manifest_hash: [u8; 32],
    pub recipients_manifest_hash: [u8; 32],
    pub effective_at: i64,
    pub expires_at: Option<i64>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct PublicationFacts {
    pub current: Revision,
    pub state: Lifecycle,
    pub authorized: bool,
    pub all_obligations_complete: bool,
    pub signature_policy_verified: bool,
    pub unresolved_provider: bool,
    pub reserved_number: ResourceId,
    pub sealed_number_manifest: [u8; 32],
    pub recipients_verified: bool,
}

pub fn publish(p: Publication, f: PublicationFacts) -> Result<Lifecycle, Error> {
    if p.revision != f.current {
        return Err(Error::Stale);
    }
    if !f.authorized {
        return Err(Error::Unauthorized);
    }
    if f.state != Lifecycle::Signed || !f.all_obligations_complete || f.unresolved_provider {
        return Err(Error::Obligations);
    }
    if !f.signature_policy_verified || p.revision.artifact_hash == [0; 32] {
        return Err(Error::Unverified);
    }
    if p.registry_number != f.reserved_number
        || p.number_manifest_hash != f.sealed_number_manifest
        || p.number_manifest_hash == [0; 32]
        || p.recipients_manifest_hash == [0; 32]
        || !f.recipients_verified
        || p.expires_at.is_some_and(|end| end <= p.effective_at)
    {
        return Err(Error::Invalid);
    }
    Ok(Lifecycle::Published)
}

/// Effectiveness is independent of delivery and archiving.
pub fn effective_state(p: Publication, state: Lifecycle, now: i64) -> Lifecycle {
    if !matches!(state, Lifecycle::Published | Lifecycle::Effective) {
        return state;
    }
    if p.expires_at.is_some_and(|end| now >= end) {
        Lifecycle::Expired
    } else if now >= p.effective_at {
        Lifecycle::Effective
    } else {
        Lifecycle::Published
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct RetentionFacts {
    pub revision: Revision,
    pub eligible_after: i64,
    pub legal_hold_active: bool,
    pub finance_reference_active: bool,
    pub evidence_required: bool,
    pub unresolved_provider: bool,
    pub approved: bool,
}

/// Decision is only an eligibility candidate, never a purge operation.
pub fn purge_eligible(f: RetentionFacts, now: i64) -> Result<(), Error> {
    if f.legal_hold_active
        || f.finance_reference_active
        || f.evidence_required
        || f.unresolved_provider
    {
        return Err(Error::Held);
    }
    if !f.approved {
        return Err(Error::Unauthorized);
    }
    if now < f.eligible_after {
        return Err(Error::Invalid);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;
    fn key<T: TryFrom<Uuid>>(n: u128) -> T {
        T::try_from(Uuid::from_u128(n)).ok().unwrap()
    }
    fn rev() -> Revision {
        Revision {
            company: CompanyScope {
                tenant: key(1),
                company: key(2),
            },
            document: key(3),
            revision: key(4),
            artifact_hash: [7; 32],
        }
    }
    #[test]
    fn publication_requires_exact_signed_artifact_and_no_unknown_attempt() {
        let p = Publication {
            revision: rev(),
            registry_number: key(5),
            number_manifest_hash: [1; 32],
            recipients_manifest_hash: [2; 32],
            effective_at: 100,
            expires_at: Some(200),
        };
        let f = PublicationFacts {
            current: rev(),
            state: Lifecycle::Signed,
            authorized: true,
            all_obligations_complete: true,
            signature_policy_verified: true,
            unresolved_provider: false,
            reserved_number: p.registry_number,
            sealed_number_manifest: p.number_manifest_hash,
            recipients_verified: true,
        };
        assert_eq!(publish(p, f), Ok(Lifecycle::Published));
        assert_eq!(
            publish(
                p,
                PublicationFacts {
                    unresolved_provider: true,
                    ..f
                }
            ),
            Err(Error::Obligations)
        );
        assert_eq!(
            publish(
                p,
                PublicationFacts {
                    signature_policy_verified: false,
                    ..f
                }
            ),
            Err(Error::Unverified)
        );
        assert_eq!(
            effective_state(p, Lifecycle::Published, 100),
            Lifecycle::Effective
        );
        assert_eq!(
            effective_state(p, Lifecycle::Effective, 200),
            Lifecycle::Expired
        );
        assert_eq!(
            effective_state(p, Lifecycle::Revoked, 100),
            Lifecycle::Revoked
        );
    }
    #[test]
    fn hold_and_revoked_access_fail_closed() {
        let f = RetentionFacts {
            revision: rev(),
            eligible_after: 10,
            legal_hold_active: false,
            finance_reference_active: false,
            evidence_required: false,
            unresolved_provider: false,
            approved: true,
        };
        assert_eq!(purge_eligible(f, 11), Ok(()));
        assert_eq!(
            purge_eligible(
                RetentionFacts {
                    legal_hold_active: true,
                    ..f
                },
                11
            ),
            Err(Error::Held)
        );
        assert_eq!(
            purge_eligible(
                RetentionFacts {
                    finance_reference_active: true,
                    ..f
                },
                11
            ),
            Err(Error::Held)
        );
        assert!(!visible_search_hit(rev(), rev(), false, true));
        assert!(!visible_search_hit(
            rev(),
            Revision {
                artifact_hash: [8; 32],
                ..rev()
            },
            true,
            true
        ));
    }
}
