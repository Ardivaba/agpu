//! What the browser does to files: the Trash, copies, new files from templates, and rewriting the references to a
//! file that was renamed or moved. Plain functions over paths and text, so they can be tested without a window.
use super::index::{Index, Kind, Runs};
use serde_json::Value;
use std::path::{Path, PathBuf};

/// Moves a file or folder to the user's Trash (recoverable; never `rm`). Returns where it went.
#[cfg(target_os = "macos")]
pub fn trash(path: &Path) -> Result<PathBuf, String> {
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    use std::ffi::{CStr, CString, c_char};
    let text = CString::new(path.to_string_lossy().as_bytes()).map_err(|e| e.to_string())?;
    // SAFETY: plain Foundation calls with valid arguments; the returned objects are autoreleased and only read here.
    unsafe {
        let string: *mut AnyObject = msg_send![class!(NSString), stringWithUTF8String: text.as_ptr()];
        let url: *mut AnyObject = msg_send![class!(NSURL), fileURLWithPath: string];
        let manager: *mut AnyObject = msg_send![class!(NSFileManager), defaultManager];
        let mut result: *mut AnyObject = std::ptr::null_mut();
        let mut error: *mut AnyObject = std::ptr::null_mut();
        let ok: bool = msg_send![manager, trashItemAtURL: url, resultingItemURL: &mut result, error: &mut error];
        if !ok || result.is_null() {
            let mut why = "the Trash refused it".to_string();
            if !error.is_null() {
                let description: *mut AnyObject = msg_send![error, localizedDescription];
                let chars: *const c_char = msg_send![description, UTF8String];
                if !chars.is_null() {
                    why = CStr::from_ptr(chars).to_string_lossy().to_string();
                }
            }
            return Err(why);
        }
        let there: *mut AnyObject = msg_send![result, path];
        let chars: *const c_char = msg_send![there, UTF8String];
        Ok(PathBuf::from(CStr::from_ptr(chars).to_string_lossy().to_string()))
    }
}

#[cfg(not(target_os = "macos"))]
pub fn trash(path: &Path) -> Result<PathBuf, String> {
    // no system Trash binding here yet: a folder beside the project's caches keeps it recoverable
    let bin = std::env::temp_dir().join("agpu-trash");
    std::fs::create_dir_all(&bin).map_err(|e| e.to_string())?;
    let to = unique(&bin, &path.file_name().unwrap_or_default().to_string_lossy());
    std::fs::rename(path, &to).map_err(|e| e.to_string())?;
    Ok(to)
}

/// A name in `dir` that is free: `name`, else `stem 2.ext`, `stem 3.ext`, ...
pub fn unique(dir: &Path, name: &str) -> PathBuf {
    let first = dir.join(name);
    if !first.exists() {
        return first;
    }
    let (stem, ext) = match name.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() => (s.to_string(), format!(".{e}")),
        _ => (name.to_string(), String::new()),
    };
    (2..).map(|n| dir.join(format!("{stem} {n}{ext}"))).find(|p| !p.exists()).unwrap()
}

pub fn copy_recursive(from: &Path, to: &Path) -> std::io::Result<u32> {
    let meta = std::fs::symlink_metadata(from)?;
    if meta.is_dir() {
        std::fs::create_dir_all(to)?;
        let mut n = 0;
        for entry in std::fs::read_dir(from)? {
            let entry = entry?;
            if entry.file_name() == ".DS_Store" {
                continue;
            }
            n += copy_recursive(&entry.path(), &to.join(entry.file_name()))?;
        }
        Ok(n)
    } else if meta.is_file() {
        std::fs::copy(from, to)?;
        Ok(1)
    } else {
        Ok(0)
    }
}

/// A file or folder name a person typed: no separators, not empty, not a dot name.
pub fn valid_name(name: &str) -> Result<(), String> {
    if name.trim().is_empty() {
        return Err("a name is needed".into());
    }
    if name.contains('/') || name.contains('\\') || name.contains('\0') || name == "." || name == ".." {
        return Err(format!("`{name}` is not a file name"));
    }
    Ok(())
}

/// A project-relative path someone gave: inside the project, no `..`.
pub fn clean_rel(rel: &str) -> Result<String, String> {
    let rel = rel.trim().trim_start_matches("./").trim_end_matches('/').replace('\\', "/");
    if rel.starts_with('/') || rel.split('/').any(|part| part == ".." || part.is_empty() && !rel.is_empty()) {
        return Err(format!("`{rel}` is not a path inside the project"));
    }
    Ok(rel)
}

/// `"old"` -> `"new"` in a JSON or source text; for a folder also `"old/...` -> `"new/...`. Returns the count.
pub fn rewrite_text(text: &str, old: &str, new: &str, folder: bool) -> (String, usize) {
    let quoted = |s: &str| serde_json::to_string(s).unwrap_or_else(|_| format!("\"{s}\""));
    let (from, to) = (quoted(old), quoted(new));
    let mut count = text.matches(&from).count();
    let mut out = text.replace(&from, &to);
    if folder {
        let (from, to) = (format!("{}/", &from[..from.len() - 1]), format!("{}/", &to[..to.len() - 1]));
        count += out.matches(&from).count();
        out = out.replace(&from, &to);
    }
    (out, count)
}

/// The same on a parsed document (the scene that is open in the editor).
pub fn rewrite_value(value: &mut Value, old: &str, new: &str, folder: bool) -> usize {
    match value {
        Value::String(s) => {
            if s == old {
                *s = new.to_string();
                1
            } else if folder && s.strip_prefix(old).is_some_and(|rest| rest.starts_with('/')) {
                *s = format!("{new}{}", &s[old.len()..]);
                1
            } else {
                0
            }
        }
        Value::Array(items) => items.iter_mut().map(|v| rewrite_value(v, old, new, folder)).sum(),
        Value::Object(map) => map.values_mut().map(|v| rewrite_value(v, old, new, folder)).sum(),
        _ => 0,
    }
}

/// After `old` became `new` on disk: every scene file, `project.json` and GPU# source that named it is rewritten,
/// except `skip` (the open scene, which goes through `EditorState::patch_references`). Returns (file, replacements) per changed file.
/// `index` is the index from before the rename; files inside the renamed folder are found at their new place.
pub fn rewrite_references(root: &Path, index: &Index, old: &str, new: &str, folder: bool, skip: Option<&str>) -> Vec<(String, usize)> {
    let mut changed = Vec::new();
    for asset in index.assets.iter().filter(|a| !a.sub && !a.hidden && matches!(a.kind, Kind::Scene | Kind::Project | Kind::Component)) {
        let mut rel = asset.rel.clone();
        if rel == old {
            rel = new.to_string();
        } else if folder && rel.strip_prefix(old).is_some_and(|rest| rest.starts_with('/')) {
            rel = format!("{new}{}", &rel[old.len()..]);
        }
        if skip == Some(asset.rel.as_str()) || skip == Some(rel.as_str()) {
            continue;
        }
        let path = root.join(&rel);
        if asset.kind == Kind::Component {
            // a source file: the quoted path, as text
            let Ok(text) = std::fs::read_to_string(&path) else { continue };
            let (out, count) = rewrite_text(&text, old, new, folder);
            if count > 0 && std::fs::write(&path, out).is_ok() {
                changed.push((rel, count));
            }
        } else if let Ok(count) = crate::json_keep::patch_file(&path, &|doc: &mut Value| rewrite_value(doc, old, new, folder)) {
            // a scene file or project.json: only the values change, the file keeps its layout
            if count > 0 {
                changed.push((rel, count));
            }
        }
    }
    changed
}

pub fn component_template(name: &str, runs: Runs) -> String {
    let title = {
        let mut out = String::new();
        for (i, c) in name.chars().enumerate() {
            if i > 0 && c.is_uppercase() {
                out.push(' ');
            }
            out.push(c);
        }
        out
    };
    match runs {
        Runs::Gpu => format!(
            "/// <summary>{title}: turns its GameObject. Runs on the GPU, one instance per entity that carries it.</summary>\n[Title( \"{title}\" ), Category( \"Game\" )]\npublic sealed class {name} : GpuComponent\n{{\n\t[Property, Range( 0, 720 )] public float Speed {{ get; set; }} = 90;   // degrees per second\n\t[State] public float Turned;\n\n\tprotected override void OnFixedUpdate()\n\t{{\n\t\tWorldRotation = Rotation.FromYaw( Speed * Time.Delta ) * WorldRotation;\n\t\tTurned += Speed * Time.Delta;\n\t}}\n}}\n"
        ),
        Runs::Cpu => format!(
            "/// <summary>{title}: turns its GameObject. Runs on the CPU; change the base class to GpuComponent and it runs on the GPU.</summary>\n[Title( \"{title}\" ), Category( \"Game\" )]\npublic sealed class {name} : CpuComponent\n{{\n\t[Property, Range( 0, 720 )] public float Speed {{ get; set; }} = 90;   // degrees per second\n\t[State] public float Turned;\n\n\tprotected override void OnFixedUpdate()\n\t{{\n\t\tWorldRotation = Rotation.FromYaw( Speed * Time.Delta ) * WorldRotation;\n\t\tTurned += Speed * Time.Delta;\n\t}}\n}}\n"
        ),
        Runs::Mixed => format!(
            "/// <summary>{title}: the CPU side swings its GameObject, the GPU side colours it by how fast it moves.</summary>\n[Title( \"{title}\" ), Category( \"Game\" )]\npublic sealed class {name} : MixedComponent\n{{\n\t[Property, Range( 0, 10 )] public float Reach {{ get; set; }} = 1;      // how far each way\n\t[Property, Range( 0.5f, 10 )] public float Period {{ get; set; }} = 3;  // seconds per swing\n\n\t[Cpu] public Vector3 Home;\n\t[Cpu] public float Phase;\n\t[Cpu] public float Speed;        // 0..1: the CPU writes it, the GPU reads it\n\n\tprotected override void OnCpuStart() => Home = WorldPosition;\n\n\tprotected override void OnCpuFixedUpdate()\n\t{{\n\t\tPhase += Time.Delta / Period;\n\t\tfloat turn = Phase * 6.2831853f;\n\t\tWorldPosition = Home + Vector3.Left * ( Reach * 39.37f * MathF.Sin( turn ) );\n\t\tSpeed = MathF.Abs( MathF.Cos( turn ) );\n\t}}\n\n\t[Draw]\n\tColor Shade( in Surface s )\n\t{{\n\t\tvar slow = new Vector3( 0.10f, 0.25f, 0.90f );\n\t\tvar fast = new Vector3( 1.00f, 0.45f, 0.05f );\n\t\treturn Lighting.Standard( s with {{ Albedo = Vector3.Lerp( slow, fast, Speed ) }} );\n\t}}\n}}\n"
        ),
    }
}

/// A scene that draws something: a floor, a box, a sun.
pub fn scene_template() -> String {
    r#"{
 "schema": 1,
 "camera": { "position": [0, 3, 8], "target": [0, 1, 0], "fov": 50, "near": 0.1, "far": 200 },
 "environment": {
  "sky_top": [0.2, 0.38, 0.72], "sky_horizon": [0.7, 0.8, 0.9], "sky_ground": [0.3, 0.28, 0.26],
  "sun": { "direction": [-0.45, -0.8, -0.4], "color": [1, 0.94, 0.82], "intensity": 3, "shadows": true },
  "ambient": [0.25, 0.28, 0.33]
 },
 "materials": [
  { "name": "floor", "color": [0.55, 0.56, 0.58, 1], "roughness": 0.9 },
  { "name": "default", "color": [0.8, 0.8, 0.8, 1], "roughness": 0.6 }
 ],
 "meshes": [
  { "name": "floor", "primitive": "plane", "size": [40, 40] },
  { "name": "box", "primitive": "box", "size": [1, 1, 1] }
 ],
 "entities": [
  { "id": 1, "name": "Floor", "mesh": "floor", "material": "floor", "position": [0, 0, 0] },
  { "id": 2, "name": "Box", "mesh": "box", "material": "default", "position": [0, 0.5, 0] }
 ]
}
"#
    .to_string()
}

/// A class name from what a person typed: letters and digits, starting with an upper-case letter.
pub fn class_name(text: &str) -> Result<String, String> {
    let stem = text.trim().trim_end_matches(".gs");
    let mut name = String::new();
    let mut upper = true;
    for c in stem.chars() {
        if c.is_ascii_alphanumeric() {
            name.push(if upper { c.to_ascii_uppercase() } else { c });
            upper = false;
        } else {
            upper = true;
        }
    }
    if name.is_empty() || name.chars().next().is_some_and(|c| c.is_ascii_digit()) {
        return Err(format!("`{text}` is not a class name"));
    }
    Ok(name)
}

/// Splits a command's arguments: spaces separate, double quotes keep spaces.
pub fn split_args(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut current = String::new();
    let mut quoted = false;
    let mut any = false;
    for c in text.chars() {
        match c {
            '"' => {
                quoted = !quoted;
                any = true;
            }
            c if c.is_whitespace() && !quoted => {
                if any || !current.is_empty() {
                    out.push(std::mem::take(&mut current));
                    any = false;
                }
            }
            c => current.push(c),
        }
    }
    if any || !current.is_empty() {
        out.push(current);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rewrites() {
        let text = r#"{"meshes":[{"name":"a","gltf":"models/a.glb"},{"name":"b","gltf":"models/sub/b.glb"}],"x":"models"}"#;
        let (out, n) = rewrite_text(text, "models/a.glb", "props/crate.glb", false);
        assert_eq!(n, 1);
        assert!(out.contains(r#""gltf":"props/crate.glb""#) && out.contains("models/sub/b.glb"));
        let (out, n) = rewrite_text(text, "models", "art", true);
        assert_eq!(n, 3);
        assert!(out.contains(r#""art/a.glb""#) && out.contains(r#""art/sub/b.glb""#) && out.contains(r#""x":"art""#));
        let mut v: Value = serde_json::from_str(text).unwrap();
        assert_eq!(rewrite_value(&mut v, "models", "art", true), 3);
        assert_eq!(v["meshes"][1]["gltf"], "art/sub/b.glb");
    }

    #[test]
    fn names_and_args() {
        assert_eq!(class_name("door opener").unwrap(), "DoorOpener");
        assert!(class_name("9lives").is_err());
        assert_eq!(split_args(r#"a "b c" d"#), ["a", "b c", "d"]);
        assert!(clean_rel("../x").is_err());
        assert_eq!(clean_rel("./a/b/").unwrap(), "a/b");
        assert!(component_template("Door", Runs::Mixed).contains("class Door : MixedComponent"));
        assert!(serde_json::from_str::<Value>(&scene_template()).is_ok());
    }

    #[test]
    fn unique_names() {
        let dir = std::env::temp_dir().join(format!("agpu-assets-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("a.txt"), "x").unwrap();
        assert_eq!(unique(&dir, "a.txt").file_name().unwrap(), "a 2.txt");
        assert_eq!(unique(&dir, "b.txt").file_name().unwrap(), "b.txt");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
