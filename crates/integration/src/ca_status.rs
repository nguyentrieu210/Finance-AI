//! Finance Sign external transaction transition rules (SIGN-064, SIGN-069).
//! These are domain proposals only. A repository must atomically check scope,
//! authorization, idempotency, evidence, fence, and artifact head before writing.
//! This module neither signs PDFs nor validates certificates or callbacks.

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum State {
    Prepared,
    AuthorizationRequired,
    Submitted,
    Pending,
    Unknown,
    SignatureReceived,
    Validating,
    Succeeded,
    Failed,
    Cancelled,
    Expired,
}

/// Provider observations must originate from authenticated, correlated sources.
/// In particular, a timeout is never an authoritative no-signature observation.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Event {
    RequireAuthorization,
    DispatchRecorded,
    ProviderPending,
    Timeout,
    ProviderSignatureReceived,
    AuthoritativeNoSignature,
    BeginValidation,
    ValidationRejectedAndQuarantined,
    CancelBeforeDispatch,
    ExpireBeforeDispatch,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Observation {
    Transition(State),
    EvidenceOnly,
    Conflict,
}

pub fn observe(state: State, event: Event) -> Observation {
    use Event as E;
    use Observation as O;
    use State as S;
    match (state, event) {
        (S::Prepared, E::RequireAuthorization) => O::Transition(S::AuthorizationRequired),
        (S::AuthorizationRequired, E::DispatchRecorded) => O::Transition(S::Submitted),
        (S::Submitted | S::Pending | S::Unknown, E::ProviderPending) => O::Transition(S::Pending),
        (S::Submitted | S::Pending | S::Unknown, E::Timeout) => O::Transition(S::Unknown),
        (S::Submitted | S::Pending | S::Unknown, E::ProviderSignatureReceived) => {
            O::Transition(S::SignatureReceived)
        }
        (S::Submitted | S::Pending | S::Unknown, E::AuthoritativeNoSignature) => {
            O::Transition(S::Failed)
        }
        (S::SignatureReceived, E::BeginValidation) => O::Transition(S::Validating),
        (S::Validating, E::ValidationRejectedAndQuarantined) => O::Transition(S::Failed),
        (S::Prepared | S::AuthorizationRequired, E::CancelBeforeDispatch) => {
            O::Transition(S::Cancelled)
        }
        (S::Prepared | S::AuthorizationRequired, E::ExpireBeforeDispatch) => {
            O::Transition(S::Expired)
        }
        (
            S::Succeeded | S::Failed | S::Cancelled | S::Expired,
            E::ProviderSignatureReceived | E::AuthoritativeNoSignature | E::ProviderPending,
        ) => O::EvidenceOnly,
        _ => O::Conflict,
    }
}

/// A pending/unknown request must retain ownership of its artifact head
/// even if the local lease expires. A received signature also blocks until
/// its validation and durable disposition are resolved.
pub fn blocks_competing_signature(state: State) -> bool {
    matches!(
        state,
        State::Prepared
            | State::AuthorizationRequired
            | State::Submitted
            | State::Pending
            | State::Unknown
            | State::SignatureReceived
            | State::Validating
    )
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct ArtifactHead {
    pub version: u64,
    pub sha256: [u8; 32],
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Finalization {
    CommitCandidate,
    PreserveEvidenceOnly,
    Refuse,
}

/// Determines whether a validated result may be proposed for CAS. Calling
/// this function does not establish any validation evidence or commit a head.
pub fn finalize_candidate(
    state: State,
    expected: ArtifactHead,
    current: ArtifactHead,
    expected_fence: u64,
    current_fence: u64,
    active_obligation: bool,
    validated_incremental_update: bool,
) -> Finalization {
    if state != State::Validating || !validated_incremental_update || expected_fence == 0 {
        return Finalization::Refuse;
    }
    if expected != current || expected_fence != current_fence || !active_obligation {
        return Finalization::PreserveEvidenceOnly;
    }
    Finalization::CommitCandidate
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn timeout_does_not_allow_cancel_or_competing_request() {
        assert_eq!(
            observe(State::Submitted, Event::Timeout),
            Observation::Transition(State::Unknown)
        );
        assert!(blocks_competing_signature(State::Unknown));
        assert_eq!(
            observe(State::Unknown, Event::CancelBeforeDispatch),
            Observation::Conflict
        );
        assert_eq!(
            observe(State::Unknown, Event::DispatchRecorded),
            Observation::Conflict
        );
        assert_eq!(
            observe(State::Unknown, Event::ProviderSignatureReceived),
            Observation::Transition(State::SignatureReceived)
        );
    }

    #[test]
    fn late_result_cannot_reopen_cancelled_transaction() {
        assert_eq!(
            observe(State::Cancelled, Event::ProviderSignatureReceived),
            Observation::EvidenceOnly
        );
    }

    #[test]
    fn stale_artifact_or_fence_preserves_evidence() {
        let head = ArtifactHead {
            version: 1,
            sha256: [1; 32],
        };
        let next = ArtifactHead {
            version: 2,
            sha256: [2; 32],
        };
        assert_eq!(
            finalize_candidate(State::Validating, head, next, 1, 1, true, true),
            Finalization::PreserveEvidenceOnly
        );
        assert_eq!(
            finalize_candidate(State::Validating, head, head, 1, 2, true, true),
            Finalization::PreserveEvidenceOnly
        );
        assert_eq!(
            finalize_candidate(State::Validating, head, head, 1, 1, false, true),
            Finalization::PreserveEvidenceOnly
        );
        assert_eq!(
            finalize_candidate(State::Validating, head, head, 1, 1, true, false),
            Finalization::Refuse
        );
        assert_eq!(
            finalize_candidate(State::Validating, head, head, 1, 1, true, true),
            Finalization::CommitCandidate
        );
    }
}
