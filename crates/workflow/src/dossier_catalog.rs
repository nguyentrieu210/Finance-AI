//! Validation of a dossier configuration against resolved, scoped catalog rows.
//! Repository callers must load these rows under the authenticated transaction;
//! request JSON must never be treated as publication or scope evidence.
use crate::dossier_type::{self, Definition, VersionRef};
use crate::draft::Kind;
use finance_shared::ids::CompanyScope;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Role {
    Policy,
    Form,
    Workflow,
    Documents,
    Template,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct CatalogVersion {
    pub scope: CompanyScope,
    pub reference: VersionRef,
    pub role: Role,
    pub policy: VersionRef,
    pub kind: Kind,
    pub published: bool,
    pub effective: bool,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Error {
    Definition(dossier_type::Error),
    Missing,
    Ambiguous,
    Incompatible,
}

/// Resolve every exact version, not the latest version in a family.
/// This function is read-only and does not confer authority to publish.
pub fn validate_resolved(
    definition: &Definition<'_>,
    scope: CompanyScope,
    kind: Kind,
    catalog: &[CatalogVersion],
) -> Result<VersionRef, Error> {
    let pin = dossier_type::validate(definition, scope, kind).map_err(Error::Definition)?;
    if catalog.len() > 256 {
        return Err(Error::Ambiguous);
    }
    let check = |reference: VersionRef, role: Role| {
        let mut matching = catalog.iter().filter(|entry| {
            entry.scope == scope && entry.reference == reference && entry.role == role
        });
        let entry = matching.next().ok_or(Error::Missing)?;
        if matching.next().is_some() {
            return Err(Error::Ambiguous);
        }
        if entry.policy != definition.policy
            || entry.kind != kind
            || !entry.published
            || !entry.effective
        {
            return Err(Error::Incompatible);
        }
        Ok(())
    };
    check(definition.policy, Role::Policy)?;
    check(definition.form, Role::Form)?;
    check(definition.workflow, Role::Workflow)?;
    check(definition.documents, Role::Documents)?;
    for reference in definition.templates {
        check(*reference, Role::Template)?;
    }
    Ok(pin)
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
    fn exact_policy_and_catalog_versions_are_required() {
        let scope = CompanyScope {
            tenant: Uuid::from_u128(1).try_into().unwrap(),
            company: Uuid::from_u128(2).try_into().unwrap(),
        };
        let definition = Definition {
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
        let make = |reference, role| CatalogVersion {
            scope,
            reference,
            role,
            policy: definition.policy,
            kind: Kind::Advance,
            published: true,
            effective: true,
        };
        let mut catalog = vec![
            make(definition.policy, Role::Policy),
            make(definition.form, Role::Form),
            make(definition.workflow, Role::Workflow),
            make(definition.documents, Role::Documents),
            make(reference(8), Role::Template),
            make(reference(9), Role::Template),
        ];
        assert_eq!(
            validate_resolved(&definition, scope, Kind::Advance, &catalog),
            Ok(definition.identity)
        );
        catalog[5].scope.company = Uuid::from_u128(10).try_into().unwrap();
        assert_eq!(
            validate_resolved(&definition, scope, Kind::Advance, &catalog),
            Err(Error::Missing)
        );
        catalog[5].scope = scope;
        catalog[5].policy = reference(11);
        assert_eq!(
            validate_resolved(&definition, scope, Kind::Advance, &catalog),
            Err(Error::Incompatible)
        );
        catalog[5].policy = definition.policy;
        catalog[5].effective = false;
        assert_eq!(
            validate_resolved(&definition, scope, Kind::Advance, &catalog),
            Err(Error::Incompatible)
        );
        catalog[5].effective = true;
        catalog.push(catalog[5]);
        assert_eq!(
            validate_resolved(&definition, scope, Kind::Advance, &catalog),
            Err(Error::Ambiguous)
        );
    }
}
