//! Read-only assessment of conditional document requirements.
use finance_shared::ids::{CompanyScope, RevisionId, ResourceId};
use std::collections::BTreeSet;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Applicability { Required, Optional, NotApplicable, Unknown }
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Outcome { Satisfied, Missing, Optional, NotApplicable, Unknown }
pub struct Requirement<'a> {
    pub alternatives: &'a [&'a str],
    pub minimum: usize,
    pub applicability: Applicability,
}
/// Must be loaded from the scoped verified document projection, not a client flag.
pub struct Evidence<'a> {
    pub scope: CompanyScope,
    pub revision: RevisionId,
    pub id: ResourceId,
    pub category: &'a str,
    pub clean: bool,
    pub confirmed: bool,
}
pub fn assess(scope: CompanyScope, revision: RevisionId, requirement: &Requirement<'_>, evidence: &[Evidence<'_>]) -> Outcome {
    if requirement.alternatives.is_empty() || requirement.alternatives.len() > 64 || requirement.minimum == 0 || requirement.minimum > 64 || evidence.len() > 5000 {
        return Outcome::Unknown;
    }
    match requirement.applicability {
        Applicability::Unknown => return Outcome::Unknown,
        Applicability::NotApplicable => return Outcome::NotApplicable,
        _ => {}
    }
    let mut matching = BTreeSet::new();
    for item in evidence {
        if item.scope == scope && item.revision == revision && item.clean && item.confirmed
            && requirement.alternatives.contains(&item.category) {
            matching.insert(item.id);
        }
    }
    if matching.len() >= requirement.minimum { Outcome::Satisfied }
    else if requirement.applicability == Applicability::Optional { Outcome::Optional }
    else { Outcome::Missing }
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;
    #[test]
    fn ignores_foreign_unverified_and_duplicate_evidence() {
        let scope = CompanyScope { tenant: Uuid::from_u128(1).try_into().unwrap(), company: Uuid::from_u128(2).try_into().unwrap() };
        let revision = Uuid::from_u128(3).try_into().unwrap();
        let mut requirement = Requirement { alternatives: &["contract", "quote"], minimum: 2, applicability: Applicability::Required };
        let make = |confirmed, company| Evidence { scope: CompanyScope { company: Uuid::from_u128(company).try_into().unwrap(), ..scope }, revision, id: Uuid::from_u128(4).try_into().unwrap(), category: "quote", clean: true, confirmed };
        assert_eq!(assess(scope, revision, &requirement, &[make(true,2),make(true,2),make(true,5),make(false,2)]), Outcome::Missing);
        requirement.minimum = 1;
        assert_eq!(assess(scope, revision, &requirement, &[make(true,2)]), Outcome::Satisfied);
        requirement.applicability = Applicability::Unknown;
        assert_eq!(assess(scope, revision, &requirement, &[make(true,2)]), Outcome::Unknown);
    }
}
