//! Cost projection over verified billing receipts only. No rate estimation
//! or conversion across currencies. The caller must supply authorized facts.
use finance_shared::{
    ids::{CompanyScope, ResourceId},
    money::{Money, MoneyError},
    upload_contract::Sha256Digest,
};
use std::collections::BTreeMap;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Kind {
    Ai,
    Ocr,
}

#[derive(Clone, Eq, PartialEq)]
pub struct Receipt {
    pub scope: CompanyScope,
    pub id: ResourceId,
    pub source_digest: Sha256Digest,
    pub kind: Kind,
    pub model: String,
    pub input_tokens: Option<u64>,
    pub output_tokens: Option<u64>,
    pub pages: Option<u64>,
    /// Independently verified actual charge. None is unknown, not zero.
    pub billed: Option<Money>,
}

#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Totals {
    pub receipts: u64,
    pub unknown_charge: u64,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub pages: u64,
    pub unknown_usage: u64,
    pub billed_by_currency: BTreeMap<String, Money>,
}

#[derive(Debug, Eq, PartialEq)]
pub enum Error {
    Conflict,
    Invalid,
    TooMany,
    Overflow,
    Money(MoneyError),
}

pub fn aggregate(scope: CompanyScope, rows: &[Receipt]) -> Result<Totals, Error> {
    if rows.len() > 10_000 {
        return Err(Error::TooMany);
    }
    let mut seen = BTreeMap::new();
    let mut totals = Totals::default();
    for row in rows.iter().filter(|r| r.scope == scope) {
        if row.model.is_empty() || row.model.len() > 128 || row.model.chars().any(char::is_control)
        {
            return Err(Error::Invalid);
        }
        if let Some(old) = seen.insert(row.id, row) {
            if old != row {
                return Err(Error::Conflict);
            }
            continue;
        }
        totals.receipts += 1;
        match row.kind {
            Kind::Ai if row.pages.is_none() => {
                if row.input_tokens.is_none() || row.output_tokens.is_none() {
                    totals.unknown_usage += 1;
                }
                totals.input_tokens = totals
                    .input_tokens
                    .checked_add(row.input_tokens.unwrap_or(0))
                    .ok_or(Error::Overflow)?;
                totals.output_tokens = totals
                    .output_tokens
                    .checked_add(row.output_tokens.unwrap_or(0))
                    .ok_or(Error::Overflow)?;
            }
            Kind::Ocr if row.input_tokens.is_none() && row.output_tokens.is_none() => {
                if row.pages.is_none() {
                    totals.unknown_usage += 1;
                }
                totals.pages = totals
                    .pages
                    .checked_add(row.pages.unwrap_or(0))
                    .ok_or(Error::Overflow)?;
            }
            _ => return Err(Error::Invalid),
        }
        if let Some(money) = row.billed {
            if money.amount.decimal().is_sign_negative() {
                return Err(Error::Invalid);
            }
            let key = money.currency.as_str().to_owned();
            let value = match totals.billed_by_currency.get(&key) {
                Some(previous) => previous.checked_add(money).map_err(Error::Money)?,
                None => money,
            };
            totals.billed_by_currency.insert(key, value);
        } else {
            totals.unknown_charge += 1;
        }
    }
    Ok(totals)
}

#[cfg(test)]
mod tests {
    use super::*;
    use finance_shared::{
        ids::{CompanyId, TenantId},
        money::{Amount, Currency},
    };
    use uuid::Uuid;
    #[test]
    fn exact_charge_unknown_and_currency_partition() {
        let id = |n| ResourceId::try_from(Uuid::from_u128(n)).unwrap();
        let scope = CompanyScope {
            tenant: TenantId::try_from(Uuid::from_u128(1)).unwrap(),
            company: CompanyId::try_from(Uuid::from_u128(2)).unwrap(),
        };
        let money = |cur| Money {
            amount: Amount::parse("0.12345678").unwrap(),
            currency: Currency::parse(cur).unwrap(),
        };
        let r = Receipt {
            scope,
            id: id(3),
            source_digest: Sha256Digest::parse(&"ab".repeat(32)).unwrap(),
            kind: Kind::Ai,
            model: "synthetic".into(),
            input_tokens: Some(3),
            output_tokens: Some(4),
            pages: None,
            billed: Some(money("USD")),
        };
        let u = Receipt {
            id: id(4),
            billed: None,
            ..r.clone()
        };
        let v = Receipt {
            id: id(5),
            billed: Some(money("VND")),
            ..r.clone()
        };
        let totals = aggregate(scope, &[r.clone(), r.clone(), u, v]).unwrap();
        assert_eq!(totals.receipts, 3);
        assert_eq!(totals.unknown_charge, 1);
        assert_eq!(totals.billed_by_currency.len(), 2);
        assert_eq!(totals.billed_by_currency["USD"], money("USD"));
        assert!(matches!(
            aggregate(scope, &[r.clone(), Receipt { billed: None, ..r }]),
            Err(Error::Conflict)
        ));
    }
}
