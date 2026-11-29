//! Bounded, deterministic grayscale diagnostics. All results require review.
//! These synthetic heuristics are not a calibrated financial acceptance policy.
use image::GrayImage;

pub const MAX_SIDE: u32 = 2400;
pub const MAX_PIXELS: u64 = MAX_SIDE as u64 * MAX_SIDE as u64;
pub const MAX_ANGLE: f64 = 10.0;
pub const MIN_DESKEW: f64 = 0.75;

#[derive(Debug, PartialEq)]
pub struct Diagnostics {
    pub contrast: f64,
    pub sharpness: f64,
    pub ink_fraction: f64,
    pub correction_degrees: Option<f64>,
    pub reasons: Vec<&'static str>,
    pub requires_review: bool,
}

pub struct Corrected {
    pub raster: GrayImage,
    pub source_to_output: [[f64; 3]; 2],
    pub output_to_source: [[f64; 3]; 2],
    pub correction_degrees: f64,
}

pub fn validate(raster: &GrayImage) -> Result<(), &'static str> {
    let (width, height) = raster.dimensions();
    if !(32..=MAX_SIDE).contains(&width)
        || !(32..=MAX_SIDE).contains(&height)
        || u64::from(width) * u64::from(height) > MAX_PIXELS
    {
        return Err("raster bounds");
    }
    Ok(())
}

fn histogram(raster: &GrayImage) -> [u64; 256] {
    let mut bins = [0; 256];
    for &pixel in raster.as_raw() {
        bins[usize::from(pixel)] += 1;
    }
    bins
}

fn otsu(bins: &[u64; 256], size: u64) -> u8 {
    let total: f64 = bins
        .iter()
        .enumerate()
        .map(|(i, &n)| i as f64 * n as f64)
        .sum();
    let mut below_count = 0;
    let mut below_sum = 0.0;
    let mut best_variance = 0.0;
    let mut threshold = 0;
    for (i, &n) in bins.iter().enumerate() {
        below_count += n;
        below_sum += i as f64 * n as f64;
        let above_count = size - below_count;
        if below_count == 0 || above_count == 0 {
            continue;
        }
        let delta = below_sum / below_count as f64 - (total - below_sum) / above_count as f64;
        let variance = below_count as f64 * above_count as f64 * delta * delta;
        if variance > best_variance {
            best_variance = variance;
            threshold = i as u8;
        }
    }
    threshold
}

fn percentile(bins: &[u64; 256], size: usize, percentile: f64) -> f64 {
    let offset = (size - 1) as f64 * percentile;
    let low = offset.floor() as u64;
    let high = offset.ceil() as u64;
    let at = |index: u64| {
        let mut count = 0;
        for (value, &n) in bins.iter().enumerate() {
            count += n;
            if count > index {
                return value as f64;
            }
        }
        255.0
    };
    at(low) * (1.0 - offset.fract()) + at(high) * offset.fract()
}

fn reflected(index: i32, len: u32) -> u32 {
    if index < 0 {
        (-index) as u32
    } else if index >= len as i32 {
        (2 * len as i32 - index - 2) as u32
    } else {
        index as u32
    }
}

fn laplacian_variance(raster: &GrayImage) -> f64 {
    let mut sum = 0.0;
    let mut squares = 0.0;
    let (width, height) = raster.dimensions();
    for y in 0..height {
        for x in 0..width {
            let at = |dx, dy| {
                f64::from(
                    raster.get_pixel(
                        reflected(x as i32 + dx, width),
                        reflected(y as i32 + dy, height),
                    )[0],
                )
            };
            let value = at(-1, 0) + at(1, 0) + at(0, -1) + at(0, 1) - 4.0 * at(0, 0);
            sum += value;
            squares += value * value;
        }
    }
    let size = f64::from(width) * f64::from(height);
    (squares / size - (sum / size).powi(2)).max(0.0)
}

/// Area-weighted shrinking preserves thin text strokes in the projection search.
fn reduce_area(ink: &GrayImage) -> GrayImage {
    let (width, height) = ink.dimensions();
    let scale = (900.0 / f64::from(width.max(height))).min(1.0);
    let w = (f64::from(width) * scale).round() as u32;
    let h = (f64::from(height) * scale).round() as u32;
    if (w, h) == (width, height) {
        return ink.clone();
    }
    let sx = f64::from(width) / f64::from(w);
    let sy = f64::from(height) / f64::from(h);
    GrayImage::from_fn(w, h, |x, y| {
        let (x0, y0) = (f64::from(x) * sx, f64::from(y) * sy);
        let (x1, y1) = (f64::from(x + 1) * sx, f64::from(y + 1) * sy);
        let mut sum = 0.0;
        for iy in (y0.floor() as u32)..(y1.ceil() as u32).min(height) {
            let wy = (y1.min(f64::from(iy + 1)) - y0.max(f64::from(iy))).max(0.0);
            for ix in (x0.floor() as u32)..(x1.ceil() as u32).min(width) {
                let wx = (x1.min(f64::from(ix + 1)) - x0.max(f64::from(ix))).max(0.0);
                sum += f64::from(ink.get_pixel(ix, iy)[0]) * wx * wy;
            }
        }
        image::Luma([(sum / (sx * sy)).round().clamp(0.0, 255.0) as u8])
    })
}

pub fn rotation(width: u32, height: u32, degrees: f64) -> [[f64; 3]; 2] {
    let (sin, cos) = degrees.to_radians().sin_cos();
    let cx = f64::from(width - 1) / 2.0;
    let cy = f64::from(height - 1) / 2.0;
    [
        [cos, sin, (1.0 - cos) * cx - sin * cy],
        [-sin, cos, sin * cx + (1.0 - cos) * cy],
    ]
}

pub fn map(matrix: [[f64; 3]; 2], point: [f64; 2]) -> [f64; 2] {
    [
        matrix[0][0] * point[0] + matrix[0][1] * point[1] + matrix[0][2],
        matrix[1][0] * point[0] + matrix[1][1] * point[1] + matrix[1][2],
    ]
}

fn inverse(matrix: [[f64; 3]; 2]) -> [[f64; 3]; 2] {
    let [[a, b, c], [d, e, f]] = matrix;
    let det = a * e - b * d;
    [
        [e / det, -b / det, (b * f - e * c) / det],
        [-d / det, a / det, (d * c - a * f) / det],
    ]
}

fn sample(raster: &GrayImage, x: i32, y: i32, border: u8) -> f64 {
    if x < 0 || y < 0 || x >= raster.width() as i32 || y >= raster.height() as i32 {
        f64::from(border)
    } else {
        f64::from(raster.get_pixel(x as u32, y as u32)[0])
    }
}

pub fn warp(
    raster: &GrayImage,
    matrix: [[f64; 3]; 2],
    width: u32,
    height: u32,
    border: u8,
    linear: bool,
) -> GrayImage {
    let transform = inverse(matrix);
    GrayImage::from_fn(width, height, |x, y| {
        let [sx, sy] = map(transform, [f64::from(x), f64::from(y)]);
        let value = if linear {
            let (ix, iy) = (sx.floor() as i32, sy.floor() as i32);
            let (fx, fy) = (sx.fract().rem_euclid(1.0), sy.fract().rem_euclid(1.0));
            sample(raster, ix, iy, border) * (1.0 - fx) * (1.0 - fy)
                + sample(raster, ix + 1, iy, border) * fx * (1.0 - fy)
                + sample(raster, ix, iy + 1, border) * (1.0 - fx) * fy
                + sample(raster, ix + 1, iy + 1, border) * fx * fy
        } else {
            sample(raster, sx.round() as i32, sy.round() as i32, border)
        };
        image::Luma([value.round().clamp(0.0, 255.0) as u8])
    })
}

fn correction(ink: &GrayImage) -> Option<f64> {
    let reduced = reduce_area(ink);
    let (w, h) = reduced.dimensions();
    let mut scores = Vec::with_capacity(41);
    for tick in -20..=20 {
        let angle = f64::from(tick) / 2.0;
        let raster = warp(&reduced, rotation(w, h, angle), w, h, 0, false);
        let mut rows = vec![0.0; h as usize];
        for (row, bytes) in raster.as_raw().chunks_exact(w as usize).enumerate() {
            rows[row] = bytes.iter().map(|&p| f64::from(p)).sum();
        }
        let total: f64 = rows.iter().sum();
        let score = if total > 0.0 {
            rows.iter().map(|&p| p * p).sum::<f64>() / (total * total)
        } else {
            0.0
        };
        scores.push((score, angle));
    }
    let &(peak, angle) = scores.iter().reduce(|best, candidate| {
        if candidate.0 > best.0 || (candidate.0 == best.0 && candidate.1.abs() < best.1.abs()) {
            candidate
        } else {
            best
        }
    })?;
    if peak <= 0.0 || angle.abs() >= MAX_ANGLE {
        None
    } else if peak < scores[20].0 * 1.02 || angle.abs() < MIN_DESKEW {
        Some(0.0)
    } else {
        Some(angle)
    }
}

pub fn diagnose(raster: &GrayImage) -> Result<Diagnostics, &'static str> {
    validate(raster)?;
    let bins = histogram(raster);
    let size = raster.as_raw().len();
    let threshold = otsu(&bins, size as u64);
    let ink = GrayImage::from_fn(raster.width(), raster.height(), |x, y| {
        image::Luma([if raster.get_pixel(x, y)[0] <= threshold {
            255
        } else {
            0
        }])
    });
    let ink_fraction = ink.as_raw().iter().filter(|&&p| p != 0).count() as f64 / size as f64;
    let contrast = percentile(&bins, size, 0.99) - percentile(&bins, size, 0.01);
    let sharpness = laplacian_variance(raster);
    let mut reasons = vec![];
    if !(0.002..=0.45).contains(&ink_fraction) {
        reasons.push("INSUFFICIENT_OR_EXCESS_INK");
    }
    if contrast < 45.0 {
        reasons.push("LOW_CONTRAST");
    }
    if sharpness < 35.0 {
        reasons.push("LOW_SHARPNESS");
    }
    let mut correction_degrees = None;
    if reasons.is_empty() {
        correction_degrees = correction(&ink);
        match correction_degrees {
            None => reasons.push("SKEW_UNCERTAIN"),
            Some(angle) if angle.abs() >= MIN_DESKEW => reasons.push("DESKEW_CANDIDATE"),
            _ => (),
        }
    }
    Ok(Diagnostics {
        contrast,
        sharpness,
        ink_fraction,
        correction_degrees,
        reasons,
        requires_review: true,
    })
}

pub fn correct(raster: &GrayImage, correction_degrees: f64) -> Result<Corrected, &'static str> {
    validate(raster)?;
    if !correction_degrees.is_finite() {
        return Err("invalid angle");
    }
    if correction_degrees.abs() >= MAX_ANGLE {
        return Err("angle out of bounds");
    }
    let (w, h) = raster.dimensions();
    let mut matrix = rotation(w, h, correction_degrees);
    let corners = [
        [0.0, 0.0],
        [f64::from(w - 1), 0.0],
        [0.0, f64::from(h - 1)],
        [f64::from(w - 1), f64::from(h - 1)],
    ];
    let mapped: Vec<_> = corners.iter().map(|&point| map(matrix, point)).collect();
    let low_x = mapped
        .iter()
        .map(|p| p[0])
        .fold(f64::INFINITY, f64::min)
        .floor();
    let low_y = mapped
        .iter()
        .map(|p| p[1])
        .fold(f64::INFINITY, f64::min)
        .floor();
    let high_x = mapped
        .iter()
        .map(|p| p[0])
        .fold(f64::NEG_INFINITY, f64::max)
        .ceil();
    let high_y = mapped
        .iter()
        .map(|p| p[1])
        .fold(f64::NEG_INFINITY, f64::max)
        .ceil();
    let width = (high_x - low_x + 1.0) as u32;
    let height = (high_y - low_y + 1.0) as u32;
    if width.max(height) > MAX_SIDE || u64::from(width) * u64::from(height) > MAX_PIXELS {
        return Err("expanded raster bounds");
    }
    matrix[0][2] -= low_x;
    matrix[1][2] -= low_y;
    Ok(Corrected {
        raster: warp(raster, matrix, width, height, 255, true),
        source_to_output: matrix,
        output_to_source: inverse(matrix),
        correction_degrees,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> GrayImage {
        GrayImage::from_fn(1200, 800, |x, y| {
            image::Luma([
                if (120..650).contains(&x)
                    && (120..650).contains(&y)
                    && (y - 120) % 75 < 20
                    && x % 21 < 16
                {
                    0
                } else {
                    255
                },
            ])
        })
    }
    #[test]
    fn blank_low_contrast_and_review() {
        let blank = diagnose(&GrayImage::from_pixel(100, 100, image::Luma([255]))).unwrap();
        assert!(blank.reasons.contains(&"INSUFFICIENT_OR_EXCESS_INK"));
        assert_eq!(blank.correction_degrees, None);
        let source = fixture();
        let low = GrayImage::from_fn(1200, 800, |x, y| {
            image::Luma([190 + (f64::from(source.get_pixel(x, y)[0]) * 20.0 / 255.0) as u8])
        });
        let result = diagnose(&low).unwrap();
        assert!(result.reasons.contains(&"LOW_CONTRAST"));
        assert!(result.requires_review);
    }
    #[test]
    fn sharp_and_blurred_candidates() {
        let source = fixture();
        let sharp = diagnose(&source).unwrap();
        let blurred = diagnose(&image::imageops::blur(&source, 7.0)).unwrap();
        assert!(sharp.sharpness > blurred.sharpness);
        assert!(blurred.reasons.contains(&"LOW_SHARPNESS"));
        assert!(sharp.requires_review && blurred.requires_review);
    }
    #[test]
    fn skew_and_inverse_preserve_source_pixel_centers() {
        let source = fixture();
        let (w, h) = source.dimensions();
        let rotated = warp(&source, rotation(w, h, 5.0), w, h, 255, true);
        let result = diagnose(&rotated).unwrap();
        let angle = result.correction_degrees.unwrap();
        assert!((angle + 5.0).abs() <= 1.0, "angle={angle}");
        assert!(result.reasons.contains(&"DESKEW_CANDIDATE"));
        let corrected = correct(&rotated, angle).unwrap();
        assert!(corrected.raster.as_raw().len() > rotated.as_raw().len());
        for point in [
            [0.0, 0.0],
            [f64::from(w - 1), f64::from(h - 1)],
            [f64::from(w) / 2.0, f64::from(h) / 2.0],
        ] {
            let mapped = map(corrected.source_to_output, point);
            let recovered = map(corrected.output_to_source, mapped);
            for i in 0..2 {
                assert!((recovered[i] - point[i]).abs() <= 1e-6);
                assert!(mapped[i] >= -1e-6);
            }
            assert!(mapped[0] <= f64::from(corrected.raster.width() - 1) + 1e-6);
            assert!(mapped[1] <= f64::from(corrected.raster.height() - 1) + 1e-6);
        }
        assert!(
            diagnose(&corrected.raster)
                .unwrap()
                .correction_degrees
                .unwrap()
                .abs()
                <= 1.0
        );
    }
    #[test]
    fn reject_bounds_nonfinite_and_large_angles() {
        assert!(validate(&GrayImage::new(10, 10)).is_err());
        assert!(validate(&GrayImage::new(2401, 32)).is_err());
        for angle in [f64::NAN, f64::INFINITY, 10.0, -10.0] {
            assert!(correct(&fixture(), angle).is_err());
        }
        assert!(correct(&GrayImage::new(MAX_SIDE, MAX_SIDE), 5.0).is_err());
        // RGB, float and boolean angles have no implicit conversion into this typed API.
    }
}
