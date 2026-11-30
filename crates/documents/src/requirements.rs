//! Read-only assessment of conditional document requirements.
use finance_shared::ids::{CompanyScope, ResourceId, RevisionId};
use std::collections::BTreeSet;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Applicability {
    Required,
    Optional,
    NotApplicable,
    Unknown,
}
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Outcome {
    Satisfied,
    Missing,
    Optional,
    NotApplicable,
    Unknown,
}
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
pub fn assess(
    scope: CompanyScope,
    revision: RevisionId,
    requirement: &Requirement<'_>,
    evidence: &[Evidence<'_>],
) -> Outcome {
    if requirement.alternatives.is_empty()
        || requirement.alternatives.len() > 64
        || requirement.minimum == 0
        || requirement.minimum > 64
        || evidence.len() > 5000
    {
        return Outcome::Unknown;
    }
    match requirement.applicability {
        Applicability::Unknown => return Outcome::Unknown,
        Applicability::NotApplicable => return Outcome::NotApplicable,
        _ => {}
    }
    let mut matching = BTreeSet::new();
    for item in evidence {
        if item.scope == scope
            && item.revision == revision
            && item.clean
            && item.confirmed
            && requirement.alternatives.contains(&item.category)
        {
            matching.insert(item.id);
        }
    }
    if matching.len() >= requirement.minimum {
        Outcome::Satisfied
    } else if requirement.applicability == Applicability::Optional {
        Outcome::Optional
    } else {
        Outcome::Missing
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;
    #[test]
    fn ignores_foreign_unverified_and_duplicate_evidence() {
        let scope = CompanyScope {
            tenant: Uuid::from_u128(1).try_into().unwrap(),
            company: Uuid::from_u128(2).try_into().unwrap(),
        };
        let revision = Uuid::from_u128(3).try_into().unwrap();
        let mut requirement = Requirement {
            alternatives: &["contract", "quote"],
            minimum: 2,
            applicability: Applicability::Required,
        };
        let make = |confirmed, company| Evidence {
            scope: CompanyScope {
                company: Uuid::from_u128(company).try_into().unwrap(),
                ..scope
            },
            revision,
            id: Uuid::from_u128(4).try_into().unwrap(),
            category: "quote",
            clean: true,
            confirmed,
        };
        assert_eq!(
            assess(
                scope,
                revision,
                &requirement,
                &[make(true, 2), make(true, 2), make(true, 5), make(false, 2)]
            ),
            Outcome::Missing
        );
        requirement.minimum = 1;
        assert_eq!(
            assess(scope, revision, &requirement, &[make(true, 2)]),
            Outcome::Satisfied
        );
        requirement.applicability = Applicability::Unknown;
        assert_eq!(
            assess(scope, revision, &requirement, &[make(true, 2)]),
            Outcome::Unknown
        );
    }
}

/// Additional rules supplement, never replace, the core policy checklist.
#[derive(Clone, Debug, Eq, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(untagged)]
pub enum Scalar {
    Text(String),
    Boolean(bool),
}
#[derive(Clone, Debug, Eq, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Condition {
    pub field: String,
    pub equals: Scalar,
}
#[derive(Clone, Copy, Debug, Eq, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    Any,
    All,
}
#[derive(Clone, Debug, Eq, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Rule {
    pub code: String,
    pub label: String,
    pub categories: Vec<String>,
    pub mode: Mode,
    pub minimum: usize,
    pub required: bool,
    pub condition: Option<Condition>,
}
fn identifier(s: &str, upper: bool) -> bool {
    !s.is_empty()
        && s.len() <= 64
        && (if upper {
            s.as_bytes()[0].is_ascii_uppercase()
        } else {
            s.as_bytes()[0].is_ascii_alphabetic()
        })
        && s.bytes().all(|b| {
            b.is_ascii_digit()
                || b == b'_'
                || if upper {
                    b.is_ascii_uppercase()
                } else {
                    b.is_ascii_alphabetic()
                }
        })
}
pub fn valid_rules(rules: &[Rule]) -> bool {
    let mut codes = BTreeSet::new();
    rules.len() <= 64
        && rules.iter().all(|r| {
            identifier(&r.code, true)
                && codes.insert(&r.code)
                && !r.label.trim().is_empty()
                && r.label.len() <= 200
                && !r.label.chars().any(char::is_control)
                && !r.categories.is_empty()
                && r.categories.len() <= 16
                && r.categories.iter().all(|c| identifier(c, true))
                && r.categories.iter().collect::<BTreeSet<_>>().len() == r.categories.len()
                && (1..=64).contains(&r.minimum)
                && r.condition.as_ref().is_none_or(|c| {
                    identifier(&c.field, false)
                        && match &c.equals {
                            Scalar::Text(v) => {
                                !v.trim().is_empty()
                                    && v.len() <= 128
                                    && !v.chars().any(char::is_control)
                            }
                            Scalar::Boolean(_) => true,
                        }
                })
        })
}

/// Facts must be an authenticated, verified projection of this exact revision.
/// Missing or unverified conditions remain unknown, never false.
pub struct VerifiedFacts<'a> {
    pub scope: CompanyScope,
    pub revision: RevisionId,
    pub values: &'a std::collections::BTreeMap<String, Scalar>,
}
pub fn evaluate_rule(
    scope: CompanyScope,
    revision: RevisionId,
    rule: &Rule,
    facts: &VerifiedFacts<'_>,
    evidence: &[Evidence<'_>],
) -> Outcome {
    if !valid_rules(std::slice::from_ref(rule))
        || facts.scope != scope
        || facts.revision != revision
        || evidence.len() > 5000
    {
        return Outcome::Unknown;
    }
    if let Some(condition) = &rule.condition {
        match facts.values.get(&condition.field) {
            None => return Outcome::Unknown,
            Some(value)
                if std::mem::discriminant(value) != std::mem::discriminant(&condition.equals) =>
            {
                return Outcome::Unknown;
            }
            Some(value) if value != &condition.equals => return Outcome::NotApplicable,
            _ => {}
        }
    }
    let applicability = if rule.required {
        Applicability::Required
    } else {
        Applicability::Optional
    };
    let categories: Vec<&str> = rule.categories.iter().map(String::as_str).collect();
    match rule.mode {
        Mode::Any => assess(
            scope,
            revision,
            &Requirement {
                alternatives: &categories,
                minimum: rule.minimum,
                applicability,
            },
            evidence,
        ),
        Mode::All => {
            // ALL requires at least minimum distinct documents of EACH category.
            // One document ID cannot satisfy two categories.
            let mut identities = std::collections::BTreeMap::new();
            for item in evidence
                .iter()
                .filter(|e| e.scope == scope && e.revision == revision && e.clean && e.confirmed)
            {
                if identities
                    .insert(item.id, item.category)
                    .is_some_and(|old| old != item.category)
                {
                    return Outcome::Unknown;
                }
            }
            if categories.iter().all(|category| {
                identities.values().filter(|v| *v == category).count() >= rule.minimum
            }) {
                Outcome::Satisfied
            } else if rule.required {
                Outcome::Missing
            } else {
                Outcome::Optional
            }
        }
    }
}

#[cfg(test)]
mod configured_tests {
    use super::*;
    use uuid::Uuid;
    #[test]
    fn conditional_any_all_require_verified_same_revision_evidence() {
        let scope = CompanyScope {
            tenant: Uuid::from_u128(1).try_into().unwrap(),
            company: Uuid::from_u128(2).try_into().unwrap(),
        };
        let revision = Uuid::from_u128(3).try_into().unwrap();
        let mut rule = Rule {
            code: "DELIVERY".into(),
            label: "Delivery".into(),
            categories: vec!["INVOICE".into(), "ACCEPTANCE_RECORD".into()],
            mode: Mode::Any,
            minimum: 1,
            required: true,
            condition: Some(Condition {
                field: "delivered".into(),
                equals: Scalar::Boolean(true),
            }),
        };
        let mut values = std::collections::BTreeMap::new();
        let make = |id, category, confirmed| Evidence {
            scope,
            revision,
            id: Uuid::from_u128(id).try_into().unwrap(),
            category,
            clean: true,
            confirmed,
        };
        let invoice = || make(4, "INVOICE", true);
        let eval = |rule: &Rule,
                    values: &std::collections::BTreeMap<String, Scalar>,
                    evidence: &[Evidence<'_>]| {
            evaluate_rule(
                scope,
                revision,
                rule,
                &VerifiedFacts {
                    scope,
                    revision,
                    values,
                },
                evidence,
            )
        };
        assert_eq!(eval(&rule, &values, &[invoice()]), Outcome::Unknown);
        values.insert("delivered".into(), Scalar::Boolean(false));
        assert_eq!(eval(&rule, &values, &[]), Outcome::NotApplicable);
        values.insert("delivered".into(), Scalar::Boolean(true));
        assert_eq!(eval(&rule, &values, &[invoice()]), Outcome::Satisfied);
        rule.mode = Mode::All;
        assert_eq!(
            eval(
                &rule,
                &values,
                &[invoice(), make(5, "ACCEPTANCE_RECORD", false)]
            ),
            Outcome::Missing
        );
        assert_eq!(
            eval(
                &rule,
                &values,
                &[invoice(), make(5, "ACCEPTANCE_RECORD", true)]
            ),
            Outcome::Satisfied
        );
        assert_eq!(
            eval(
                &rule,
                &values,
                &[invoice(), make(4, "ACCEPTANCE_RECORD", true)]
            ),
            Outcome::Unknown
        );
        rule.required = false;
        assert_eq!(eval(&rule, &values, &[]), Outcome::Optional);
        rule.categories.push("INVOICE".into());
        assert!(!valid_rules(&[rule]));
    }
}
