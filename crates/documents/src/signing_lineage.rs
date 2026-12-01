//! Domain checks for sealed PDF artifact lineage (SIGN-035, SIGN-063, SIGN-069).
//! Not a PDF parser or cryptographic verifier: all validation facts must come
//! from a trusted adapter and be committed with object integrity checks and CAS.
use finance_shared::ids::{CompanyScope, ResourceId};
use std::collections::BTreeSet;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Binding {
    pub scope: CompanyScope,
    pub envelope: ResourceId,
    pub document: ResourceId,
    pub business_snapshot_hash: [u8; 32],
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Artifact {
    pub binding: Binding,
    pub version: u64,
    pub digest: [u8; 32],
    pub byte_len: u64,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Integrity {
    Valid,
    Invalid,
    Indeterminate,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Signature {
    pub field: ResourceId,
    pub signed_revision: u64,
    pub integrity: Integrity,
    pub signature_digest: [u8; 32],
    pub certificate_fingerprint: [u8; 32],
    pub signed_revision_len: u64,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Error {
    WrongBinding,
    WrongRevision,
    WrongDigest,
    NonIncremental,
    UnexpectedFields,
    Unverified,
}

/// Evidence independently verified by the trusted signing adapter.
/// Explicitly named fields prevent confusing the expected digest, signature
/// history and the two distinct PDF verification results at the call site.
pub struct AppendEvidence<'a> {
    pub expected_previous_digest: [u8; 32],
    pub before: &'a [Signature],
    pub after: &'a [Signature],
    pub expected_field: ResourceId,
    pub allowed_fields: &'a [ResourceId],
    pub prefix_bytes_verified: bool,
    pub allowed_pdf_changes_verified: bool,
}

/// Verify the shape of the adapter's independently verified result. The
/// allowed field list is the frozen business snapshot, never user input.
pub fn validate_append(
    previous: Artifact,
    next: Artifact,
    evidence: AppendEvidence<'_>,
) -> Result<(), Error> {
    let AppendEvidence {
        expected_previous_digest,
        before,
        after,
        expected_field,
        allowed_fields,
        prefix_bytes_verified,
        allowed_pdf_changes_verified,
    } = evidence;
    if previous.binding != next.binding {
        return Err(Error::WrongBinding);
    }
    if previous.version == 0 || previous.version.checked_add(1) != Some(next.version) {
        return Err(Error::WrongRevision);
    }
    if previous.digest != expected_previous_digest || previous.digest == next.digest {
        return Err(Error::WrongDigest);
    }
    if previous.byte_len == 0 || next.byte_len <= previous.byte_len || !prefix_bytes_verified {
        return Err(Error::NonIncremental);
    }
    if !allowed_pdf_changes_verified {
        return Err(Error::Unverified);
    }
    let allowed: BTreeSet<_> = allowed_fields.iter().copied().collect();
    if allowed.len() != allowed_fields.len()
        || allowed.len() > 512
        || !allowed.contains(&expected_field)
        || before.len() >= 512
        || after.len() != before.len() + 1
    {
        return Err(Error::UnexpectedFields);
    }
    let mut seen = BTreeSet::new();
    for (old, current) in before.iter().zip(after) {
        if !seen.insert(old.field) || !allowed.contains(&old.field) || old.field == expected_field {
            return Err(Error::UnexpectedFields);
        }
        if old != current
            || old.integrity != Integrity::Valid
            || old.signed_revision == 0
            || old.signed_revision > previous.version
            || old.signed_revision_len == 0
            || old.signed_revision_len > previous.byte_len
        {
            return Err(Error::Unverified);
        }
    }
    let last = after.last().ok_or(Error::UnexpectedFields)?;
    if last.field != expected_field || last.signed_revision != next.version {
        return Err(Error::UnexpectedFields);
    }
    if last.integrity != Integrity::Valid || last.signed_revision_len != next.byte_len {
        return Err(Error::Unverified);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    fn id<T: TryFrom<Uuid>>(n: u128) -> T {
        T::try_from(Uuid::from_u128(n)).ok().unwrap()
    }

    #[test]
    fn validates_expected_append_and_rejects_changed_business_snapshot() {
        let binding = Binding {
            scope: CompanyScope {
                tenant: id(1),
                company: id(2),
            },
            envelope: id(3),
            document: id(4),
            business_snapshot_hash: [1; 32],
        };
        let prev = Artifact {
            binding,
            version: 1,
            digest: [2; 32],
            byte_len: 100,
        };
        let next = Artifact {
            binding,
            version: 2,
            digest: [3; 32],
            byte_len: 150,
        };
        let field = id(5);
        let signed = Signature {
            field,
            signed_revision: 2,
            integrity: Integrity::Valid,
            signature_digest: [10; 32],
            certificate_fingerprint: [11; 32],
            signed_revision_len: 150,
        };
        assert_eq!(
            validate_append(
                prev,
                next,
                AppendEvidence {
                    expected_previous_digest: prev.digest,
                    before: &[],
                    after: &[signed],
                    expected_field: field,
                    allowed_fields: &[field],
                    prefix_bytes_verified: true,
                    allowed_pdf_changes_verified: true,
                },
            ),
            Ok(())
        );
        let changed = Artifact {
            binding: Binding {
                business_snapshot_hash: [9; 32],
                ..binding
            },
            ..next
        };
        assert_eq!(
            validate_append(
                prev,
                changed,
                AppendEvidence {
                    expected_previous_digest: prev.digest,
                    before: &[],
                    after: &[signed],
                    expected_field: field,
                    allowed_fields: &[field],
                    prefix_bytes_verified: true,
                    allowed_pdf_changes_verified: true,
                },
            ),
            Err(Error::WrongBinding)
        );
        assert_eq!(
            validate_append(
                prev,
                next,
                AppendEvidence {
                    expected_previous_digest: prev.digest,
                    before: &[],
                    after: &[signed],
                    expected_field: field,
                    allowed_fields: &[field],
                    prefix_bytes_verified: false,
                    allowed_pdf_changes_verified: true,
                },
            ),
            Err(Error::NonIncremental)
        );
        assert_eq!(
            validate_append(
                prev,
                next,
                AppendEvidence {
                    expected_previous_digest: prev.digest,
                    before: &[],
                    after: &[signed],
                    expected_field: field,
                    allowed_fields: &[field],
                    prefix_bytes_verified: true,
                    allowed_pdf_changes_verified: false,
                },
            ),
            Err(Error::Unverified)
        );
    }

    #[test]
    fn does_not_accept_invalid_or_replaced_prior_signature() {
        let binding = Binding {
            scope: CompanyScope {
                tenant: id(1),
                company: id(2),
            },
            envelope: id(3),
            document: id(4),
            business_snapshot_hash: [1; 32],
        };
        let prev = Artifact {
            binding,
            version: 2,
            digest: [2; 32],
            byte_len: 150,
        };
        let next = Artifact {
            binding,
            version: 3,
            digest: [3; 32],
            byte_len: 200,
        };
        let first = Signature {
            field: id(5),
            signed_revision: 2,
            integrity: Integrity::Valid,
            signature_digest: [10; 32],
            certificate_fingerprint: [11; 32],
            signed_revision_len: 150,
        };
        let second = Signature {
            field: id(6),
            signed_revision: 3,
            integrity: Integrity::Valid,
            signature_digest: [10; 32],
            certificate_fingerprint: [11; 32],
            signed_revision_len: 200,
        };
        let allowed = [first.field, second.field];
        assert_eq!(
            validate_append(
                prev,
                next,
                AppendEvidence {
                    expected_previous_digest: prev.digest,
                    before: &[first],
                    after: &[first, second],
                    expected_field: second.field,
                    allowed_fields: &allowed,
                    prefix_bytes_verified: true,
                    allowed_pdf_changes_verified: true,
                },
            ),
            Ok(())
        );
        let invalid = Signature {
            integrity: Integrity::Indeterminate,
            ..first
        };
        assert_eq!(
            validate_append(
                prev,
                next,
                AppendEvidence {
                    expected_previous_digest: prev.digest,
                    before: &[first],
                    after: &[invalid, second],
                    expected_field: second.field,
                    allowed_fields: &allowed,
                    prefix_bytes_verified: true,
                    allowed_pdf_changes_verified: true,
                },
            ),
            Err(Error::Unverified)
        );
        assert_eq!(
            validate_append(
                prev,
                next,
                AppendEvidence {
                    expected_previous_digest: prev.digest,
                    before: &[first],
                    after: &[first, second],
                    expected_field: second.field,
                    allowed_fields: &[first.field],
                    prefix_bytes_verified: true,
                    allowed_pdf_changes_verified: true,
                },
            ),
            Err(Error::UnexpectedFields)
        );
    }
}
