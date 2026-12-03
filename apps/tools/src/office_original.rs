//! Nam Viet original-template qualification, not a published export path.
//! Only exact supplied source packages and reviewed byte ranges are accepted.
//! No macros run, no signature/approval fields filled, no automatic policy publication.
use super::{
    Admission, INVALID, Result, archive_entries, digest, escape, require, xml_root, zip_entries,
};
use chrono::{Datelike, NaiveDate};
use regex::Regex;
use serde::Deserialize;
use std::collections::BTreeMap;

#[derive(Deserialize)]
struct Mapping {
    member: String,
    sha: String,
    source_sha: String,
    shared_sha: Option<String>,
    fields: BTreeMap<String, (usize, usize, String)>,
}

fn maps() -> Result<BTreeMap<String, Mapping>> {
    serde_json::from_str(include_str!("namviet_original_map.json")).map_err(|_| INVALID.into())
}

fn clean(value: &str) -> Result<String> {
    require(
        !value.is_empty()
            && value.chars().count() <= 512
            && !value.chars().any(char::is_control)
            && value.trim() == value,
    )?;
    Ok(escape(value, false))
}
fn number(value: &str) -> Result<&str> {
    require(
        value.len() <= 24
            && Regex::new(r"^(0|[1-9][0-9]{0,14})(\.[0-9]{1,6})?$")
                .unwrap()
                .is_match(value),
    )?;
    Ok(value)
}
fn date(value: &str) -> Result<NaiveDate> {
    let d = NaiveDate::parse_from_str(value, "%Y-%m-%d").map_err(|_| INVALID)?;
    require((1901..=2099).contains(&d.year()) && d.format("%Y-%m-%d").to_string() == value)?;
    Ok(d)
}

fn shared_cell(original: &str, strings: &str, value: &str, kind: &str) -> Result<String> {
    let cell = Regex::new(r#"^(<c\b[^>]*?) t="s"><v>([0-9]+)</v></c>$"#).unwrap();
    let c = cell.captures(original).ok_or(INVALID)?;
    let i: usize = c[2].parse().map_err(|_| INVALID)?;
    let re = Regex::new(r"(?s)<si>(.*?)</si>").unwrap();
    let entry = re.captures_iter(strings).nth(i).ok_or(INVALID)?;
    let old = &entry[1];
    // The six pinned source header/date strings use exactly one plain text node.
    let t = Regex::new(r"(?s)^<t(?: [^>]*)?>([^<]*)</t>$").unwrap();
    let tc = t.captures(old).ok_or(INVALID)?;
    let original_text = &tc[1];
    let new_text = if kind == "shared_append" {
        let separator = if original_text.ends_with(' ') {
            ""
        } else {
            " "
        };
        format!("{original_text}{separator}{}", clean(value)?)
    } else {
        let d = date(value)?;
        let dots = Regex::new(r"\.{2,}").unwrap();
        require(dots.find_iter(original_text).count() == 3)?;
        let replacements = [
            format!("{:02}", d.day()),
            format!("{:02}", d.month()),
            d.year().to_string(),
        ];
        let mut n = 0;
        dots.replace_all(original_text, |_: &regex::Captures<'_>| {
            let s = replacements[n].clone();
            n += 1;
            s
        })
        .into_owned()
    };
    Ok(format!(
        "{} t=\"inlineStr\"><is><t xml:space=\"preserve\">{new_text}</t></is></c>",
        &c[1]
    ))
}

fn replacement(kind: &str, original: &str, value: &str, strings: Option<&str>) -> Result<String> {
    let safe = clean(value)?;
    match kind {
        "text" => Ok(safe),
        "text_append" => Ok(format!(" {safe}")),
        "run_text" => Ok(format!("<w:t xml:space=\"preserve\">{safe}</w:t>")),
        "run_text_space" => Ok(format!("<w:t xml:space=\"preserve\"> {safe}</w:t>")),
        "paragraph_text" => Ok(format!(
            "<w:r><w:t xml:space=\"preserve\">{safe}</w:t></w:r>"
        )),
        "cell_text" | "cell_number" | "cell_date" => {
            let prefix = original.strip_suffix("/>").ok_or(INVALID)?;
            require(prefix.starts_with("<c ") && !prefix.contains(" t="))?;
            let tail = match kind {
                "cell_text" => {
                    format!(" t=\"inlineStr\"><is><t xml:space=\"preserve\">{safe}</t></is></c>")
                }
                "cell_number" => format!("><v>{}</v></c>", number(value)?),
                _ => {
                    let days = date(value)?
                        .signed_duration_since(NaiveDate::from_ymd_opt(1899, 12, 30).unwrap())
                        .num_days();
                    format!("><v>{days}</v></c>")
                }
            };
            Ok(format!("{prefix}{tail}"))
        }
        "shared_append" | "shared_date" => {
            shared_cell(original, strings.ok_or(INVALID)?, value, kind)
        }
        _ => Err(INVALID.into()),
    }
}

fn patch_part(
    mapping: &Mapping,
    input: &[u8],
    shared: Option<&[u8]>,
    values: &BTreeMap<String, String>,
) -> Result<Vec<u8>> {
    require(digest(input) == mapping.sha && values.len() <= mapping.fields.len())?;
    let raw = std::str::from_utf8(input).map_err(|_| INVALID)?;
    let shared_text = match (&mapping.shared_sha, shared) {
        (Some(sha), Some(data)) if digest(data) == *sha => {
            Some(std::str::from_utf8(data).map_err(|_| INVALID)?)
        }
        (None, None) => None,
        _ => return Err(INVALID.into()),
    };
    let mut edits = Vec::new();
    for (key, value) in values {
        let (start, end, kind) = mapping.fields.get(key).ok_or(INVALID)?;
        let original = raw.get(*start..*end).ok_or(INVALID)?;
        if value.is_empty() {
            continue;
        }
        let next = replacement(kind, original, value, shared_text)?;
        edits.push((*start, *end, next));
    }
    edits.sort_by_key(|(start, end, _)| (*start, *end));
    let mut out = Vec::with_capacity(input.len());
    let mut cursor = 0;
    for (start, end, next) in edits {
        require(cursor <= start && start <= end)?;
        out.extend_from_slice(&input[cursor..start]);
        out.extend_from_slice(next.as_bytes());
        cursor = end;
    }
    out.extend_from_slice(&input[cursor..]);
    // Parse for well-formedness; do not serialize and reformat the original XML.
    xml_root(&out)?;
    Ok(out)
}

/// Qualification-only candidate. Keep original extension DOTX/XLSX, never
/// reinterpret as approved DOCX, never call the formal export path, never publish.
/// Values must be verified server facts or synthetic qualification values.
/// Existing formulas, cached formula results, signature graphics and footer links
/// remain unchanged. Finance reconciliation, visual comparison and policy approval
/// are separate mandatory gates. XLSM and all nonmapped sources fail closed.
pub fn render_candidate(
    code: &str,
    source: &[u8],
    values: &BTreeMap<String, String>,
) -> Result<Vec<u8>> {
    let catalog = maps()?;
    let mapping = catalog.get(code).ok_or(INVALID)?;
    require(digest(source) == mapping.source_sha)?;
    if values.is_empty() {
        return Ok(source.to_vec());
    }
    let format = if mapping.member.starts_with("word/") {
        "docx"
    } else {
        "xlsx"
    };
    let mut entries = archive_entries(source, format, Admission::Export)?;
    let i = entries
        .iter()
        .position(|(n, _)| n == &mapping.member)
        .ok_or(INVALID)?;
    let shared = entries
        .iter()
        .find(|(n, _)| n == "xl/sharedStrings.xml")
        .map(|(_, b)| b.as_slice());
    let output = patch_part(mapping, &entries[i].1, shared, values)?;
    entries[i].1 = output;
    zip_entries(&entries, false)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn six_pinned_maps_and_no_signature_coordinates() {
        let catalog = maps().unwrap();
        assert_eq!(catalog.len(), 6);
        assert_eq!(catalog.values().map(|m| m.fields.len()).sum::<usize>(), 215);
        for m in catalog.values() {
            let mut positions = m.fields.values().collect::<Vec<_>>();
            positions.sort_by_key(|(a, b, _)| (*a, *b));
            assert!(positions.windows(2).all(|w| w[0].1 <= w[1].0));
            assert!(
                m.fields
                    .keys()
                    .all(|k| !k.contains("signature") && !k.contains("approval"))
            );
        }
        assert!(render_candidate("M04", b"wrong", &BTreeMap::new()).is_err());
        assert!(render_candidate("BM2025", b"wrong", &BTreeMap::new()).is_err());
    }
    #[test]
    fn scoped_mutation_and_xml_escaping() {
        let raw = br#"<root><c r="A1" s="4"/><fixed>unchanged</fixed></root>"#;
        let start = 6;
        let end = raw.windows(2).position(|w| w == b"/>").unwrap() + 2;
        let m = Mapping {
            member: "fake".into(),
            sha: digest(raw),
            source_sha: String::new(),
            shared_sha: None,
            fields: BTreeMap::from([("test".into(), (start, end, "cell_text".into()))]),
        };
        let data = BTreeMap::from([("test".into(), "<&>".into())]);
        let result = patch_part(&m, raw, None, &data).unwrap();
        assert!(
            std::str::from_utf8(&result)
                .unwrap()
                .contains("&lt;&amp;&gt;")
        );
        assert!(result.ends_with(b"<fixed>unchanged</fixed></root>"));
        assert!(patch_part(&m, b"modified", None, &data).is_err());
        assert!(
            patch_part(
                &m,
                raw,
                None,
                &BTreeMap::from([("other".into(), "x".into())])
            )
            .is_err()
        );
    }
    #[test]
    fn sheet_headers_and_dates_preserve_label_and_cell_style() {
        let old = r#"<c r="A3" s="25" t="s"><v>0</v></c>"#;
        let strings = r#"<sst><si><t xml:space="preserve">- Đơn vị: </t></si></sst>"#;
        let output = shared_cell(old, strings, "DEV", "shared_append").unwrap();
        assert!(output.contains(r#"s="25" t="inlineStr""#));
        assert!(output.contains("- Đơn vị: DEV"));
        assert!(number("=1+1").is_err());
        assert!(date("2026-02-30").is_err());
    }
}
