//! Synthetic OCR qualification CLI. Real inference/OS-isolated gates remain
//! mandatory; none of these commands turn candidate content into approval.
use finance_tools::ocr;
use std::{env, path::Path};

const FONT: &str = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf";

fn main() {
    if let Err(error) = run() {
        eprintln!("finance-ocr: {error}");
        std::process::exit(1);
    }
}

fn run() -> Result<(), &'static str> {
    let args: Vec<_> = env::args().skip(1).collect();
    match args
        .iter()
        .map(String::as_str)
        .collect::<Vec<_>>()
        .as_slice()
    {
        ["fixture", output] | ["fixture", output, "standard"] => {
            let font = ocr::fixture::font(Path::new(FONT))?;
            ocr::fixture::page(&font, None)
                .save(output)
                .map_err(|_| "fixture write failed")?;
        }
        ["fixture", output, "rows", amount] => {
            let amount = amount
                .parse::<u32>()
                .map_err(|_| "invalid synthetic amount")?;
            let font = ocr::fixture::font(Path::new(FONT))?;
            ocr::fixture::page(&font, Some(amount))
                .save(output)
                .map_err(|_| "fixture write failed")?;
        }
        ["render-self-test"] => ocr::render::self_test()?,
        ["quality-self-test"] => {
            ocr::fixture::quality_self_test(&ocr::fixture::font(Path::new(FONT))?)?
        }
        ["quality-self-test", font] => {
            ocr::fixture::quality_self_test(&ocr::fixture::font(Path::new(font))?)?
        }
        ["diagnose-image", source] => {
            let bytes = ocr::process::read_bounded(Path::new(source), ocr::render::MAX_BYTES)?;
            let raster = ocr::image::decode_gray8(&bytes)?;
            let result = ocr::quality::diagnose(&raster)?;
            println!(
                "{}",
                serde_json::json!({"contrast":result.contrast,"sharpness":result.sharpness,"ink_fraction":result.ink_fraction,"correction_degrees":result.correction_degrees,"reasons":result.reasons,"requires_review":result.requires_review})
            );
        }
        ["prepare-models", manifest, archives, destination] => ocr::models::provision(
            Path::new(manifest),
            Path::new(archives),
            Path::new(destination),
        )?,
        ["verify-models", root, recognizer] => println!(
            "{}",
            ocr::models::verify_installed(Path::new(root), recognizer)?
        ),
        ["capacity", binary] => {
            let font = ocr::fixture::font(Path::new(FONT))?;
            println!("{}", ocr::capacity::capacity(&font, Path::new(binary))?);
        }
        ["capacity-cargo-json", json] => {
            let binary = ocr::capacity::executable_from_cargo_json(Path::new(json))?;
            let font = ocr::fixture::font(Path::new(FONT))?;
            println!("{}", ocr::capacity::capacity(&font, &binary)?);
        }
        _ => {
            return Err(
                "usage: fixture OUTPUT [standard|rows AMOUNT] | render-self-test | quality-self-test [FONT] | diagnose-image INPUT | prepare-models MANIFEST ARCHIVES DEST | verify-models ROOT RECOGNIZER | capacity TEST_BINARY | capacity-cargo-json BUILD_JSON",
            );
        }
    }
    Ok(())
}
