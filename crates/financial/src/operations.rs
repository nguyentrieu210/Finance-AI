//! Deterministic calculation proposals. No reservation, approval, or ledger mutation.
use crate::{
    Error,
    arithmetic::{Precision, Rounding, product},
    available, expense,
};
use chrono::NaiveDate;
use finance_shared::money::{Amount, Currency, Money};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use uuid::Uuid;

fn zero(currency: Currency) -> Result<Money, Error> {
    Ok(Money {
        currency,
        amount: Amount::parse("0").map_err(|_| Error::Overflow)?,
    })
}
fn checked(m: Money, currency: Currency) -> Result<Money, Error> {
    if m.currency != currency {
        return Err(Error::Currency);
    }
    if m.amount.decimal().is_sign_negative() {
        return Err(Error::Negative);
    }
    Ok(m)
}
fn add(a: Money, b: Money) -> Result<Money, Error> {
    checked(b, a.currency)?;
    a.checked_add(b).map_err(|_| Error::Overflow)
}
fn sub(a: Money, b: Money) -> Result<Money, Error> {
    checked(b, a.currency)?;
    let result = a.checked_sub(b).map_err(|_| Error::Overflow)?;
    if result.amount.decimal().is_sign_negative() {
        return Err(Error::ExceedsCap);
    }
    Ok(result)
}
fn min(a: Money, b: Money) -> Money {
    if a.amount.decimal() <= b.amount.decimal() {
        a
    } else {
        b
    }
}
fn text(s: &str, max: usize) -> bool {
    !s.trim().is_empty() && s.len() <= max && !s.chars().any(char::is_control)
}
#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Round {
    Exact,
    TowardZero,
    HalfAwayFromZero,
    HalfEven,
}
#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct DecimalPolicy {
    pub scale: u32,
    pub rounding: Round,
}
impl DecimalPolicy {
    fn precision(self) -> Result<Precision, Error> {
        if self.scale > 8 {
            return Err(Error::Unknown);
        }
        Ok(Precision {
            scale: self.scale,
            mode: match self.rounding {
                Round::Exact => Rounding::Exact,
                Round::TowardZero => Rounding::TowardZero,
                Round::HalfAwayFromZero => Rounding::HalfAwayFromZero,
                Round::HalfEven => Rounding::HalfEven,
            },
        })
    }
}
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum EstimateValue {
    Quantity {
        unit: String,
        quantity: Amount,
        unit_price: Money,
    },
    Fixed {
        amount: Money,
        explanation: String,
    },
}
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EstimateLine {
    pub id: Uuid,
    pub description: String,
    pub value: EstimateValue,
}
#[derive(Debug, Serialize)]
pub struct LineAmount {
    pub id: Uuid,
    pub amount: Money,
}
#[derive(Debug, Serialize)]
pub struct Estimate {
    pub lines: Vec<LineAmount>,
    pub total: Money,
    pub requested: Money,
    pub not_requested: Money,
}
pub fn estimate(
    currency: Currency,
    policy: DecimalPolicy,
    lines: &[EstimateLine],
    requested: Money,
) -> Result<Estimate, Error> {
    let precision = policy.precision()?;
    checked(requested, currency)?;
    if requested.amount.decimal() <= 0.into() || lines.is_empty() || lines.len() > 5000 {
        return Err(Error::Unknown);
    }
    let mut seen = BTreeSet::new();
    let mut results = Vec::new();
    let mut total = zero(currency)?;
    for row in lines {
        if row.id.is_nil() || !seen.insert(row.id) || !text(&row.description, 512) {
            return Err(Error::Unknown);
        }
        let value = match &row.value {
            EstimateValue::Fixed {
                amount,
                explanation,
            } => {
                if !text(explanation, 1024) {
                    return Err(Error::Unknown);
                }
                checked(*amount, currency)?
            }
            EstimateValue::Quantity {
                unit,
                quantity,
                unit_price,
            } => {
                if !text(unit, 64) {
                    return Err(Error::Unknown);
                }
                if quantity.decimal() <= 0.into() {
                    return Err(Error::Negative);
                }
                checked(*unit_price, currency)?;
                Money {
                    currency,
                    amount: product(*quantity, unit_price.amount, precision)?,
                }
            }
        };
        total = add(total, value)?;
        results.push(LineAmount {
            id: row.id,
            amount: value,
        });
    }
    Ok(Estimate {
        lines: results,
        total,
        requested,
        not_requested: sub(total, requested)?,
    })
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TravelLine {
    pub id: Uuid,
    pub employee_id: Uuid,
    pub position_id: Uuid,
    pub starts: String,
    pub ends: String,
    pub eligible_days: Amount,
    pub daily_rate: Money,
    pub rate_reference: String,
}
#[derive(Debug, Serialize)]
pub struct Travel {
    pub lines: Vec<LineAmount>,
    pub total: Money,
}
fn date(s: &str) -> Result<NaiveDate, Error> {
    if s.len() != 10 {
        return Err(Error::Unknown);
    }
    let d = NaiveDate::parse_from_str(s, "%Y-%m-%d").map_err(|_| Error::Unknown)?;
    if d.format("%Y-%m-%d").to_string() != s {
        return Err(Error::Unknown);
    }
    Ok(d)
}
/// No default allowance and no inferred number of eligible days. Rate and
/// day evidence must be checked separately before use in a real dossier.
pub fn travel(
    currency: Currency,
    policy: DecimalPolicy,
    lines: &[TravelLine],
) -> Result<Travel, Error> {
    let precision = policy.precision()?;
    if lines.is_empty() || lines.len() > 5000 {
        return Err(Error::Unknown);
    }
    let mut seen = BTreeSet::new();
    let mut intervals: BTreeMap<Uuid, Vec<(NaiveDate, NaiveDate)>> = BTreeMap::new();
    let mut total = zero(currency)?;
    let mut results = Vec::new();
    for row in lines {
        if row.id.is_nil()
            || row.employee_id.is_nil()
            || row.position_id.is_nil()
            || !seen.insert(row.id)
            || !text(&row.rate_reference, 512)
        {
            return Err(Error::Unknown);
        }
        let start = date(&row.starts)?;
        let end = date(&row.ends)?;
        if end < start {
            return Err(Error::Unknown);
        }
        let max_days =
            Amount::parse(&(end.signed_duration_since(start).num_days() + 1).to_string())
                .map_err(|_| Error::Overflow)?;
        if row.eligible_days.decimal() <= 0.into() {
            return Err(Error::Negative);
        }
        if row.eligible_days.decimal() > max_days.decimal() {
            return Err(Error::ExceedsCap);
        }
        checked(row.daily_rate, currency)?;
        intervals
            .entry(row.employee_id)
            .or_default()
            .push((start, end));
        let amount = Money {
            currency,
            amount: product(row.eligible_days, row.daily_rate.amount, precision)?,
        };
        total = add(total, amount)?;
        results.push(LineAmount { id: row.id, amount });
    }
    // Overlapping periods require resolution, even if positions differ.
    for ranges in intervals.values_mut() {
        ranges.sort_unstable();
        if ranges.windows(2).any(|w| w[1].0 <= w[0].1) {
            return Err(Error::Unknown);
        }
    }
    Ok(Travel {
        lines: results,
        total,
    })
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SettlementMode {
    Full,
    Partial,
    WithoutAdvance,
}
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AdvanceBalance {
    pub id: Uuid,
    pub issued: Money,
    pub settled: Money,
    pub confirmed_refund: Money,
    pub reserved_elsewhere: Money,
    pub selected: Money,
}
#[derive(Debug, Serialize)]
pub struct Settlement {
    pub issued: Money,
    pub prior_settled: Money,
    pub confirmed_refund: Money,
    pub outstanding_before: Money,
    pub available_before: Money,
    pub selected: Money,
    pub eligible: Money,
    pub applied: Money,
    pub refund_due: Money,
    pub extra_due: Money,
    pub remaining_if_applied: Money,
}
/// A full settlement proposes a refund; that refund remains outstanding until
/// confirmed externally. Partial settlement never invents a refund or closes an advance.
pub fn settlement(
    currency: Currency,
    mode: SettlementMode,
    eligible: Money,
    rows: &[AdvanceBalance],
    allow_extra: bool,
    allow_without_advance: bool,
) -> Result<Settlement, Error> {
    checked(eligible, currency)?;
    if rows.len() > 32 {
        return Err(Error::Unknown);
    }
    if mode == SettlementMode::WithoutAdvance {
        if !rows.is_empty() || !allow_without_advance || !allow_extra {
            return Err(Error::Unknown);
        }
        if eligible.amount.decimal() <= 0.into() {
            return Err(Error::Negative);
        }
    } else if rows.is_empty() {
        return Err(Error::Unknown);
    }
    let z = zero(currency)?;
    let (mut issued, mut settled, mut refund, mut outstanding, mut usable, mut selected) =
        (z, z, z, z, z, z);
    let mut seen = BTreeSet::new();
    for r in rows {
        if r.id.is_nil() || !seen.insert(r.id) {
            return Err(Error::Unknown);
        }
        for value in [
            r.issued,
            r.settled,
            r.confirmed_refund,
            r.reserved_elsewhere,
            r.selected,
        ] {
            checked(value, currency)?;
        }
        let consumed = add(r.settled, r.confirmed_refund)?;
        let open = sub(r.issued, consumed)?;
        let free = available(r.issued, consumed, r.reserved_elsewhere, true)?;
        if r.selected.amount.decimal() <= 0.into()
            || r.selected.amount.decimal() > free.amount.decimal()
        {
            return Err(Error::ExceedsCap);
        }
        if mode == SettlementMode::Full && r.selected != open {
            return Err(Error::ExceedsCap);
        }
        issued = add(issued, r.issued)?;
        settled = add(settled, r.settled)?;
        refund = add(refund, r.confirmed_refund)?;
        outstanding = add(outstanding, open)?;
        usable = add(usable, free)?;
        selected = add(selected, r.selected)?;
    }
    if mode == SettlementMode::Partial && selected.amount.decimal() > eligible.amount.decimal() {
        return Err(Error::ExceedsCap);
    }
    let applied = min(selected, eligible);
    let diff = expense::full_settlement(Some(selected), Some(eligible))?;
    if !allow_extra && diff.additional_payment_due != z {
        return Err(Error::ExceedsCap);
    }
    Ok(Settlement {
        issued,
        prior_settled: settled,
        confirmed_refund: refund,
        outstanding_before: outstanding,
        available_before: usable,
        selected,
        eligible,
        applied,
        refund_due: diff.refund_due,
        extra_due: diff.additional_payment_due,
        remaining_if_applied: sub(outstanding, applied)?,
    })
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PaymentLimit {
    pub cap: Money,
    pub confirmed_paid: Money,
    pub outstanding_holds: Money,
}
#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DeliveryStage {
    BeforeDelivery,
    AfterDelivery,
}
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SupplierPayment {
    pub currency: Currency,
    pub stage: DeliveryStage,
    pub eligible_gross: Money,
    pub discount: Money,
    pub retention: Money,
    pub withholding: Money,
    pub advance_offset: Money,
    pub advance_available: Money,
    pub requested: Money,
    pub contract: PaymentLimit,
    pub installment: PaymentLimit,
    pub budget: PaymentLimit,
}
#[derive(Debug, Serialize)]
pub struct SupplierProposal {
    pub net: Money,
    pub contract_remaining: Money,
    pub installment_remaining: Money,
    pub budget_remaining: Money,
    pub payable_cap: Money,
    pub requested: Money,
    pub remaining_installment_if_reserved: Money,
    pub stage: &'static str,
}
/// Each deduction is explicitly provided, not inferred. Caps must be supplied
/// from complete, independently verified balances before a real reservation.
pub fn supplier(p: &SupplierPayment) -> Result<SupplierProposal, Error> {
    use crate::payment::{Deduction::Separate, net};
    let c = p.currency;
    for m in [
        p.eligible_gross,
        p.discount,
        p.retention,
        p.withholding,
        p.advance_offset,
        p.advance_available,
        p.requested,
    ] {
        checked(m, c)?;
    }
    if p.advance_offset.amount.decimal() > p.advance_available.amount.decimal() {
        return Err(Error::ExceedsCap);
    }
    let net = net(
        Some(p.eligible_gross),
        Separate(Some(p.discount)),
        Separate(Some(p.retention)),
        Separate(Some(p.advance_offset)),
        Separate(Some(p.withholding)),
    )?;
    let balance = |limit: &PaymentLimit| -> Result<Money, Error> {
        checked(limit.cap, c)?;
        checked(limit.confirmed_paid, c)?;
        checked(limit.outstanding_holds, c)?;
        available(
            limit.cap,
            limit.confirmed_paid,
            limit.outstanding_holds,
            true,
        )
    };
    let contract = balance(&p.contract)?;
    let installment = balance(&p.installment)?;
    let budget = balance(&p.budget)?;
    let cap = crate::payable(
        p.requested,
        &[net, contract, installment, budget].map(|m| crate::Constraint::Applicable(Some(m))),
    )?;
    Ok(SupplierProposal {
        net,
        contract_remaining: contract,
        installment_remaining: installment,
        budget_remaining: budget,
        payable_cap: cap,
        requested: p.requested,
        remaining_installment_if_reserved: sub(installment, p.requested)?,
        stage: match p.stage {
            DeliveryStage::BeforeDelivery => "before_delivery",
            DeliveryStage::AfterDelivery => "after_delivery",
        },
    })
}

#[derive(Debug, Deserialize)]
#[serde(tag = "operation", rename_all = "snake_case", deny_unknown_fields)]
pub enum PreviewRequest {
    Estimate {
        currency: Currency,
        policy: DecimalPolicy,
        lines: Vec<EstimateLine>,
        requested: Money,
    },
    Travel {
        currency: Currency,
        policy: DecimalPolicy,
        lines: Vec<TravelLine>,
    },
    Settlement {
        currency: Currency,
        mode: SettlementMode,
        eligible: Money,
        advances: Vec<AdvanceBalance>,
        allow_extra: bool,
        allow_without_advance: bool,
    },
    Supplier {
        payment: Box<SupplierPayment>,
    },
}
#[derive(Debug, Serialize)]
pub struct Preview {
    pub preview_only: bool,
    pub verified: bool,
    pub result: serde_json::Value,
}
pub fn preview(input: &PreviewRequest) -> Result<Preview, Error> {
    let result = match input {
        PreviewRequest::Estimate {
            currency,
            policy,
            lines,
            requested,
        } => serde_json::to_value(estimate(*currency, *policy, lines, *requested)?),
        PreviewRequest::Travel {
            currency,
            policy,
            lines,
        } => serde_json::to_value(travel(*currency, *policy, lines)?),
        PreviewRequest::Settlement {
            currency,
            mode,
            eligible,
            advances,
            allow_extra,
            allow_without_advance,
        } => serde_json::to_value(settlement(
            *currency,
            *mode,
            *eligible,
            advances,
            *allow_extra,
            *allow_without_advance,
        )?),
        PreviewRequest::Supplier { payment } => serde_json::to_value(supplier(payment)?),
    }
    .map_err(|_| Error::Overflow)?;
    Ok(Preview {
        preview_only: true,
        verified: false,
        result,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn a(n: &str) -> Amount {
        Amount::parse(n).unwrap()
    }
    fn c() -> Currency {
        Currency::parse("VND").unwrap()
    }
    fn m(n: &str) -> Money {
        Money {
            currency: c(),
            amount: a(n),
        }
    }
    fn p() -> DecimalPolicy {
        DecimalPolicy {
            scale: 0,
            rounding: Round::Exact,
        }
    }
    fn id(n: u128) -> Uuid {
        Uuid::from_u128(n)
    }
    #[test]
    fn estimate_checks_fixed_justification_and_requested_cap() {
        let mut rows = vec![
            EstimateLine {
                id: id(1),
                description: "Materials".into(),
                value: EstimateValue::Quantity {
                    unit: "box".into(),
                    quantity: a("3"),
                    unit_price: m("20"),
                },
            },
            EstimateLine {
                id: id(2),
                description: "Transport".into(),
                value: EstimateValue::Fixed {
                    amount: m("40"),
                    explanation: "Quote".into(),
                },
            },
        ];
        let result = estimate(c(), p(), &rows, m("90")).unwrap();
        assert_eq!(result.total, m("100"));
        assert_eq!(result.not_requested, m("10"));
        assert!(matches!(
            estimate(c(), p(), &rows, m("101")),
            Err(Error::ExceedsCap)
        ));
        rows[1].value = EstimateValue::Fixed {
            amount: m("40"),
            explanation: String::new(),
        };
        assert!(matches!(
            estimate(c(), p(), &rows, m("90")),
            Err(Error::Unknown)
        ));
    }
    #[test]
    fn travel_checks_eligible_days_and_duplicate_period() {
        let row = |n, start: &str, end: &str, days: &str| TravelLine {
            id: id(n),
            employee_id: id(10),
            position_id: id(11),
            starts: start.into(),
            ends: end.into(),
            eligible_days: a(days),
            daily_rate: m("100"),
            rate_reference: "Rule 1".into(),
        };
        let mut rows = vec![
            row(1, "2026-11-01", "2026-11-03", "2"),
            row(2, "2026-11-04", "2026-11-05", "1"),
        ];
        assert_eq!(travel(c(), p(), &rows).unwrap().total, m("300"));
        rows[1].starts = "2026-11-03".into();
        assert!(matches!(travel(c(), p(), &rows), Err(Error::Unknown)));
        rows[1].starts = "2026-11-04".into();
        rows[1].eligible_days = a("3");
        assert!(matches!(travel(c(), p(), &rows), Err(Error::ExceedsCap)));
    }
    #[test]
    fn full_refund_stays_open_partial_does_not_close() {
        let mut rows = vec![AdvanceBalance {
            id: id(1),
            issued: m("100"),
            settled: m("10"),
            confirmed_refund: m("5"),
            reserved_elsewhere: m("0"),
            selected: m("85"),
        }];
        let full = settlement(c(), SettlementMode::Full, m("70"), &rows, false, false).unwrap();
        assert_eq!(full.refund_due, m("15"));
        assert_eq!(full.remaining_if_applied, m("15"));
        let extra = settlement(c(), SettlementMode::Full, m("90"), &rows, true, false).unwrap();
        assert_eq!(extra.extra_due, m("5"));
        rows[0].reserved_elsewhere = m("10");
        assert!(matches!(
            settlement(c(), SettlementMode::Full, m("70"), &rows, false, false),
            Err(Error::ExceedsCap)
        ));
        rows[0].selected = m("50");
        let partial =
            settlement(c(), SettlementMode::Partial, m("50"), &rows, false, false).unwrap();
        assert_eq!(partial.refund_due, m("0"));
        assert_eq!(partial.remaining_if_applied, m("35"));
        assert!(matches!(
            settlement(
                c(),
                SettlementMode::WithoutAdvance,
                m("10"),
                &[],
                true,
                false
            ),
            Err(Error::Unknown)
        ));
        assert_eq!(
            settlement(
                c(),
                SettlementMode::WithoutAdvance,
                m("10"),
                &[],
                true,
                true
            )
            .unwrap()
            .extra_due,
            m("10")
        );
    }
    #[test]
    fn supplier_caps_do_not_double_spend_and_offsets_are_bounded() {
        let limit = |cap, paid, held| PaymentLimit {
            cap: m(cap),
            confirmed_paid: m(paid),
            outstanding_holds: m(held),
        };
        let mut payment = SupplierPayment {
            currency: c(),
            stage: DeliveryStage::AfterDelivery,
            eligible_gross: m("100"),
            discount: m("5"),
            retention: m("5"),
            withholding: m("0"),
            advance_offset: m("20"),
            advance_available: m("20"),
            requested: m("30"),
            contract: limit("200", "100", "10"),
            installment: limit("50", "10", "10"),
            budget: limit("100", "40", "20"),
        };
        let result = supplier(&payment).unwrap();
        assert_eq!(result.net, m("70"));
        assert_eq!(result.payable_cap, m("30"));
        payment.requested = m("31");
        assert!(matches!(supplier(&payment), Err(Error::ExceedsCap)));
        payment.requested = m("30");
        payment.advance_offset = m("21");
        assert!(matches!(supplier(&payment), Err(Error::ExceedsCap)));
    }
}
