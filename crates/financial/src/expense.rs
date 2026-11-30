//! Deterministic expense calculations; results are proposals, never ledger effects.
use crate::{
    Error,
    arithmetic::{Precision, product},
};
use finance_shared::money::{Amount, Currency, Money};
use std::collections::BTreeSet;
use uuid::Uuid;

#[derive(Clone, Copy, Debug)]
pub enum LineValue {
    Quantity {
        quantity: Amount,
        unit_price: Money,
        precision: Precision,
    },
    Fixed(Money),
}
#[derive(Clone, Copy, Debug)]
pub struct ExpenseLine {
    pub id: Uuid,
    pub value: Option<LineValue>,
}

pub fn total(currency: Currency, lines: &[ExpenseLine]) -> Result<Money, Error> {
    if lines.is_empty() || lines.len() > 5000 {
        return Err(Error::Unknown);
    }
    let mut seen = BTreeSet::new();
    let mut sum = Money {
        currency,
        amount: Amount::parse("0").map_err(|_| Error::Overflow)?,
    };
    for line in lines {
        if line.id.is_nil() || !seen.insert(line.id) {
            return Err(Error::Unknown);
        }
        let value = match line.value.ok_or(Error::Unknown)? {
            LineValue::Fixed(m) => m,
            LineValue::Quantity {
                quantity,
                unit_price,
                precision,
            } => {
                if quantity.decimal() <= 0.into() || unit_price.amount.decimal().is_sign_negative()
                {
                    return Err(Error::Negative);
                }
                Money {
                    currency: unit_price.currency,
                    amount: product(unit_price.amount, quantity, precision)?,
                }
            }
        };
        if value.currency != currency {
            return Err(Error::Currency);
        }
        if value.amount.decimal().is_sign_negative() {
            return Err(Error::Negative);
        }
        sum = sum.checked_add(value).map_err(|_| Error::Overflow)?;
    }
    Ok(sum)
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct SettlementDifference {
    pub refund_due: Money,
    pub additional_payment_due: Money,
}
/// Full-settlement proposal only. Refund is not confirmed and no balance changes.
pub fn full_settlement(
    advance: Option<Money>,
    eligible: Option<Money>,
) -> Result<SettlementDifference, Error> {
    let (advance, eligible) = (
        advance.ok_or(Error::Unknown)?,
        eligible.ok_or(Error::Unknown)?,
    );
    if advance.currency != eligible.currency {
        return Err(Error::Currency);
    }
    if advance.amount.decimal().is_sign_negative() || eligible.amount.decimal().is_sign_negative() {
        return Err(Error::Negative);
    }
    let zero = Money {
        currency: advance.currency,
        amount: Amount::parse("0").map_err(|_| Error::Overflow)?,
    };
    let (refund_due, additional_payment_due) =
        if advance.amount.decimal() >= eligible.amount.decimal() {
            (
                advance.checked_sub(eligible).map_err(|_| Error::Overflow)?,
                zero,
            )
        } else {
            (
                zero,
                eligible.checked_sub(advance).map_err(|_| Error::Overflow)?,
            )
        };
    Ok(SettlementDifference {
        refund_due,
        additional_payment_due,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::arithmetic::Rounding;
    fn m(n: &str) -> Money {
        Money {
            amount: Amount::parse(n).unwrap(),
            currency: Currency::parse("VND").unwrap(),
        }
    }
    #[test]
    fn totals_all_rows_and_rejects_duplicate_or_missing() {
        let mut rows: Vec<_> = (1..=7)
            .map(|i| ExpenseLine {
                id: Uuid::from_u128(i),
                value: Some(LineValue::Quantity {
                    quantity: Amount::parse("3").unwrap(),
                    unit_price: m("20"),
                    precision: Precision {
                        scale: 0,
                        mode: Rounding::Exact,
                    },
                }),
            })
            .collect();
        assert_eq!(total(m("0").currency, &rows), Ok(m("420")));
        rows[6].id = rows[0].id;
        assert_eq!(total(m("0").currency, &rows), Err(Error::Unknown));
        rows[6].id = Uuid::from_u128(7);
        rows[6].value = None;
        assert_eq!(total(m("0").currency, &rows), Err(Error::Unknown));
    }
    #[test]
    fn refund_and_additional_payment_are_separate() {
        assert_eq!(
            full_settlement(Some(m("100")), Some(m("70"))),
            Ok(SettlementDifference {
                refund_due: m("30"),
                additional_payment_due: m("0")
            })
        );
        assert_eq!(
            full_settlement(Some(m("100")), Some(m("130"))),
            Ok(SettlementDifference {
                refund_due: m("0"),
                additional_payment_due: m("30")
            })
        );
        assert_eq!(full_settlement(None, Some(m("100"))), Err(Error::Unknown));
    }
}
