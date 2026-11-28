//! Read-only impact classification of already-authorized dossier snapshots.
//! Never changes a dossier, releases a hold, or rewrites a sealed snapshot.
use finance_shared::ids::{CompanyScope, DossierId, ResourceId, RevisionId};
use std::collections::BTreeSet;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum State {
    Draft,
    Processing,
    NeedsInput,
    Reviewable,
    Ready,
    Exported,
    HandedOff,
    AccountingReview,
    Accepted,
    Returned,
    Cancelled,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct DossierSnapshot {
    pub scope: CompanyScope,
    pub dossier: DossierId,
    pub revision: RevisionId,
    pub policy: ResourceId,
    pub state: State,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Action {
    ReevaluateOpenRevision,
    ReconcileAndReviseSealed,
    ReconcileExternalHandoff,
    PreserveTerminalHistory,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Impact {
    pub dossier: DossierId,
    pub revision: RevisionId,
    pub action: Action,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Error {
    ScopeMismatch,
    DuplicateDossier,
    Limit,
}

/// The caller must enforce authorization and load all relevant current
/// snapshots. This function cannot assert that the inventory is complete.
pub fn classify(
    scope: CompanyScope,
    superseded_policy: ResourceId,
    dossiers: &[DossierSnapshot],
) -> Result<Vec<Impact>, Error> {
    if dossiers.len() > 10_000 {
        return Err(Error::Limit);
    }
    let mut seen = BTreeSet::new();
    let mut impacts = Vec::new();
    for d in dossiers {
        if d.scope != scope {
            return Err(Error::ScopeMismatch);
        }
        if !seen.insert(d.dossier) {
            return Err(Error::DuplicateDossier);
        }
        if d.policy != superseded_policy {
            continue;
        }
        let action = match d.state {
            State::Draft | State::Processing | State::NeedsInput | State::Reviewable => {
                Action::ReevaluateOpenRevision
            }
            State::Ready | State::Exported | State::Returned => Action::ReconcileAndReviseSealed,
            State::HandedOff | State::AccountingReview => Action::ReconcileExternalHandoff,
            State::Accepted | State::Cancelled => Action::PreserveTerminalHistory,
        };
        impacts.push(Impact {
            dossier: d.dossier,
            revision: d.revision,
            action,
        });
    }
    impacts.sort_by_key(|impact| impact.dossier);
    Ok(impacts)
}
