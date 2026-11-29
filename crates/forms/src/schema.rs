//! Typed, bounded synthetic form schema. No executable expressions or approval.
use finance_shared::money::{Amount, Money};
use serde::Deserialize;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq)]
#[serde(rename_all = "snake_case")]
enum Type {
    Text,
    Decimal,
    Money,
    Date,
    Boolean,
    Enum,
    Table,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Condition {
    field: String,
    equals: Value,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Layout {
    row: u16,
    column: u8,
    width: u8,
}

#[derive(Clone, Debug, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct TableSpec {
    pub row_schema: Value,
    pub min_rows: usize,
    pub max_rows: usize,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub calculations: Vec<crate::table_preview::Calculation>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub totals: Vec<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Field {
    key: String,
    label: Option<String>,
    #[serde(rename = "type")]
    ty: Type,
    required: bool,
    required_when_visible: bool,
    visible_if: Option<Condition>,
    options: Option<Vec<String>>,
    source_path: Option<String>,
    layout: Option<Layout>,
    table: Option<TableSpec>,
    #[serde(skip)]
    row_schema: Option<Box<Schema>>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Raw {
    version: u64,
    fields: Vec<Field>,
}

pub struct Schema {
    version: u64,
    fields: BTreeMap<String, Field>,
    order: Vec<String>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Error {
    InvalidSchema,
    DuplicateField,
    Dependency,
    HiddenRequired,
    InvalidType,
    UnknownField,
    HiddenValue,
    MissingRequired,
    InvalidInput,
}

fn key_valid(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 64
        && key.as_bytes()[0].is_ascii_alphabetic()
        && key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

fn source_path_valid(path: &str) -> bool {
    !path.is_empty()
        && path.len() <= 128
        && path.split('.').all(|part| {
            !part.is_empty() && part.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
        })
}

fn typed(field: &Field, value: &Value) -> bool {
    match field.ty {
        Type::Text => value.as_str().is_some_and(|s| {
            !s.trim().is_empty() && s.len() <= 4096 && !s.chars().any(char::is_control)
        }),
        Type::Decimal => value.as_str().is_some_and(|s| Amount::parse(s).is_ok()),
        Type::Money => serde_json::from_value::<Money>(value.clone()).is_ok(),
        Type::Date => value.as_str().is_some_and(|s| {
            s.len() == 10
                && !s.starts_with("0000")
                && chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d")
                    .is_ok_and(|d| d.to_string() == s)
        }),
        Type::Table => {
            let (Some(spec), Some(schema)) = (&field.table, &field.row_schema) else {
                return false;
            };
            let Some(rows) = value.as_array() else {
                return false;
            };
            if rows.len() < spec.min_rows || rows.len() > spec.max_rows {
                return false;
            }
            let Ok(parsed) = serde_json::from_value::<Vec<crate::table::Row>>(value.clone()) else {
                return false;
            };
            if rows
                .iter()
                .zip(&parsed)
                .any(|(raw, row)| raw["id"].as_str() != Some(row.id.to_string().as_str()))
            {
                return false;
            }
            crate::table::validate_rows(schema, &parsed, spec.min_rows, spec.max_rows).is_ok()
                && crate::table_preview::calculate(
                    &spec.row_schema,
                    &parsed,
                    &spec.calculations,
                    &spec.totals,
                )
                .is_ok()
        }
        Type::Boolean => value.is_boolean(),
        Type::Enum => value.as_str().is_some_and(|s| {
            field
                .options
                .as_ref()
                .is_some_and(|o| o.iter().any(|v| v == s))
        }),
    }
}

pub fn compile(bytes: &[u8]) -> Result<Schema, Error> {
    compile_level(bytes, true)
}

fn compile_level(bytes: &[u8], allow_table: bool) -> Result<Schema, Error> {
    if bytes.is_empty() || bytes.len() > 65_536 {
        return Err(Error::InvalidSchema);
    }
    let raw: Raw = serde_json::from_slice(bytes).map_err(|_| Error::InvalidSchema)?;
    if raw.version == 0
        || raw.version > 9_007_199_254_740_991
        || raw.fields.is_empty()
        || raw.fields.len() > 256
    {
        return Err(Error::InvalidSchema);
    }
    let mut fields = BTreeMap::new();
    let mut order = Vec::new();
    let mut occupied = BTreeSet::new();
    for mut field in raw.fields {
        match (&field.ty, &field.table) {
            (Type::Table, Some(spec))
                if allow_table
                    && spec.max_rows > 0
                    && spec.max_rows <= 5000
                    && spec.min_rows <= spec.max_rows =>
            {
                let bytes =
                    serde_json::to_vec(&spec.row_schema).map_err(|_| Error::InvalidSchema)?;
                field.row_schema = Some(Box::new(compile_level(&bytes, false)?));
                crate::table_preview::plan(&spec.row_schema, &spec.calculations, &spec.totals)
                    .map_err(|_| Error::InvalidSchema)?;
            }
            (Type::Table, _) | (_, Some(_)) => return Err(Error::InvalidSchema),
            _ => {}
        }
        if !key_valid(&field.key) {
            return Err(Error::InvalidSchema);
        }
        if field.label.as_ref().is_some_and(|label| {
            label.trim().is_empty() || label.len() > 200 || label.chars().any(char::is_control)
        }) {
            return Err(Error::InvalidSchema);
        }
        if field.required && field.visible_if.is_some() {
            return Err(Error::HiddenRequired);
        }
        if field
            .source_path
            .as_deref()
            .is_some_and(|path| !source_path_valid(path))
        {
            return Err(Error::InvalidSchema);
        }
        if field.layout.as_ref().is_some_and(|layout| {
            layout.column >= 12
                || layout.width == 0
                || layout.width > 12
                || u16::from(layout.column) + u16::from(layout.width) > 12
                || layout.row > 4095
        }) {
            return Err(Error::InvalidSchema);
        }
        if let Some(layout) = &field.layout {
            for column in layout.column..layout.column + layout.width {
                if !occupied.insert((layout.row, column)) {
                    return Err(Error::InvalidSchema);
                }
            }
        }
        if field.required_when_visible && (field.visible_if.is_none() || field.required) {
            return Err(Error::InvalidSchema);
        }
        match (&field.ty, &field.options) {
            (Type::Enum, Some(options))
                if !options.is_empty()
                    && options.len() <= 64
                    && options.iter().all(|v| {
                        !v.trim().is_empty() && v.len() <= 128 && !v.chars().any(char::is_control)
                    })
                    && options.iter().collect::<BTreeSet<_>>().len() == options.len() => {}
            (Type::Enum, _) | (_, Some(_)) => return Err(Error::InvalidSchema),
            _ => (),
        }
        // Conditions must depend on preceding fields, a bounded topological
        // order that rejects cycles and hidden controls from future nodes.
        if let Some(condition) = &field.visible_if {
            let previous = fields.get(&condition.field).ok_or(Error::Dependency)?;
            if !typed(previous, &condition.equals)
                || !matches!(previous.ty, Type::Boolean | Type::Enum)
            {
                return Err(Error::InvalidType);
            }
        }
        order.push(field.key.clone());
        if fields.insert(field.key.clone(), field).is_some() {
            return Err(Error::DuplicateField);
        }
    }
    Ok(Schema {
        version: raw.version,
        fields,
        order,
    })
}

impl Schema {
    /// Recalculate from immutable schema and declared inputs; derived outputs
    /// are not accepted as declarations or treated as verified financial facts.
    pub fn computed_tables(
        &self,
        values: &BTreeMap<String, Value>,
    ) -> Result<BTreeMap<String, crate::table_preview::Preview>, Error> {
        self.validate(values)?;
        let mut computed = BTreeMap::new();
        for key in &self.order {
            let field = &self.fields[key];
            if let (Some(spec), Some(value)) = (&field.table, values.get(key)) {
                let rows = serde_json::from_value::<Vec<crate::table::Row>>(value.clone())
                    .map_err(|_| Error::InvalidType)?;
                let preview = crate::table_preview::calculate(
                    &spec.row_schema,
                    &rows,
                    &spec.calculations,
                    &spec.totals,
                )
                .map_err(|_| Error::InvalidType)?;
                computed.insert(key.clone(), preview);
            }
        }
        Ok(computed)
    }

    pub fn version(&self) -> u64 {
        self.version
    }
    /// Returns ordered visible field keys. Missing optional control means
    /// dependent hidden; caller cannot submit hidden values or unknown fields.
    pub fn validate(&self, values: &BTreeMap<String, Value>) -> Result<Vec<String>, Error> {
        if values.len() > self.fields.len() || values.keys().any(|k| !self.fields.contains_key(k)) {
            return Err(Error::UnknownField);
        }
        let mut visible = BTreeSet::new();
        let mut ordered = Vec::new();
        for key in &self.order {
            let field = &self.fields[key];
            let show = field.visible_if.as_ref().is_none_or(|condition| {
                visible.contains(&condition.field)
                    && values.get(&condition.field) == Some(&condition.equals)
            });
            let value = values.get(key);
            if !show {
                if value.is_some() {
                    return Err(Error::HiddenValue);
                }
                continue;
            }
            if let Some(value) = value {
                if !typed(field, value) {
                    return Err(Error::InvalidType);
                }
            } else if field.required || field.required_when_visible {
                return Err(Error::MissingRequired);
            }
            visible.insert(key.clone());
            ordered.push(key.clone());
        }
        Ok(ordered)
    }
    pub fn validate_json(&self, bytes: &[u8]) -> Result<Vec<String>, Error> {
        if bytes.len() > 262_144 {
            return Err(Error::InvalidInput);
        }
        // Use a visitor to reject duplicate input keys rather than last-wins JSON.
        struct Values(BTreeMap<String, Value>);
        impl<'de> Deserialize<'de> for Values {
            fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
                struct Visitor;
                impl<'de> serde::de::Visitor<'de> for Visitor {
                    type Value = Values;
                    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                        f.write_str("unique form field object")
                    }
                    fn visit_map<M: serde::de::MapAccess<'de>>(
                        self,
                        mut map: M,
                    ) -> Result<Values, M::Error> {
                        let mut values = BTreeMap::new();
                        while let Some((key, value)) = map.next_entry::<String, Value>()? {
                            if values.len() >= 256 || values.insert(key, value).is_some() {
                                return Err(serde::de::Error::custom(
                                    "duplicate or excessive form field",
                                ));
                            }
                        }
                        Ok(Values(values))
                    }
                }
                d.deserialize_map(Visitor)
            }
        }
        let values: Values = serde_json::from_slice(bytes).map_err(|_| Error::InvalidInput)?;
        self.validate(&values.0)
    }
}

#[derive(Debug, serde::Serialize)]
pub struct FieldStatus {
    pub key: String,
    pub visible: bool,
    pub required: bool,
    pub issue: Option<&'static str>,
}

#[derive(Debug, serde::Serialize)]
pub struct ValidationReport {
    pub valid: bool,
    pub fields: Vec<FieldStatus>,
    pub unknown_fields: Vec<String>,
}

impl Schema {
    /// Read-only designer feedback. Reports all invalid fields; does not certify evidence.
    pub fn inspect(&self, values: &BTreeMap<String, Value>) -> ValidationReport {
        let unknown_fields: Vec<_> = values
            .keys()
            .filter(|k| !self.fields.contains_key(*k))
            .cloned()
            .collect();
        let mut usable = BTreeSet::new();
        let mut fields = Vec::with_capacity(self.order.len());
        for key in &self.order {
            let field = &self.fields[key];
            let visible = field.visible_if.as_ref().is_none_or(|c| {
                usable.contains(&c.field) && values.get(&c.field) == Some(&c.equals)
            });
            let required = visible && (field.required || field.required_when_visible);
            let issue = match (visible, values.get(key)) {
                (false, Some(_)) => Some("HIDDEN_VALUE"),
                (true, Some(v)) if !typed(field, v) => Some("INVALID_TYPE"),
                (true, None) if required => Some("MISSING_REQUIRED"),
                _ => None,
            };
            if visible && issue.is_none() && values.contains_key(key) {
                usable.insert(key.clone());
            }
            fields.push(FieldStatus {
                key: key.clone(),
                visible,
                required,
                issue,
            });
        }
        let valid = unknown_fields.is_empty() && fields.iter().all(|f| f.issue.is_none());
        ValidationReport {
            valid,
            fields,
            unknown_fields,
        }
    }
}

#[derive(Debug, serde::Serialize)]
pub struct MigrationPreview {
    pub from_version: u64,
    pub to_version: u64,
    pub renamed: Vec<(String, String)>,
    pub dropped: Vec<String>,
    pub incompatible: Vec<String>,
    pub candidate_values: BTreeMap<String, Value>,
    pub validation: ValidationReport,
}

/// Preview only. Carry forward unique matching source paths with identical type.
pub fn preview_migration(
    old: &Schema,
    new: &Schema,
    values: &BTreeMap<String, Value>,
) -> Result<MigrationPreview, Error> {
    if new.version <= old.version || !old.inspect(values).valid {
        return Err(Error::InvalidInput);
    }
    let mut renamed = Vec::new();
    let mut dropped = Vec::new();
    let mut incompatible = Vec::new();
    let mut candidate = BTreeMap::new();
    let mut used = BTreeMap::new();
    for key in &new.order {
        let target = &new.fields[key];
        let mut matches =
            old.fields
                .values()
                .filter(|source| match (&source.source_path, &target.source_path) {
                    (Some(a), Some(b)) => a == b,
                    (None, None) => source.key == target.key,
                    _ => false,
                });
        let Some(source) = matches.next() else {
            continue;
        };
        if matches.next().is_some() || used.contains_key(&source.key) {
            incompatible.push(key.clone());
            continue;
        }
        let Some(value) = values.get(&source.key) else {
            continue;
        };
        if source.ty != target.ty || !typed(target, value) {
            incompatible.push(key.clone());
            continue;
        }
        used.insert(source.key.clone(), key.clone());
        candidate.insert(key.clone(), value.clone());
    }
    for field in new.inspect(&candidate).fields {
        if !field.visible && candidate.remove(&field.key).is_some() {
            incompatible.push(field.key);
        }
    }
    for key in values.keys() {
        match used.get(key) {
            Some(target) if candidate.contains_key(target) => {
                if key != target {
                    renamed.push((key.clone(), target.clone()));
                }
            }
            _ => dropped.push(key.clone()),
        }
    }
    let validation = new.inspect(&candidate);
    Ok(MigrationPreview {
        from_version: old.version,
        to_version: new.version,
        renamed,
        dropped,
        incompatible,
        candidate_values: candidate,
        validation,
    })
}

#[cfg(test)]
mod preview_tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn reports_hidden_and_missing_values() {
        let s=compile(br#"{"version":1,"fields":[{"key":"has","type":"boolean","required":true,"required_when_visible":false},{"key":"memo","type":"text","required":false,"required_when_visible":true,"visible_if":{"field":"has","equals":true}}]}"#).unwrap();
        assert_eq!(
            s.inspect(&BTreeMap::from([
                ("has".into(), json!(false)),
                ("memo".into(), json!("hidden"))
            ]))
            .fields[1]
                .issue,
            Some("HIDDEN_VALUE")
        );
        assert_eq!(
            s.inspect(&BTreeMap::from([("has".into(), json!(true))]))
                .fields[1]
                .issue,
            Some("MISSING_REQUIRED")
        );
    }
    #[test]
    fn migration_uses_exact_compatible_source() {
        let old=compile(br#"{"version":1,"fields":[{"key":"a","type":"text","required":true,"required_when_visible":false,"source_path":"request.purpose"}]}"#).unwrap();
        let new=compile(br#"{"version":2,"fields":[{"key":"purpose","type":"text","required":true,"required_when_visible":false,"source_path":"request.purpose"},{"key":"day","type":"date","required":true,"required_when_visible":false}]}"#).unwrap();
        let p = preview_migration(
            &old,
            &new,
            &BTreeMap::from([("a".into(), json!("Synthetic"))]),
        )
        .unwrap();
        assert_eq!(p.renamed, vec![("a".to_owned(), "purpose".to_owned())]);
        assert!(!p.validation.valid);
    }
}

#[cfg(test)]
mod table_schema_tests {
    use super::*;
    use serde_json::json;
    fn definition() -> Value {
        json!({"version":1,"fields":[{
            "key":"expenses","type":"table","required":true,"required_when_visible":false,
            "table":{"min_rows":1,"max_rows":100,"row_schema":{"version":1,"fields":[
                {"key":"quantity","type":"decimal","required":true,"required_when_visible":false},
                {"key":"description","type":"text","required":true,"required_when_visible":false}
            ]}}
        }]})
    }
    fn row() -> Value {
        json!({"id":"00000000-0000-0000-0000-000000000001","values":{"quantity":"2.5","description":"Travel"}})
    }
    #[test]
    fn table_schema_validates_rows_and_rejects_unknown_cells() {
        let schema = compile(&serde_json::to_vec(&definition()).unwrap()).unwrap();
        let mut values = BTreeMap::from([("expenses".into(), json!([row()]))]);
        assert!(schema.validate(&values).is_ok());
        assert!(schema.inspect(&values).valid);
        values.insert("expenses".into(), json!([row(), row()]));
        assert_eq!(schema.validate(&values), Err(Error::InvalidType));
        values.insert("expenses".into(), json!([]));
        assert!(!schema.inspect(&values).valid);
        let mut bad = row();
        bad["values"]["extra"] = json!("untrusted");
        values.insert("expenses".into(), json!([bad]));
        assert!(!schema.inspect(&values).valid);
    }
    #[test]
    fn nested_table_and_invalid_bounds_are_rejected() {
        let mut def = definition();
        def["fields"][0]["table"]["row_schema"] = definition();
        assert!(matches!(
            compile(&serde_json::to_vec(&def).unwrap()),
            Err(Error::InvalidSchema)
        ));
        let mut def = definition();
        def["fields"][0]["table"]["max_rows"] = json!(0);
        assert!(matches!(
            compile(&serde_json::to_vec(&def).unwrap()),
            Err(Error::InvalidSchema)
        ));
    }
}

#[cfg(test)]
mod pinned_formula_tests {
    use super::*;
    use serde_json::json;
    fn definition() -> Value {
        json!({"version":2,"fields":[{
            "key":"lines","type":"table","required":true,"required_when_visible":false,
            "table":{"min_rows":1,"max_rows":100,"row_schema":{"version":1,"fields":[
                {"key":"quantity","type":"decimal","required":true,"required_when_visible":false},
                {"key":"unit_price","type":"decimal","required":true,"required_when_visible":false}
            ]},"calculations":[{"target":"amount","expression":{"op":"multiply","left":"quantity","right":"unit_price"}}],
            "totals":["amount"]}
        }]})
    }
    #[test]
    fn pinned_form_calculates_all_rows_and_rejects_injected_outputs() {
        let schema = compile(&serde_json::to_vec(&definition()).unwrap()).unwrap();
        let rows: Vec<_> = (1..=7).map(|i|json!({"id":uuid::Uuid::from_u128(i),"values":{"quantity":"3","unit_price":"20"}})).collect();
        let mut values = BTreeMap::from([("lines".into(), json!(rows))]);
        assert!(schema.inspect(&values).valid);
        assert_eq!(
            schema.computed_tables(&values).unwrap()["lines"].totals["amount"],
            Amount::parse("420").unwrap()
        );
        values.get_mut("lines").unwrap()[0]["values"]["amount"] = json!("999");
        assert!(!schema.inspect(&values).valid);
    }
    #[test]
    fn schema_rejects_forward_refs_and_values_reject_precision_loss() {
        let mut invalid = definition();
        invalid["fields"][0]["table"]["calculations"][0]["expression"]["left"] = json!("amount");
        assert!(matches!(
            compile(&serde_json::to_vec(&invalid).unwrap()),
            Err(Error::InvalidSchema)
        ));
        let schema = compile(&serde_json::to_vec(&definition()).unwrap()).unwrap();
        let values = BTreeMap::from([(
            "lines".into(),
            json!([{"id":"00000000-0000-0000-0000-000000000001","values":{"quantity":"0.00000001","unit_price":"0.1"}}]),
        )]);
        assert!(!schema.inspect(&values).valid);
    }
}
