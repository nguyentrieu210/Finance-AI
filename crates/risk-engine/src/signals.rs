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
    let mut latest_bank_day = None;
    let mut latest_bank = Vec::new();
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
        if row.issued_day < current.issued_day {
            match latest_bank_day {
                Some(day) if day > row.issued_day => {}
                Some(day) if day == row.issued_day => latest_bank.push(row),
                _ => {
                    latest_bank_day = Some(row.issued_day);
                    latest_bank.clear();
                    latest_bank.push(row);
                }
            }
        }
    }
    for row in latest_bank {
        if row.bank_digest != current.bank_digest {
            let mut evidence = vec![current.evidence, row.evidence];
            evidence.sort_unstable();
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

#[cfg(test)]
mod tests {
    use super::*;
    use finance_shared::{
        ids::{CompanyId, TenantId},
        money::{Amount, Currency},
    };
    use uuid::Uuid;

    fn id(n: u128) -> ResourceId {
        ResourceId::try_from(Uuid::from_u128(n)).unwrap()
    }
    fn scope(n: u128) -> CompanyScope {
        CompanyScope {
            tenant: TenantId::try_from(Uuid::from_u128(1)).unwrap(),
            company: CompanyId::try_from(Uuid::from_u128(n)).unwrap(),
        }
    }
    fn digest(n: u8) -> Sha256Digest {
        Sha256Digest::parse(&format!("{n:02x}").repeat(32)).unwrap()
    }
    fn fact(n: u128) -> InvoiceFact {
        InvoiceFact {
            scope: scope(2),
            dossier: id(n),
            evidence: id(n + 100),
            vendor: id(90),
            number_digest: digest(1),
            bank_digest: digest(2),
            amount: Money {
                amount: Amount::parse("1000000").unwrap(),
                currency: Currency::parse("VND").unwrap(),
            },
            issued_day: 100,
        }
    }

    #[test]
    fn scope_and_exact_replays() {
        let current = fact(3);
        let other = fact(4);
        let foreign = InvoiceFact {
            scope: scope(5),
            ..fact(6)
        };
        let result = detect(scope(2), &current, &[other, other, foreign], None, 7).unwrap();
        assert_eq!(result.len(), 1);
        assert_eq!(result[0].code, Code::DuplicateInvoice);
        assert_eq!(result[0].evidence, vec![id(103), id(104)]);
        let conflicting = InvoiceFact {
            bank_digest: digest(8),
            ..other
        };
        assert!(matches!(
            detect(scope(2), &current, &[other, conflicting], None, 7),
            Err(Error::ConflictingEvidence)
        ));
    }

    #[test]
    fn latest_bank_and_currency_specific_threshold() {
        let current = fact(3);
        let earlier = InvoiceFact {
            issued_day: 90,
            bank_digest: digest(7),
            number_digest: digest(4),
            ..fact(4)
        };
        let latest = InvoiceFact {
            issued_day: 99,
            number_digest: digest(5),
            ..fact(5)
        };
        let threshold = Money {
            amount: Amount::parse("999999").unwrap(),
            currency: Currency::parse("VND").unwrap(),
        };
        let result = detect(scope(2), &current, &[earlier, latest], Some(threshold), 7).unwrap();
        assert!(result.iter().any(|r| r.code == Code::NearMatch));
        assert!(
            result
                .iter()
                .any(|r| r.code == Code::AmountAboveApprovedThreshold)
        );
        assert!(!result.iter().any(|r| r.code == Code::BankChanged));
        let foreign_threshold = Money {
            currency: Currency::parse("USD").unwrap(),
            ..threshold
        };
        let result = detect(scope(2), &current, &[earlier], Some(foreign_threshold), 7).unwrap();
        assert!(result.iter().any(|r| r.code == Code::BankChanged));
        assert!(
            !result
                .iter()
                .any(|r| r.code == Code::AmountAboveApprovedThreshold)
        );
    }
}
