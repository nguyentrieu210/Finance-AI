//! Supplemental SIGN-013/014/015/053 authority checks. All grants, identity facts and
//! resource attributes must be loaded by the trusted existing permissions
//! repository in the command transaction. Does not grant financial approval.
use finance_shared::{
    contracts::{CommandContext, Principal},
    ids::{ActorId, CompanyScope, ResourceId, ResourceScope},
    money::Money,
};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Purpose {
    Approve,
    ElectronicSign,
    DigitalSign,
    UseOrganizationStamp,
    Publish,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Boundary {
    pub company: CompanyScope,
    pub document_type: ResourceId,
    pub department: Option<ResourceId>,
    pub maximum: Option<Money>,
}

impl Boundary {
    fn subset_of(self, parent: Self) -> bool {
        self.company == parent.company
            && self.document_type == parent.document_type
            && (parent.department.is_none() || self.department == parent.department)
            && match (self.maximum, parent.maximum) {
                (None, None) => true,
                (Some(child), Some(limit)) => {
                    child.currency == limit.currency
                        && child.amount.decimal() >= Default::default()
                        && child.amount.decimal() <= limit.amount.decimal()
                }
                _ => false,
            }
    }

    fn permits(self, facts: Facts) -> bool {
        if self.company != facts.company
            || self.document_type != facts.document_type
            || self
                .department
                .is_some_and(|id| Some(id) != facts.department)
        {
            return false;
        }
        match (self.maximum, facts.amount) {
            (None, None) => true,
            (Some(limit), Some(amount)) => {
                limit.currency == amount.currency
                    && amount.amount.decimal() >= Default::default()
                    && limit.amount.decimal() >= amount.amount.decimal()
            }
            // A missing financial amount or amount limit is not unlimited authority.
            _ => false,
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Facts {
    pub company: CompanyScope,
    pub document_type: ResourceId,
    pub department: Option<ResourceId>,
    pub amount: Option<Money>,
    pub owner: ActorId,
    pub assignee: ActorId,
    pub policy: ResourceId,
    pub obligation: ResourceId,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Grant {
    pub id: ResourceId,
    pub actor: ActorId,
    pub policy: ResourceId,
    pub purpose: Purpose,
    pub boundary: Boundary,
    pub active: bool,
    pub starts: i64,
    pub ends: i64,
    pub delegable: bool,
}

impl Grant {
    fn current(self, facts: Facts, purpose: Purpose, now: i64) -> bool {
        self.active
            && self.starts <= now
            && now < self.ends
            && self.policy == facts.policy
            && self.purpose == purpose
            && self.boundary.permits(facts)
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Delegation {
    pub id: ResourceId,
    pub source_grant: ResourceId,
    pub grantor: ActorId,
    pub delegate: ActorId,
    pub policy: ResourceId,
    pub purpose: Purpose,
    pub boundary: Boundary,
    pub starts: i64,
    pub ends: i64,
    pub revoked: bool,
    pub approved_by: ActorId,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Receipt {
    pub actor: ActorId,
    pub represented: ActorId,
    pub grant: ResourceId,
    pub delegation: Option<ResourceId>,
    pub obligation: ResourceId,
    pub policy: ResourceId,
    pub purpose: Purpose,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Denial {
    Scope,
    Inactive,
    Authority,
    Assignment,
    SelfApproval,
    Delegation,
    Credential,
}

pub struct Evaluation<'a> {
    pub context: &'a CommandContext,
    pub facts: Facts,
    pub purpose: Purpose,
    pub actor_membership_active: bool,
    pub represented_membership_active: bool,
    pub source_grant: Grant,
    pub delegation: Option<Delegation>,
    // Server-verified owner of the actual signing credential. A delegate
    // never signs using the grantor's personal key.
    pub credential_actor: Option<ActorId>,
    // Existing scoped permission, segregation-of-duties and policy checks.
    pub base_permission_passed: bool,
}

impl Evaluation<'_> {
    pub fn evaluate(&self) -> Result<Receipt, Denial> {
        let f = self.facts;
        let Principal::User(actor) = self.context.actor else {
            return Err(Denial::Scope);
        };
        if self.context.scope != ResourceScope::Company(f.company) {
            return Err(Denial::Scope);
        }
        if !self.actor_membership_active || !self.represented_membership_active {
            return Err(Denial::Inactive);
        }
        let now = self.context.occurred_at.timestamp();
        let g = self.source_grant;
        if !self.base_permission_passed || !g.current(f, self.purpose, now) {
            return Err(Denial::Authority);
        }
        if g.actor != f.assignee {
            return Err(Denial::Assignment);
        }
        if self.purpose == Purpose::Approve && (actor == f.owner || f.assignee == f.owner) {
            return Err(Denial::SelfApproval);
        }
        let delegation = match self.delegation {
            None if actor == f.assignee => None,
            Some(d)
                if g.delegable
                    && actor != f.assignee
                    && !d.revoked
                    && d.source_grant == g.id
                    && d.grantor == f.assignee
                    && d.delegate == actor
                    && d.approved_by != d.grantor
                    && d.approved_by != actor
                    && d.policy == f.policy
                    && d.purpose == self.purpose
                    && d.starts >= g.starts
                    && d.ends <= g.ends
                    && d.starts <= now
                    && now < d.ends
                    && d.boundary.subset_of(g.boundary)
                    && d.boundary.permits(f) =>
            {
                Some(d.id)
            }
            _ => return Err(Denial::Delegation),
        };
        // Organization credential flows require their own validated legal
        // authority, rather than accepting a grantor's personal credential.
        if self.purpose == Purpose::DigitalSign && self.credential_actor != Some(actor) {
            return Err(Denial::Credential);
        }
        Ok(Receipt {
            actor,
            represented: f.assignee,
            grant: g.id,
            delegation,
            obligation: f.obligation,
            policy: f.policy,
            purpose: self.purpose,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use finance_shared::money::{Amount, Currency};
    use uuid::Uuid;
    fn money(value: &str, currency: &str) -> Money {
        Money {
            amount: Amount::parse(value).unwrap(),
            currency: Currency::parse(currency).unwrap(),
        }
    }
    fn key<T: TryFrom<Uuid>>(n: u128) -> T {
        T::try_from(Uuid::from_u128(n)).ok().unwrap()
    }
    #[test]
    fn boundaries_do_not_expand_amount_currency_or_company() {
        let company = CompanyScope {
            tenant: key(1),
            company: key(2),
        };
        let facts = Facts {
            company,
            document_type: key(3),
            department: Some(key(4)),
            amount: Some(money("100", "VND")),
            owner: key(5),
            assignee: key(6),
            policy: key(7),
            obligation: key(8),
        };
        let b = Boundary {
            company,
            document_type: facts.document_type,
            department: facts.department,
            maximum: Some(money("100", "VND")),
        };
        assert!(b.permits(facts));
        assert!(!b.permits(Facts {
            amount: Some(money("100.00000001", "VND")),
            ..facts
        }));
        assert!(!b.permits(Facts {
            amount: Some(money("1", "USD")),
            ..facts
        }));
        assert!(!b.permits(Facts {
            amount: None,
            ..facts
        }));
        assert!(!b.permits(Facts {
            department: None,
            ..facts
        }));
        assert!(!Boundary { maximum: None, ..b }.permits(facts));
        assert!(
            !Boundary {
                department: None,
                ..b
            }
            .subset_of(b)
        );
        assert!(
            !Boundary {
                maximum: Some(money("101", "VND")),
                ..b
            }
            .subset_of(b)
        );
        assert!(
            Boundary {
                maximum: Some(money("50", "VND")),
                ..b
            }
            .subset_of(b)
        );
    }
    #[test]
    fn delegation_requires_live_grant_and_own_credential() {
        let company = CompanyScope {
            tenant: key(1),
            company: key(2),
        };
        let facts = Facts {
            company,
            document_type: key(3),
            department: Some(key(4)),
            amount: Some(money("100", "VND")),
            owner: key(5),
            assignee: key(6),
            policy: key(7),
            obligation: key(8),
        };
        let actor = key(9);
        let ctx = CommandContext {
            command: key(10),
            correlation: key(11),
            actor: Principal::User(actor),
            scope: ResourceScope::Company(company),
            expected_version: None,
            occurred_at: "2026-11-30T00:00:00Z".parse().unwrap(),
        };
        let now = ctx.occurred_at.timestamp();
        let boundary = Boundary {
            company,
            document_type: facts.document_type,
            department: facts.department,
            maximum: Some(money("100", "VND")),
        };
        let grant = Grant {
            id: key(12),
            actor: facts.assignee,
            policy: facts.policy,
            purpose: Purpose::DigitalSign,
            boundary,
            active: true,
            starts: now - 100,
            ends: now + 100,
            delegable: true,
        };
        let delegation = Delegation {
            id: key(13),
            source_grant: grant.id,
            grantor: facts.assignee,
            delegate: actor,
            policy: facts.policy,
            purpose: Purpose::DigitalSign,
            boundary,
            starts: now - 50,
            ends: now + 50,
            revoked: false,
            approved_by: key(14),
        };
        let mut evaluation = Evaluation {
            context: &ctx,
            facts,
            purpose: Purpose::DigitalSign,
            actor_membership_active: true,
            represented_membership_active: true,
            source_grant: grant,
            delegation: Some(delegation),
            credential_actor: Some(actor),
            base_permission_passed: true,
        };
        assert_eq!(evaluation.evaluate().unwrap().represented, facts.assignee);
        evaluation.credential_actor = Some(facts.assignee);
        assert_eq!(evaluation.evaluate(), Err(Denial::Credential));
        evaluation.credential_actor = Some(actor);
        evaluation.delegation = Some(Delegation {
            revoked: true,
            ..delegation
        });
        assert_eq!(evaluation.evaluate(), Err(Denial::Delegation));
        evaluation.delegation = Some(delegation);
        evaluation.source_grant = Grant {
            active: false,
            ..grant
        };
        assert_eq!(evaluation.evaluate(), Err(Denial::Authority));
    }
}
