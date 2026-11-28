//! The operations as command lines, for the editor's palette, `--script` and agents: one string in, JSON out.
//! The same words as the design: `source.add folder ~/packs/city`, `asset.import city models/car.fbx`.

use crate::contract::Result;
use crate::export::export_set;
use crate::registry::Registry;
use agpu_bus::BusError;
use serde_json::{Value, json};

/// `(command id, arguments, title)`: what a palette lists.
pub const COMMANDS: &[(&str, &str, &str)] = &[
    ("source.kinds", "", "Sources: kinds and importers the plugins offer"),
    ("source.list", "", "Sources: mounted sources"),
    ("source.add", "<kind> <location> [id]", "Sources: mount a source"),
    ("source.remove", "<id> [purge]", "Sources: unmount a source"),
    ("source.browse", "<id> [path] [query]", "Sources: list a source's folder"),
    ("asset.import", "<source id> <item id>...", "Assets: import items of a source"),
    ("asset.reimport", "[path | source id] [force]", "Assets: import again from the source"),
    ("asset.restore", "[force]", "Assets: restore missing imported files from assets.lock"),
    ("asset.status", "[check]", "Assets: state of every imported item"),
    ("asset.where", "<path>", "Assets: where a file comes from (source, item, licence)"),
    ("asset.unimport", "<path> [force]", "Assets: remove an imported asset and its lock entry"),
    ("export.set", "", "Export: the files a build ships, and what is left out"),
];

/// Splits a command line on spaces; double quotes keep spaces together.
pub fn split(line: &str) -> Vec<String> {
    let (mut out, mut word, mut quoted, mut any) = (Vec::new(), String::new(), false, false);
    for c in line.chars() {
        match c {
            '"' => {
                quoted = !quoted;
                any = true;
            }
            c if c.is_whitespace() && !quoted => {
                if any || !word.is_empty() {
                    out.push(std::mem::take(&mut word));
                }
                any = false;
            }
            c => word.push(c),
        }
    }
    if any || !word.is_empty() {
        out.push(word);
    }
    out
}

/// True when the line is one of this crate's commands. `asset.import` only when its first argument is a mounted
/// source (the asset browser owns `asset.import <files...>`).
pub fn handles(registry: &Registry, line: &str) -> bool {
    let words = split(line);
    match words.first().map(String::as_str) {
        Some("asset.import") => words.get(1).is_some_and(|first| registry.source_ids().contains(first)),
        Some(id) => COMMANDS.iter().any(|(c, _, _)| *c == id),
        None => false,
    }
}

/// Runs one command line. Blocks until done: call it off the UI thread ([`crate::sources::Sources::command`]).
pub fn run(registry: &Registry, line: &str) -> Result<Value> {
    let words = split(line);
    let arg = |i: usize, what: &str| words.get(i).map(String::as_str).ok_or_else(|| BusError::bad_params(format!("{} needs {what}", words[0])));
    let has = |word: &str| words.iter().skip(1).any(|w| w == word);
    let to = |v: &dyn erased::Json| v.json();
    match words.first().map(String::as_str).unwrap_or("") {
        "source.kinds" => {
            let offers = registry.offers();
            Ok(json!({ "kinds": offers.kinds, "importers": offers.importers, "problems": offers.problems }))
        }
        "source.list" => Ok(json!({ "sources": to(&registry.list_sources()?) })),
        "source.add" => Ok(registry.add_source(arg(1, "<kind> <location> [id]")?, arg(2, "<kind> <location> [id]")?, words.get(3).map(String::as_str), json!({}), None, true)?.to_value()),
        "source.remove" => Ok(json!({ "removed": registry.remove_source(arg(1, "<id>")?, has("purge"), has("force"))? })),
        "source.browse" => Ok(to(&registry.browse(arg(1, "<id> [path] [query]")?, words.get(2).map(String::as_str).unwrap_or(""), words.get(3).map(String::as_str), &[], None, None)?)),
        "asset.import" => {
            arg(2, "<source id> <item id>...")?;
            Ok(to(&registry.import(&words[1], &words[2..], json!({}), false)?))
        }
        "asset.reimport" => Ok(to(&registry.reimport(words.get(1).map(String::as_str).filter(|w| *w != "force"), has("force"))?)),
        "asset.restore" => Ok(to(&registry.restore(has("force"))?)),
        "asset.status" => Ok(json!({ "imports": to(&registry.status(has("check"))?) })),
        "asset.where" => Ok(json!({ "files": to(&registry.where_from(arg(1, "<path>")?)?) })),
        "asset.unimport" => Ok(json!({ "removed": registry.remove_import(arg(1, "<path>")?, None, has("force"))? })),
        "export.set" => Ok(to(&export_set(registry.project())?)),
        other => Err(BusError::unknown_method(format!("`{other}` is not a source / asset command"))),
    }
}

mod erased {
    /// Any serialisable report as a JSON value.
    pub trait Json {
        fn json(&self) -> serde_json::Value;
    }
    impl<T: serde::Serialize> Json for T {
        fn json(&self) -> serde_json::Value {
            serde_json::to_value(self).unwrap_or(serde_json::Value::Null)
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn split_keeps_quoted_spaces() {
        assert_eq!(super::split(r#"source.add folder "/My Packs/city" city"#), ["source.add", "folder", "/My Packs/city", "city"]);
        assert_eq!(super::split("  asset.restore  "), ["asset.restore"]);
        assert_eq!(super::split(r#"a "" b"#), ["a", "", "b"]);
    }
}
