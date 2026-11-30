//! Bounded repeatable rows using the existing typed scalar form compiler.
use crate::schema::Schema;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use uuid::Uuid;

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Row {
    pub id: Uuid,
    pub values: BTreeMap<String, Value>,
}

#[derive(Debug, Eq, PartialEq)]
pub enum TableError {
    Bounds,
    RowIdentity { index: usize },
    InvalidRow { id: Uuid },
}
/// Structural validation only; values remain user declarations.
pub fn validate_rows(
    schema: &Schema,
    rows: &[Row],
    min: usize,
    max: usize,
) -> Result<(), TableError> {
    if max == 0 || max > 5000 || min > max || rows.len() < min || rows.len() > max {
        return Err(TableError::Bounds);
    }
    let mut seen = BTreeSet::new();
    for (index, row) in rows.iter().enumerate() {
        if row.id.is_nil() || !seen.insert(row.id) {
            return Err(TableError::RowIdentity { index });
        }
        schema
            .validate(&row.values)
            .map_err(|_| TableError::InvalidRow { id: row.id })?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stable_row_ids_and_typed_cells() {
        let schema = crate::schema::compile(br#"{"version":1,"fields":[{"key":"amount","type":"decimal","required":true,"required_when_visible":false}]}"#).unwrap();
        let mut rows = vec![Row {
            id: Uuid::from_u128(1),
            values: BTreeMap::from([("amount".to_owned(), Value::String("2.5".to_owned()))]),
        }];
        assert_eq!(validate_rows(&schema, &rows, 1, 10), Ok(()));
        rows.push(Row {
            id: Uuid::from_u128(1),
            values: BTreeMap::new(),
        });
        assert_eq!(
            validate_rows(&schema, &rows, 1, 10),
            Err(TableError::RowIdentity { index: 1 })
        );
        rows[1].id = Uuid::from_u128(2);
        assert_eq!(
            validate_rows(&schema, &rows, 1, 10),
            Err(TableError::InvalidRow {
                id: Uuid::from_u128(2)
            })
        );
    }
}
