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
    for field in raw.fields {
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
