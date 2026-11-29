//! Ordered, supplemental approvals; never a substitute for core review guards.
//! All facts, assignments and receipts must come from trusted locked repositories.
use finance_shared::money::Money;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use uuid::Uuid;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DepartmentMode {
    Dossier,
    Fixed,
    Company,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Stage {
    pub code: String,
    pub name: String,
    pub position_id: Uuid,
    pub department_mode: DepartmentMode,
    pub department_id: Option<Uuid>,
    pub minimum: Option<Money>,
}

pub fn valid(stages: &[Stage]) -> bool {
    let mut codes = BTreeSet::new();
    stages.len() <= 16
        && stages.iter().all(|s| {
            !s.code.is_empty()
                && s.code.len() <= 64
                && s.code.as_bytes()[0].is_ascii_uppercase()
                && s.code
                    .bytes()
                    .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')
                && codes.insert(&s.code)
                && !s.name.trim().is_empty()
                && s.name.len() <= 200
                && !s.name.chars().any(char::is_control)
                && !s.position_id.is_nil()
                && match s.department_mode {
                    DepartmentMode::Fixed => s.department_id.is_some_and(|id| !id.is_nil()),
                    _ => s.department_id.is_none(),
                }
                && s.minimum
                    .is_none_or(|m| m.amount.decimal() >= Default::default())
        })
}

/// Select required stages in configured order. Unknown amount or currency
/// mismatch blocks selection, rather than skipping a threshold.
#[derive(Debug, Eq, PartialEq)]
pub enum Error {
    Invalid,
    UnknownFacts,
    Ineligible,
    OutOfOrder,
    Rejected,
}
pub fn required<'a>(
    stages: &'a [Stage],
    amount: Option<Money>,
    department: Option<Uuid>,
) -> Result<Vec<&'a Stage>, Error> {
    if !valid(stages) {
        return Err(Error::Invalid);
    }
    let mut result = Vec::new();
    for stage in stages {
        if let Some(min) = stage.minimum {
            let value = amount.ok_or(Error::UnknownFacts)?;
            if value.currency != min.currency || value.amount.decimal() < Default::default() {
                return Err(Error::UnknownFacts);
            }
            if value.amount.decimal() < min.amount.decimal() {
                continue;
            }
        }
        if stage.department_mode == DepartmentMode::Dossier
            && department.is_none_or(|id| id.is_nil())
        {
            return Err(Error::UnknownFacts);
        }
        result.push(stage);
    }
    Ok(result)
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Binding {
    pub tenant: Uuid,
    pub company: Uuid,
    pub dossier: Uuid,
    pub revision: Uuid,
    pub configuration: Uuid,
    pub facts_digest: [u8; 32],
}
pub struct Candidate {
    pub tenant: Uuid,
    pub company: Uuid,
    pub actor: Uuid,
    pub position_id: Uuid,
    pub department_id: Uuid,
    pub membership_active: bool,
    pub assignment_active: bool,
    pub position_active: bool,
    pub department_active: bool,
    pub core_finance_approver: bool,
    pub assigned_to_stage: bool,
    pub scoped_approval_grant: bool,
}
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Decision {
    Approve,
    Return,
    Reject,
}
pub struct Receipt<'a> {
    pub binding: Binding,
    pub code: &'a str,
    pub actor: Uuid,
    pub decision: Decision,
}
/// Recheck candidate's live grants before permitting a new decision. A receipt
/// is evidence of a recorded decision, not an authorization to mutate a dossier.
pub fn next<'a>(
    binding: Binding,
    owner: Uuid,
    required: &[&'a Stage],
    receipts: &[Receipt<'_>],
) -> Result<Option<&'a Stage>, Error> {
    if owner.is_nil() || receipts.len() > required.len() {
        return Err(Error::Invalid);
    }
    let mut seen = BTreeSet::from([owner]);
    for (receipt, stage) in receipts.iter().zip(required) {
        if receipt.binding != binding
            || receipt.code != stage.code
            || receipt.actor.is_nil()
            || !seen.insert(receipt.actor)
        {
            return Err(Error::OutOfOrder);
        }
        if receipt.decision != Decision::Approve {
            return Err(Error::Rejected);
        }
    }
    Ok(required.get(receipts.len()).copied())
}
pub fn eligible(
    binding: Binding,
    owner: Uuid,
    department: Option<Uuid>,
    stage: &Stage,
    candidate: &Candidate,
    prior: &[Receipt<'_>],
) -> Result<(), Error> {
    let dept = match stage.department_mode {
        DepartmentMode::Dossier => department,
        DepartmentMode::Fixed => stage.department_id,
        DepartmentMode::Company => Some(candidate.department_id),
    };
    if candidate.tenant != binding.tenant
        || candidate.company != binding.company
        || candidate.actor.is_nil()
        || candidate.actor == owner
        || prior.iter().any(|r| r.actor == candidate.actor)
        || candidate.position_id != stage.position_id
        || candidate.department_id.is_nil()
        || dept != Some(candidate.department_id)
        || !candidate.membership_active
        || !candidate.assignment_active
        || !candidate.position_active
        || !candidate.department_active
        || !candidate.core_finance_approver
        || !candidate.assigned_to_stage
        || !candidate.scoped_approval_grant
    {
        return Err(Error::Ineligible);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use finance_shared::money::{Amount, Currency};
    fn id(n: u128) -> Uuid {
        Uuid::from_u128(n)
    }
    fn money(n: &str, c: &str) -> Money {
        Money {
            amount: Amount::parse(n).unwrap(),
            currency: Currency::parse(c).unwrap(),
        }
    }
    fn stage(code: &str, minimum: Option<Money>) -> Stage {
        Stage {
            code: code.into(),
            name: code.into(),
            position_id: id(10),
            department_mode: DepartmentMode::Dossier,
            department_id: None,
            minimum,
        }
    }
    #[test]
    fn ordered_thresholds_do_not_skip_unknown_values() {
        let stages = [
            stage("MANAGER", None),
            stage("DIRECTOR", Some(money("100", "VND"))),
        ];
        assert_eq!(
            required(&stages, Some(money("99.99999999", "VND")), Some(id(20)))
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            required(&stages, Some(money("100", "VND")), Some(id(20)))
                .unwrap()
                .len(),
            2
        );
        assert_eq!(
            required(&stages, None, Some(id(20))),
            Err(Error::UnknownFacts)
        );
        assert_eq!(
            required(&stages, Some(money("100", "USD")), Some(id(20))),
            Err(Error::UnknownFacts)
        );
        assert_eq!(
            required(&stages, Some(money("100", "VND")), None),
            Err(Error::UnknownFacts)
        );
    }
    #[test]
    fn decision_chain_is_revision_bound_and_independent() {
        let stages = [stage("MANAGER", None), stage("DIRECTOR", None)];
        let chain = required(&stages, None, Some(id(20))).unwrap();
        let binding = Binding {
            tenant: id(1),
            company: id(2),
            dossier: id(3),
            revision: id(4),
            configuration: id(5),
            facts_digest: [7; 32],
        };
        let owner = id(6);
        let mut candidate = Candidate {
            tenant: id(1),
            company: id(2),
            actor: id(7),
            position_id: id(10),
            department_id: id(20),
            membership_active: true,
            assignment_active: true,
            position_active: true,
            department_active: true,
            core_finance_approver: true,
            assigned_to_stage: true,
            scoped_approval_grant: true,
        };
        assert_eq!(
            next(binding, owner, &chain, &[]).unwrap().unwrap().code,
            "MANAGER"
        );
        assert_eq!(
            eligible(binding, owner, Some(id(20)), chain[0], &candidate, &[]),
            Ok(())
        );
        candidate.actor = owner;
        assert_eq!(
            eligible(binding, owner, Some(id(20)), chain[0], &candidate, &[]),
            Err(Error::Ineligible)
        );
        candidate.actor = id(7);
        candidate.scoped_approval_grant = false;
        assert_eq!(
            eligible(binding, owner, Some(id(20)), chain[0], &candidate, &[]),
            Err(Error::Ineligible)
        );
        candidate.scoped_approval_grant = true;
        let mut receipts = [Receipt {
            binding,
            code: "MANAGER",
            actor: id(7),
            decision: Decision::Approve,
        }];
        assert_eq!(
            next(binding, owner, &chain, &receipts)
                .unwrap()
                .unwrap()
                .code,
            "DIRECTOR"
        );
        assert_eq!(
            eligible(
                binding,
                owner,
                Some(id(20)),
                chain[1],
                &candidate,
                &receipts
            ),
            Err(Error::Ineligible)
        );
        receipts[0].binding.revision = id(99);
        assert_eq!(
            next(binding, owner, &chain, &receipts),
            Err(Error::OutOfOrder)
        );
        receipts[0].binding = binding;
        receipts[0].decision = Decision::Return;
        assert_eq!(
            next(binding, owner, &chain, &receipts),
            Err(Error::Rejected)
        );
    }
}
