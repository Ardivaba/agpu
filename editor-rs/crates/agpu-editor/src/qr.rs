//! A small QR code encoder (byte mode, error correction level M, versions 1 to 10: up to 213 bytes), for the
//! multiplayer panel's "join from a phone" code. Follows ISO/IEC 18004 the way Project Nayuki's reference encoder does:
//! function patterns, Reed-Solomon over GF(256) (0x11D), interleaved blocks, the eight masks scored by the standard
//! penalty rules, BCH-coded format and version information.

/// (total codewords, EC codewords per block, blocks in group 1, data codewords per group-1 block, blocks in group 2)
/// for level M; group-2 blocks hold one more data codeword.
const TABLE_M: [(usize, usize, usize, usize, usize); 10] = [
    (26, 10, 1, 16, 0),
    (44, 16, 1, 28, 0),
    (70, 26, 1, 44, 0),
    (100, 18, 2, 32, 0),
    (134, 24, 2, 43, 0),
    (172, 16, 4, 27, 0),
    (196, 18, 4, 31, 0),
    (242, 22, 2, 38, 2),
    (292, 22, 3, 36, 2),
    (346, 26, 4, 43, 1),
];
const ALIGN: [&[usize]; 10] = [&[], &[6, 18], &[6, 22], &[6, 26], &[6, 30], &[6, 34], &[6, 22, 38], &[6, 24, 42], &[6, 26, 46], &[6, 28, 50]];

/// A QR code: `size` x `size` modules, row-major, true = dark.
pub struct Qr {
    pub size: usize,
    pub modules: Vec<bool>,
}

fn gf_mul(mut x: u8, mut y: u8) -> u8 {
    let mut z = 0u8;
    while y != 0 {
        if y & 1 != 0 {
            z ^= x;
        }
        let carry = x & 0x80 != 0;
        x <<= 1;
        if carry {
            x ^= 0x1D;
        }
        y >>= 1;
    }
    z
}

fn rs_divisor(degree: usize) -> Vec<u8> {
    let mut result = vec![0u8; degree];
    result[degree - 1] = 1;
    let mut root = 1u8;
    for _ in 0..degree {
        for j in 0..degree {
            result[j] = gf_mul(result[j], root);
            if j + 1 < degree {
                result[j] ^= result[j + 1];
            }
        }
        root = gf_mul(root, 2);
    }
    result
}

fn rs_remainder(data: &[u8], divisor: &[u8]) -> Vec<u8> {
    let mut result = vec![0u8; divisor.len()];
    for &b in data {
        let factor = b ^ result.remove(0);
        result.push(0);
        for (x, &y) in result.iter_mut().zip(divisor) {
            *x ^= gf_mul(y, factor);
        }
    }
    result
}

struct Grid {
    size: usize,
    dark: Vec<bool>,
    function: Vec<bool>,
}

impl Grid {
    fn set(&mut self, x: usize, y: usize, dark: bool) {
        let i = y * self.size + x;
        self.dark[i] = dark;
        self.function[i] = true;
    }
    fn get(&self, x: usize, y: usize) -> bool {
        self.dark[y * self.size + x]
    }
    fn finder(&mut self, cx: i32, cy: i32) {
        for dy in -4..=4i32 {
            for dx in -4..=4i32 {
                let (x, y) = (cx + dx, cy + dy);
                if x >= 0 && y >= 0 && (x as usize) < self.size && (y as usize) < self.size {
                    let d = dx.abs().max(dy.abs());
                    self.set(x as usize, y as usize, d != 2 && d != 4);
                }
            }
        }
    }
    fn format(&mut self, mask: u32) {
        // level M = 0b00
        let data = mask;
        let mut rem = data;
        for _ in 0..10 {
            rem = (rem << 1) ^ ((rem >> 9) * 0x537);
        }
        let bits = ((data << 10) | rem) ^ 0x5412;
        let bit = |i: u32| (bits >> i) & 1 != 0;
        let s = self.size;
        for i in 0..=5 {
            self.set(8, i, bit(i as u32));
        }
        self.set(8, 7, bit(6));
        self.set(8, 8, bit(7));
        self.set(7, 8, bit(8));
        for i in 9..15 {
            self.set(14 - i, 8, bit(i as u32));
        }
        for i in 0..8 {
            self.set(s - 1 - i, 8, bit(i as u32));
        }
        for i in 8..15 {
            self.set(8, s - 15 + i, bit(i as u32));
        }
        self.set(8, s - 8, true);
    }
}

fn mask_bit(mask: u32, x: usize, y: usize) -> bool {
    match mask {
        0 => (x + y) % 2 == 0,
        1 => y % 2 == 0,
        2 => x % 3 == 0,
        3 => (x + y) % 3 == 0,
        4 => (x / 3 + y / 2) % 2 == 0,
        5 => x * y % 2 + x * y % 3 == 0,
        6 => (x * y % 2 + x * y % 3) % 2 == 0,
        _ => ((x + y) % 2 + x * y % 3) % 2 == 0,
    }
}

fn penalty(g: &Grid) -> u32 {
    let s = g.size;
    let mut score = 0u32;
    // rule 1: runs of five or more; rule 3: finder-like 1:1:3:1:1 patterns with four light modules on a side
    for horizontal in [true, false] {
        for a in 0..s {
            let at = |b: usize| if horizontal { g.get(b, a) } else { g.get(a, b) };
            let mut run = 1;
            for b in 1..s {
                if at(b) == at(b - 1) {
                    run += 1;
                    if run == 5 {
                        score += 3;
                    } else if run > 5 {
                        score += 1;
                    }
                } else {
                    run = 1;
                }
            }
            for b in 0..s.saturating_sub(10) {
                let w: Vec<bool> = (0..11).map(|k| at(b + k)).collect();
                let core = [true, false, true, true, true, false, true];
                if w[4..11] == core && !w[0] && !w[1] && !w[2] && !w[3] {
                    score += 40;
                }
                if w[0..7] == core && !w[7] && !w[8] && !w[9] && !w[10] {
                    score += 40;
                }
            }
        }
    }
    // rule 2: 2x2 blocks of one colour
    for y in 0..s - 1 {
        for x in 0..s - 1 {
            let c = g.get(x, y);
            if c == g.get(x + 1, y) && c == g.get(x, y + 1) && c == g.get(x + 1, y + 1) {
                score += 3;
            }
        }
    }
    // rule 4: the share of dark modules, away from half
    let dark = g.dark.iter().filter(|d| **d).count();
    let total = s * s;
    let k = ((dark * 20).abs_diff(total * 10) + total - 1) / total - 1;
    score + k as u32 * 10
}

/// Encodes `text` as bytes. None: longer than version 10 holds at level M (213 bytes).
pub fn encode(text: &str) -> Option<Qr> {
    let bytes = text.as_bytes();
    let (version, entry) = (1..=10).zip(TABLE_M).find(|(v, (total, ec, g1, _, g2))| {
        let data_cw = total - ec * (g1 + g2);
        let count_bits = if *v < 10 { 8 } else { 16 };
        4 + count_bits + bytes.len() * 8 <= data_cw * 8
    })?;
    let (total, ec, g1, d1, g2) = entry;
    let data_cw = total - ec * (g1 + g2);

    // the bit stream: mode, count, bytes, terminator, padding
    let mut bits: Vec<bool> = Vec::new();
    let put = |value: u32, n: u32, bits: &mut Vec<bool>| {
        for i in (0..n).rev() {
            bits.push((value >> i) & 1 != 0);
        }
    };
    put(0b0100, 4, &mut bits);
    put(bytes.len() as u32, if version < 10 { 8 } else { 16 }, &mut bits);
    for &b in bytes {
        put(b as u32, 8, &mut bits);
    }
    let capacity = data_cw * 8;
    let terminator = (capacity - bits.len()).min(4) as u32;
    put(0, terminator, &mut bits);
    let pad = (8 - bits.len() % 8) % 8;
    put(0, pad as u32, &mut bits);
    let mut data: Vec<u8> = bits.chunks(8).map(|c| c.iter().fold(0u8, |a, &b| (a << 1) | b as u8)).collect();
    let mut alternate = [0xECu8, 0x11].into_iter().cycle();
    while data.len() < data_cw {
        data.push(alternate.next().unwrap());
    }

    // blocks and their error correction, interleaved
    let divisor = rs_divisor(ec);
    let mut blocks: Vec<(Vec<u8>, Vec<u8>)> = Vec::new();
    let mut at = 0;
    for b in 0..g1 + g2 {
        let n = if b < g1 { d1 } else { d1 + 1 };
        let block = data[at..at + n].to_vec();
        at += n;
        let check = rs_remainder(&block, &divisor);
        blocks.push((block, check));
    }
    let mut codewords = Vec::with_capacity(total);
    for i in 0..=d1 {
        for (block, _) in &blocks {
            if i < block.len() {
                codewords.push(block[i]);
            }
        }
    }
    for i in 0..ec {
        for (_, check) in &blocks {
            codewords.push(check[i]);
        }
    }

    // function patterns
    let size = version * 4 + 17;
    let mut g = Grid { size, dark: vec![false; size * size], function: vec![false; size * size] };
    for i in 0..size {
        g.set(6, i, i % 2 == 0);
        g.set(i, 6, i % 2 == 0);
    }
    g.finder(3, 3);
    g.finder(size as i32 - 4, 3);
    g.finder(3, size as i32 - 4);
    let align = ALIGN[version - 1];
    let n = align.len();
    for (i, &ay) in align.iter().enumerate() {
        for (j, &ax) in align.iter().enumerate() {
            if (i == 0 && j == 0) || (i == 0 && j == n - 1) || (i == n - 1 && j == 0) {
                continue;
            }
            for dy in -2..=2i32 {
                for dx in -2..=2i32 {
                    g.set((ax as i32 + dx) as usize, (ay as i32 + dy) as usize, dx.abs().max(dy.abs()) != 1);
                }
            }
        }
    }
    g.format(0);
    if version >= 7 {
        let mut rem = version as u32;
        for _ in 0..12 {
            rem = (rem << 1) ^ ((rem >> 11) * 0x1F25);
        }
        let vbits = ((version as u32) << 12) | rem;
        for i in 0..18 {
            let bit = (vbits >> i) & 1 != 0;
            let (a, b) = (size - 11 + i % 3, i / 3);
            g.set(a, b, bit);
            g.set(b, a, bit);
        }
    }

    // the data, in the zigzag
    let mut i = 0usize;
    let mut right = size as i32 - 1;
    while right >= 1 {
        if right == 6 {
            right = 5;
        }
        for vert in 0..size {
            for j in 0..2 {
                let x = (right - j) as usize;
                let upward = ((right + 1) & 2) == 0;
                let y = if upward { size - 1 - vert } else { vert };
                let k = y * size + x;
                if !g.function[k] && i < codewords.len() * 8 {
                    g.dark[k] = (codewords[i >> 3] >> (7 - (i & 7))) & 1 != 0;
                    i += 1;
                }
            }
        }
        right -= 2;
    }

    // the mask with the lowest penalty
    let apply = |g: &mut Grid, mask: u32| {
        for y in 0..size {
            for x in 0..size {
                let k = y * size + x;
                if !g.function[k] && mask_bit(mask, x, y) {
                    g.dark[k] = !g.dark[k];
                }
            }
        }
    };
    let mut best = (u32::MAX, 0);
    for mask in 0..8 {
        apply(&mut g, mask);
        g.format(mask);
        let p = penalty(&g);
        if p < best.0 {
            best = (p, mask);
        }
        apply(&mut g, mask);
    }
    apply(&mut g, best.1);
    g.format(best.1);
    Some(Qr { size, modules: g.dark })
}

impl Qr {
    /// An RGBA picture: `scale` pixels a module, a quiet zone of four modules, black on white.
    pub fn to_rgba(&self, scale: u32) -> image::RgbaImage {
        let border = 4;
        let side = (self.size as u32 + border * 2) * scale;
        image::RgbaImage::from_fn(side, side, |px, py| {
            let (mx, my) = ((px / scale) as i64 - border as i64, (py / scale) as i64 - border as i64);
            let dark = mx >= 0 && my >= 0 && (mx as usize) < self.size && (my as usize) < self.size && self.modules[my as usize * self.size + mx as usize];
            if dark { image::Rgba([0, 0, 0, 255]) } else { image::Rgba([255, 255, 255, 255]) }
        })
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn sizes() {
        assert_eq!(super::encode("HELLO").unwrap().size, 21);
        assert_eq!(super::encode(&"x".repeat(100)).unwrap().size, 4 * 6 + 17);
        assert!(super::encode(&"x".repeat(300)).is_none());
    }
    /// AGPU_QR_OUT=dir writes PNGs for an outside decoder (the check in editor-rs/handover/editor-net.md).
    #[test]
    fn pictures() {
        let Some(dir) = std::env::var_os("AGPU_QR_OUT") else { return };
        for (i, text) in ["https://example.web.app/?join=K7Q2XM", "agpu://join/192.168.1.20:27015?code=ABCD", &"0123456789abcdef".repeat(12)].iter().enumerate() {
            let qr = super::encode(text).unwrap();
            qr.to_rgba(6).save(std::path::Path::new(&dir).join(format!("qr{i}.png"))).unwrap();
        }
    }
}
