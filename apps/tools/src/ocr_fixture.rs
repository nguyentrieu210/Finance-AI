//! Synthetic Vietnamese fixtures rendered natively with a bounded TrueType font.
use super::{process::read_bounded, quality};
use ab_glyph::{Font, FontArc, PxScale, ScaleFont, point};
use image::{GrayImage, Luma, Rgb, RgbImage};
use std::path::Path;

pub fn font(path: &Path) -> Result<FontArc, &'static str> {
    FontArc::try_from_vec(read_bounded(path, 4 * 1024 * 1024)?)
        .map_err(|_| "invalid synthetic font")
}

fn draw(image: &mut GrayImage, font: &FontArc, text: &str, x: f32, y: f32, pixels: f32) {
    let scaled = font.as_scaled(PxScale::from(pixels));
    let mut cursor = x;
    let baseline = y + scaled.ascent();
    let mut previous = None;
    for character in text.chars() {
        let id = scaled.glyph_id(character);
        if let Some(previous) = previous {
            cursor += scaled.kern(previous, id);
        }
        let glyph = id.with_scale_and_position(pixels, point(cursor, baseline));
        if let Some(outline) = font.outline_glyph(glyph) {
            let bounds = outline.px_bounds();
            outline.draw(|gx, gy, coverage| {
                let dx = gx as i64 + bounds.min.x as i64;
                let dy = gy as i64 + bounds.min.y as i64;
                if dx >= 0
                    && dy >= 0
                    && dx < i64::from(image.width())
                    && dy < i64::from(image.height())
                {
                    let old = image.get_pixel(dx as u32, dy as u32)[0];
                    image.put_pixel(
                        dx as u32,
                        dy as u32,
                        Luma([(f32::from(old) * (1.0 - coverage)).round() as u8]),
                    );
                }
            });
        }
        cursor += scaled.h_advance(id);
        previous = Some(id);
    }
}

pub fn page(font: &FontArc, amount: Option<u32>) -> RgbImage {
    let mut image = GrayImage::from_pixel(1800, 480, Luma([255]));
    if let Some(amount) = amount {
        draw(
            &mut image,
            font,
            &format!("Tổng thanh toán: {amount}"),
            90.0,
            90.0,
            68.0,
        );
    } else {
        draw(&mut image, font, "Tổng thanh toán", 90.0, 90.0, 68.0);
        draw(&mut image, font, "125000 đồng", 90.0, 240.0, 68.0);
    }
    RgbImage::from_fn(image.width(), image.height(), |x, y| {
        Rgb([image.get_pixel(x, y)[0]; 3])
    })
}

pub fn quality_page(font: &FontArc) -> GrayImage {
    let mut image = GrayImage::from_pixel(1200, 800, Luma([255]));
    for index in 0..7 {
        draw(
            &mut image,
            font,
            &format!("Tổng thanh toán {}", 125000 + index * 1000),
            120.0,
            120.0 + index as f32 * 75.0,
            38.0,
        );
    }
    image
}

/// Original quality regressions, using actual accented Vietnamese font strokes.
pub fn quality_self_test(font: &FontArc) -> Result<(), &'static str> {
    let source = quality_page(font);
    let sharp = quality::diagnose(&source)?;
    let blurred = quality::diagnose(&image::imageops::blur(&source, 7.0))?;
    if sharp.sharpness <= blurred.sharpness
        || !blurred.reasons.contains(&"LOW_SHARPNESS")
        || !sharp.requires_review
        || !blurred.requires_review
    {
        return Err("quality blur regression failed");
    }
    let blank = quality::diagnose(&GrayImage::from_pixel(100, 100, Luma([255])))?;
    if !blank.reasons.contains(&"INSUFFICIENT_OR_EXCESS_INK") || blank.correction_degrees.is_some()
    {
        return Err("quality blank regression failed");
    }
    let low = GrayImage::from_fn(source.width(), source.height(), |x, y| {
        Luma([(f64::from(source.get_pixel(x, y)[0]) * 20.0 / 255.0 + 190.0) as u8])
    });
    let low = quality::diagnose(&low)?;
    if !low.reasons.contains(&"LOW_CONTRAST") || !low.requires_review {
        return Err("quality contrast regression failed");
    }
    let (w, h) = source.dimensions();
    let rotated = quality::warp(&source, quality::rotation(w, h, 5.0), w, h, 255, true);
    let result = quality::diagnose(&rotated)?;
    let angle = result
        .correction_degrees
        .ok_or("quality skew regression failed")?;
    if (angle + 5.0).abs() > 1.0 || !result.reasons.contains(&"DESKEW_CANDIDATE") {
        return Err("quality skew regression failed");
    }
    let corrected = quality::correct(&rotated, angle)?;
    if corrected.raster.as_raw().len() <= rotated.as_raw().len() {
        return Err("quality expanded canvas regression failed");
    }
    for point in [
        [0.0, 0.0],
        [f64::from(w - 1), f64::from(h - 1)],
        [f64::from(w) / 2.0, f64::from(h) / 2.0],
    ] {
        let mapped = quality::map(corrected.source_to_output, point);
        let recovered = quality::map(corrected.output_to_source, mapped);
        if recovered
            .iter()
            .zip(point)
            .any(|(&actual, expected)| (actual - expected).abs() > 1e-6)
            || mapped.iter().any(|&v| v < -1e-6)
            || mapped[0] > f64::from(corrected.raster.width() - 1) + 1e-6
            || mapped[1] > f64::from(corrected.raster.height() - 1) + 1e-6
        {
            return Err("quality inverse mapping regression failed");
        }
    }
    if quality::diagnose(&corrected.raster)?
        .correction_degrees
        .ok_or("quality corrected skew regression failed")?
        .abs()
        > 1.0
    {
        return Err("quality corrected skew regression failed");
    }
    for (w, h) in [(10, 10), (2401, 32)] {
        if quality::validate(&GrayImage::new(w, h)).is_ok() {
            return Err("quality bounds regression failed");
        }
    }
    for angle in [f64::NAN, 10.0, -10.0] {
        if quality::correct(&source, angle).is_ok() {
            return Err("quality angle regression failed");
        }
    }
    Ok(())
}
