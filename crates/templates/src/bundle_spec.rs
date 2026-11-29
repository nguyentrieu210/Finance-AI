//! Validate an ordered set of pinned template outputs before export orchestration.
use finance_shared::ids::{CompanyScope, ResourceId};
use std::collections::BTreeSet;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Format {
    Docx,
    Xlsx,
    Pdf,
}
impl Format {
    fn extension(self) -> &'static str {
        match self {
            Self::Docx => ".docx",
            Self::Xlsx => ".xlsx",
            Self::Pdf => ".pdf",
        }
    }
}

pub struct Output<'a> {
    pub scope: CompanyScope,
    pub template: ResourceId,
    pub version: u64,
    pub format: Format,
    pub filename: &'a str,
}
/// This is a plan validation, not a render or proof of storage.
pub fn valid(scope: CompanyScope, outputs: &[Output<'_>]) -> bool {
    if outputs.is_empty() || outputs.len() > 64 {
        return false;
    }
    let mut names = BTreeSet::new();
    outputs.iter().all(|output| {
        output.scope == scope
            && output.version > 0
            && output.filename.len() <= 128
            && !output.filename.starts_with('.')
            && output.filename.ends_with(output.format.extension())
            && output
                .filename
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
            && names.insert(output.filename.to_ascii_lowercase())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[test]
    fn multiple_outputs_cannot_collide_or_escape_company() {
        let scope = CompanyScope {
            tenant: Uuid::from_u128(1).try_into().unwrap(),
            company: Uuid::from_u128(2).try_into().unwrap(),
        };
        let mut outputs = [
            Output {
                scope,
                template: Uuid::from_u128(3).try_into().unwrap(),
                version: 1,
                format: Format::Docx,
                filename: "request.docx",
            },
            Output {
                scope,
                template: Uuid::from_u128(4).try_into().unwrap(),
                version: 2,
                format: Format::Xlsx,
                filename: "detail.xlsx",
            },
        ];
        assert!(valid(scope, &outputs));
        outputs[1].format = Format::Docx;
        outputs[1].filename = "REQUEST.docx";
        assert!(!valid(scope, &outputs));
        outputs[1].filename = "detail.docx";
        outputs[1].scope.company = Uuid::from_u128(5).try_into().unwrap();
        assert!(!valid(scope, &outputs));
    }
}
