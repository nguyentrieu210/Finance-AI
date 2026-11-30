//! Bounded, ordered decimal expressions. No scripts or implicit rounding.
use finance_shared::money::Amount;
use std::collections::BTreeMap;

#[derive(Clone, Copy, Debug)]
pub enum Expression<'a> {
    Add(&'a str, &'a str),
    Subtract(&'a str, &'a str),
    Multiply(&'a str, &'a str),
    Sum(&'a str),
}

#[derive(Clone, Copy, Debug)]
pub struct Formula<'a> {
    pub target: &'a str,
    pub expression: Expression<'a>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Error {
    Invalid,
    Missing,
    Overflow,
    Precision,
}

fn key_valid(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 64
        && key.as_bytes()[0].is_ascii_alphabetic()
        && key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

/// Exact decimal product; reject rather than round intermediate values.
fn multiply(a: Amount, b: Amount) -> Result<Amount, Error> {
    let a = a.decimal();
    let b = b.decimal();
    let mut units = a
        .mantissa()
        .checked_mul(b.mantissa())
        .ok_or(Error::Overflow)?;
    let mut scale = a.scale() + b.scale();
    while scale > 0 && units % 10 == 0 {
        units /= 10;
        scale -= 1;
    }
    if scale > 8 {
        return Err(Error::Precision);
    }
    let abs = units.checked_abs().ok_or(Error::Overflow)?;
    let factor = 10_i128.pow(scale);
    let sign = if units < 0 { "-" } else { "" };
    let value = if scale == 0 {
        format!("{sign}{abs}")
    } else {
        format!(
            "{sign}{}.{:0width$}",
            abs / factor,
            abs % factor,
            width = scale as usize
        )
    };
    Amount::parse(&value).map_err(|_| Error::Overflow)
}

/// Tables must be validated and projected from a single compatible unit
/// before invoking this decimal-only evaluator. Missing is never zero.
pub fn evaluate(
    inputs: &BTreeMap<String, Amount>,
    columns: &BTreeMap<String, Vec<Option<Amount>>>,
    formulas: &[Formula<'_>],
) -> Result<BTreeMap<String, Amount>, Error> {
    if inputs.len() > 256
        || columns.len() > 256
        || formulas.len() > 256
        || inputs
            .keys()
            .chain(columns.keys())
            .any(|key| !key_valid(key))
        || columns.values().any(|column| column.len() > 5000)
    {
        return Err(Error::Invalid);
    }
    let mut values = inputs.clone();
    let mut results = BTreeMap::new();
    for formula in formulas {
        if !key_valid(formula.target)
            || values.contains_key(formula.target)
            || columns.contains_key(formula.target)
        {
            return Err(Error::Invalid);
        }
        let read = |key: &str| values.get(key).copied().ok_or(Error::Missing);
        let result = match formula.expression {
            Expression::Add(a, b) => read(a)?
                .checked_add(read(b)?)
                .map_err(|_| Error::Overflow)?,
            Expression::Subtract(a, b) => read(a)?
                .checked_sub(read(b)?)
                .map_err(|_| Error::Overflow)?,
            Expression::Multiply(a, b) => multiply(read(a)?, read(b)?)?,
            Expression::Sum(key) => {
                let column = columns.get(key).ok_or(Error::Missing)?;
                if column.is_empty() {
                    return Err(Error::Missing);
                }
                let mut total = Amount::parse("0").map_err(|_| Error::Overflow)?;
                for cell in column {
                    total = total
                        .checked_add(cell.ok_or(Error::Missing)?)
                        .map_err(|_| Error::Overflow)?;
                }
                total
            }
        };
        values.insert(formula.target.to_owned(), result);
        results.insert(formula.target.to_owned(), result);
    }
    Ok(results)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ordered_formulas_and_complete_column() {
        let n = Amount::parse("10").unwrap();
        let inputs = BTreeMap::from([("advance".to_owned(), n)]);
        let mut columns = BTreeMap::from([("expenses".to_owned(), vec![Some(n); 7])]);
        let formulas = [
            Formula {
                target: "total",
                expression: Expression::Sum("expenses"),
            },
            Formula {
                target: "difference",
                expression: Expression::Subtract("total", "advance"),
            },
        ];
        assert_eq!(
            evaluate(&inputs, &columns, &formulas).unwrap()["difference"],
            Amount::parse("60").unwrap()
        );
        columns.get_mut("expenses").unwrap()[6] = None;
        assert_eq!(evaluate(&inputs, &columns, &formulas), Err(Error::Missing));
        assert_eq!(
            evaluate(&inputs, &columns, &[formulas[1], formulas[0]]),
            Err(Error::Missing)
        );
    }
}
