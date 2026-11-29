//! Read-only generic decimal table calculation. No financial posting or policy activation.
use crate::{
    formula::{self, Expression, Formula},
    schema::{self, Schema},
    table::{self, Row},
};
use finance_shared::money::Amount;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use uuid::Uuid;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "snake_case", tag = "op", deny_unknown_fields)]
pub enum Operation {
    Add { left: String, right: String },
    Subtract { left: String, right: String },
    Multiply { left: String, right: String },
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Calculation {
    pub target: String,
    pub expression: Operation,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    pub schema: Value,
    pub rows: Vec<Row>,
    pub min_rows: usize,
    pub max_rows: usize,
    pub calculations: Vec<Calculation>,
    pub totals: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct ComputedRow {
    pub id: Uuid,
    pub calculated: BTreeMap<String, Amount>,
}

#[derive(Debug, Serialize)]
pub struct Preview {
    pub preview_only: bool,
    pub rows: Vec<ComputedRow>,
    pub totals: BTreeMap<String, Amount>,
}

fn key_valid(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 64
        && key.as_bytes()[0].is_ascii_alphabetic()
        && key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

pub(crate) type Plan<'a> = (BTreeSet<&'a str>, Vec<Formula<'a>>);

/// Validate ordered formula references independently of sample rows.
pub(crate) fn plan<'a>(
    row_schema: &'a Value,
    calculations: &'a [Calculation],
    totals: &'a [String],
) -> Result<Plan<'a>, &'static str> {
    if calculations.len() > 64 || totals.len() > 64 {
        return Err("LIMIT");
    }
    let fields = row_schema["fields"].as_array().ok_or("INVALID_SCHEMA")?;
    if fields.iter().any(|f| f["type"] == "table") {
        return Err("NESTED_TABLE");
    }
    let reserved: BTreeSet<&str> = fields.iter().filter_map(|f| f["key"].as_str()).collect();
    let decimal: BTreeSet<&str> = fields
        .iter()
        .filter(|f| f["type"] == "decimal")
        .filter_map(|f| f["key"].as_str())
        .collect();
    let mut available = decimal.clone();
    let mut formulas = Vec::new();
    for calc in calculations {
        let target = calc.target.as_str();
        if !key_valid(target) || reserved.contains(target) || available.contains(target) {
            return Err("DUPLICATE_TARGET");
        }
        let (left, right, expression) = match &calc.expression {
            Operation::Add { left, right } => (left, right, Expression::Add(left, right)),
            Operation::Subtract { left, right } => (left, right, Expression::Subtract(left, right)),
            Operation::Multiply { left, right } => (left, right, Expression::Multiply(left, right)),
        };
        if !available.contains(left.as_str()) || !available.contains(right.as_str()) {
            return Err("UNKNOWN_OR_FORWARD_REFERENCE");
        }
        available.insert(target);
        formulas.push(Formula { target, expression });
    }
    let mut requested = BTreeSet::new();
    for name in totals {
        if !available.contains(name.as_str()) || !requested.insert(name.as_str()) {
            return Err("INVALID_TOTAL");
        }
    }
    Ok((decimal, formulas))
}

pub fn preview(input: &Request) -> Result<Preview, &'static str> {
    if input.rows.len() > 5000
        || serde_json::to_vec(&input.rows)
            .map_err(|_| "INVALID_ROWS")?
            .len()
            > 262144
    {
        return Err("LIMIT");
    }
    let schema_bytes = serde_json::to_vec(&input.schema).map_err(|_| "INVALID_SCHEMA")?;
    let compiled: Schema = schema::compile(&schema_bytes).map_err(|_| "INVALID_SCHEMA")?;
    table::validate_rows(&compiled, &input.rows, input.min_rows, input.max_rows)
        .map_err(|_| "INVALID_ROWS")?;
    calculate(
        &input.schema,
        &input.rows,
        &input.calculations,
        &input.totals,
    )
}

/// Caller must validate row structure against the pinned schema first.
pub(crate) fn calculate(
    schema: &Value,
    input_rows: &[Row],
    calculations: &[Calculation],
    requested_totals: &[String],
) -> Result<Preview, &'static str> {
    let (decimal, formulas) = plan(schema, calculations, requested_totals)?;
    let mut totals = BTreeMap::new();
    let zero = Amount::parse("0").map_err(|_| "OVERFLOW")?;
    for name in requested_totals {
        totals.insert(name.clone(), zero);
    }
    let mut rows = Vec::with_capacity(input_rows.len());
    for row in input_rows {
        let mut values = BTreeMap::new();
        for (key, value) in &row.values {
            if decimal.contains(key.as_str()) {
                let raw = value.as_str().ok_or("INVALID_DECIMAL")?;
                values.insert(
                    key.clone(),
                    Amount::parse(raw).map_err(|_| "INVALID_DECIMAL")?,
                );
            }
        }
        let calculated = formula::evaluate(&values, &BTreeMap::new(), &formulas)
            .map_err(|_| "CALCULATION_FAILED")?;
        for (name, total) in &mut totals {
            let value = calculated
                .get(name)
                .or_else(|| values.get(name))
                .ok_or("MISSING_TOTAL_VALUE")?;
            *total = total.checked_add(*value).map_err(|_| "OVERFLOW")?;
        }
        rows.push(ComputedRow {
            id: row.id,
            calculated,
        });
    }
    // No rows is not a verified zero when totals were requested.
    if rows.is_empty() && !totals.is_empty() {
        return Err("MISSING_TOTAL_VALUE");
    }
    Ok(Preview {
        preview_only: true,
        rows,
        totals,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn request() -> Request {
        serde_json::from_value(json!({
            "schema":{"version":1,"fields":[
                {"key":"quantity","type":"decimal","required":true,"required_when_visible":false},
                {"key":"unit_price","type":"decimal","required":true,"required_when_visible":false}
            ]},
            "rows":(1..=7).map(|i|json!({"id":Uuid::from_u128(i),"values":{"quantity":"3","unit_price":"20"}})).collect::<Vec<_>>(),
            "min_rows":1,"max_rows":100,
            "calculations":[{"target":"amount","expression":{"op":"multiply","left":"quantity","right":"unit_price"}}],
            "totals":["amount"]
        })).unwrap()
    }

    #[test]
    fn multiplies_each_row_and_totals_all_rows() {
        let req = request();
        let result = preview(&req).unwrap();
        assert!(result.preview_only);
        assert_eq!(result.rows.len(), 7);
        assert_eq!(
            result.rows[6].calculated["amount"],
            Amount::parse("60").unwrap()
        );
        assert_eq!(result.totals["amount"], Amount::parse("420").unwrap());
    }

    #[test]
    fn rejects_missing_cells_duplicates_and_untrusted_computed_values() {
        let mut req = request();
        req.rows[6].values.remove("unit_price");
        assert_eq!(preview(&req).unwrap_err(), "INVALID_ROWS");
        let mut req = request();
        req.rows[6].id = req.rows[0].id;
        assert_eq!(preview(&req).unwrap_err(), "INVALID_ROWS");
        let mut req = request();
        req.rows[0].values.insert("amount".into(), json!("999999"));
        assert_eq!(preview(&req).unwrap_err(), "INVALID_ROWS");
    }

    #[test]
    fn rejects_forward_refs_and_precision_loss() {
        let mut req = request();
        req.calculations[0].expression = Operation::Multiply {
            left: "amount".into(),
            right: "quantity".into(),
        };
        assert_eq!(preview(&req).unwrap_err(), "UNKNOWN_OR_FORWARD_REFERENCE");
        let mut req = request();
        req.rows[0]
            .values
            .insert("quantity".into(), json!("0.00000001"));
        req.rows[0].values.insert("unit_price".into(), json!("0.1"));
        assert_eq!(preview(&req).unwrap_err(), "CALCULATION_FAILED");
    }
}
