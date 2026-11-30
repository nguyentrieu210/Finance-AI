//! Declarative row templates. No Office formulas, macros or external references.
//! Source values remain declarations, even when their arithmetic is exact.
use super::*;

const SHEET: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const PREFIX: &str = "declared_table.";
const MAX_ROWS: usize = 5000;
const MAX_EXPANDED: usize = 25 * 1024 * 1024;

#[derive(Default)]
pub(super) struct Tables {
    rows: BTreeMap<String, Vec<Values>>,
    pub(super) totals: Values,
    numeric: BTreeSet<String>,
}
fn scalar(v: &Value) -> Result<String> {
    match v {
        Value::String(s) => Ok(s.clone()),
        Value::Bool(b) => Ok(if *b { "Có" } else { "Không" }.into()),
        Value::Object(m)
            if m.len() == 2 && m.contains_key("amount") && m.contains_key("currency") =>
        {
            Ok(format!("{} {}", text(v, "amount")?, text(v, "currency")?))
        }
        _ => fail(),
    }
}
pub(super) fn prepare(material: &Value) -> Result<Tables> {
    let mut out = Tables::default();
    let Some(assertions) = material.get("form_assertions").filter(|v| !v.is_null()) else {
        return Ok(out);
    };
    require(assertions["verified"] == false)?;
    let input = assertions["values"].as_object().ok_or(INVALID)?;
    if !input.values().any(Value::is_array) {
        return Ok(out);
    }
    let form = material.get("form").ok_or(INVALID)?;
    let compiled = finance_forms::schema::compile(&serde_json::to_vec(form).map_err(|_| INVALID)?)
        .map_err(|_| INVALID)?;
    let declared: BTreeMap<String, Value> =
        input.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
    let computed = compiled.computed_tables(&declared).map_err(|_| INVALID)?;
    let mut count = 0usize;
    for f in list(form, "fields")?
        .iter()
        .filter(|f| f["type"] == "table")
    {
        let key = text(f, "key")?;
        let Some(value) = input.get(key) else {
            continue;
        };
        let rows: Vec<finance_forms::table::Row> =
            serde_json::from_value(value.clone()).map_err(|_| INVALID)?;
        count = count.checked_add(rows.len()).ok_or(INVALID)?;
        require(count <= MAX_ROWS)?;
        let calculated = computed.get(key).ok_or(INVALID)?;
        require(rows.len() == calculated.rows.len())?;
        let stem = format!("{PREFIX}{key}");
        let mut data = Vec::with_capacity(rows.len());
        let decimal: BTreeSet<&str> = list(&f["table"]["row_schema"], "fields")?
            .iter()
            .filter(|v| v["type"] == "decimal")
            .filter_map(|v| v["key"].as_str())
            .collect();
        for (index, (r, derived)) in rows.iter().zip(&calculated.rows).enumerate() {
            require(r.id == derived.id)?;
            let mut vals = Values::from([
                (format!("{stem}.row._id"), r.id.to_string()),
                (format!("{stem}.row._number"), (index + 1).to_string()),
                (format!("{stem}.row._status"), "Chưa xác minh".into()),
            ]);
            out.numeric.insert(format!("{stem}.row._number"));
            for (k, v) in &r.values {
                let name = format!("{stem}.row.{k}");
                let value = scalar(v)?;
                require(
                    !value.contains("{{")
                        && !value.contains("}}")
                        && value.chars().count() <= 16384,
                )?;
                if decimal.contains(k.as_str()) {
                    out.numeric.insert(name.clone());
                }
                vals.insert(name, value);
            }
            for col in list(&f["table"]["row_schema"], "fields")? {
                let k = text(col, "key")?;
                if !r.values.contains_key(k)
                    && col["required"] == false
                    && col["required_when_visible"] == false
                {
                    vals.insert(format!("{stem}.row.{k}"), "Chưa khai báo".into());
                }
            }
            for (k, v) in &derived.calculated {
                let name = format!("{stem}.row.{k}");
                out.numeric.insert(name.clone());
                require(vals.insert(name, v.decimal().to_string()).is_none())?;
            }
            data.push(vals);
        }
        out.totals
            .insert(format!("{stem}.total_status"), "Chưa xác minh".into());
        for (k, v) in &calculated.totals {
            let name = format!("{stem}.total.{k}");
            out.numeric.insert(name.clone());
            out.totals.insert(name, v.decimal().to_string());
        }
        require(out.rows.insert(key.into(), data).is_none())?;
    }
    require(
        input
            .iter()
            .filter(|(_, v)| v.is_array())
            .all(|(k, _)| out.rows.contains_key(k)),
    )?;
    Ok(out)
}
pub(super) fn active(t: &Tables) -> bool {
    !t.rows.is_empty()
}
fn keys(e: &Element) -> Vec<String> {
    let mut found = Vec::new();
    fn visit(e: &Element, out: &mut Vec<String>) {
        for n in &e.children {
            match n {
                Node::Element(e) => visit(e, out),
                Node::Text(t) => {
                    for c in placeholder().captures_iter(t) {
                        if c[1].starts_with(PREFIX) {
                            out.push(c[1].to_owned());
                        }
                    }
                }
            }
        }
    }
    visit(e, &mut found);
    found
}
/// Validate one row's declaration labels and return its repeat-group key.
pub(super) fn row_group(e: &Element, tables: &Tables) -> Result<Option<String>> {
    let markers = keys(e);
    let mut group = None;
    for k in &markers {
        let (table, field) = k
            .strip_prefix(PREFIX)
            .ok_or(INVALID)?
            .split_once('.')
            .ok_or(INVALID)?;
        require(tables.rows.contains_key(table))?;
        if field.starts_with("row.") {
            require(group.as_ref().is_none_or(|g: &String| g == table))?;
            group = Some(table.to_owned());
            require(markers.contains(&format!("{PREFIX}{table}.row._status")))?;
        } else if field.starts_with("total.") {
            require(
                tables.totals.contains_key(k)
                    && markers.contains(&format!("{PREFIX}{table}.total_status")),
            )?;
        } else {
            require(field == "total_status")?;
        }
    }
    if group.is_some() {
        require(
            !markers
                .iter()
                .any(|k| k.contains(".total.") || k.ends_with(".total_status")),
        )?;
    }
    Ok(group)
}
pub(super) fn rows<'a>(tables: &'a Tables, key: &str) -> Result<&'a [Values]> {
    tables
        .rows
        .get(key)
        .map(Vec::as_slice)
        .ok_or_else(|| INVALID.into())
}
/// No declaration markers may escape their own labeled row.
pub(super) fn validate_placement(e: &Element, tables: &Tables) -> Result<()> {
    if word_element(e, "tr") || sheet_element(e, "row") {
        row_group(e, tables)?;
        return Ok(());
    }
    for n in &e.children {
        match n {
            Node::Element(e) => validate_placement(e, tables)?,
            Node::Text(t) => require(!t.contains("{{declared_table."))?,
        }
    }
    Ok(())
}
fn sheet_element(e: &Element, name: &str) -> bool {
    e.namespace == SHEET && local(&e.name) == name
}
fn sheet_new(parent: &Element, name: &str, children: Vec<Node>) -> Element {
    let prefix = parent.name.rsplit_once(':').map_or("", |(p, _)| p);
    Element {
        name: if prefix.is_empty() {
            name.into()
        } else {
            format!("{prefix}:{name}")
        },
        namespace: SHEET.into(),
        attrs: BTreeMap::new(),
        children,
    }
}
fn coord(raw: &str) -> Result<(&str, u32)> {
    let cut = raw.find(|c: char| c.is_ascii_digit()).ok_or(INVALID)?;
    let (col, r) = raw.split_at(cut);
    require(
        !col.is_empty()
            && col.len() <= 3
            && col.bytes().all(|b| b.is_ascii_uppercase())
            && !r.starts_with('0'),
    )?;
    let number = col
        .bytes()
        .fold(0u32, |n, b| n * 26 + u32::from(b - b'A' + 1));
    let row = r.parse::<u32>().map_err(|_| INVALID)?;
    require(number <= 16384 && (1..=1048576).contains(&row))?;
    Ok((col, row))
}
fn shifted(n: u32, delta: i64) -> Result<u32> {
    let v = i64::from(n) + delta;
    require((1..=1048576).contains(&v))?;
    Ok(v as u32)
}
fn move_row(row: &mut Element, from: u32, to: u32) -> Result<()> {
    require(row.attrs.get("r").and_then(|r| r.parse::<u32>().ok()) == Some(from))?;
    row.attrs.insert("r".into(), to.to_string());
    let mut seen = BTreeSet::new();
    for n in &mut row.children {
        if let Node::Element(c) = n {
            require(sheet_element(c, "c"))?;
            let (col, r) = coord(c.attrs.get("r").ok_or(INVALID)?)?;
            require(r == from && seen.insert(col.to_owned()))?;
            c.attrs.insert("r".into(), format!("{col}{to}"));
        }
    }
    Ok(())
}
fn row_number(e: &Element) -> Result<u32> {
    let n = e
        .attrs
        .get("r")
        .ok_or(INVALID)?
        .parse::<u32>()
        .map_err(|_| INVALID)?;
    require((1..=1048576).contains(&n))?;
    Ok(n)
}
/// Normalize shared string references before expansion, including rich runs.
/// The original shared strings part is retained as a valid empty table.
pub(super) fn inline_shared(root: &mut Element, strings: &[Element]) -> Result<()> {
    let mut size = 0usize;
    inline_shared_bounded(root, strings, &mut size)
}
fn inline_shared_bounded(root: &mut Element, strings: &[Element], size: &mut usize) -> Result<()> {
    if sheet_element(root, "c") && root.attrs.get("t").is_some_and(|v| v == "s") {
        require(
            root.children
                .iter()
                .filter(|n| matches!(n, Node::Element(_)))
                .count()
                == 1,
        )?;
        let val = root
            .children
            .iter()
            .find_map(|n| match n {
                Node::Element(e) if sheet_element(e, "v") => Some(e),
                _ => None,
            })
            .ok_or(INVALID)?;
        let raw = val
            .children
            .iter()
            .find_map(|n| match n {
                Node::Text(t) => Some(t),
                _ => None,
            })
            .ok_or(INVALID)?;
        let idx = raw.parse::<usize>().map_err(|_| INVALID)?;
        let source = strings.get(idx).ok_or(INVALID)?;
        *size = size.checked_add(xml_bytes(source).len()).ok_or(INVALID)?;
        require(*size <= MAX_EXPANDED)?;
        let mut inline = source.clone();
        // Shared string and worksheet prefixes may differ. Preserve namespace
        // declarations by requiring a compatible element prefix.
        let prefix = root.name.rsplit_once(':').map_or("", |(p, _)| p);
        require(inline.name.rsplit_once(':').map_or("", |(p, _)| p) == prefix)?;
        walk(&inline, &mut |e| {
            require(
                e.namespace == SHEET
                    && e.name.rsplit_once(':').map_or("", |(p, _)| p) == prefix
                    && e.attrs.keys().all(|k| !k.contains(':') || k == "xml:space"),
            )
        })?;
        inline.name = sheet_new(root, "is", vec![]).name;
        root.children = vec![Node::Element(inline)];
        root.attrs.insert("t".into(), "inlineStr".into());
    }
    for n in &mut root.children {
        if let Node::Element(e) = n {
            inline_shared_bounded(e, strings, size)?;
        }
    }
    Ok(())
}
pub(super) fn shared_items(root: &Element) -> Result<Vec<Element>> {
    require(sheet_element(root, "sst"))?;
    let mut result = Vec::new();
    for n in &root.children {
        if let Node::Element(e) = n {
            require(sheet_element(e, "si"))?;
            result.push(e.clone());
        }
    }
    require(result.len() <= 50000)?;
    Ok(result)
}

fn numeric_safe(value: &str) -> bool {
    let raw = value.strip_prefix('-').unwrap_or(value);
    let (whole, fraction) = raw.split_once('.').unwrap_or((raw, ""));
    !whole.is_empty()
        && whole.bytes().all(|b| b.is_ascii_digit())
        && fraction.bytes().all(|b| b.is_ascii_digit())
        && whole.trim_start_matches('0').len() <= 15
        && format!("{whole}{fraction}")
            .trim_start_matches('0')
            .trim_end_matches('0')
            .len()
            <= 15
}
/// Render numeric cells only if the entire inline string is a known numeric
/// placeholder and Excel can preserve its decimal digits. Otherwise use text.
fn replace_cells(row: &mut Element, values: &Values, tables: &Tables) -> Result<()> {
    for n in &mut row.children {
        let Node::Element(cell) = n else { continue };
        require(sheet_element(cell, "c"))?;
        if cell.attrs.get("t").is_some_and(|t| t == "inlineStr") {
            let source = all_text(cell);
            if let Some(cap) = placeholder().captures(&source) {
                if cap.get(0).is_some_and(|m| m.as_str() == source)
                    && cap.get(2).is_none()
                    && tables.numeric.contains(&cap[1])
                {
                    if let Some(value) = values.get(&cap[1]) {
                        if numeric_safe(value) {
                            cell.attrs.insert("t".into(), "n".into());
                            cell.children = vec![Node::Element(sheet_new(
                                cell,
                                "v",
                                vec![Node::Text(value.clone())],
                            ))];
                            continue;
                        }
                    }
                }
            }
        }
        replace_row_markers(cell, values)?;
    }
    Ok(())
}
fn replace_row_markers(e: &mut Element, values: &Values) -> Result<()> {
    for n in &mut e.children {
        match n {
            Node::Element(e) => replace_row_markers(e, values)?,
            Node::Text(t) if t.contains("{{declared_table.") => {
                require(local(&e.name) == "t")?;
                let mut out = String::new();
                let mut at = 0;
                for cap in placeholder().captures_iter(t) {
                    let m = cap.get(0).ok_or(INVALID)?;
                    out.push_str(&t[at..m.start()]);
                    if cap[1].starts_with(PREFIX) && values.contains_key(&cap[1]) {
                        require(cap.get(2).is_none_or(|v| v.as_str() != "money_vnd"))?;
                        out.push_str(&formatted(
                            values.get(&cap[1]).ok_or(INVALID)?,
                            cap.get(2).map(|v| v.as_str()),
                        )?);
                    } else {
                        out.push_str(m.as_str());
                    }
                    at = m.end();
                }
                out.push_str(&t[at..]);
                *t = out;
            }
            _ => {}
        }
    }
    Ok(())
}
type CellRange<'a> = ((&'a str, u32), (&'a str, u32));
fn range(raw: &str) -> Result<CellRange<'_>> {
    let (a, b) = raw.split_once(':').unwrap_or((raw, raw));
    let a = coord(a)?;
    let b = coord(b)?;
    require(a.1 <= b.1)?;
    Ok((a, b))
}
fn range_text(a: &str, ar: u32, b: &str, br: u32) -> String {
    format!("{a}{ar}:{b}{br}")
}
fn adjust_ranges(root: &mut Element, at: u32, n: usize) -> Result<()> {
    let delta = n as i64 - 1;
    for node in &mut root.children {
        let Node::Element(e) = node else { continue };
        if sheet_element(e, "dimension") {
            let ((a, ar), (b, br)) = range(e.attrs.get("ref").ok_or(INVALID)?)?;
            let start = if ar > at { shifted(ar, delta)? } else { ar };
            let end = if br >= at { shifted(br, delta)? } else { br };
            e.attrs.insert("ref".into(), range_text(a, start, b, end));
        } else if sheet_element(e, "mergeCells") {
            let mut result = Vec::new();
            for item in &e.children {
                let Node::Element(m) = item else { continue };
                require(sheet_element(m, "mergeCell"))?;
                let ((a, ar), (b, br)) = range(m.attrs.get("ref").ok_or(INVALID)?)?;
                if ar == at && br == at {
                    for i in 0..n {
                        let mut copy = m.clone();
                        let r = shifted(at, i as i64)?;
                        copy.attrs.insert("ref".into(), range_text(a, r, b, r));
                        result.push(Node::Element(copy));
                    }
                } else {
                    // A vertical merge crossing the seed row is ambiguous.
                    require(br < at || ar > at)?;
                    let mut copy = m.clone();
                    if ar > at {
                        copy.attrs.insert(
                            "ref".into(),
                            range_text(a, shifted(ar, delta)?, b, shifted(br, delta)?),
                        );
                    }
                    result.push(Node::Element(copy));
                }
                require(result.len() <= 50000)?;
            }
            e.attrs.insert("count".into(), result.len().to_string());
            e.children = result;
        }
    }
    Ok(())
}
/// Multiple independent seed rows are expanded from bottom to top. Keep
/// row/cell styles, shift downstream coordinates, repeat horizontal merges.
pub(super) fn expand_sheet(root: &mut Element, tables: &Tables) -> Result<bool> {
    require(sheet_element(root, "worksheet"))?;
    let mut expanded = 0usize;
    let data_idx = root
        .children
        .iter()
        .position(|n| matches!(n,Node::Element(e) if sheet_element(e,"sheetData")))
        .ok_or(INVALID)?;
    let Node::Element(data) = &root.children[data_idx] else {
        return fail();
    };
    let mut seeds = Vec::new();
    let mut last = 0;
    for (i, node) in data.children.iter().enumerate() {
        if let Node::Element(row) = node {
            require(sheet_element(row, "row"))?;
            let number = row_number(row)?;
            require(number > last)?;
            last = number;
            if let Some(key) = row_group(row, tables)? {
                seeds.push((i, number, key));
            }
        }
    }
    if seeds.is_empty() {
        let Node::Element(data) = &mut root.children[data_idx] else {
            return fail();
        };
        for n in &mut data.children {
            if let Node::Element(row) = n {
                replace_cells(row, &tables.totals, tables)?;
            }
        }
        return Ok(false);
    }
    // Reject structures with independent row-coordinate semantics until their
    // reference rewrite is implemented; do not silently corrupt the workbook.
    for node in &root.children {
        if let Node::Element(e) = node {
            require(
                [
                    "sheetPr",
                    "dimension",
                    "sheetViews",
                    "sheetFormatPr",
                    "cols",
                    "sheetData",
                    "sheetProtection",
                    "mergeCells",
                    "printOptions",
                    "pageMargins",
                    "pageSetup",
                    "headerFooter",
                ]
                .contains(&local(&e.name)),
            )?;
            if sheet_element(e, "sheetViews") {
                walk(e, &mut |v| {
                    require(!sheet_element(v, "pane") && !v.attrs.contains_key("topLeftCell"))
                })?;
            }
        }
    }
    let mut size = 0usize;
    for (i, at, key) in seeds.into_iter().rev() {
        let items = rows(tables, &key)?;
        require(!items.is_empty())?; // Empty tables need an explicit empty-state template.
        expanded = expanded.checked_add(items.len()).ok_or(INVALID)?;
        require(expanded <= MAX_ROWS)?;
        let Node::Element(data) = &mut root.children[data_idx] else {
            return fail();
        };
        let Node::Element(seed) = &data.children[i] else {
            return fail();
        };
        let seed = seed.clone();
        let seed_size = xml_bytes(&seed).len();
        let mut copies = Vec::new();
        for (offset, item) in items.iter().enumerate() {
            size = size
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
            require(size <= MAX_EXPANDED)?;
            let mut row = seed.clone();
            move_row(&mut row, at, shifted(at, offset as i64)?)?;
            replace_cells(&mut row, item, tables)?;
            copies.push(Node::Element(row));
        }
        for n in data.children.iter_mut().skip(i + 1) {
            if let Node::Element(row) = n {
                let r = row_number(row)?;
                move_row(row, r, shifted(r, items.len() as i64 - 1)?)?;
            }
        }
        data.children.splice(i..i + 1, copies);
        adjust_ranges(root, at, items.len())?;
    }
    let Node::Element(data) = &mut root.children[data_idx] else {
        return fail();
    };
    for n in &mut data.children {
        if let Node::Element(row) = n {
            replace_cells(row, &tables.totals, tables)?;
        }
    }
    // Reset non-frozen selection rather than leaving stale cell references.
    for n in &mut root.children {
        if let Node::Element(e) = n {
            if sheet_element(e, "sheetViews") {
                for v in &mut e.children {
                    if let Node::Element(v) = v {
                        for sel in &mut v.children {
                            if let Node::Element(sel) = sel {
                                if sheet_element(sel, "selection") {
                                    sel.attrs.insert("activeCell".into(), "A1".into());
                                    sel.attrs.insert("sqref".into(), "A1".into());
                                    sel.attrs.remove("activeCellId");
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> Value {
        let rows = (1..=7)
            .map(|i| json!({"id":Uuid::from_u128(i).to_string(),"values":{"qty":"2","price":"30"}}))
            .collect::<Vec<_>>();
        json!({"fields":[],"documents":[],"form":{"version":1,"fields":[{"key":"expenses","type":"table","required":true,"required_when_visible":false,
         "table":{"row_schema":{"version":1,"fields":[{"key":"qty","type":"decimal","required":true,"required_when_visible":false},{"key":"price","type":"decimal","required":true,"required_when_visible":false}]},
         "min_rows":1,"max_rows":50,"calculations":[{"target":"amount","expression":{"op":"multiply","left":"qty","right":"price"}}],"totals":["amount"]}}]},
         "form_assertions":{"verified":false,"values":{"expenses":rows}}})
    }
    #[test]
    fn seven_rows_total_is_exact_and_tampering_fails() {
        let mut material = fixture();
        let tables = prepare(&material).unwrap();
        assert_eq!(rows(&tables, "expenses").unwrap().len(), 7);
        assert_eq!(tables.totals["declared_table.expenses.total.amount"], "420");
        assert_eq!(
            rows(&tables, "expenses").unwrap()[6]["declared_table.expenses.row.amount"],
            "60"
        );
        material["form_assertions"]["values"]["expenses"][0]["values"]["amount"] = json!("999");
        assert!(prepare(&material).is_err());
    }
    #[test]
    fn worksheet_shifts_total_and_merges_and_keeps_numeric_values() {
        let tables = prepare(&fixture()).unwrap();
        let xml = r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:C3"/><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Header</t></is></c></row><row r="2" ht="20"><c r="A2" s="1" t="inlineStr"><is><t>{{declared_table.expenses.row.amount}}</t></is></c><c r="B2" t="inlineStr"><is><t>{{declared_table.expenses.row._status}}</t></is></c></row><row r="3"><c r="A3" t="inlineStr"><is><t>{{declared_table.expenses.total.amount}}</t></is></c><c r="B3" t="inlineStr"><is><t>{{declared_table.expenses.total_status}}</t></is></c></row></sheetData><mergeCells count="1"><mergeCell ref="B2:C2"/></mergeCells></worksheet>"#;
        let mut root = xml_root(xml.as_bytes()).unwrap();
        validate_placement(&root, &tables).unwrap();
        assert!(expand_sheet(&mut root, &tables).unwrap());
        let out = String::from_utf8(xml_bytes(&root)).unwrap();
        assert!(out.contains("ref=\"A1:C9\""));
        assert!(out.contains("r=\"A8\" s=\"1\" t=\"n\"><v>60</v>"));
        assert!(out.contains("r=\"A9\" t=\"n\"><v>420</v>"));
        assert!(out.contains("ref=\"B8:C8\""));
        assert!(!out.contains("{{"));
        let mut unlabeled = xml_root(
            xml.replace("{{declared_table.expenses.row._status}}", "No label")
                .as_bytes(),
        )
        .unwrap();
        assert!(expand_sheet(&mut unlabeled, &tables).is_err());
        let mut crossing = xml_root(xml.replace("B2:C2", "B2:C3").as_bytes()).unwrap();
        assert!(expand_sheet(&mut crossing, &tables).is_err());
    }
    #[test]
    fn word_repeats_row_and_retains_total_label() {
        let tables = prepare(&fixture()).unwrap();
        let xml = r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Header</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>{{declared_table.expenses.row.amount}} - {{declared_table.expenses.row._status}}</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>{{declared_table.expenses.total.amount}} - {{declared_table.expenses.total_status}}</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:document>"#;
        let mut root = xml_root(xml.as_bytes()).unwrap();
        let mut budget = 0;
        validate_placement(&root, &tables).unwrap();
        expand_tables(&mut root, &[], &tables, &mut budget).unwrap();
        let out = all_text(&root);
        assert_eq!(out.matches("60 - Chưa xác minh").count(), 7);
        assert!(out.contains("{{declared_table.expenses.total.amount}}"));
        assert!(!numeric_safe("1234567890123456"));
        assert!(numeric_safe("123.45"));
    }
}

#[cfg(test)]
mod optional_marker_tests {
    use super::*;
    #[test]
    fn declared_optional_fields_have_explicit_labels_not_zero() {
        let material = json!({"fields":[],"form":{"fields":[
          {"key":"bank_transfer","type":"boolean","required":true,"required_when_visible":false},
          {"key":"bank","type":"text","required":false,"required_when_visible":true,"visible_if":{"field":"bank_transfer","equals":true}},
          {"key":"note","type":"text","required":false,"required_when_visible":false},
          {"key":"required_amount","type":"decimal","required":true,"required_when_visible":false}
        ]},"form_assertions":{"verified":false,"values":{"bank_transfer":false}}});
        let values = mapping_values(&material).unwrap();
        assert_eq!(values["declared.bank"], "Không áp dụng");
        assert_eq!(values["declared.note"], "Chưa khai báo");
        assert!(replace_text("{{declared.required_amount}}", &values).is_err());
        assert!(replace_text("{{declared.nonexistent}}", &values).is_err());
    }
}
