//! Versioned business classification, separate from the immutable financial kind.
use crate::draft::Kind;
use finance_shared::ids::{CompanyScope, ResourceId};
use std::collections::BTreeSet;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct VersionRef {
    pub id: ResourceId,
    pub version: u64,
}

pub struct Definition<'a> {
    pub scope: CompanyScope,
    pub identity: VersionRef,
    pub code: &'a str,
    pub name: &'a str,
    pub kind: Kind,
    pub form: VersionRef,
    pub policy: VersionRef,
    pub workflow: VersionRef,
    pub documents: VersionRef,
    pub templates: &'a [VersionRef],
    pub published: bool,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Error {
    Scope,
    Unpublished,
    Invalid,
    KindMismatch,
}

/// Validate configuration metadata; the repository must resolve every referenced
/// version in the same company and enforce authorization before using this pin.
pub fn validate(
    definition: &Definition<'_>,
    scope: CompanyScope,
    kind: Kind,
) -> Result<VersionRef, Error> {
    if definition.scope != scope {
        return Err(Error::Scope);
    }
    if definition.kind != kind {
        return Err(Error::KindMismatch);
    }
    if !definition.published {
        return Err(Error::Unpublished);
    }
    if definition.code.is_empty()
        || definition.code.len() > 64
        || !definition
            .code
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        || definition.name.trim().is_empty()
        || definition.name.len() > 256
        || definition.templates.is_empty()
        || definition.templates.len() > 32
        || [
            definition.identity,
            definition.form,
            definition.policy,
            definition.workflow,
            definition.documents,
        ]
        .iter()
        .any(|r| r.version == 0)
    {
        return Err(Error::Invalid);
    }
    let mut seen = BTreeSet::new();
    for template in definition.templates {
        if template.version == 0 || !seen.insert(template.id) {
            return Err(Error::Invalid);
        }
    }
    Ok(definition.identity)
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    fn reference(id: u128) -> VersionRef {
        VersionRef {
            id: Uuid::from_u128(id).try_into().unwrap(),
            version: 1,
        }
    }

    #[test]
    fn published_type_must_match_scope_and_financial_kind() {
        let scope = CompanyScope {
            tenant: Uuid::from_u128(1).try_into().unwrap(),
            company: Uuid::from_u128(2).try_into().unwrap(),
        };
        let mut definition = Definition {
            scope,
            identity: reference(3),
            code: "TRAVEL",
            name: "Travel advance",
            kind: Kind::Advance,
            form: reference(4),
            policy: reference(5),
            workflow: reference(6),
            documents: reference(7),
            templates: &[reference(8), reference(9)],
            published: true,
        };
        assert_eq!(
            validate(&definition, scope, Kind::Advance),
            Ok(reference(3))
        );
        assert_eq!(
            validate(&definition, scope, Kind::Payment),
            Err(Error::KindMismatch)
        );
        let foreign = CompanyScope {
            company: Uuid::from_u128(10).try_into().unwrap(),
            ..scope
        };
        assert_eq!(
            validate(&definition, foreign, Kind::Advance),
            Err(Error::Scope)
        );
        definition.published = false;
        assert_eq!(
            validate(&definition, scope, Kind::Advance),
            Err(Error::Unpublished)
        );
    }
}
