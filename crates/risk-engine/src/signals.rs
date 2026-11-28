//! E21 deterministic, advisory candidate generation. No payment/approval effect.
//! Only authorized, verified same-company projections may be supplied.
use finance_shared::{
    ids::{CompanyScope, ResourceId},
    money::Money,
    upload_contract::Sha256Digest,
};
use std::collections::BTreeSet;

#[derive(Clone, Copy, Eq, PartialEq)]
pub struct InvoiceFact {
    pub scope: CompanyScope,
    pub dossier: ResourceId,
    pub evidence: ResourceId,
    pub vendor: ResourceId,
    pub number_digest: Sha256Digest,
    pub bank_digest: Sha256Digest,
    pub amount: Money,
    pub issued_day: u32,
}

#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub enum Code {
    DuplicateInvoice,
    NearMatch,
    BankChanged,
    AmountAboveApprovedThreshold,
}

#[derive(Clone, Eq, PartialEq)]
pub struct Candidate {
    pub code: Code,
    pub evidence: Vec<ResourceId>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Error {
    WrongScope,
    InvalidAmount,
    ConflictingEvidence,
    TooManyFacts,
}

/// Threshold must be supplied by a separately approved policy; absence
/// produces no amount signal. Near-match uses exact amount/currency and
/// a bounded date window, not a model's speculative similarity score.
pub fn detect(
    scope: CompanyScope,
    current: &InvoiceFact,
    history: &[InvoiceFact],
    threshold: Option<Money>,
    near_days: u32,
) -> Result<Vec<Candidate>, Error> {
    if current.scope != scope {
        return Err(Error::WrongScope);
    }
    if history.len() > 10_000 || near_days > 30 {
        return Err(Error::TooManyFacts);
    }
    if current.amount.amount.decimal() <= 0.into()
        || threshold.is_some_and(|m| m.amount.decimal() <= 0.into())
    {
        return Err(Error::InvalidAmount);
    }
    let mut seen = std::collections::BTreeMap::new();
    let mut findings = BTreeSet::new();
    for row in history.iter().filter(|r| r.scope == scope) {
        if row.amount.amount.decimal() <= 0.into() {
            return Err(Error::InvalidAmount);
        }
        if let Some(previous) = seen.insert(row.evidence, row) {
            if previous != row {
                return Err(Error::ConflictingEvidence);
            }
            continue;
        }
        if row.evidence == current.evidence {
            if row != current {
                return Err(Error::ConflictingEvidence);
            }
            continue;
        }
        if row.dossier == current.dossier || row.vendor != current.vendor {
            continue;
        }
        let code = if row.number_digest == current.number_digest {
            Some(Code::DuplicateInvoice)
        } else if row.amount == current.amount
            && row.issued_day.abs_diff(current.issued_day) <= near_days
        {
            Some(Code::NearMatch)
        } else {
            None
        };
        let mut evidence = vec![current.evidence, row.evidence];
        evidence.sort_unstable();
        if let Some(code) = code {
            findings.insert((code, evidence.clone()));
        }
        if row.issued_day <= current.issued_day && row.bank_digest != current.bank_digest {
            findings.insert((Code::BankChanged, evidence));
        }
    }
    if threshold.is_some_and(|m| {
        m.currency == current.amount.currency
            && current.amount.amount.decimal() > m.amount.decimal()
    }) {
        findings.insert((Code::AmountAboveApprovedThreshold, vec![current.evidence]));
    }
    Ok(findings
        .into_iter()
        .map(|(code, evidence)| Candidate { code, evidence })
        .collect())
}
