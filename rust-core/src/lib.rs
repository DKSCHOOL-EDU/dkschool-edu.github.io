use wasm_bindgen::prelude::*;

const VAULT_KEY: &[u8] = b"DKSCHOOL_VAULT_2026_V4_KEY";

/// Engine metadata for UI status badge
#[wasm_bindgen]
pub fn rust_engine_info() -> String {
    "DKSCHOOL Rust/WASM Core v1.0 (wasm32)".to_string()
}

/// Fast pure-Rust Base64 decoder (zero external dependency -> tiny .wasm binary)
fn decode_b64(input: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(input.len() * 3 / 4);
    let mut buf: u32 = 0;
    let mut bits: u8 = 0;
    for b in input.bytes() {
        let val = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' => break,
            _ => continue,
        };
        buf = (buf << 6) | (val as u32);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xFF) as u8);
        }
    }
    out
}

/// Decode exam answer vault inside WebAssembly binary memory
#[wasm_bindgen]
pub fn decode_vault_b64(encoded: &str) -> String {
    let mut bytes = decode_b64(encoded);
    let klen = VAULT_KEY.len();
    for (i, b) in bytes.iter_mut().enumerate() {
        *b ^= VAULT_KEY[i % klen];
    }
    String::from_utf8(bytes).unwrap_or_else(|_| "{}".to_string())
}

/// Native-speed IEEE 802.3 CRC32 for .docx ZIP packaging
#[wasm_bindgen]
pub fn crc32_bytes(data: &[u8]) -> u32 {
    let mut crc: u32 = 0xFFFF_FFFF;
    for &byte in data {
        crc ^= byte as u32;
        for _ in 0..8 {
            if (crc & 1) != 0 {
                crc = (crc >> 1) ^ 0xEDB8_8320;
            } else {
                crc >>= 1;
            }
        }
    }
    !crc
}

/// Official MOET 2025 True/False scoring curve (1->0.1, 2->0.25, 3->0.5, 4->1.0)
#[wasm_bindgen]
pub fn score_tf_count(correct_sub: u8, max_points: f64) -> f64 {
    let ratio = match correct_sub {
        1 => 0.10,
        2 => 0.25,
        3 => 0.50,
        4.. => 1.00,
        _ => 0.0,
    };
    (max_points * ratio * 10000.0).round() / 10000.0
}

/// Normalize & compare short-answer numeric/text responses
#[wasm_bindgen]
pub fn compare_short_answer(user_val: &str, expected_val: &str) -> bool {
    let norm = |s: &str| -> String {
        s.chars()
            .filter(|c| !c.is_whitespace())
            .map(|c| if c == ',' { '.' } else { c.to_ascii_lowercase() })
            .collect()
    };
    let u = norm(user_val);
    let e = norm(expected_val);
    if u.is_empty() || e.is_empty() {
        return false;
    }
    if u == e {
        return true;
    }
    if let (Ok(un), Ok(en)) = (u.parse::<f64>(), e.parse::<f64>()) {
        if un.is_finite() && en.is_finite() {
            return (un - en).abs() < 1e-6;
        }
    }
    false
}

/// 64-bit FNV-1a result verification hash
#[wasm_bindgen]
pub fn fnv1a_result_hash(payload: &str) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for b in payload.as_bytes() {
        hash ^= *b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{:016X}", hash)
}

/// Strip Vietnamese diacritics for ultra-fast fuzzy search
fn fold_vi_char(c: char) -> char {
    match c {
        'à' | 'á' | 'ạ' | 'ả' | 'ã' | 'â' | 'ầ' | 'ấ' | 'ậ' | 'ẩ' | 'ẫ' | 'ă' | 'ằ' | 'ắ' | 'ặ' | 'ẳ' | 'ẵ'
        | 'À' | 'Á' | 'Ạ' | 'Ả' | 'Ã' | 'Â' | 'Ầ' | 'Ấ' | 'Ậ' | 'Ẩ' | 'Ẫ' | 'Ă' | 'Ằ' | 'Ắ' | 'Ặ' | 'Ẳ' | 'Ẵ' => 'a',
        'è' | 'é' | 'ẹ' | 'ẻ' | 'ẽ' | 'ê' | 'ề' | 'ế' | 'ệ' | 'ể' | 'ễ'
        | 'È' | 'É' | 'Ẹ' | 'Ẻ' | 'Ẽ' | 'Ê' | 'Ề' | 'Ế' | 'Ệ' | 'Ể' | 'Ễ' => 'e',
        'ì' | 'í' | 'ị' | 'ỉ' | 'ĩ' | 'Ì' | 'Í' | 'Ị' | 'Ỉ' | 'Ĩ' => 'i',
        'ò' | 'ó' | 'ọ' | 'ỏ' | 'õ' | 'ô' | 'ồ' | 'ố' | 'ộ' | 'ổ' | 'ỗ' | 'ơ' | 'ờ' | 'ớ' | 'ợ' | 'ở' | 'ỡ'
        | 'Ò' | 'Ó' | 'Ọ' | 'Ỏ' | 'Õ' | 'Ô' | 'Ồ' | 'Ố' | 'Ộ' | 'Ổ' | 'Ỗ' | 'Ơ' | 'Ờ' | 'Ớ' | 'Ợ' | 'Ở' | 'Ỡ' => 'o',
        'ù' | 'ú' | 'ụ' | 'ủ' | 'ũ' | 'ư' | 'ừ' | 'ứ' | 'ự' | 'ử' | 'ữ'
        | 'Ù' | 'Ú' | 'Ụ' | 'Ủ' | 'Ũ' | 'Ư' | 'Ừ' | 'Ứ' | 'Ự' | 'Ử' | 'Ữ' => 'u',
        'ỳ' | 'ý' | 'ỵ' | 'ỷ' | 'ỹ' | 'Ỳ' | 'Ý' | 'Ỵ' | 'Ỷ' | 'Ỹ' => 'y',
        'đ' | 'Đ' => 'd',
        _ => c.to_ascii_lowercase(),
    }
}

/// Fast Vietnamese accent-insensitive search scoring (0 = no match, higher = better match)
#[wasm_bindgen]
pub fn fuzzy_search_score(query: &str, target: &str) -> u32 {
    let q: String = query.chars().map(fold_vi_char).collect();
    let q = q.trim();
    if q.is_empty() {
        return 1;
    }
    let t: String = target.chars().map(fold_vi_char).collect();
    if t.contains(q) {
        return 100;
    }
    let mut score: u32 = 0;
    let mut matched_all = true;
    for tok in q.split_whitespace() {
        if t.contains(tok) {
            score += 20;
        } else {
            matched_all = false;
        }
    }
    if matched_all && score > 0 { score + 30 } else { 0 }
}
