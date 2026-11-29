//! E22 verification from an independently trusted checkpoint to a pinned head.
//! A database-provided checkpoint alone is not independent trust evidence.
use crate::{Event, Head, IntegrityError};
use uuid::Uuid;

pub fn verify_segment(
    tenant: Uuid,
    start: Head,
    events: impl IntoIterator<Item = Event>,
    expected: Head,
) -> Result<(), IntegrityError> {
    if start.sequence < 0
        || expected.sequence < start.sequence
        || (start.sequence == 0 && start.digest != [0; 32])
    {
        return Err(IntegrityError::HeadMismatch);
    }
    let mut head = start;
    for event in events {
        if event.tenant != tenant {
            return Err(IntegrityError::WrongTenant);
        }
        if head.sequence.checked_add(1) != Some(event.sequence) {
            return Err(IntegrityError::Gap);
        }
        if event.previous != head.digest {
            return Err(IntegrityError::PreviousMismatch);
        }
        if event.calculate_digest() != event.digest {
            return Err(IntegrityError::DigestMismatch);
        }
        head = Head {
            sequence: event.sequence,
            digest: event.digest,
        };
    }
    if head != expected {
        return Err(IntegrityError::HeadMismatch);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pinned_checkpoint_detects_rewrite_and_truncation() {
        let tenant = Uuid::from_u128(1);
        let start = Head {
            sequence: 9,
            digest: [7; 32],
        };
        let mut event = Event {
            tenant,
            company: Uuid::from_u128(2),
            id: Uuid::from_u128(3),
            actor: Uuid::from_u128(4),
            command: Uuid::from_u128(5),
            correlation: Uuid::from_u128(6),
            resource: Uuid::from_u128(7),
            sequence: 10,
            unix_micros: 100,
            action: "AUDIT_READ".into(),
            previous: start.digest,
            digest: [0; 32],
        };
        event.digest = event.calculate_digest();
        let end = Head {
            sequence: 10,
            digest: event.digest,
        };
        assert_eq!(verify_segment(tenant, start, [event.clone()], end), Ok(()));
        assert_eq!(
            verify_segment(tenant, start, [], end),
            Err(IntegrityError::HeadMismatch)
        );
        event.action = "WAIVER_REVOKED".into();
        assert_eq!(
            verify_segment(tenant, start, [event.clone()], end),
            Err(IntegrityError::DigestMismatch)
        );
        event.digest = event.calculate_digest();
        assert_eq!(
            verify_segment(tenant, start, [event], end),
            Err(IntegrityError::HeadMismatch)
        );
    }
}
