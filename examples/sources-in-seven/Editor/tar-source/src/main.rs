//! tar-source: an asset source for tar archives (.tar). Mount one and its files are items: textures, sounds,
//! config files, models. The whole source, written with the Rust SDK's helper (`assets::Source`): the SDK serves
//! `open list describe thumbnail fetch close poll cancel` from it. `fetch` is the batch form: one pass over the
//! archive writes every asked item, as a tar file cannot be read out of order.
use agpu_editor_sdk::assets::{self, Item, Job, Session, Source, SourceFile};
use agpu_editor_sdk::{json, BusError, Plugin, Result, Value};
use std::collections::HashSet;
use std::fs::File;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

struct Tar;

/// One regular file of an archive: its path inside (the item id), its size and its time.
struct Entry {
    id: String,
    size: u64,
    mtime: u64,
}

/// The id of an entry: its path inside the archive with `/`, without a leading `./`; none for a path that would
/// leave the folder it is written to (`..`, absolute).
fn id_of(path: &Path) -> Option<String> {
    let mut parts = Vec::new();
    for part in path.components() {
        match part {
            Component::Normal(name) => parts.push(name.to_string_lossy().into_owned()),
            Component::CurDir => {}
            _ => return None,
        }
    }
    (!parts.is_empty()).then(|| parts.join("/"))
}

fn entries(archive: &Path) -> Result<Vec<Entry>> {
    let mut found = Vec::new();
    for entry in tar::Archive::new(File::open(archive)?).entries()? {
        let entry = entry?;
        if !entry.header().entry_type().is_file() {
            continue;
        }
        if let Some(id) = id_of(&entry.path()?) {
            found.push(Entry { id, size: entry.size(), mtime: entry.header().mtime().unwrap_or(0) });
        }
    }
    Ok(found)
}

/// One pass over the archive: writes every wanted entry under `into` at its own path.
fn extract(archive: &Path, wanted: &HashSet<&str>, into: &Path, job: Option<&Job>) -> Result<Vec<(String, PathBuf)>> {
    let mut written = Vec::new();
    for entry in tar::Archive::new(File::open(archive)?).entries()? {
        let mut entry = entry?;
        let Some(id) = id_of(&entry.path()?) else { continue };
        if !wanted.contains(id.as_str()) || !entry.header().entry_type().is_file() {
            continue;
        }
        let target = into.join(&id);
        if let Some(job) = job {
            job.progress(written.len() as u64, wanted.len() as u64, &id);
            job.check()?;
            job.wrote(target.clone()); // removed again if the job is cancelled
        }
        std::fs::create_dir_all(target.parent().unwrap_or(into))?;
        entry.unpack(&target)?;
        written.push((id, target));
    }
    Ok(written)
}

impl Source for Tar {
    fn kind(&self) -> &str {
        "tar"
    }
    fn title(&self) -> String {
        "Tar archive".into()
    }
    fn locations(&self) -> Vec<String> {
        vec!["file:.tar".into()]
    }
    fn options(&self) -> Vec<Value> {
        vec![json!({"name": "license", "type": "string", "default": "", "title": "Licence of the files (SPDX id)"})]
    }
    fn conformance(&self) -> Option<Value> {
        Some(json!({"location": "fixture/pack.tar"}))
    }

    /// Check that the file is a readable archive; its size and time are the revision.
    fn open(&self, session: &mut Session) -> Result<()> {
        let meta = std::fs::metadata(session.path())?; // a missing file answers `unavailable` by itself
        if !meta.is_file() {
            return Err(BusError::unavailable(format!("{} is not a file", session.location)));
        }
        let modified = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_secs());
        session.revision = Some(format!("{}-{modified}", meta.len()));
        entries(session.path()).map_err(|e| BusError::unavailable(format!("{} is not a tar archive: {}", session.location, e.message)))?;
        if let Some(id) = session.option("license").and_then(Value::as_str).filter(|id| !id.is_empty()) {
            session.license = Some(assets::license(id));
        }
        Ok(())
    }

    fn items(&self, session: &mut Session) -> Result<Vec<Item>> {
        Ok(entries(session.path())?
            .into_iter()
            .map(|entry| {
                let picture = matches!(assets::format_of(&entry.id).as_str(), "png" | "jpg" | "jpeg");
                assets::item(entry.id).size(entry.size).revision(format!("{}-{}", entry.size, entry.mtime)).thumbnail(picture)
            })
            .collect())
    }

    /// A PNG or JPEG is its own thumbnail.
    fn thumbnail(&self, session: &mut Session, item: &Item, _size: u32, into: &Path) -> Result<Option<PathBuf>> {
        let wanted = HashSet::from([item.id.as_str()]);
        Ok(extract(session.path(), &wanted, &into.join("thumbnail"), None)?.into_iter().next().map(|(_, path)| path))
    }

    fn fetch(&self, session: &mut Session, items: &[Item], into: &Path, job: &Job) -> Result<Vec<SourceFile>> {
        let wanted: HashSet<&str> = items.iter().map(|item| item.id.as_str()).collect();
        let written = extract(session.path(), &wanted, into, Some(job))?;
        Ok(written.into_iter().map(|(id, path)| SourceFile::main(id, path)).collect())
    }
}

fn main() {
    Plugin::new(()).source(Tar).run()
}
