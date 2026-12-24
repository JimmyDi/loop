use crate::{
    regions::{detect, Rect},
    Result,
};
use ort::{session::Session, value::Tensor};
use serde::{Deserialize, Serialize};
use std::{
    io::{self, BufRead, Read, Write},
    path::Path,
};

#[derive(Deserialize)]
struct Page {
    width: usize,
    height: usize,
}
#[derive(Serialize)]
struct Line {
    text: String,
    confidence: f32,
    bounds: Rect,
}

impl Page {
    fn bytes(&self) -> Result<usize> {
        let pixels = self
            .width
            .checked_mul(self.height)
            .ok_or("Invalid dimensions")?;
        if !(1..=16_777_216).contains(&pixels) || self.width.max(self.height) > 16384 {
            return Err("Invalid page size".into());
        }
        Ok(pixels * 4)
    }
    // PDF raster input is opaque RGBA. Paddle models consume BGR in NCHW order.
    fn tensor(
        &self,
        rgba: &[u8],
        rect: Rect,
        w: usize,
        h: usize,
        det: bool,
    ) -> Result<Tensor<f32>> {
        let mut values = vec![0.; w * h * 3];
        for y in 0..h {
            let row = (rect.y + (2 * y + 1) * rect.height / (2 * h)) * self.width;
            for x in 0..w {
                let pos = (row + rect.x + (2 * x + 1) * rect.width / (2 * w)) * 4;
                for c in 0..3 {
                    let p = rgba[pos + 2 - c] as f32 / 255.;
                    values[(c * h + y) * w + x] = if det {
                        (p - [0.485, 0.456, 0.406][c]) / [0.229, 0.224, 0.225][c]
                    } else {
                        2. * p - 1.
                    };
                }
            }
        }
        Ok(Tensor::from_array(([1, 3, h, w], values))?)
    }
}

fn decode(scores: &[f32], alphabet: &[&str]) -> (String, f32) {
    let mut previous = 0;
    let mut text = String::new();
    let mut sum = 0.;
    let mut count = 0;
    for row in scores.chunks_exact(alphabet.len()) {
        let (id, &score) = row
            .iter()
            .enumerate()
            .max_by(|a, b| a.1.total_cmp(b.1))
            .unwrap();
        if id != 0 && id != previous {
            text.push_str(alphabet[id]);
            sum += score;
            count += 1;
        }
        previous = id;
    }
    (text, sum / count.max(1) as f32)
}

pub fn serve(directory: &Path) -> Result<()> {
    let open = |name: &str| {
        Session::builder()?
            .with_intra_threads(4)?
            .commit_from_file(directory.join(name))
    };
    let mut det = open("ocr-det.onnx")?;
    let mut rec = open("ocr-rec.onnx")?;
    let dictionary = rec
        .metadata()?
        .custom("character")?
        .ok_or("Missing OCR dictionary")?;
    let alphabet: Vec<_> = std::iter::once("")
        .chain(dictionary.lines())
        .chain(std::iter::once(" "))
        .collect();
    // Run recognition even if the installation probe is a completely blank page.
    let probe = Tensor::from_array(([1, 3, 48, 64], vec![0f32; 3 * 48 * 64]))?;
    let sample = rec.run(ort::inputs![probe])?;
    let (shape, _) = sample[0].try_extract_tensor::<f32>()?;
    if shape.len() != 3 || shape[2] != alphabet.len() as i64 {
        return Err("Incompatible OCR dictionary".into());
    }
    drop(sample);
    let mut input = io::stdin().lock();
    let mut output = io::stdout().lock();
    loop {
        let mut header = String::new();
        if input.read_line(&mut header)? == 0 {
            return Ok(());
        }
        let page: Page = serde_json::from_str(&header)?;
        let mut rgba = vec![0; page.bytes()?];
        input.read_exact(&mut rgba)?;
        let Page { width, height } = page;
        let scale = (1280. / width.max(height) as f32).min(1.);
        let resize = |n: usize| ((n as f32 * scale / 32.).round() as usize).max(1) * 32;
        let (w, h) = (resize(width), resize(height));
        let image = page.tensor(
            &rgba,
            Rect {
                x: 0,
                y: 0,
                width,
                height,
            },
            w,
            h,
            true,
        )?;
        let result = det.run(ort::inputs![image])?;
        let (shape, map) = result[0].try_extract_tensor::<f32>()?;
        if **shape != [1, 1, h as i64, w as i64] {
            return Err("Invalid detection map".into());
        }
        let mut lines = Vec::new();
        let boxes = detect(map, w, h, width, height);
        if boxes.len() > 1024 {
            return Err("Too many OCR regions".into());
        }
        for bounds in boxes {
            let columns = (48 * bounds.width).div_ceil(bounds.height).clamp(32, 2048);
            let crop = page.tensor(&rgba, bounds, columns, 48, false)?;
            let predictions = rec.run(ort::inputs![crop])?;
            let (dims, scores) = predictions[0].try_extract_tensor::<f32>()?;
            if dims.len() != 3 || dims[0] != 1 || dims[2] != alphabet.len() as i64 {
                return Err(
                    format!("Invalid OCR shape {dims:?} for {} symbols", alphabet.len()).into(),
                );
            }
            let (text, confidence) = decode(scores, &alphabet);
            if confidence >= 0.5 && !text.trim().is_empty() {
                lines.push(Line {
                    text,
                    confidence,
                    bounds,
                });
            }
        }
        serde_json::to_writer(&mut output, &lines)?;
        output.write_all(b"\n")?;
        output.flush()?;
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ctc_collapses_only_adjacent_repeats() {
        let scores = [0., 1., 0., 0., 1., 0., 1., 0., 0., 0., 1., 0., 0., 0., 1.];
        assert_eq!(decode(&scores, &["", "中", "A"]), ("中中A".into(), 1.));
    }
    #[test]
    fn rejects_oversized_frames_before_allocating() {
        assert!(Page {
            width: usize::MAX,
            height: 2
        }
        .bytes()
        .is_err());
        assert!(Page {
            width: 0,
            height: 1
        }
        .bytes()
        .is_err());
    }
}
