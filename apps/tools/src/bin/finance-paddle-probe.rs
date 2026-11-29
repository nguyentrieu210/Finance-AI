//! Native Paddle qualification boundary: only generated synthetic input.
use finance_tools::ocr::{fixture, models, process};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{env, fs, path::Path};

const ENGINE: &str = "/usr/local/bin/finance-paddle-native";
const ROOT: &str = "/models";
const VERSION: &str = "3.1.1";
const RUNTIME: &str = "3.0.0";
const CAP: usize = 2 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Detection {
    points: [[u32; 2]; 4],
    text: String,
    confidence_bps: u16,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NativeResult {
    version: String,
    runtime: String,
    detections: Vec<Detection>,
}

fn envelope(
    input: &[u8],
    recognizer: &str,
    model: &str,
    config: &str,
    raster: &str,
) -> Result<Vec<u8>, &'static str> {
    if input.len() > CAP || !models::MODEL_NAMES[1..].contains(&recognizer) {
        return Err("native output or model rejected");
    }
    let result: NativeResult =
        serde_json::from_slice(input).map_err(|_| "invalid native result")?;
    if result.version != VERSION
        || result.runtime != RUNTIME
        || result.detections.is_empty()
        || result.detections.len() > 10_000
    {
        return Err("native identity or result count rejected");
    }
    let mut total = 0usize;
    let mut detections = Vec::with_capacity(result.detections.len());
    for row in result.detections {
        total = total.checked_add(row.text.len()).ok_or("text limit")?;
        if row.text.trim().is_empty()
            || row.text.len() > 4096
            || total > 262_144
            || row.confidence_bps > 10_000
            || row.points.iter().any(|p| p[0] > 1800 || p[1] > 480)
        {
            return Err("native detection rejected");
        }
        let min_x = row.points.iter().map(|p| p[0]).min().ok_or("box")?;
        let max_x = row.points.iter().map(|p| p[0]).max().ok_or("box")?;
        let min_y = row.points.iter().map(|p| p[1]).min().ok_or("box")?;
        let max_y = row.points.iter().map(|p| p[1]).max().ok_or("box")?;
        if min_x >= max_x || min_y >= max_y {
            return Err("native geometry rejected");
        }
        detections.push(serde_json::json!({
            "points": row.points, "text": row.text, "confidence_bps": row.confidence_bps
        }));
    }
    let bytes = serde_json::to_vec(&serde_json::json!({
        "schema": "finance.ocr.synthetic.v1", "version": result.version,
        "runtime": result.runtime, "model_name": recognizer, "model_sha256": model,
        "config_sha256": config, "raster_sha256": raster, "width": 1800, "height": 480,
        "detections": detections
    }))
    .map_err(|_| "native envelope serialization failed")?;
    if bytes.len() > CAP {
        return Err("native envelope limit");
    }
    Ok(bytes)
}

fn run() -> Result<(), &'static str> {
    use std::io::Write;
    let recognizer =
        env::var("FINANCE_PADDLE_RECOGNIZER").unwrap_or_else(|_| models::MODEL_NAMES[1].to_owned());
    let root = Path::new(ROOT);
    let model_digest = models::verify_installed(root, &recognizer)?;
    let work = tempfile::tempdir_in("/tmp").map_err(|_| "native work directory unavailable")?;
    let image = work.path().join("synthetic.png");
    let output = work.path().join("detections.json");
    let dictionary = work.path().join("dictionary.txt");
    let font = fixture::font(Path::new("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"))?;
    fixture::page(&font, None)
        .save(&image)
        .map_err(|_| "native fixture unavailable")?;
    let recognizer_dir = root.join(&recognizer);
    let yaml = process::read_bounded(&recognizer_dir.join("inference.yml"), 4 * 1024 * 1024)?;
    let config: serde_yaml::Value =
        serde_yaml::from_slice(&yaml).map_err(|_| "recognizer config invalid")?;
    if config["Global"]["model_name"].as_str() != Some(recognizer.as_str()) {
        return Err("recognizer identity mismatch");
    }
    let chars = config["PostProcess"]["character_dict"]
        .as_sequence()
        .ok_or("recognizer dictionary unavailable")?;
    if chars.is_empty() || chars.len() > 65_536 {
        return Err("recognizer dictionary limit");
    }
    let mut dict = String::new();
    for item in chars {
        let value = item.as_str().ok_or("invalid dictionary entry")?;
        if value.is_empty() || value.contains(['\n', '\r', '\0']) || value.len() > 64 {
            return Err("invalid dictionary entry");
        }
        dict.push_str(value);
        dict.push('\n');
    }
    fs::write(&dictionary, &dict).map_err(|_| "native dictionary unavailable")?;
    let detector_dir = root.join(models::MODEL_NAMES[0]);
    let options = serde_json::json!({
        "text_detection_model_name": models::MODEL_NAMES[0],
        "text_recognition_model_name": recognizer,
        "text_det_unclip_ratio": 2.5, "use_doc_orientation_classify": false,
        "use_doc_unwarping": false, "use_textline_orientation": false,
        "device": "cpu", "enable_mkldnn": false, "cpu_threads": 2,
        "det_limit_side_len": 960, "det_limit_type": "max", "rec_batch_num": 1,
        "rec_img_h": 48, "rec_img_w": 320,
        "native_engine_sha256": format!("{:x}", Sha256::digest(process::read_bounded(Path::new(ENGINE), 100 * 1024 * 1024)?)),
        "dictionary_sha256": format!("{:x}", Sha256::digest(dict.as_bytes()))
    });
    let config_digest = format!(
        "{:x}",
        Sha256::digest(
            serde_json::to_vec(&serde_json::json!({
                "options": options, "paddleocr": VERSION, "runtime": RUNTIME
            }))
            .map_err(|_| "native config digest failed")?
        )
    );
    process::run(
        Path::new(ENGINE),
        [
            image.as_os_str(),
            detector_dir.as_os_str(),
            recognizer_dir.as_os_str(),
            dictionary.as_os_str(),
            output.as_os_str(),
        ],
        work.path(),
        &process::Budget {
            seconds: 150,
            cpu_seconds: 145,
            address_bytes: 8 * 1024 * 1024 * 1024,
            file_bytes: 8 * 1024 * 1024,
            stdout_bytes: CAP,
        },
    )?;
    let raster_digest = format!("{:x}", Sha256::digest(process::read_bounded(&image, CAP)?));
    let bytes = envelope(
        &process::read_bounded(&output, CAP)?,
        &recognizer,
        &model_digest,
        &config_digest,
        &raster_digest,
    )?;
    std::io::stdout()
        .lock()
        .write_all(&bytes)
        .map_err(|_| "native output unavailable")
}

fn main() {
    if let Err(error) = run() {
        eprintln!("finance-paddle-probe: {error}");
        std::process::exit(65);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn native_metadata_and_geometry_are_fail_closed() {
        let mut raw = serde_json::json!({"version": VERSION, "runtime": RUNTIME, "detections": [
            {"points": [[1, 1], [20, 1], [20, 10], [1, 10]], "text": "synthetic", "confidence_bps": 9900}
        ]});
        let convert = |value: &serde_json::Value| {
            envelope(
                &serde_json::to_vec(value).unwrap(),
                models::MODEL_NAMES[1],
                &"a".repeat(64),
                &"b".repeat(64),
                &"c".repeat(64),
            )
        };
        assert!(convert(&raw).is_ok());
        raw["runtime"] = serde_json::json!("other");
        assert!(convert(&raw).is_err());
        raw["runtime"] = serde_json::json!(RUNTIME);
        raw["detections"][0]["points"][0][0] = serde_json::json!(1801);
        assert!(convert(&raw).is_err());
        raw["detections"][0]["points"][0][0] = serde_json::json!(1);
        raw["detections"][0]["confidence_bps"] = serde_json::json!(10001);
        assert!(convert(&raw).is_err());
    }
}
