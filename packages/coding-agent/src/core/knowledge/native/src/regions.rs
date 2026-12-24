use serde::Serialize;

#[derive(Clone, Copy, Debug, Serialize, PartialEq)]
pub struct Rect {
    pub x: usize,
    pub y: usize,
    pub width: usize,
    pub height: usize,
}

// DB predicts a shrunk probability map. Recover horizontal text regions, then
// expand in map coordinates before projecting back to the input page.
pub fn detect(map: &[f32], w: usize, h: usize, width: usize, height: usize) -> Vec<Rect> {
    let mut mask: Vec<bool> = map.iter().map(|&p| p >= 0.3).collect();
    let mut result = Vec::new();
    let mut queue = Vec::new();
    for i in 0..mask.len() {
        if !mask[i] {
            continue;
        }
        mask[i] = false;
        queue.push(i);
        let (mut left, mut top, mut right, mut bottom) = (w, h, 0, 0);
        let mut area = 0;
        let mut sum = 0.;
        while let Some(k) = queue.pop() {
            let (x, y) = (k % w, k / w);
            left = left.min(x);
            top = top.min(y);
            right = right.max(x + 1);
            bottom = bottom.max(y + 1);
            sum += map[k];
            area += 1;
            for row in y.saturating_sub(1)..=(y + 1).min(h - 1) {
                for col in x.saturating_sub(1)..=(x + 1).min(w - 1) {
                    let n = row * w + col;
                    if mask[n] {
                        mask[n] = false;
                        queue.push(n);
                    }
                }
            }
        }
        let (a, b) = (right - left, bottom - top);
        if a.min(b) < 3 || sum / (area as f32) < 0.6 {
            continue;
        }
        let pad = (1.5 * area as f32 / (2 * (a + b)) as f32).round() as usize;
        let x = left.saturating_sub(pad) * width / w;
        let y = top.saturating_sub(pad) * height / h;
        result.push(Rect {
            x,
            y,
            width: ((right + pad).min(w) * width).div_ceil(w) - x,
            height: ((bottom + pad).min(h) * height).div_ceil(h) - y,
        });
    }
    result.sort_by_key(|r| (r.y, r.x));
    let mut rest = result.as_mut_slice();
    while let Some(first) = rest.first() {
        let end = first.y + first.height / 2;
        let count = rest.partition_point(|r| r.y <= end);
        rest[..count].sort_by_key(|r| r.x);
        rest = &mut rest[count..];
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn projects_clips_orders_and_filters_regions() {
        let mut map = vec![0.; 32 * 16];
        for row in 0..4 {
            for x in 0..6 {
                map[(row + 1) * 32 + x] = 1.;
                map[row * 32 + x + 26] = 1.;
                map[(row + 10) * 32 + x] = 0.4;
            }
        }
        let boxes = detect(&map, 32, 16, 64, 32);
        assert_eq!(boxes.len(), 2);
        assert_eq!(boxes[0].x, 0);
        assert_eq!(boxes[1].x + boxes[1].width, 64);
        assert_eq!(boxes[1].y, 0);
    }
}
