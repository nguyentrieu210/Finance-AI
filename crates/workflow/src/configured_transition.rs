//! Company configuration can restrict existing state transitions, never bypass them.
use crate::{Command, Guards, State, transition};
use finance_shared::ids::CompanyScope;

pub struct Restriction<'a> {
    pub scope: CompanyScope,
    pub version: u64,
    pub allowed: &'a [(State, Command)],
}

/// The caller loads the pinned authorized policy. The underlying transition
/// still enforces every existing invariant, including independent review.
pub fn propose(
    scope: CompanyScope,
    policy: &Restriction<'_>,
    state: State,
    command: Command,
    guards: &Guards,
) -> Option<State> {
    if policy.scope != scope
        || policy.version == 0
        || policy.allowed.len() > 128
        || !policy.allowed.contains(&(state, command))
    {
        return None;
    }
    transition(state, command, guards)
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[test]
    fn configuration_cannot_bypass_core_guards() {
        let scope = CompanyScope {
            tenant: Uuid::from_u128(1).try_into().unwrap(),
            company: Uuid::from_u128(2).try_into().unwrap(),
        };
        let policy = Restriction {
            scope,
            version: 1,
            allowed: &[(State::Reviewable, Command::Ready)],
        };
        let mut guards = Guards {
            authorized: true,
            current_revision: true,
            complete: true,
            verified: true,
            rules_pass: true,
            snapshot_current: true,
            ..Default::default()
        };
        assert_eq!(
            propose(scope, &policy, State::Reviewable, Command::Ready, &guards),
            None
        );
        guards.reserved = true;
        assert_eq!(
            propose(scope, &policy, State::Reviewable, Command::Ready, &guards),
            Some(State::Ready)
        );
        assert_eq!(
            propose(scope, &policy, State::Draft, Command::Ready, &guards),
            None
        );
    }
}
