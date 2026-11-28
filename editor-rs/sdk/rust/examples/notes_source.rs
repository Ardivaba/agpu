// An asset source in 20 lines: a folder of .txt notes.
use agpu_editor_sdk::assets::{self, Fetched, Item, Job, Session, Source};
use agpu_editor_sdk::{BusError, Plugin, Result};
use std::path::Path;

struct Notes;

impl Source for Notes {
    fn kind(&self) -> &str { "notes" }                          // unique among running plugins
    fn title(&self) -> String { "Folder of notes".into() }      // locations(): "folder" unless you say "file:.zip" or "url"
    fn open(&self, session: &mut Session) -> Result<()> {       // optional: check the location, say what it is
        if !session.path().is_dir() { return Err(BusError::unavailable(format!("{} is not a folder", session.location))); }
        session.license = Some(assets::CC0.clone());            // or assets::license("CC-BY-4.0").attribution("...")
        Ok(())
    }
    fn items(&self, session: &mut Session) -> Result<Vec<Item>> {   // every item; the id must be stable everywhere
        let mut items = Vec::new();
        for entry in std::fs::read_dir(session.path())? {
            let entry = entry?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.ends_with(".txt") { items.push(assets::item(name).size(entry.metadata()?.len()).thumbnail(false)); }
        }
        Ok(items)
    }
    fn fetch_item(&self, session: &mut Session, item: &Item, into: &Path, job: &Job) -> Result<Fetched> {   // write it under `into`
        let target = job.wrote(into.join(&item.id));
        std::fs::copy(session.path().join(&item.id), &target)?;
        Ok(target.into())
    }
}

pub fn plugin() -> Plugin<()> {
    Plugin::new(()).source(Notes)
}

fn main() {
    plugin().run()
}
