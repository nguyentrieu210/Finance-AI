//! Bounded Office admission and fenced export. Run converters in an OS-isolated,
//! network-denied worker; this module never forwards service credentials.
use base64::{Engine, engine::general_purpose::STANDARD};
use quick_xml::{Reader, events::Event};
use regex::Regex;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, File, OpenOptions},
    io::{Cursor, Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::OnceLock,
    thread,
    time::{Duration, Instant},
};
use uuid::Uuid;
use zip::{ZipArchive, ZipWriter, write::SimpleFileOptions};

pub type Result<T> = std::result::Result<T, String>;
pub const LIMIT: usize = 100 * 1024 * 1024;
const INPUT_LIMIT: usize = 25 * 1024 * 1024;
const WORD: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const INVALID: &str = "invalid render material or template";
type Values = BTreeMap<String, String>;
#[path = "office_tables.rs"]
mod office_tables;
#[path = "office_original.rs"]
pub mod original;

fn require(ok: bool) -> Result<()> {
    if ok { Ok(()) } else { Err(INVALID.into()) }
}
fn fail<T>() -> Result<T> {
    Err(INVALID.into())
}
fn io<T>(value: std::io::Result<T>) -> Result<T> {
    value.map_err(|_| INVALID.into())
}
fn text<'a>(v: &'a Value, key: &str) -> Result<&'a str> {
    v.get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| INVALID.into())
}
fn integer(v: &Value, key: &str) -> Result<u64> {
    v.get(key)
        .and_then(Value::as_u64)
        .ok_or_else(|| INVALID.into())
}
fn list<'a>(v: &'a Value, key: &str) -> Result<&'a Vec<Value>> {
    v.get(key)
        .and_then(Value::as_array)
        .ok_or_else(|| INVALID.into())
}
fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn valid_digest(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
fn uid(s: &str) -> Result<String> {
    Uuid::parse_str(s)
        .map(|v| v.to_string())
        .map_err(|_| INVALID.into())
}
fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(v) => *v,
        Value::Array(v) => !v.is_empty(),
        Value::Object(v) => !v.is_empty(),
        Value::String(v) => !v.is_empty(),
        Value::Number(v) => v.as_f64() != Some(0.0),
    }
}
fn local(s: &str) -> &str {
    s.rsplit(':').next().unwrap_or(s)
}

#[derive(Clone, Debug)]
pub struct Element {
    name: String,
    namespace: String,
    attrs: BTreeMap<String, String>,
    children: Vec<Node>,
}
#[derive(Clone, Debug)]
enum Node {
    Element(Element),
    Text(String),
}

fn namespace(name: &str, ns: &BTreeMap<String, String>, attribute: bool) -> Result<String> {
    match name.split_once(':') {
        Some((prefix, _)) => ns.get(prefix).cloned().ok_or_else(|| INVALID.into()),
        None if attribute => Ok(String::new()),
        None => Ok(ns.get("").cloned().unwrap_or_default()),
    }
}
fn parse_start(
    e: &quick_xml::events::BytesStart<'_>,
    inherited: &BTreeMap<String, String>,
    decoder: quick_xml::encoding::Decoder,
) -> Result<(Element, BTreeMap<String, String>)> {
    let name = std::str::from_utf8(e.name().as_ref())
        .map_err(|_| INVALID)?
        .to_string();
    let mut ns = inherited.clone();
    let mut attrs = BTreeMap::new();
    for attr in e.attributes() {
        let attr = attr.map_err(|_| INVALID)?;
        let key = std::str::from_utf8(attr.key.as_ref())
            .map_err(|_| INVALID)?
            .to_string();
        let value = attr
            .decode_and_unescape_value(decoder)
            .map_err(|_| INVALID)?
            .into_owned();
        if key == "xmlns" {
            require(
                value != "http://www.w3.org/2000/xmlns/"
                    && value != "http://www.w3.org/XML/1998/namespace",
            )?;
            ns.insert(String::new(), value.clone());
        }
        if let Some(prefix) = key.strip_prefix("xmlns:") {
            require(
                !prefix.is_empty()
                    && !prefix.contains(':')
                    && prefix != "xmlns"
                    && !value.is_empty()
                    && value != "http://www.w3.org/2000/xmlns/",
            )?;
            require((prefix == "xml") == (value == "http://www.w3.org/XML/1998/namespace"))?;
            ns.insert(prefix.to_string(), value.clone());
        }
        require(attrs.insert(key, value).is_none())?;
    }
    let mut expanded = BTreeSet::new();
    for key in attrs
        .keys()
        .filter(|k| *k != "xmlns" && !k.starts_with("xmlns:"))
    {
        require(expanded.insert((namespace(key, &ns, true)?, local(key).to_string())))?;
    }
    let namespace = namespace(&name, &ns, false)?;
    Ok((
        Element {
            name,
            namespace,
            attrs,
            children: vec![],
        },
        ns,
    ))
}

/// UTF-8-only XML parsing. DTD/entities, NUL, alternate encodings, duplicate
/// expanded attributes, undeclared namespace prefixes and multiple roots fail.
pub fn xml_root(data: &[u8]) -> Result<Element> {
    let raw = std::str::from_utf8(data)
        .map_err(|_| INVALID)?
        .trim_start_matches('\u{feff}');
    let upper = raw.to_ascii_uppercase();
    require(!raw.contains('\0') && !upper.contains("<!DOCTYPE") && !upper.contains("<!ENTITY"))?;
    static ENCODING: OnceLock<Regex> = OnceLock::new();
    if let Some(cap) = ENCODING
        .get_or_init(|| {
            Regex::new(r#"(?i)^\s*<\?xml[^?]*encoding\s*=\s*['"]([^'"]+)['"]"#).unwrap()
        })
        .captures(raw)
    {
        require(matches!(
            cap[1].to_ascii_lowercase().as_str(),
            "utf-8" | "utf8"
        ))?;
    }
    let mut reader = Reader::from_str(raw);
    reader.config_mut().check_end_names = true;
    let mut stack: Vec<(Element, BTreeMap<String, String>)> = vec![];
    let mut root = None;
    let base = BTreeMap::from([(
        "xml".to_string(),
        "http://www.w3.org/XML/1998/namespace".to_string(),
    )]);
    let mut nodes = 0usize;
    loop {
        let event = reader.read_event().map_err(|_| INVALID)?;
        let empty = matches!(event, Event::Empty(_));
        match event {
            Event::Start(e) | Event::Empty(e) => {
                let (element, ns) = parse_start(
                    &e,
                    stack.last().map(|s| &s.1).unwrap_or(&base),
                    reader.decoder(),
                )?;
                nodes += 1;
                require(nodes <= 1_000_000 && stack.len() < 256)?;
                if empty {
                    if let Some((parent, _)) = stack.last_mut() {
                        parent.children.push(Node::Element(element));
                    } else {
                        require(root.is_none())?;
                        root = Some(element);
                    }
                } else {
                    stack.push((element, ns));
                }
            }
            Event::End(_) => {
                let (element, _) = stack.pop().ok_or(INVALID)?;
                if let Some((parent, _)) = stack.last_mut() {
                    parent.children.push(Node::Element(element));
                } else {
                    require(root.is_none())?;
                    root = Some(element);
                }
            }
            Event::Text(e) => {
                let value = e.unescape().map_err(|_| INVALID)?.into_owned();
                if let Some((parent, _)) = stack.last_mut() {
                    parent.children.push(Node::Text(value));
                } else {
                    require(value.trim().is_empty())?;
                }
            }
            Event::CData(e) => {
                let value = std::str::from_utf8(e.as_ref())
                    .map_err(|_| INVALID)?
                    .to_string();
                stack
                    .last_mut()
                    .ok_or(INVALID)?
                    .0
                    .children
                    .push(Node::Text(value));
            }
            Event::DocType(_) => return fail(),
            Event::Eof => break,
            Event::Decl(_) | Event::Comment(_) | Event::PI(_) => {}
        }
    }
    require(stack.is_empty())?;
    root.ok_or_else(|| INVALID.into())
}
fn escape(value: &str, attr: bool) -> String {
    let mut out = value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    if attr {
        out = out
            .replace('"', "&quot;")
            .replace('\r', "&#13;")
            .replace('\n', "&#10;")
            .replace('\t', "&#9;");
    }
    out
}
fn serialize(node: &Element, out: &mut String) {
    out.push('<');
    out.push_str(&node.name);
    for (key, value) in &node.attrs {
        out.push(' ');
        out.push_str(key);
        out.push_str("=\"");
        out.push_str(&escape(value, true));
        out.push('"');
    }
    if node.children.is_empty() {
        out.push_str("/>");
        return;
    }
    out.push('>');
    for child in &node.children {
        match child {
            Node::Text(v) => out.push_str(&escape(v, false)),
            Node::Element(e) => serialize(e, out),
        }
    }
    out.push_str("</");
    out.push_str(&node.name);
    out.push('>');
}
fn xml_bytes(node: &Element) -> Vec<u8> {
    let mut out = "<?xml version=\"1.0\" encoding=\"utf-8\"?>".to_string();
    serialize(node, &mut out);
    out.into_bytes()
}
fn walk(node: &Element, action: &mut impl FnMut(&Element) -> Result<()>) -> Result<()> {
    action(node)?;
    for child in &node.children {
        if let Node::Element(e) = child {
            walk(e, action)?;
        }
    }
    Ok(())
}

fn placeholder() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"\{\{([A-Za-z][A-Za-z0-9_.]{0,191})(?:\|(decimal_vi|date_vi|money_vnd))?\}\}")
            .unwrap()
    })
}
pub fn formatted(value: &str, mode: Option<&str>) -> Result<String> {
    require(value.chars().count() <= 16384)?;
    let Some(mode) = mode else {
        return Ok(value.to_string());
    };
    if mode == "date_vi" {
        static DATE: OnceLock<Regex> = OnceLock::new();
        require(
            DATE.get_or_init(|| Regex::new(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$").unwrap())
                .is_match(value),
        )?;
        let date = chrono::NaiveDate::parse_from_str(value, "%Y-%m-%d").map_err(|_| INVALID)?;
        return Ok(date.format("%d/%m/%Y").to_string());
    }
    require(matches!(mode, "decimal_vi" | "money_vnd"))?;
    static DECIMAL: OnceLock<Regex> = OnceLock::new();
    require(
        DECIMAL
            .get_or_init(|| Regex::new(r"^-?(?:0|[1-9][0-9]{0,19})(?:\.[0-9]{1,8})?$").unwrap())
            .is_match(value),
    )?;
    let (negative, number) = value.strip_prefix('-').map_or(("", value), |v| ("-", v));
    let (whole, fraction) = number.split_once('.').unwrap_or((number, ""));
    if mode == "money_vnd" {
        require(fraction.bytes().all(|b| b == b'0'))?;
    }
    let mut grouped = String::new();
    for (i, ch) in whole.chars().enumerate() {
        if i > 0 && (whole.len() - i) % 3 == 0 {
            grouped.push('.');
        }
        grouped.push(ch);
    }
    if mode == "money_vnd" {
        Ok(format!("{negative}{grouped} VND"))
    } else {
        Ok(format!(
            "{negative}{grouped}{}",
            if fraction.is_empty() {
                String::new()
            } else {
                format!(",{fraction}")
            }
        ))
    }
}
pub fn replace_text(source: &str, values: &Values) -> Result<String> {
    let mut out = String::new();
    let mut at = 0;
    for cap in placeholder().captures_iter(source) {
        let m = cap.get(0).ok_or(INVALID)?;
        out.push_str(&source[at..m.start()]);
        let key = &cap[1];
        let mode = cap.get(2).map(|v| v.as_str());
        if mode == Some("money_vnd") {
            require(values.get(&format!("{key}.currency")).map(String::as_str) == Some("VND"))?;
        }
        out.push_str(&formatted(values.get(key).ok_or(INVALID)?, mode)?);
        at = m.end();
    }
    out.push_str(&source[at..]);
    require(!out.contains("{{") && !out.contains("}}"))?;
    Ok(out)
}
pub fn mapping_values(material: &Value) -> Result<Values> {
    let mut values = Values::new();
    let mut ambiguous = BTreeSet::new();
    for field in list(material, "fields")? {
        let key = text(field, "path")?;
        let value = text(field, "value")?;
        require(value.chars().count() <= 16384 && field.get("evidence").is_some_and(truthy))?;
        require(
            !["form.", "declared.", "document.", "declared_table."]
                .iter()
                .any(|prefix| key.starts_with(prefix)),
        )?;
        if values.contains_key(key) {
            ambiguous.insert(key.to_string());
        } else {
            values.insert(key.into(), value.into());
        }
    }
    for key in ambiguous {
        values.remove(&key);
    }
    let empty = vec![];
    let fields = match material.get("form") {
        None => &empty,
        Some(form) => {
            require(form.is_object())?;
            match form.get("fields") {
                None => &empty,
                Some(fields) => fields.as_array().ok_or(INVALID)?,
            }
        }
    };
    require(fields.len() <= 256)?;
    let mut keys = BTreeSet::new();
    static KEY: OnceLock<Regex> = OnceLock::new();
    let key_pattern = KEY.get_or_init(|| Regex::new(r"^[A-Za-z][A-Za-z0-9_]{0,63}$").unwrap());
    for field in fields {
        let key = text(field, "key")?;
        require(key_pattern.is_match(key) && keys.insert(key.to_string()))?;
        if let Some(path) = field.get("source_path").and_then(Value::as_str) {
            if let Some(value) = values.get(path).cloned() {
                values.insert(format!("form.{key}"), value);
                if let Some(currency) = values.get(&format!("{path}.currency")).cloned() {
                    values.insert(format!("form.{key}.currency"), currency);
                }
            }
        }
    }
    if let Some(assertions) = material.get("form_assertions").filter(|v| !v.is_null()) {
        require(assertions.get("verified") == Some(&Value::Bool(false)))?;
        for (key, value) in assertions
            .get("values")
            .and_then(Value::as_object)
            .ok_or(INVALID)?
        {
            require(keys.contains(key))?;
            if value.is_array() {
                require(
                    fields
                        .iter()
                        .any(|f| f["key"].as_str() == Some(key.as_str()) && f["type"] == "table"),
                )?;
                continue;
            }
            let label = match value {
                Value::String(s) => s.clone(),
                Value::Bool(v) => if *v { "Có" } else { "Không" }.into(),
                Value::Object(v)
                    if v.len() == 2 && v.contains_key("amount") && v.contains_key("currency") =>
                {
                    format!("{} {}", text(value, "amount")?, text(value, "currency")?)
                }
                _ => return fail(),
            };
            require(label.chars().count() <= 16384)?;
            values.insert(
                format!("declared.{key}"),
                format!("[Chưa xác minh] {label}"),
            );
        }
    }
    // Only known optional or conditionally hidden fields may render a
    // missing-value label. Missing mandatory and unknown markers still fail.
    if let Some(assertions) = material.get("form_assertions").filter(|v| !v.is_null()) {
        let input = assertions["values"].as_object().ok_or(INVALID)?;
        for field in fields {
            if field["type"] == "table" {
                continue;
            }
            let key = text(field, "key")?;
            if input.contains_key(key) {
                continue;
            }
            let hidden = field
                .get("visible_if")
                .filter(|v| !v.is_null())
                .is_some_and(|condition| {
                    condition["field"]
                        .as_str()
                        .and_then(|k| input.get(k))
                        .is_some_and(|v| v != &condition["equals"])
                });
            if hidden {
                values.insert(format!("declared.{key}"), "Không áp dụng".into());
            } else if field["required"] == false && field["required_when_visible"] == false {
                values.insert(format!("declared.{key}"), "Chưa khai báo".into());
            }
        }
    }
    Ok(values)
}

pub fn document_rows(material: &Value) -> Result<Vec<Values>> {
    let docs = list(material, "documents")?;
    require(docs.len() <= 64)?;
    let mut sorted = docs
        .iter()
        .map(|d| Ok((text(d, "id")?, d)))
        .collect::<Result<Vec<_>>>()?;
    sorted.sort_by_key(|(id, _)| *id);
    let mut seen = BTreeSet::new();
    let mut rows = vec![];
    for (_, doc) in sorted {
        let key = uid(text(doc, "id")?)?;
        let size = integer(doc, "bytes")?;
        let hash = text(doc, "sha256")?;
        require(seen.insert(key.clone()) && size > 0 && valid_digest(hash))?;
        rows.push(BTreeMap::from([
            ("document.number".into(), (rows.len() + 1).to_string()),
            ("document.id".into(), key),
            ("document.kind".into(), text(doc, "kind")?.into()),
            ("document.sha256".into(), hash.into()),
            ("document.bytes".into(), size.to_string()),
            ("document.mime".into(), text(doc, "mime")?.into()),
        ]));
    }
    Ok(rows)
}
fn word_element(e: &Element, name: &str) -> bool {
    e.namespace == WORD && local(&e.name) == name
}
fn new_word(parent: &Element, name: &str) -> Element {
    let prefix = parent
        .name
        .rsplit_once(':')
        .map_or("", |(prefix, _)| prefix);
    Element {
        name: if prefix.is_empty() {
            name.into()
        } else {
            format!("{prefix}:{name}")
        },
        namespace: WORD.into(),
        attrs: BTreeMap::new(),
        children: vec![],
    }
}
fn has_document_marker(e: &Element) -> bool {
    e.children.iter().any(|n| match n {
        Node::Text(t) => t.contains("{{document."),
        Node::Element(e) => has_document_marker(e),
    })
}
fn row_text(e: &mut Element, row: &Values) -> Result<()> {
    if word_element(e, "t") {
        for child in &mut e.children {
            if let Node::Text(t) = child {
                let original = t.clone();
                let mut out = String::new();
                let mut at = 0;
                for cap in placeholder().captures_iter(&original) {
                    let m = cap.get(0).ok_or(INVALID)?;
                    out.push_str(&original[at..m.start()]);
                    if cap[1].starts_with("document.")
                        || cap[1].starts_with("declared_table.") && cap[1].contains(".row.")
                    {
                        let value = row.get(&cap[1]).ok_or(INVALID)?;
                        let mode = cap.get(2).map(|m| m.as_str());
                        require(
                            mode != Some("money_vnd")
                                && !value.contains("{{")
                                && !value.contains("}}"),
                        )?;
                        out.push_str(&formatted(value, mode)?);
                    } else {
                        out.push_str(m.as_str());
                    }
                    at = m.end();
                }
                out.push_str(&original[at..]);
                *t = out;
            }
        }
    }
    for child in &mut e.children {
        if let Node::Element(e) = child {
            row_text(e, row)?;
        }
    }
    Ok(())
}
fn expand_tables(
    e: &mut Element,
    rows: &[Values],
    tables: &office_tables::Tables,
    budget: &mut usize,
) -> Result<()> {
    if word_element(e, "tbl") {
        let direct = e
            .children
            .iter()
            .enumerate()
            .filter_map(|(i, n)| match n {
                Node::Element(e) if word_element(e, "tr") => Some(i),
                _ => None,
            })
            .collect::<Vec<_>>();
        let mut repeat = Vec::new();
        let mut group = None;
        for i in &direct {
            let Node::Element(row) = &e.children[*i] else {
                return fail();
            };
            let key = office_tables::row_group(row, tables)?;
            if has_document_marker(row) || key.is_some() {
                require(!(has_document_marker(row) && key.is_some()))?;
                repeat.push(*i);
                group = key;
            }
        }
        if !repeat.is_empty() {
            let items = match &group {
                Some(key) => office_tables::rows(tables, key)?,
                None => rows,
            };
            require(
                repeat.len() == 1
                    && direct.len() >= 2
                    && repeat[0] != direct[0]
                    && !items.is_empty()
                    && items.len() <= if group.is_some() { 5000 } else { 64 },
            )?;
            let Node::Element(row) = &e.children[repeat[0]] else {
                return fail();
            };
            walk(row, &mut |n| {
                require(
                    !word_element(n, "tbl")
                        && (group.is_none()
                            || ![
                                "bookmarkStart",
                                "bookmarkEnd",
                                "commentRangeStart",
                                "commentRangeEnd",
                                "drawing",
                                "vMerge",
                                "sdt",
                                "footnoteReference",
                                "endnoteReference",
                            ]
                            .contains(&local(&n.name))),
                )
            })?;
            for child in &row.children {
                if let Node::Element(p) = child {
                    if word_element(p, "trPr") {
                        require(!p.children.iter().any(
                            |n| matches!(n, Node::Element(e) if word_element(e, "tblHeader")),
                        ))?;
                    }
                }
            }
            let row = row.clone();
            // Header properties use the same qualified prefix as their source row.
            let Node::Element(header) = &mut e.children[direct[0]] else {
                return fail();
            };
            let props = header
                .children
                .iter()
                .position(|n| matches!(n, Node::Element(e) if word_element(e, "trPr")));
            let props = match props {
                Some(i) => i,
                None => {
                    header
                        .children
                        .insert(0, Node::Element(new_word(header, "trPr")));
                    0
                }
            };
            let Node::Element(p) = &mut header.children[props] else {
                return fail();
            };
            if !p
                .children
                .iter()
                .any(|n| matches!(n, Node::Element(e) if word_element(e, "tblHeader")))
            {
                p.children.push(Node::Element(new_word(p, "tblHeader")));
            }
            e.children.remove(repeat[0]);
            let seed_size = xml_bytes(&row).len();
            for (offset, item) in items.iter().enumerate() {
                *budget = budget
                    .checked_add(seed_size)
                    .and_then(|v| {
                        v.checked_add(
                            item.values()
                                .map(String::len)
                                .sum::<usize>()
                                .saturating_mul(6),
                        )
                    })
                    .ok_or(INVALID)?;
                require(*budget <= INPUT_LIMIT)?;
                let mut clone = row.clone();
                row_text(&mut clone, item)?;
                e.children.insert(repeat[0] + offset, Node::Element(clone));
            }
        }
    }
    for child in &mut e.children {
        if let Node::Element(e) = child {
            expand_tables(e, rows, tables, budget)?;
        }
    }
    Ok(())
}

fn check_fonts(node: &Element, approved: &BTreeSet<String>) -> Result<()> {
    walk(node, &mut |e| {
        let tag = local(&e.name).to_ascii_lowercase();
        require(
            ![
                "embedregular",
                "embedbold",
                "embeditalic",
                "embedbolditalic",
            ]
            .contains(&tag.as_str()),
        )?;
        if tag == "rfonts" {
            for (key, value) in &e.attrs {
                let key = local(key).to_ascii_lowercase();
                if ["ascii", "hansi", "eastasia", "cs"].contains(&key.as_str()) {
                    require(approved.contains(&value.to_lowercase()))?;
                } else if key.ends_with("theme") {
                    return fail();
                }
            }
        }
        if ["font", "name", "rfont", "latin", "ea", "cs"].contains(&tag.as_str())
            && (e.namespace.contains("spreadsheetml")
                || e.namespace.contains("drawingml")
                || tag == "font")
        {
            for (key, value) in &e.attrs {
                if ["name", "val", "typeface"].contains(&local(key).to_ascii_lowercase().as_str())
                    && !value.is_empty()
                {
                    require(approved.contains(&value.to_lowercase()))?;
                }
            }
        }
        Ok(())
    })
}
fn normalized(parts: &str) -> Option<String> {
    let mut out: Vec<&str> = vec![];
    for part in parts.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                out.pop()?;
            }
            _ => out.push(part),
        }
    }
    Some(out.join("/"))
}
fn relationship_target(
    name: &str,
    target: &str,
    members: &BTreeSet<String>,
    fold: bool,
) -> Result<()> {
    require(
        !target.is_empty()
            && target.chars().count() <= 1024
            && !target
                .chars()
                .any(|c| ['\\', ':', '%', '?', '#', '\0'].contains(&c)),
    )?;
    let parent = name
        .rsplit_once('/')
        .and_then(|(p, _)| p.rsplit_once('/').map(|(p, _)| p))
        .unwrap_or("");
    let joined = if target.starts_with('/') {
        target.trim_start_matches('/').to_string()
    } else if parent.is_empty() {
        target.to_string()
    } else {
        format!("{parent}/{target}")
    };
    let resolved = normalized(&joined).ok_or(INVALID)?;
    require(members.contains(&if fold {
        resolved.to_lowercase()
    } else {
        resolved
    }))
}
#[derive(Clone, Copy)]
enum Admission {
    Export,
    Ingest,
    Guard,
}
fn archive_entries(source: &[u8], format: &str, mode: Admission) -> Result<Vec<(String, Vec<u8>)>> {
    require(
        matches!(format, "docx" | "xlsx") && !source.is_empty() && source.len() <= INPUT_LIMIT,
    )?;
    let mut archive = ZipArchive::new(Cursor::new(source)).map_err(|_| INVALID)?;
    let max_entries = if matches!(mode, Admission::Guard) {
        512
    } else {
        4096
    };
    require(!archive.is_empty() && archive.len() <= max_entries)?;
    let mut members = BTreeSet::new();
    let mut entries = vec![];
    let mut total = 0u64;
    for i in 0..archive.len() {
        let mut file = archive.by_index(i).map_err(|_| INVALID)?;
        let name = file.name().to_string();
        let lower = name.to_lowercase();
        let key = if matches!(mode, Admission::Ingest) {
            name.clone()
        } else {
            lower.clone()
        };
        require(
            members.insert(key)
                && !name.is_empty()
                && !name.starts_with('/')
                && !name.contains('\\')
                && !name.contains(':')
                && !name.chars().any(|c| c < ' '),
        )?;
        require(
            normalized(name.trim_end_matches('/')).as_deref() == Some(name.trim_end_matches('/'))
                && !name.split('/').any(|p| p == ".." || p == "."),
        )?;
        require(!file.encrypted() && file.unix_mode().is_none_or(|m| m & 0o170000 != 0o120000))?;
        require(
            ![
                "vbaproject",
                "activex",
                "/embeddings/",
                "externallinks",
                "oleobject",
                "customui",
            ]
            .iter()
            .any(|token| lower.contains(token)),
        )?;
        if !matches!(mode, Admission::Export) {
            require(
                !["connections.xml", "querytables/", "vbadata"]
                    .iter()
                    .any(|token| lower.contains(token)),
            )?;
        }
        if matches!(mode, Admission::Guard) {
            require(!lower.contains("embeddings/"))?;
        }
        total = total.checked_add(file.size()).ok_or(INVALID)?;
        let max_total = if matches!(mode, Admission::Guard) {
            64 * 1024 * 1024
        } else {
            LIMIT
        } as u64;
        let max_entry = if matches!(mode, Admission::Guard) {
            16 * 1024 * 1024
        } else {
            INPUT_LIMIT
        } as u64;
        require(total <= max_total && file.size() <= max_entry)?;
        if matches!(mode, Admission::Guard) {
            require(
                file.size() <= 1024 * 1024
                    || file.size() <= file.compressed_size().max(1).saturating_mul(100),
            )?;
        }
        if file.is_dir() {
            continue;
        }
        let expected = file.size();
        let mut bytes = vec![];
        io((&mut file).take(max_entry + 1).read_to_end(&mut bytes))?;
        require(bytes.len() as u64 == expected && bytes.len() as u64 <= max_entry)?;
        entries.push((name, bytes));
    }
    let required = if format == "docx" {
        "word/document.xml"
    } else {
        "xl/workbook.xml"
    };
    let names = entries
        .iter()
        .map(|(n, _)| n.as_str())
        .collect::<BTreeSet<_>>();
    require(names.contains("[Content_Types].xml") && names.contains(required))?;
    if matches!(mode, Admission::Guard) {
        require(names.contains("_rels/.rels"))?;
    }
    Ok(entries)
}
fn validate_xml(e: &Element, ingest: bool) -> Result<()> {
    walk(e, &mut |e| {
        let tag = local(&e.name).to_ascii_lowercase();
        require(
            ![
                "instrtext",
                "fldsimple",
                "fldchar",
                "object",
                "oleobject",
                "f",
                "formula",
                "connection",
                "querytable",
                "externalreference",
            ]
            .contains(&tag.as_str())
                && (!ingest || tag != "altchunk"),
        )?;
        for (key, value) in &e.attrs {
            require(!value.to_ascii_lowercase().contains("macroenabled"))?;
            if local(key) == "TargetMode" {
                require(value.eq_ignore_ascii_case("internal"))?;
            }
        }
        Ok(())
    })
}
fn zip_entries(entries: &[(String, Vec<u8>)], stored: bool) -> Result<Vec<u8>> {
    let mut archive = ZipWriter::new(Cursor::new(vec![]));
    for (name, data) in entries {
        let options = SimpleFileOptions::default()
            .compression_method(if stored {
                zip::CompressionMethod::Stored
            } else {
                zip::CompressionMethod::Deflated
            })
            .last_modified_time(zip::DateTime::default())
            .unix_permissions(0o600)
            .large_file(false);
        archive.start_file(name, options).map_err(|_| INVALID)?;
        io(archive.write_all(data))?;
    }
    let bytes = archive.finish().map_err(|_| INVALID)?.into_inner();
    require(bytes.len() <= LIMIT)?;
    Ok(bytes)
}
pub fn render_ooxml(
    source: &[u8],
    values: &Values,
    format: &str,
    rows: &[Values],
    approved: Option<&BTreeSet<String>>,
) -> Result<Vec<u8>> {
    render_ooxml_tables(
        source,
        values,
        format,
        rows,
        approved,
        &office_tables::Tables::default(),
    )
}
fn render_ooxml_tables(
    source: &[u8],
    values: &Values,
    format: &str,
    rows: &[Values],
    approved: Option<&BTreeSet<String>>,
    tables: &office_tables::Tables,
) -> Result<Vec<u8>> {
    require(matches!(format, "DOCX" | "XLSX"))?;
    let mut entries = archive_entries(source, &format.to_ascii_lowercase(), Admission::Export)?;
    let mut global = values.clone();
    for (k, v) in &tables.totals {
        require(global.insert(k.clone(), v.clone()).is_none())?;
    }
    let values = &global;
    let dynamic = office_tables::active(tables);
    let shared = if format == "XLSX" && dynamic {
        if let Some((_, bytes)) = entries
            .iter()
            .find(|(n, _)| n.eq_ignore_ascii_case("xl/sharedStrings.xml"))
        {
            let root = xml_root(bytes)?;
            validate_xml(&root, true)?;
            if let Some(approved) = approved {
                check_fonts(&root, approved)?;
            }
            Some(office_tables::shared_items(&root)?)
        } else {
            None
        }
    } else {
        None
    };
    let mut budget = 0usize;
    let mut expanded_sheet = false;
    let mut workbook_has_names = false;
    let members = entries
        .iter()
        .map(|(name, _)| name.clone())
        .collect::<BTreeSet<_>>();
    for (name, bytes) in &mut entries {
        let lower = name.to_ascii_lowercase();
        if lower.ends_with(".xml") || lower.ends_with(".rels") {
            let mut root = xml_root(bytes)?;
            validate_xml(&root, true)?;
            if let Some(approved) = approved {
                check_fonts(&root, approved)?;
            }
            if lower.ends_with(".rels") {
                for child in &root.children {
                    if let Node::Element(e) = child {
                        require(
                            e.attrs
                                .get("TargetMode")
                                .is_none_or(|m| m.eq_ignore_ascii_case("internal")),
                        )?;
                        relationship_target(
                            name,
                            e.attrs.get("Target").ok_or(INVALID)?,
                            &members,
                            false,
                        )?;
                    }
                }
            }
            if format == "XLSX" && dynamic {
                if lower == "xl/workbook.xml" {
                    walk(&root, &mut |e| {
                        if local(&e.name) == "definedName" {
                            workbook_has_names = true;
                        }
                        Ok(())
                    })?;
                }
                if lower == "xl/sharedstrings.xml" && shared.is_some() {
                    root.children.clear();
                    root.attrs.insert("count".into(), "0".into());
                    root.attrs.insert("uniqueCount".into(), "0".into());
                }
                if lower.starts_with("xl/worksheets/")
                    && lower.ends_with(".xml")
                    && !lower.contains("/_rels/")
                {
                    if let Some(strings) = &shared {
                        office_tables::inline_shared(&mut root, strings)?;
                    }
                    office_tables::validate_placement(&root, tables)?;
                    expanded_sheet |= office_tables::expand_sheet(&mut root, tables)?;
                } else {
                    office_tables::validate_placement(&root, tables)?;
                }
            } else {
                office_tables::validate_placement(&root, tables)?;
            }
            if format == "DOCX" && lower == "word/document.xml" {
                expand_tables(&mut root, rows, tables, &mut budget)?;
            }
            fn replace(e: &mut Element, values: &Values) -> Result<()> {
                for value in e.attrs.values() {
                    require(!value.contains("{{") && !value.contains("}}"))?;
                }
                for child in &mut e.children {
                    match child {
                        Node::Element(e) => replace(e, values)?,
                        Node::Text(t) if t.contains("{{") || t.contains("}}") => {
                            require(matches!(local(&e.name), "t" | "text"))?;
                            *t = replace_text(t, values)?;
                        }
                        _ => {}
                    }
                }
                Ok(())
            }
            replace(&mut root, values)?;
            *bytes = xml_bytes(&root);
            require(bytes.len() <= INPUT_LIMIT)?;
        }
    }
    require(!(expanded_sheet && workbook_has_names))?;
    require(entries.iter().map(|(_, b)| b.len()).sum::<usize>() <= LIMIT)?;
    zip_entries(&entries, false)
}
pub fn validate_ingest(source: &[u8], format: &str) -> Result<()> {
    for (name, bytes) in archive_entries(source, format, Admission::Ingest)? {
        if name.to_ascii_lowercase().ends_with(".xml")
            || name.to_ascii_lowercase().ends_with(".rels")
        {
            validate_xml(&xml_root(&bytes)?, true)?;
        }
    }
    Ok(())
}
pub fn inspect(source: &[u8], format: &str) -> Result<()> {
    let entries = archive_entries(source, format, Admission::Guard)?;
    let members = entries
        .iter()
        .map(|(name, _)| name.to_lowercase())
        .collect::<BTreeSet<_>>();
    for (name, bytes) in &entries {
        let lower = name.to_ascii_lowercase();
        if lower.ends_with(".xml") || lower.ends_with(".rels") {
            let root = xml_root(bytes)?;
            if lower == "[content_types].xml" {
                walk(&root, &mut |e| {
                    require(!e.attrs.get("ContentType").is_some_and(|v| {
                        ["macroenabled", "vba", "activex", "oleobject"]
                            .iter()
                            .any(|t| v.to_ascii_lowercase().contains(t))
                    }))
                })?;
            }
            if lower.ends_with(".rels") {
                walk(&root, &mut |e| {
                    if local(&e.name) == "Relationship" {
                        require(e.attrs.get("TargetMode").is_none_or(|m| m == "Internal"))?;
                        relationship_target(
                            name,
                            e.attrs.get("Target").ok_or(INVALID)?,
                            &members,
                            true,
                        )?;
                    }
                    Ok(())
                })?;
            }
        }
    }
    Ok(())
}

fn put(path: &Path, data: &[u8]) -> Result<()> {
    require(!data.is_empty() && data.len() <= LIMIT)?;
    let mut options = OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = io(options.open(path))?;
    io(file.write_all(data))?;
    io(file.sync_all())
}
fn checked(path: &Path, limit: usize) -> Result<Vec<u8>> {
    let metadata = io(fs::symlink_metadata(path))?;
    require(
        metadata.is_file()
            && !metadata.file_type().is_symlink()
            && metadata.len() > 0
            && metadata.len() <= limit as u64,
    )?;
    let mut bytes = vec![];
    io(io(File::open(path))?
        .take((limit + 1) as u64)
        .read_to_end(&mut bytes))?;
    require(!bytes.is_empty() && bytes.len() <= limit && bytes.len() as u64 == metadata.len())?;
    Ok(bytes)
}
fn private(path: &Path) -> Result<()> {
    let metadata = io(fs::symlink_metadata(path))?;
    require(metadata.is_dir() && !metadata.file_type().is_symlink())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        require(metadata.permissions().mode() & 0o077 == 0)?;
    }
    // Production adapters require the Unix permission proof; Windows qualification
    // is deliberately unavailable until an equivalent ACL policy is implemented.
    #[cfg(not(unix))]
    {
        return Err("private Unix artifact root required".into());
    }
    #[allow(unreachable_code)]
    Ok(())
}
fn mkdir(path: &Path) -> Result<()> {
    let builder = fs::DirBuilder::new();
    #[cfg(unix)]
    let mut builder = builder;
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    io(builder.create(path))
}
fn exact(stream: &mut impl Read, count: usize) -> Result<Vec<u8>> {
    let mut bytes = vec![0; count];
    io(stream.read_exact(&mut bytes))?;
    Ok(bytes)
}
fn suffix(mime: &str) -> Result<&'static str> {
    match mime {
        "application/pdf" => Ok("pdf"),
        "application/msword" => Ok("doc"),
        "image/jpeg" => Ok("jpg"),
        "image/png" => Ok("png"),
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document" => Ok("docx"),
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" => Ok("xlsx"),
        _ => fail(),
    }
}
fn expected_documents(material: &Value, originals: &[Value]) -> Result<BTreeMap<String, Value>> {
    let docs = list(material, "documents")?;
    require(docs.len() == originals.len() && docs.len() <= 64)?;
    let mut expected = BTreeMap::new();
    let mut total = 0u64;
    for doc in docs {
        let key = uid(text(doc, "id")?)?;
        let bytes = integer(doc, "bytes")?;
        require(bytes > 0 && bytes <= 24 * 1024 * 1024 && valid_digest(text(doc, "sha256")?))?;
        suffix(text(doc, "mime")?)?;
        require(expected.insert(key, doc.clone()).is_none())?;
        total = total.checked_add(bytes).ok_or(INVALID)?;
    }
    require(total <= 24 * 1024 * 1024)?;
    Ok(expected)
}
fn original_metadata(
    item: &Value,
    expected: &mut BTreeMap<String, Value>,
) -> Result<(String, String, Value)> {
    let key = uid(text(item, "id")?)?;
    let doc = expected.remove(&key).ok_or(INVALID)?;
    let name = format!("original-{key}.{}", suffix(text(&doc, "mime")?)?);
    require(
        text(item, "name")? == name
            && integer(item, "bytes")? == integer(&doc, "bytes")?
            && text(item, "sha256")? == text(&doc, "sha256")?,
    )?;
    Ok((key, name, doc))
}
fn original_index(directory: &Path, material: &Value, mut index: Vec<Value>) -> Result<()> {
    index.sort_by(|a, b| a["document_id"].as_str().cmp(&b["document_id"].as_str()));
    let snapshot = material.get("snapshot").ok_or(INVALID)?;
    let data = serde_json::to_vec(
        &json!({"schema":"finance.export.originals.v1", "snapshot":snapshot, "documents":index}),
    )
    .map_err(|_| INVALID)?;
    put(&directory.join("originals-index.json"), &data)
}
fn index_row(key: String, name: String, doc: &Value) -> Result<Value> {
    Ok(
        json!({"document_id":key,"name":name,"kind":text(doc,"kind")?,"mime":text(doc,"mime")?,"bytes":integer(doc,"bytes")?,"sha256":text(doc,"sha256")?}),
    )
}
/// Retained as a tested helper for the legacy JSON original-packet behavior;
/// production transport uses the binary FEX2 stream below.
pub fn write_originals(directory: &Path, material: &Value, originals: &[Value]) -> Result<()> {
    let mut expected = expected_documents(material, originals)?;
    let mut index = vec![];
    for item in originals {
        let (key, name, doc) = original_metadata(item, &mut expected)?;
        let raw = text(item, "content_hex")?;
        require(raw.len() as u64 == 2 * integer(&doc, "bytes")?)?;
        let mut bytes = Vec::with_capacity(raw.len() / 2);
        for chunk in raw.as_bytes().chunks_exact(2) {
            let hex = std::str::from_utf8(chunk).map_err(|_| INVALID)?;
            bytes.push(u8::from_str_radix(hex, 16).map_err(|_| INVALID)?);
        }
        require(digest(&bytes) == text(&doc, "sha256")?)?;
        put(&directory.join(&name), &bytes)?;
        index.push(index_row(key, name, &doc)?);
    }
    require(expected.is_empty())?;
    original_index(directory, material, index)
}
/// Exact FEX2 + big endian header length + JSON + template + originals + DONE +
/// EOF protocol used by worker/render_material.rs. Originals are streamed to
/// exclusive files and fsynced; neither metadata nor a terminal marker is proof
/// of the content digest.
pub fn receive_frame(stream: &mut impl Read, directory: &Path) -> Result<(Value, Vec<u8>)> {
    let (payload, template, additional) = receive_bundle_frame(stream, directory)?;
    require(additional.is_empty())?;
    Ok((payload, template))
}

fn receive_bundle_frame(
    stream: &mut impl Read,
    directory: &Path,
) -> Result<(Value, Vec<u8>, Vec<Vec<u8>>)> {
    require(exact(stream, 4)? == b"FEX2")?;
    let length = u32::from_be_bytes(exact(stream, 4)?.try_into().map_err(|_| INVALID)?) as usize;
    require(length > 0 && length <= 4 * 1024 * 1024)?;
    let payload: Value = serde_json::from_slice(&exact(stream, length)?).map_err(|_| INVALID)?;
    let material = payload.get("material").ok_or(INVALID)?;
    require(text(material, "schema")? == "finance.export.material.v1")?;
    let size = integer(&payload, "template_bytes")?;
    require(size > 0 && size <= INPUT_LIMIT as u64)?;
    let template = exact(stream, size as usize)?;
    require(
        digest(&template) == text(&payload, "template_sha256")?
            && text(&payload, "template_sha256")? == text(material, "template_digest")?,
    )?;
    let empty = Vec::new();
    let packets = match payload.get("additional_templates") {
        None => &empty,
        Some(v) => v.as_array().ok_or(INVALID)?,
    };
    let mut additional = Vec::new();
    let mut total = size;
    match material.get("template_plan") {
        None => require(packets.is_empty())?,
        Some(value) => {
            let plan = value.as_array().ok_or(INVALID)?;
            require(!plan.is_empty() && plan.len() <= 32 && packets.len() + 1 == plan.len())?;
            require(
                plan[0]["id"] == material["template"]
                    && plan[0]["sha256"] == material["template_digest"]
                    && plan[0]["format"] == payload["format"],
            )?;
            let mut seen = BTreeSet::new();
            for (i, pin) in plan.iter().enumerate() {
                require(seen.insert(uid(text(pin, "id")?)?) && integer(pin, "version")? > 0)?;
                require(matches!(text(pin, "format")?, "DOCX" | "XLSX" | "PDF"))?;
                if i == 0 {
                    continue;
                }
                let packet = &packets[i - 1];
                for k in ["id", "version", "format", "sha256"] {
                    require(packet[k] == pin[k])?;
                }
                let bytes = integer(packet, "bytes")?;
                require(bytes > 0 && bytes <= INPUT_LIMIT as u64)?;
                total = total.checked_add(bytes).ok_or(INVALID)?;
                require(total <= 64 * 1024 * 1024)?;
                let source = exact(stream, bytes as usize)?;
                require(digest(&source) == text(pin, "sha256")?)?;
                additional.push(source);
            }
        }
    }
    let originals = list(&payload, "originals")?;
    let mut expected = expected_documents(material, originals)?;
    let mut index = vec![];
    for item in originals {
        let (key, name, doc) = original_metadata(item, &mut expected)?;
        let mut remaining = integer(&doc, "bytes")?;
        let mut options = OpenOptions::new();
        options.create_new(true).write(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = io(options.open(directory.join(&name)))?;
        let mut sha = Sha256::new();
        while remaining > 0 {
            let bytes = exact(stream, remaining.min(65536) as usize)?;
            sha.update(&bytes);
            io(file.write_all(&bytes))?;
            remaining -= bytes.len() as u64;
        }
        require(format!("{:x}", sha.finalize()) == text(&doc, "sha256")?)?;
        io(file.flush())?;
        io(file.sync_all())?;
        index.push(index_row(key, name, &doc)?);
    }
    require(expected.is_empty() && exact(stream, 4)? == b"DONE")?;
    let mut trailing = [0u8; 1];
    require(io(stream.read(&mut trailing))? == 0)?;
    original_index(directory, material, index)?;
    Ok((payload, template, additional))
}

fn command(
    executable: &Path,
    args: &[String],
    root: &Path,
    timeout: Duration,
    max_stdout: u64,
) -> Result<Vec<u8>> {
    require(executable.is_absolute() && io(fs::metadata(executable))?.is_file())?;
    let stdout = io(tempfile::NamedTempFile::new_in(root))?;
    let mut child = io(Command::new(executable)
        .args(args)
        .current_dir(root)
        .env_clear()
        .env("PATH", "/usr/bin:/bin")
        .env("HOME", root)
        .env("LC_ALL", "C.UTF-8")
        .stdin(Stdio::null())
        .stdout(Stdio::from(io(stdout.as_file().try_clone())?))
        .stderr(Stdio::null())
        .spawn())?;
    let start = Instant::now();
    loop {
        if start.elapsed() >= timeout || io(stdout.as_file().metadata())?.len() > max_stdout {
            let _ = child.kill();
            let _ = child.wait();
            return fail();
        }
        if let Some(status) = io(child.try_wait())? {
            require(status.success())?;
            break;
        }
        thread::sleep(Duration::from_millis(10));
    }
    let mut bytes = vec![];
    io(io(File::open(stdout.path()))?
        .take(max_stdout + 1)
        .read_to_end(&mut bytes))?;
    require(bytes.len() as u64 <= max_stdout)?;
    Ok(bytes)
}
fn convert_pdf(
    source: &Path,
    converter: &Path,
    root: &Path,
    limit: usize,
    timeout: u64,
) -> Result<Vec<u8>> {
    let profile = root.join("profile");
    mkdir(&profile)?;
    let user = profile.join("user");
    mkdir(&user)?;
    put(&user.join("registrymodifications.xcu"), br#"<?xml version="1.0" encoding="UTF-8"?><oor:items xmlns:oor="http://openoffice.org/2001/registry"><item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item></oor:items>"#)?;
    let uri = url::Url::from_directory_path(&profile).map_err(|_| INVALID)?;
    command(
        converter,
        &[
            format!("-env:UserInstallation={uri}"),
            "--headless".into(),
            "--norestore".into(),
            "--nodefault".into(),
            "--convert-to".into(),
            "pdf".into(),
            "--outdir".into(),
            root.to_str().ok_or(INVALID)?.into(),
            source.to_str().ok_or(INVALID)?.into(),
        ],
        root,
        Duration::from_secs(timeout),
        65536,
    )?;
    let name = source.file_stem().and_then(|v| v.to_str()).ok_or(INVALID)?;
    let bytes = checked(&root.join(format!("{name}.pdf")), limit)?;
    require(bytes.starts_with(b"%PDF-"))?;
    Ok(bytes)
}
pub fn ingest_cli(args: &[String], stdin: &mut impl Read, stdout: &mut impl Write) -> Result<()> {
    require(args.len() == 2)?;
    let format = &args[0];
    let converter = Path::new(&args[1]);
    require(converter.is_absolute() && io(fs::metadata(converter))?.is_file())?;
    let mut bytes = vec![];
    io(stdin.take((INPUT_LIMIT + 1) as u64).read_to_end(&mut bytes))?;
    validate_ingest(&bytes, format)?;
    let tmp = io(tempfile::Builder::new().prefix("finance-ingest-").tempdir())?;
    let source = tmp.path().join(format!("source.{format}"));
    put(&source, &bytes)?;
    let pdf = convert_pdf(&source, converter, tmp.path(), INPUT_LIMIT, 90)?;
    io(stdout.write_all(&pdf))
}
fn font_settings(settings: &Value) -> Result<BTreeSet<String>> {
    let families = list(settings, "approved_fonts")?;
    require(!families.is_empty() && families.len() <= 32)?;
    static FAMILY: OnceLock<Regex> = OnceLock::new();
    let re = FAMILY.get_or_init(|| Regex::new(r"^[A-Za-z0-9][A-Za-z0-9 ._-]{0,79}$").unwrap());
    let tmp = io(tempfile::Builder::new().prefix("finance-font-").tempdir())?;
    let mut approved = BTreeSet::new();
    for family in families {
        let family = family.as_str().ok_or(INVALID)?;
        require(re.is_match(family) && approved.insert(family.to_lowercase()))?;
        let output = command(
            Path::new("/usr/bin/fc-match"),
            &["-f".into(), "%{family}".into(), family.into()],
            tmp.path(),
            Duration::from_secs(5),
            65536,
        )?;
        require(
            std::str::from_utf8(&output)
                .map_err(|_| INVALID)?
                .split(',')
                .any(|v| v.trim().to_lowercase() == family.to_lowercase()),
        )?;
    }
    Ok(approved)
}
pub fn export_cli(args: &[String], stdin: &mut impl Read, stdout: &mut impl Write) -> Result<()> {
    require(args.len() == 10)?;
    let mut options = BTreeMap::new();
    for pair in args.chunks_exact(2) {
        require(
            [
                "--schema",
                "--job-id",
                "--tenant-id",
                "--company-id",
                "--fence",
            ]
            .contains(&pair[0].as_str())
                && options.insert(pair[0].as_str(), pair[1].as_str()).is_none(),
        )?;
    }
    require(options.get("--schema") == Some(&"finance.export.request.v1"))?;
    let fence = options
        .get("--fence")
        .ok_or(INVALID)?
        .parse::<u64>()
        .map_err(|_| INVALID)?;
    require(fence > 0 && fence < (1u64 << 63))?;
    let parts = [
        uid(options.get("--tenant-id").ok_or(INVALID)?)?,
        uid(options.get("--company-id").ok_or(INVALID)?)?,
        uid(options.get("--job-id").ok_or(INVALID)?)?,
    ];
    let root = PathBuf::from(std::env::var_os("FINANCE_EXPORT_ARTIFACT_ROOT").ok_or(INVALID)?);
    require(root.is_absolute() && io(root.canonicalize())? == root)?;
    private(&root)?;
    let mut directory = root.clone();
    for part in &parts {
        directory.push(part);
        match mkdir(&directory) {
            Ok(()) => {}
            Err(_) if directory.exists() => {}
            Err(e) => return Err(e),
        }
        private(&directory)?;
    }
    directory.push(fence.to_string());
    mkdir(&directory)?;
    let result = (|| {
        let (payload, source, additional) = receive_bundle_frame(stdin, &directory)?;
        let material = payload.get("material").ok_or(INVALID)?;
        let values = mapping_values(material)?;
        let rows = document_rows(material)?;
        let tables = office_tables::prepare(material)?;
        let format = text(&payload, "format")?;
        let mut rendered = Vec::new();
        let mut output_total = 0usize;
        for (i, source) in std::iter::once(source).chain(additional).enumerate() {
            let pin = material
                .get("template_plan")
                .and_then(Value::as_array)
                .and_then(|v| v.get(i));
            let format = if i == 0 {
                format
            } else {
                text(pin.ok_or(INVALID)?, "format")?
            };
            require(matches!(format, "DOCX" | "XLSX" | "PDF"))?;
            let stem = if i == 0 {
                "request".into()
            } else {
                format!("template-{:02}", i + 1)
            };
            let name = format!("{stem}.{}", format.to_ascii_lowercase());
            let output = if format == "PDF" {
                require(
                    source.starts_with(b"%PDF-")
                        && values.is_empty()
                        && !office_tables::active(&tables),
                )?;
                source
            } else {
                let config = PathBuf::from(
                    std::env::var_os("FINANCE_EXPORT_ADAPTER_CONFIG").ok_or(INVALID)?,
                );
                require(config.is_absolute())?;
                let settings: Value =
                    serde_json::from_slice(&checked(&config, 65536)?).map_err(|_| INVALID)?;
                let approved = font_settings(&settings)?;
                let output =
                    render_ooxml_tables(&source, &values, format, &rows, Some(&approved), &tables)?;
                put(&directory.join(&name), &output)?;
                let converter = Path::new(text(&settings, "libreoffice")?);
                let tmp = io(tempfile::Builder::new().prefix("finance-render-").tempdir())?;
                let pdf = convert_pdf(&directory.join(&name), converter, tmp.path(), LIMIT, 90)?;
                output_total = output_total.checked_add(pdf.len()).ok_or(INVALID)?;
                require(output_total <= 64 * 1024 * 1024)?;
                let pdf_name = format!("{stem}.pdf");
                put(&directory.join(&pdf_name), &pdf)?;
                if let Some(pin) = pin {
                    rendered.push(json!({"filename":pdf_name,"source":"template","template_id":pin["id"],"version":pin["version"],"source_sha256":pin["sha256"],"sha256":digest(&pdf),"bytes":pdf.len()}));
                }
                output
            };
            output_total = output_total.checked_add(output.len()).ok_or(INVALID)?;
            require(output_total <= 64 * 1024 * 1024)?;
            if format == "PDF" {
                put(&directory.join(&name), &output)?;
            }
            if let Some(pin) = pin {
                let index = if format == "PDF" {
                    rendered.len()
                } else {
                    rendered.len() - 1
                };
                rendered.insert(index,json!({"filename":name,"source":"template","template_id":pin["id"],"version":pin["version"],"source_sha256":pin["sha256"],"sha256":digest(&output),"bytes":output.len()}));
            }
        }
        if material
            .get("template_plan")
            .and_then(Value::as_array)
            .is_some_and(|v| v.len() > 1)
        {
            let originals: Value =
                serde_json::from_slice(&checked(&directory.join("originals-index.json"), LIMIT)?)
                    .map_err(|_| INVALID)?;
            for doc in list(&originals, "documents")? {
                rendered.push(json!({"filename":doc["name"],"source":"original","document_id":doc["document_id"],"sha256":doc["sha256"],"bytes":doc["bytes"]}));
            }
            for (i, item) in rendered.iter_mut().enumerate() {
                item["order"] = json!(i + 1);
            }
            put(&directory.join("bundle-manifest.json"),&serde_json::to_vec(&json!({"schema":"finance.bundle.manifest.v1","dossier":material["dossier"],"revision":material["revision"],"snapshot":material["snapshot"],"members":rendered})).map_err(|_|INVALID)?)?;
        }
        put(
            &directory.join("evidence-manifest.json"),
            &serde_json::to_vec(material).map_err(|_| INVALID)?,
        )?;
        let mut names = io(fs::read_dir(&directory))?
            .map(|e| io(e).and_then(|e| e.file_name().into_string().map_err(|_| INVALID.into())))
            .collect::<Result<Vec<_>>>()?;
        names.sort();
        let mut total = 0u64;
        for name in &names {
            total = total
                .checked_add(io(fs::symlink_metadata(directory.join(name)))?.len())
                .ok_or(INVALID)?;
            require(total <= LIMIT as u64)?;
        }
        let entries = names
            .iter()
            .map(|name| Ok((name.clone(), checked(&directory.join(name), LIMIT)?)))
            .collect::<Result<Vec<_>>>()?;
        put(&directory.join("bundle.zip"), &zip_entries(&entries, true)?)?;
        names.push("bundle.zip".into());
        names.sort();
        let mut artifacts = vec![];
        for name in names {
            let bytes = checked(&directory.join(&name), LIMIT)?;
            let hash = digest(&bytes);
            artifacts.push(json!({"name":name,"expected_sha256":hash,"observed_sha256":hash,"bytes":bytes.len()}));
        }
        let receipt = json!({"schema":"finance.export.receipt.v1","job_id":parts[2],"fence":fence,"artifacts":artifacts});
        io(stdout.write_all(&serde_json::to_vec(&receipt).map_err(|_| INVALID)?))?;
        io(stdout.write_all(b"\n"))
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(&directory);
    }
    result
}

fn synthetic_docx() -> Result<Vec<u8>> {
    zip_entries(&[
        ("[Content_Types].xml".into(), br#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>"#.to_vec()),
        ("_rels/.rels".into(), br#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>"#.to_vec()),
        ("word/document.xml".into(), br#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>SYNTHETIC PAYMENT REQUEST</w:t></w:r></w:p><w:p><w:r><w:t>Dossier: {{dossier_code}}</w:t></w:r></w:p><w:p><w:r><w:t>Requested amount: {{amount}} {{currency}}</w:t></w:r></w:p><w:p><w:r><w:t>NOT FOR PAYMENT OR APPROVAL</w:t></w:r></w:p><w:sectPr/></w:body></w:document>"#.to_vec()),
    ], false)
}
fn synthetic_xlsx() -> Result<Vec<u8>> {
    zip_entries(&[
        ("[Content_Types].xml".into(), br#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>"#.to_vec()),
        ("_rels/.rels".into(), br#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>"#.to_vec()),
        ("xl/workbook.xml".into(), br#"<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Synthetic" sheetId="1" r:id="rId1"/></sheets></workbook>"#.to_vec()),
        ("xl/_rels/workbook.xml.rels".into(), br#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>"#.to_vec()),
        ("xl/worksheets/sheet1.xml".into(), br#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Field</t></is></c><c r="B1" t="inlineStr"><is><t>Value</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Requested amount</t></is></c><c r="B2" t="inlineStr"><is><t>125000</t></is></c></row><row r="3"><c r="A3" t="inlineStr"><is><t>Currency</t></is></c><c r="B3" t="inlineStr"><is><t>VND</t></is></c></row><row r="4"><c r="A4" t="inlineStr"><is><t>Disposition</t></is></c><c r="B4" t="inlineStr"><is><t>UNVERIFIED</t></is></c></row></sheetData></worksheet>"#.to_vec()),
    ], false)
}
fn altered(valid: &[u8], name: &str, body: &[u8]) -> Result<Vec<u8>> {
    let mut entries = archive_entries(valid, "docx", Admission::Export)?;
    entries.retain(|(n, _)| n != name);
    entries.push((name.into(), body.into()));
    zip_entries(&entries, false)
}
fn negative_probes(valid: &[u8]) -> Result<()> {
    for (name, bytes) in [
        ("../evil.xml", b"<x/>".as_slice()), ("word/vbaProject.bin", b"synthetic macro marker".as_slice()),
        ("_rels/.rels", br#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="a" TargetMode="External" Target="https://example.invalid/x"/></Relationships>"#.as_slice()),
        ("word/document.xml", br#"<!DOCTYPE x [<!ENTITY a "x">]><x>&a;</x>"#.as_slice()),
    ] { require(inspect(&altered(valid, name, bytes)?, "docx").is_err())?; }
    Ok(())
}
fn all_text(e: &Element) -> String {
    let mut result = String::new();
    for child in &e.children {
        match child {
            Node::Text(t) => result.push_str(t),
            Node::Element(e) => result.push_str(&all_text(e)),
        }
    }
    result
}
/// Produces actual DOCX/XLSX and LibreOffice/PDF artifacts, then verifies them
/// with bounded Office readback and Poppler text extraction. Never emits a PASS
/// or receipt if either engine is missing or conversion/text evidence fails.
pub fn probe_cli(stdout: &mut impl Write) -> Result<()> {
    let root = io(tempfile::Builder::new().prefix("finance-export-").tempdir())?;
    let template = synthetic_docx()?;
    inspect(&template, "docx")?;
    negative_probes(&template)?;
    let source_hash = digest(&template);
    let values = BTreeMap::from([
        ("dossier_code".into(), "SYN-EXPORT-001".into()),
        ("amount".into(), "125000".into()),
        ("currency".into(), "VND".into()),
    ]);
    let docx = render_ooxml(&template, &values, "DOCX", &[], None)?;
    require(digest(&template) == source_hash)?;
    inspect(&docx, "docx")?;
    let doc_entries = archive_entries(&docx, "docx", Admission::Guard)?;
    let document = xml_root(
        &doc_entries
            .iter()
            .find(|(n, _)| n == "word/document.xml")
            .ok_or(INVALID)?
            .1,
    )?;
    require(!all_text(&document).contains("{{") && all_text(&document).contains("125000 VND"))?;
    let xlsx = synthetic_xlsx()?;
    inspect(&xlsx, "xlsx")?;
    let x_entries = archive_entries(&xlsx, "xlsx", Admission::Guard)?;
    let sheet = xml_root(
        &x_entries
            .iter()
            .find(|(n, _)| n == "xl/worksheets/sheet1.xml")
            .ok_or(INVALID)?
            .1,
    )?;
    let mut cell2 = false;
    let mut cell4 = false;
    walk(&sheet, &mut |e| {
        if local(&e.name) == "c" {
            if e.attrs.get("r").map(String::as_str) == Some("B2") {
                require(
                    e.attrs.get("t").map(String::as_str) == Some("inlineStr")
                        && all_text(e) == "125000",
                )?;
                cell2 = true;
            }
            if e.attrs.get("r").map(String::as_str) == Some("B4") {
                require(all_text(e) == "UNVERIFIED")?;
                cell4 = true;
            }
        }
        Ok(())
    })?;
    require(cell2 && cell4)?;
    let target = root.path().join("request.docx");
    put(&target, &docx)?;
    put(&root.path().join("checklist.xlsx"), &xlsx)?;
    let pdf = convert_pdf(
        &target,
        Path::new("/usr/bin/libreoffice"),
        root.path(),
        1024 * 1024,
        45,
    )?;
    let extracted = command(
        Path::new("/usr/bin/pdftotext"),
        &[
            root.path()
                .join("request.pdf")
                .to_str()
                .ok_or(INVALID)?
                .into(),
            "-".into(),
        ],
        root.path(),
        Duration::from_secs(45),
        65536,
    )?;
    let extracted = std::str::from_utf8(&extracted).map_err(|_| INVALID)?;
    require(
        [
            "SYN-EXPORT-001",
            "125000 VND",
            "NOT FOR PAYMENT OR APPROVAL",
        ]
        .iter()
        .all(|v| extracted.contains(v)),
    )?;
    let mut artifacts = vec![];
    for (name, bytes) in [
        ("request.docx", docx),
        ("checklist.xlsx", xlsx),
        ("request.pdf", pdf),
    ] {
        require(!bytes.is_empty() && bytes.len() <= 1024 * 1024)?;
        artifacts.push(json!({"name":name,"bytes":bytes.len(),"sha256":digest(&bytes),"base64":STANDARD.encode(&bytes)}));
    }
    let result = serde_json::to_vec(&json!({"schema":"finance.export.synthetic.v1","template_sha256":source_hash,"template_version":1,"artifacts":artifacts})).map_err(|_| INVALID)?;
    require(result.len() <= 4 * 1024 * 1024)?;
    io(stdout.write_all(&result))?;
    io(stdout.write_all(b"\n"))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn docx(xml: &str, extra: &[(&str, &[u8])]) -> Vec<u8> {
        let mut entries = vec![
            ("[Content_Types].xml".into(), b"<Types/>".to_vec()),
            ("word/document.xml".into(), xml.as_bytes().to_vec()),
        ];
        entries.extend(extra.iter().map(|(n, b)| (n.to_string(), b.to_vec())));
        zip_entries(&entries, false).unwrap()
    }
    fn document(bytes: &[u8]) -> Element {
        let entries = archive_entries(bytes, "docx", Admission::Export).unwrap();
        xml_root(
            &entries
                .into_iter()
                .find(|(n, _)| n == "word/document.xml")
                .unwrap()
                .1,
        )
        .unwrap()
    }
    #[test]
    fn safe_vietnamese_and_repeatable_zip() {
        let source = docx("<document><t>{{request.purpose}}</t></document>", &[]);
        let values = Values::from([("request.purpose".into(), "Đề nghị thanh toán".into())]);
        let first = render_ooxml(&source, &values, "DOCX", &[], None).unwrap();
        assert_eq!(
            first,
            render_ooxml(&source, &values, "DOCX", &[], None).unwrap()
        );
        assert_eq!(all_text(&document(&first)), "Đề nghị thanh toán");
    }
    #[test]
    fn reject_unmapped_attribute_and_split_placeholder() {
        for xml in [
            "<document><t>{{missing}}</t></document>",
            "<document attr='{{x}}'/>",
            "<document><t>{{request.</t><t>purpose}}</t></document>",
        ] {
            assert!(render_ooxml(&docx(xml, &[]), &Values::new(), "DOCX", &[], None).is_err());
        }
    }
    #[test]
    fn reject_active_fields_macros_formulas_and_unsafe_paths() {
        for tag in [
            "instrText",
            "fldSimple",
            "fldChar",
            "object",
            "oleObject",
            "f",
            "formula",
            "connection",
            "queryTable",
            "externalReference",
            "altChunk",
        ] {
            let source = docx(&format!("<document><{tag}>DDEAUTO</{tag}></document>"), &[]);
            assert!(
                render_ooxml(&source, &Values::new(), "DOCX", &[], None).is_err(),
                "{tag}"
            );
            assert!(validate_ingest(&source, "docx").is_err(), "{tag}");
        }
        for name in [
            "word/vbaProject.bin",
            "word/activeX/a",
            "word/embeddings/a",
            "xl/externalLinks/a",
            "../evil.xml",
            "/evil.xml",
            "word/./evil.xml",
            "word//evil.xml",
            "word\\evil.xml",
            "a:b.xml",
        ] {
            assert!(
                render_ooxml(
                    &docx("<document/>", &[(name, b"<x/>")]),
                    &Values::new(),
                    "DOCX",
                    &[],
                    None
                )
                .is_err(),
                "{name}"
            );
        }
    }
    #[test]
    fn reject_encoded_dtd_entities_and_invalid_xml() {
        let xml = "<!DOCTYPE root [<!ENTITY x 'unsafe'>]><root>&x;</root>";
        assert!(xml_root(xml.as_bytes()).is_err());
        let utf16 = xml
            .encode_utf16()
            .flat_map(u16::to_le_bytes)
            .collect::<Vec<_>>();
        assert!(xml_root(&utf16).is_err());
        let utf32 = xml
            .chars()
            .flat_map(|c| (c as u32).to_le_bytes())
            .collect::<Vec<_>>();
        assert!(xml_root(&utf32).is_err());
        for invalid in [
            "<a/><b/>",
            "<a>",
            "<a></b>",
            "<x:a/>",
            "<a x='1' x='2'/>",
            "<?xml version='1.0' encoding='ISO-8859-1'?><a/>",
        ] {
            assert!(xml_root(invalid.as_bytes()).is_err(), "{invalid}");
        }
    }
    #[test]
    fn reject_external_missing_and_encoded_relationships() {
        for (target, mode) in [
            ("https://example.invalid", "External"),
            ("../../outside", "Internal"),
            ("missing.xml", "Internal"),
            ("%2e%2e/evil", "Internal"),
            ("document.xml#target", "Internal"),
        ] {
            let rel = format!(
                "<Relationships><Relationship Target='{target}' TargetMode='{mode}'/></Relationships>"
            );
            assert!(
                render_ooxml(
                    &docx(
                        "<document/>",
                        &[("word/_rels/document.xml.rels", rel.as_bytes())]
                    ),
                    &Values::new(),
                    "DOCX",
                    &[],
                    None
                )
                .is_err()
            );
        }
        let rel = b"<Relationships><Relationship Target='document.xml'/></Relationships>";
        assert!(
            render_ooxml(
                &docx("<document/>", &[("word/_rels/document.xml.rels", rel)]),
                &Values::new(),
                "DOCX",
                &[],
                None
            )
            .is_ok()
        );
    }
    #[test]
    fn reject_case_collision() {
        assert!(
            render_ooxml(
                &docx("<document/>", &[("WORD/DOCUMENT.XML", b"<document/>")]),
                &Values::new(),
                "DOCX",
                &[],
                None
            )
            .is_err()
        );
    }
    fn original_fixture() -> (Value, Value, Vec<u8>) {
        let bytes = b"synthetic original".to_vec();
        let hash = digest(&bytes);
        let key = Uuid::from_u128(123).to_string();
        let doc = json!({"id":key,"kind":"INVOICE","mime":"application/pdf","bytes":bytes.len(),"sha256":hash});
        let packet = json!({"id":key,"name":format!("original-{key}.pdf"),"bytes":bytes.len(),"sha256":hash,"content_hex":crate::audit_anchor::hex(&bytes)});
        (
            json!({"snapshot":Uuid::from_u128(456).to_string(),"documents":[doc]}),
            packet,
            bytes,
        )
    }
    #[test]
    fn originals_index_and_tamper_rejection() {
        let (material, packet, raw) = original_fixture();
        let tmp = tempfile::tempdir().unwrap();
        write_originals(tmp.path(), &material, &[packet.clone()]).unwrap();
        assert_eq!(
            fs::read(tmp.path().join(packet["name"].as_str().unwrap())).unwrap(),
            raw
        );
        let index: Value =
            serde_json::from_slice(&fs::read(tmp.path().join("originals-index.json")).unwrap())
                .unwrap();
        assert_eq!(index["documents"][0]["sha256"], packet["sha256"]);
        let tmp = tempfile::tempdir().unwrap();
        let mut bad = packet;
        bad["content_hex"] = Value::String("78".repeat(raw.len()));
        assert!(write_originals(tmp.path(), &material, &[bad]).is_err());
        assert!(write_originals(tmp.path(), &material, &[]).is_err());
    }
    #[test]
    fn exact_vietnamese_format_and_currency() {
        let values = Values::from([
            ("amount".into(), "12345678901234567890.12345678".into()),
            ("whole".into(), "1200000".into()),
            ("whole.currency".into(), "VND".into()),
            ("day".into(), "2026-11-29".into()),
        ]);
        assert_eq!(
            replace_text("{{amount|decimal_vi}}", &values).unwrap(),
            "12.345.678.901.234.567.890,12345678"
        );
        assert_eq!(
            replace_text("{{whole|money_vnd}}", &values).unwrap(),
            "1.200.000 VND"
        );
        assert_eq!(
            replace_text("{{day|date_vi}}", &values).unwrap(),
            "29/11/2026"
        );
        assert!(
            replace_text(
                "{{whole|money_vnd}}",
                &Values::from([("whole".into(), "123".into())])
            )
            .is_err()
        );
        assert!(
            replace_text(
                "{{whole|money_vnd}}",
                &Values::from([
                    ("whole".into(), "123.5".into()),
                    ("whole.currency".into(), "VND".into())
                ])
            )
            .is_err()
        );
        for invalid in [
            "1e9",
            "01",
            "1.123456789",
            "100000000000000000000",
            "+1",
            "NaN",
        ] {
            assert!(formatted(invalid, Some("decimal_vi")).is_err());
        }
        assert!(formatted("2026-02-30", Some("date_vi")).is_err());
    }
    #[test]
    fn form_alias_never_replaces_verified_fact() {
        let mut material = json!({"fields":[{"path":"request.amount","value":"123","evidence":["test"]}],"form":{"fields":[{"key":"amount","source_path":"request.amount"}]},"form_assertions":{"verified":false,"values":{"amount":"999"}}});
        let values = mapping_values(&material).unwrap();
        assert_eq!(values["form.amount"], "123");
        assert_eq!(values["declared.amount"], "[Chưa xác minh] 999");
        assert!(replace_text("{{declared.amount|decimal_vi}}", &values).is_err());
        material["fields"]
            .as_array_mut()
            .unwrap()
            .push(json!({"path":"request.amount","value":"456","evidence":["test2"]}));
        assert!(
            !mapping_values(&material)
                .unwrap()
                .contains_key("form.amount")
        );
        material["fields"][0]["evidence"] = json!([]);
        assert!(mapping_values(&material).is_err());
    }
    #[test]
    fn repeat_document_rows_and_headers() {
        let xml = format!(
            r#"<w:document xmlns:w="{WORD}"><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Chứng từ</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>{{{{document.number}}}} - {{{{document.kind}}}}</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:document>"#
        );
        let docs = (1..=40).map(|i| json!({"id":Uuid::from_u128(i).to_string(),"kind":"INVOICE","sha256":"a".repeat(64),"bytes":12,"mime":"application/pdf"})).collect::<Vec<_>>();
        let rows = document_rows(&json!({"documents":docs})).unwrap();
        let source = docx(&xml, &[]);
        let rendered = render_ooxml(&source, &Values::new(), "DOCX", &rows, None).unwrap();
        let root = document(&rendered);
        let mut tr = 0;
        let mut header = 0;
        walk(&root, &mut |e| {
            if word_element(e, "tr") {
                tr += 1;
            }
            if word_element(e, "tblHeader") {
                header += 1;
            }
            Ok(())
        })
        .unwrap();
        assert_eq!(tr, 41);
        assert_eq!(header, 1);
        assert!(all_text(&root).contains("40 - INVOICE"));
        assert!(render_ooxml(&source, &Values::new(), "DOCX", &[], None).is_err());
    }
    #[test]
    fn unapproved_explicit_theme_and_embedded_font() {
        for font in [
            "<w:rFonts w:ascii='Unapproved Font'/>",
            "<w:rFonts w:asciiTheme='minorHAnsi'/>",
            "<w:embedRegular/>",
        ] {
            let xml = format!("<w:document xmlns:w='{WORD}'>{font}</w:document>");
            assert!(
                render_ooxml(
                    &docx(&xml, &[]),
                    &Values::new(),
                    "DOCX",
                    &[],
                    Some(&BTreeSet::from(["liberation sans".into()]))
                )
                .is_err()
            );
        }
        let xml = format!(
            "<w:document xmlns:w='{WORD}'><w:rFonts w:ascii='Liberation Sans'/></w:document>"
        );
        let rendered = render_ooxml(
            &docx(&xml, &[]),
            &Values::new(),
            "DOCX",
            &[],
            Some(&BTreeSet::from(["liberation sans".into()])),
        )
        .unwrap();
        let root = document(&rendered);
        let mut retained = false;
        walk(&root, &mut |e| {
            if e.attrs.get("w:ascii").map(String::as_str) == Some("Liberation Sans") {
                retained = true;
            }
            Ok(())
        })
        .unwrap();
        assert!(retained);
    }
    #[test]
    fn framed_stream_requires_verified_terminal_marker() {
        let template = b"%PDF-1.7 synthetic";
        let (mut material, packet, original) = original_fixture();
        material["schema"] = json!("finance.export.material.v1");
        material["template_digest"] = json!(digest(template));
        let header = serde_json::to_vec(&json!({"material":material,"format":"PDF","template_bytes":template.len(),"template_sha256":digest(template),"originals":[packet]})).unwrap();
        let mut prefix = b"FEX2".to_vec();
        prefix.extend((header.len() as u32).to_be_bytes());
        prefix.extend(header);
        prefix.extend(template);
        let mut valid = prefix.clone();
        valid.extend(&original);
        valid.extend(b"DONE");
        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(
            receive_frame(&mut Cursor::new(valid), tmp.path())
                .unwrap()
                .1,
            template
        );
        let tails = [
            original.clone(),
            [original.as_slice(), b"DONEextra"].concat(),
            [vec![b'x'; original.len()].as_slice(), b"DONE"].concat(),
            [&original[..original.len() - 1], b"DONE"].concat(),
        ];
        for tail in tails {
            let tmp = tempfile::tempdir().unwrap();
            let mut bad = prefix.clone();
            bad.extend(tail);
            assert!(receive_frame(&mut Cursor::new(bad), tmp.path()).is_err());
        }
    }
    #[test]
    fn bundle_frame_rejects_missing_or_altered_template() {
        let primary = b"%PDF-1.7 primary";
        let extra = b"%PDF-1.7 extra";
        let (mut material, packet, original) = original_fixture();
        let primary_id = "00000000-0000-0000-0000-000000000011";
        let extra_id = "00000000-0000-0000-0000-000000000012";
        material["schema"] = json!("finance.export.material.v1");
        material["template"] = json!(primary_id);
        material["template_digest"] = json!(digest(primary));
        material["template_plan"] = json!([
            {"id":primary_id,"version":1,"format":"PDF","sha256":digest(primary)},
            {"id":extra_id,"version":2,"format":"PDF","sha256":digest(extra)}
        ]);
        let header=serde_json::to_vec(&json!({"material":material,"format":"PDF",
            "template_bytes":primary.len(),"template_sha256":digest(primary),
            "additional_templates":[{"id":extra_id,"version":2,"format":"PDF","sha256":digest(extra),"bytes":extra.len()}],
            "originals":[packet]})).unwrap();
        let mut prefix = b"FEX2".to_vec();
        prefix.extend((header.len() as u32).to_be_bytes());
        prefix.extend(header);
        prefix.extend(primary);
        for (body, ok) in [
            (extra.as_slice(), true),
            (b"wrong".as_slice(), false),
            (b"".as_slice(), false),
        ] {
            let mut frame = prefix.clone();
            frame.extend(body);
            frame.extend(&original);
            frame.extend(b"DONE");
            let tmp = tempfile::tempdir().unwrap();
            let result = receive_bundle_frame(&mut Cursor::new(frame), tmp.path());
            assert_eq!(result.is_ok(), ok);
            if ok {
                assert_eq!(result.unwrap().2, vec![extra.to_vec()]);
            }
        }
    }

    #[test]
    fn guard_and_ingest_positive_and_negative_fixtures() {
        let valid = synthetic_docx().unwrap();
        inspect(&valid, "docx").unwrap();
        negative_probes(&valid).unwrap();
        validate_ingest(&valid, "docx").unwrap();
        let xlsx = synthetic_xlsx().unwrap();
        inspect(&xlsx, "xlsx").unwrap();
        validate_ingest(&xlsx, "xlsx").unwrap();
        assert!(inspect(&valid, "xlsx").is_err());
        assert!(validate_ingest(b"not zip", "docx").is_err());
        let external = altered(&valid, "_rels/.rels", b"<Relationships><Relationship TargetMode='External' Target='https://example.invalid'/></Relationships>").unwrap();
        assert!(validate_ingest(&external, "docx").is_err());
    }
}
