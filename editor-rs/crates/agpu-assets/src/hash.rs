//! SHA-256 of files, streamed, remembered by (size, modified time) so a large file is read once.

use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

/// The hex SHA-256 of a file, read in 1 MiB pieces.
pub fn file(path: &Path) -> std::io::Result<String> {
    let mut f = std::fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 1 << 20];
    loop {
        let n = f.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        hasher.update(&buffer[..n]);
    }
    Ok(hex(&hasher.finalize()))
}

pub fn bytes(data: &[u8]) -> String {
    hex(&Sha256::digest(data))
}

fn hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

/// A short stable key for cache folder names.
pub fn key(text: &str) -> String {
    bytes(text.as_bytes())[..16].to_string()
}

fn stat(path: &Path) -> Option<(u64, u128)> {
    let meta = std::fs::metadata(path).ok()?;
    let modified = meta.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_nanos();
    Some((meta.len(), modified))
}

/// Hashes by path, kept in one JSON file: `{ "<key>": [size, modified ns, "sha256"] }`. A file whose size and
/// modified time are unchanged is not read again.
pub struct HashCache {
    file: PathBuf,
    entries: BTreeMap<String, (u64, u128, String)>,
    dirty: bool,
    /// How many files were actually read (for tests and timing reports).
    pub reads: u64,
}

impl HashCache {
    pub fn load(file: &Path) -> HashCache {
        let mut entries = BTreeMap::new();
        if let Ok(text) = std::fs::read_to_string(file) {
            if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(&text) {
                for (k, v) in map {
                    let size = v.get(0).and_then(Value::as_u64);
                    let modified = v.get(1).and_then(Value::as_str).and_then(|s| s.parse::<u128>().ok());
                    let sha = v.get(2).and_then(Value::as_str);
                    if let (Some(size), Some(modified), Some(sha)) = (size, modified, sha) {
                        entries.insert(k, (size, modified, sha.to_string()));
                    }
                }
            }
        }
        HashCache { file: file.to_path_buf(), entries, dirty: false, reads: 0 }
    }

    /// The file's hash and size; `None` when it cannot be read.
    pub fn get(&mut self, path: &Path) -> Option<(String, u64)> {
        let (size, modified) = stat(path)?;
        let key = path.to_string_lossy().into_owned();
        if let Some((s, m, sha)) = self.entries.get(&key) {
            if *s == size && *m == modified {
                return Some((sha.clone(), size));
            }
        }
        let sha = file(path).ok()?;
        self.reads += 1;
        self.entries.insert(key, (size, modified, sha.clone()));
        self.dirty = true;
        Some((sha, size))
    }

    pub fn forget(&mut self, path: &Path) {
        self.dirty |= self.entries.remove(&*path.to_string_lossy()).is_some();
    }

    /// Writes the file when something changed; entries of files that are gone are dropped.
    pub fn save(&mut self) {
        if !self.dirty {
            return;
        }
        self.entries.retain(|path, _| Path::new(path).exists());
        let map: serde_json::Map<String, Value> = self.entries.iter().map(|(k, (size, modified, sha))| (k.clone(), json!([size, modified.to_string(), sha]))).collect();
        if let Some(dir) = self.file.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if std::fs::write(&self.file, serde_json::to_string(&Value::Object(map)).unwrap_or_default()).is_ok() {
            self.dirty = false;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_vector_and_cache() {
        assert_eq!(bytes(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        let dir = std::env::temp_dir().join(format!("agpu-assets-hash-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("a.bin");
        std::fs::write(&path, b"abc").unwrap();
        assert_eq!(file(&path).unwrap(), bytes(b"abc"));
        let mut cache = HashCache::load(&dir.join("hashes.json"));
        assert_eq!(cache.get(&path).unwrap().0, bytes(b"abc"));
        assert_eq!(cache.get(&path).unwrap().1, 3);
        assert_eq!(cache.reads, 1, "the second get is answered from the cache");
        cache.save();
        let mut again = HashCache::load(&dir.join("hashes.json"));
        assert_eq!(again.get(&path).unwrap().0, bytes(b"abc"));
        assert_eq!(again.reads, 0, "a saved cache answers without reading");
        std::fs::write(&path, b"abcd").unwrap();
        assert_eq!(again.get(&path).unwrap().0, bytes(b"abcd"), "a changed size is read again");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
