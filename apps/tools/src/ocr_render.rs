//! Bounded Poppler PDF compatibility adapter; synthetic CI only.
use super::process::{Budget, read_bounded, run};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, fs, path::Path};

pub const MAX_BYTES: usize = 25 * 1024 * 1024;
pub const MAX_PAGES: u32 = 200;
pub const MAX_SIDE: u32 = 2400;
pub const MAX_PNG_BYTES: usize = 24 * 1024 * 1024;
pub const MAX_TEXT_BYTES: usize = 262_144;
const MAX_INFO_BYTES: usize = 65_536;

pub struct Raster {
    pub source_sha256: String,
    pub page: u32,
    pub page_count: u32,
    pub rotation: u32,
    pub width: u32,
    pub height: u32,
    pub png: Vec<u8>,
    pub text_candidate: String,
}

fn field<'a>(info: &'a str, name: &str) -> Option<&'a str> {
    info.lines()
        .find_map(|line| line.strip_prefix(name).map(str::trim))
}

pub fn page_count(info: &str) -> Result<u32, &'static str> {
    let pages = field(info, "Pages:")
        .ok_or("missing page count")?
        .parse::<u32>()
        .map_err(|_| "missing page count")?;
    if !(1..=MAX_PAGES).contains(&pages) {
        return Err("page count exceeds limit");
    }
    if field(info, "Encrypted:") != Some("no") {
        return Err("encrypted or unknown PDF state");
    }
    Ok(pages)
}

pub fn rotation(info: &str, page: u32) -> Result<u32, &'static str> {
    let value = info
        .lines()
        .find_map(|line| {
            let words: Vec<_> = line.split_whitespace().collect();
            if words.len() == 4
                && words[0] == "Page"
                && words[1].parse::<u32>().ok() == Some(page)
                && words[2] == "rot:"
            {
                Some(words[3])
            } else {
                None
            }
        })
        .or_else(|| field(info, "Page rot:"));
    let rotation = value
        .ok_or("invalid page rotation")?
        .parse()
        .map_err(|_| "invalid page rotation")?;
    if ![0, 90, 180, 270].contains(&rotation) {
        return Err("invalid page rotation");
    }
    Ok(rotation)
}

pub fn png_dimensions(bytes: &[u8]) -> Result<(u32, u32), &'static str> {
    if bytes.len() < 33 || &bytes[..16] != b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR" {
        return Err("invalid raster output");
    }
    let width = u32::from_be_bytes(
        bytes[16..20]
            .try_into()
            .map_err(|_| "invalid raster output")?,
    );
    let height = u32::from_be_bytes(
        bytes[20..24]
            .try_into()
            .map_err(|_| "invalid raster output")?,
    );
    if !(1..=MAX_SIDE).contains(&width) || !(1..=MAX_SIDE).contains(&height) {
        return Err("raster dimensions exceed limit");
    }
    Ok((width, height))
}

pub fn render_synthetic_page(payload: &[u8], page: u32) -> Result<Raster, &'static str> {
    if payload.is_empty() || payload.len() > MAX_BYTES {
        return Err("invalid source size");
    }
    if !payload.starts_with(b"%PDF-") || !(1..=MAX_PAGES).contains(&page) {
        return Err("invalid source or page");
    }
    let root = tempfile::Builder::new()
        .prefix("finance-render-")
        .tempdir()
        .map_err(|_| "renderer scratch unavailable")?;
    let source = root.path().join("source.pdf");
    fs::write(&source, payload).map_err(|_| "renderer source unavailable")?;
    let budget = Budget {
        seconds: 20,
        cpu_seconds: 12,
        address_bytes: 384 * 1024 * 1024,
        file_bytes: MAX_PNG_BYTES as u64,
        stdout_bytes: MAX_INFO_BYTES,
    };
    let invoke = |tool: &str, args: Vec<String>| -> Result<String, &'static str> {
        let out = run(Path::new(tool), args, root.path(), &budget)?;
        String::from_utf8(out).map_err(|_| "invalid renderer output")
    };
    let pages = page_count(&invoke(
        "/usr/bin/pdfinfo",
        vec![source.to_string_lossy().into_owned()],
    )?)?;
    if page > pages {
        return Err("page out of range");
    }
    let span = vec![
        "-f".to_owned(),
        page.to_string(),
        "-l".to_owned(),
        page.to_string(),
    ];
    let mut args = span.clone();
    args.push(source.to_string_lossy().into_owned());
    let rotation = rotation(&invoke("/usr/bin/pdfinfo", args)?, page)?;
    let mut args = span.clone();
    args.extend([
        "-scale-to".to_owned(),
        MAX_SIDE.to_string(),
        "-png".to_owned(),
        "-singlefile".to_owned(),
        source.to_string_lossy().into_owned(),
        root.path().join("raster").to_string_lossy().into_owned(),
    ]);
    invoke("/usr/bin/pdftoppm", args)?;
    let png = read_bounded(&root.path().join("raster.png"), MAX_PNG_BYTES)?;
    let (width, height) = png_dimensions(&png)?;
    let mut args = span;
    args.extend([
        "-enc".to_owned(),
        "UTF-8".to_owned(),
        source.to_string_lossy().into_owned(),
        root.path().join("text.txt").to_string_lossy().into_owned(),
    ]);
    invoke("/usr/bin/pdftotext", args)?;
    let text_candidate =
        String::from_utf8(read_bounded(&root.path().join("text.txt"), MAX_TEXT_BYTES)?)
            .map_err(|_| "invalid renderer output")?;
    Ok(Raster {
        source_sha256: format!("{:x}", Sha256::digest(payload)),
        page,
        page_count: pages,
        rotation,
        width,
        height,
        png,
        text_candidate,
    })
}

/// Small deterministic PDF with explicit xref; no external files or fonts.
pub fn fixture(page_count: u32, rotated: bool) -> Vec<u8> {
    let mut objects = BTreeMap::<u32, Vec<u8>>::new();
    objects.insert(1, b"<< /Type /Catalog /Pages 2 0 R >>".to_vec());
    let children = (0..page_count)
        .map(|i| format!("{} 0 R", 4 + 2 * i))
        .collect::<Vec<_>>()
        .join(" ");
    objects.insert(
        2,
        format!("<< /Type /Pages /Count {page_count} /Kids [{children}] >>").into_bytes(),
    );
    objects.insert(
        3,
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".to_vec(),
    );
    for i in 0..page_count {
        let page_id = 4 + 2 * i;
        let rotation = if rotated && i == 1 { 90 } else { 0 };
        objects.insert(page_id,format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Rotate {rotation} /Resources << /Font << /F1 3 0 R >> >> /Contents {} 0 R >>",page_id+1).into_bytes());
        let amount = if i == 0 { 125000 } else { 230000 };
        let content = format!("BT /F1 18 Tf 20 100 Td (TOTAL {amount}) Tj ET");
        objects.insert(
            page_id + 1,
            format!(
                "<< /Length {} >>\nstream\n{content}\nendstream",
                content.len()
            )
            .into_bytes(),
        );
    }
    let mut bytes = b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n".to_vec();
    let mut offsets = vec![0];
    for (number, object) in objects {
        offsets.push(bytes.len());
        bytes.extend(format!("{number} 0 obj\n").bytes());
        bytes.extend(object);
        bytes.extend(b"\nendobj\n");
    }
    let start = bytes.len();
    bytes.extend(format!("xref\n0 {}\n0000000000 65535 f \n", offsets.len()).bytes());
    for offset in &offsets[1..] {
        bytes.extend(format!("{offset:010} 00000 n \n").bytes());
    }
    bytes.extend(
        format!(
            "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n",
            offsets.len()
        )
        .bytes(),
    );
    bytes
}

pub fn self_test() -> Result<(), &'static str> {
    let payload = fixture(2, true);
    let first = render_synthetic_page(&payload, 1)?;
    let second = render_synthetic_page(&payload, 2)?;
    if first.source_sha256 != format!("{:x}", Sha256::digest(&payload))
        || first.source_sha256 != second.source_sha256
        || (first.page, second.page, first.page_count) != (1, 2, 2)
        || !first.text_candidate.contains("125000")
        || first.text_candidate.contains("230000")
        || !second.text_candidate.contains("230000")
        || second.text_candidate.contains("125000")
        || first.rotation != 0
        || second.rotation != 90
        || first.width <= first.height
        || second.height <= second.width
        || first.width.max(first.height) > MAX_SIDE
        || second.width.max(second.height) > MAX_SIDE
        || first.png == second.png
    {
        return Err("PDF positive regression failed");
    }
    for (data, page) in [
        (b"%PDF-1.4\ninvalid".to_vec(), 1),
        (b"not pdf".to_vec(), 1),
        (payload.clone(), 0),
        (payload, 3),
    ] {
        if render_synthetic_page(&data, page).is_ok() {
            return Err("PDF negative regression failed");
        }
    }
    if render_synthetic_page(&fixture(MAX_PAGES + 1, false), 1).err()
        != Some("page count exceeds limit")
    {
        return Err("PDF page-limit regression failed");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fail_closed_on_metadata() {
        assert_eq!(page_count("Pages: 2\nEncrypted: no\n"), Ok(2));
        for info in [
            "Pages: 201\nEncrypted: no",
            "Pages: 0\nEncrypted: no",
            "Pages: 2",
            "Pages: 2\nEncrypted: yes",
            "Pages: nope\nEncrypted: no",
        ] {
            assert!(page_count(info).is_err());
        }
        assert_eq!(rotation("Page    2 rot: 90", 2), Ok(90));
        assert_eq!(rotation("Page rot: 270", 1), Ok(270));
        assert!(rotation("Page rot: 45", 1).is_err());
        assert!(rotation("Page rot: -90", 1).is_err());
        assert!(rotation("Page rot: 90 extra", 1).is_err());
    }
    #[test]
    fn reject_raster_bounds_and_header() {
        let mut bytes = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        bytes.extend(2400u32.to_be_bytes());
        bytes.extend(32u32.to_be_bytes());
        bytes.resize(33, 0);
        assert_eq!(png_dimensions(&bytes), Ok((2400, 32)));
        bytes[16..20].copy_from_slice(&2401u32.to_be_bytes());
        assert!(png_dimensions(&bytes).is_err());
        assert!(png_dimensions(b"invalid").is_err());
    }
    #[test]
    fn malformed_source_and_page_rejected_before_engine() {
        assert_eq!(
            render_synthetic_page(b"not pdf", 1).err(),
            Some("invalid source or page")
        );
        assert_eq!(
            render_synthetic_page(&fixture(2, true), 0).err(),
            Some("invalid source or page")
        );
        assert_eq!(
            render_synthetic_page(&[], 1).err(),
            Some("invalid source size")
        );
    }
    #[test]
    #[ignore = "requires Linux isolated Poppler container; finance-ocr render-self-test is its entrypoint"]
    fn actual_renderer_positive_negative_and_page_limit() {
        self_test().unwrap();
    }
}
