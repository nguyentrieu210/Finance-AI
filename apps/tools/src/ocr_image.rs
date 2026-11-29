//! Bounded PNG/JPEG grayscale admission for native quality diagnostics.
//! Decode bounds precede pixel allocation; no color or depth conversion silently
//! changes the quality function's uint8 grayscale contract.
use super::{quality, render::MAX_BYTES};
use image::{DynamicImage, GrayImage, ImageFormat, ImageReader, Limits};
use std::io::Cursor;

pub fn decode_gray8(bytes: &[u8]) -> Result<GrayImage, &'static str> {
    if bytes.is_empty() || bytes.len() > MAX_BYTES {
        return Err("invalid image source size");
    }
    let format = image::guess_format(bytes).map_err(|_| "unsupported image format")?;
    if ![ImageFormat::Png, ImageFormat::Jpeg].contains(&format) {
        return Err("unsupported image format");
    }
    let mut reader = ImageReader::with_format(Cursor::new(bytes), format);
    let mut limits = Limits::default();
    limits.max_image_width = Some(quality::MAX_SIDE);
    limits.max_image_height = Some(quality::MAX_SIDE);
    limits.max_alloc = Some(24 * 1024 * 1024);
    reader.limits(limits);
    let image = reader
        .decode()
        .map_err(|_| "image decode rejected input or exceeded bounds")?;
    let DynamicImage::ImageLuma8(gray) = image else {
        return Err("expected grayscale uint8 raster");
    };
    quality::validate(&gray)?;
    Ok(gray)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn png(image: DynamicImage) -> Vec<u8> {
        let mut output = Cursor::new(Vec::new());
        image.write_to(&mut output, ImageFormat::Png).unwrap();
        output.into_inner()
    }
    #[test]
    fn grayscale_roundtrip_and_malformed_color_depth_bounds() {
        let source = GrayImage::from_pixel(32, 64, image::Luma([123]));
        assert_eq!(
            decode_gray8(&png(DynamicImage::ImageLuma8(source.clone()))).unwrap(),
            source
        );
        assert!(decode_gray8(b"not image").is_err());
        assert!(decode_gray8(&png(DynamicImage::ImageRgb8(image::RgbImage::new(32, 32)))).is_err());
        assert!(
            decode_gray8(&png(DynamicImage::ImageLuma16(image::ImageBuffer::new(
                32, 32
            ))))
            .is_err()
        );
        assert!(decode_gray8(&png(DynamicImage::ImageLuma8(GrayImage::new(2401, 32)))).is_err());
        assert!(decode_gray8(&png(DynamicImage::ImageLuma8(GrayImage::new(31, 32)))).is_err());
    }
}
