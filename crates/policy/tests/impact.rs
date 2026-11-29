use finance_policy::impact::{Action, DossierSnapshot, Error, State, classify};
use finance_shared::ids::{CompanyId, CompanyScope, DossierId, ResourceId, RevisionId, TenantId};
use uuid::Uuid;

fn id(n: u128) -> Uuid {
    Uuid::from_u128(n)
}

fn scope(n: u128) -> CompanyScope {
    CompanyScope {
        tenant: TenantId::try_from(id(1)).unwrap(),
        company: CompanyId::try_from(id(n)).unwrap(),
    }
}

fn snapshot(n: u128, state: State) -> DossierSnapshot {
    DossierSnapshot {
        scope: scope(2),
        dossier: DossierId::try_from(id(n)).unwrap(),
        revision: RevisionId::try_from(id(n + 100)).unwrap(),
        policy: ResourceId::try_from(id(3)).unwrap(),
        state,
    }
}

#[test]
fn policy_change_preserves_sealed_and_external_history() {
    let cases = [
        (State::Draft, Action::ReevaluateOpenRevision),
        (State::Processing, Action::ReevaluateOpenRevision),
        (State::Reviewable, Action::ReevaluateOpenRevision),
        (State::Ready, Action::ReconcileAndReviseSealed),
        (State::Exported, Action::ReconcileAndReviseSealed),
        (State::HandedOff, Action::ReconcileExternalHandoff),
        (State::AccountingReview, Action::ReconcileExternalHandoff),
        (State::Accepted, Action::PreserveTerminalHistory),
        (State::Cancelled, Action::PreserveTerminalHistory),
        (State::Returned, Action::ReconcileAndReviseSealed),
        (State::NeedsInput, Action::ReevaluateOpenRevision),
    ];
    let dossiers: Vec<_> = cases
        .iter()
        .enumerate()
        .map(|(i, (state, _))| snapshot(i as u128 + 10, *state))
        .collect();
    let results = classify(scope(2), dossiers[0].policy, &dossiers).unwrap();
    for (impact, (_, expected)) in results.iter().zip(cases) {
        assert_eq!(impact.action, expected);
    }
}

#[test]
fn duplicate_or_cross_company_inventory_fails_closed() {
    let a = snapshot(10, State::Draft);
    let mut foreign = snapshot(11, State::Ready);
    foreign.scope = scope(9);
    assert_eq!(
        classify(a.scope, a.policy, &[a, foreign]),
        Err(Error::ScopeMismatch)
    );
    assert_eq!(
        classify(a.scope, a.policy, &[a, a]),
        Err(Error::DuplicateDossier)
    );
    let mut unrelated = snapshot(12, State::Draft);
    unrelated.policy = ResourceId::try_from(id(4)).unwrap();
    assert!(
        classify(a.scope, a.policy, &[unrelated])
            .unwrap()
            .is_empty()
    );
}
