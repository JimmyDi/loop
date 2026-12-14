use objc2_app_kit::{NSBitmapImageRep, NSColorSpace};
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VisualColor {
    rgb: [u8; 3],
    tolerance: u8,
    min_x: Option<f64>,
    max_x: Option<f64>,
    min_y: Option<f64>,
    max_y: Option<f64>,
}

pub fn inspect(
    image: &NSBitmapImageRep,
    original: &NSBitmapImageRep,
    color: VisualColor,
    point: Option<(f64, f64)>,
) -> Value {
    let width = image.pixelsWide();
    let height = image.pixelsHigh();
    let min_x = color.min_x.unwrap_or(0.0);
    let max_x = color.max_x.unwrap_or(1.0);
    let min_y = color.min_y.unwrap_or(0.0);
    let max_y = color.max_y.unwrap_or(1.0);
    let space = NSColorSpace::sRGBColorSpace();
    let matches = |x, y| {
        pixel(image, &space, x, y).is_some_and(|pixel| {
            pixel
                .into_iter()
                .zip(color.rgb)
                .all(|(actual, expected)| actual.abs_diff(expected) <= color.tolerance)
        })
    };
    if let Some((x, y)) = point {
        let valid = (min_x..max_x).contains(&x) && (min_y..max_y).contains(&y);
        let x = (x * width as f64) as isize;
        let y = (y * height as f64) as isize;
        let point_matches = valid && matches(x, y);
        let region = if point_matches {
            sample_region(original, &space, x, y)
        } else {
            None
        };
        return json!({"pointMatches": point_matches, "region": region});
    }
    let step = 4;
    let left = ((min_x * width as f64) as isize).max(0);
    let right = ((max_x * width as f64).ceil() as isize).min(width);
    let top = ((min_y * height as f64) as isize).max(step);
    let bottom = ((max_y * height as f64).ceil() as isize).min(height - step);
    let mut best = None;
    let mut best_span = step * 3;
    for y in (top..bottom).step_by(step as usize) {
        let mut start = left;
        for x in (left..right + step).step_by(step as usize) {
            if x < right && matches(x, y) && matches(x, y - step) && matches(x, y + step) {
                continue;
            }
            let span = x - start;
            if span > best_span {
                let center = start + (span / (2 * step)) * step;
                best_span = span;
                best = Some((
                    center,
                    y,
                    json!({
                        "x": (center as f64 + 0.5) / width as f64,
                        "y": (y as f64 + 0.5) / height as f64,
                    }),
                ));
            }
            start = x + step;
        }
    }
    match best {
        Some((x, y, point)) => json!({
            "colorPoint": point,
            "region": sample_region(original, &space, x, y),
        }),
        None => json!({"colorPoint": null}),
    }
}

fn pixel(image: &NSBitmapImageRep, space: &NSColorSpace, x: isize, y: isize) -> Option<[u8; 3]> {
    let color = image.colorAtX_y(x, y)?.colorUsingColorSpace(space)?;
    Some(
        [
            color.redComponent(),
            color.greenComponent(),
            color.blueComponent(),
        ]
        .map(|channel| (channel * 255.0).round() as u8),
    )
}

fn sample_region(
    image: &NSBitmapImageRep,
    space: &NSColorSpace,
    x: isize,
    y: isize,
) -> Option<Value> {
    let width = image.pixelsWide();
    let height = image.pixelsHigh();
    let mut samples = Vec::new();
    // Use pre-JPEG pixels so changes elsewhere cannot affect encoding of the target region.
    for row in ((y - 24).max(0)..=(y + 24).min(height - 1)).step_by(2) {
        for col in ((x - 48).max(0)..=(x + 48).min(width - 1)).step_by(2) {
            samples.extend(pixel(image, space, col, row)?);
        }
    }
    Some(json!([width, height, samples]))
}

#[cfg(test)]
mod tests {
    use super::*;
    use objc2_foundation::NSData;

    #[test]
    fn finds_visible_button_color_and_rejects_background_from_the_same_capture() {
        // A top-down 24-bit bitmap with a red region at the right of a pale viewport.
        let width = 160_i32;
        let height = 120_i32;
        let mut bmp = vec![0_u8; 54 + (width * height * 3) as usize];
        bmp[..2].copy_from_slice(b"BM");
        let size = bmp.len() as u32;
        bmp[2..6].copy_from_slice(&size.to_le_bytes());
        bmp[10] = 54;
        bmp[14] = 40;
        bmp[18..22].copy_from_slice(&width.to_le_bytes());
        bmp[22..26].copy_from_slice(&(-height).to_le_bytes());
        bmp[26] = 1;
        bmp[28] = 24;
        for (index, pixel) in bmp[54..].chunks_exact_mut(3).enumerate() {
            let x = index as i32 % width;
            let y = index as i32 / width;
            let color = if (70..120).contains(&x) && (104..117).contains(&y) {
                [77, 30, 255]
            } else {
                [248, 248, 248]
            };
            pixel.copy_from_slice(&color);
        }
        let image = NSBitmapImageRep::imageRepWithData(&NSData::with_bytes(&bmp)).unwrap();
        let color = || VisualColor {
            rgb: [255, 30, 77],
            tolerance: 45,
            min_x: None,
            max_x: None,
            min_y: Some(0.85),
            max_y: None,
        };
        let found = inspect(&image, &image, color(), None);
        let x = found["colorPoint"]["x"].as_f64().unwrap();
        let y = found["colorPoint"]["y"].as_f64().unwrap();
        assert!((0.43..0.75).contains(&x) && (0.86..0.98).contains(&y));
        let checked = inspect(&image, &image, color(), Some((x, y)));
        assert_eq!(checked["pointMatches"], true);
        assert!(found["region"].is_array());
        assert_eq!(found["region"], checked["region"]);
        assert_eq!(
            inspect(&image, &image, color(), Some((0.14, y)))["pointMatches"],
            false
        );
    }
}
