// An importer: upper-cases text files.
use agpu_editor_sdk::assets::{ImportJob, Importer, Probe};
use agpu_editor_sdk::{Plugin, Result};
use std::path::Path;

struct Upper;

impl Importer for Upper {
    fn id(&self) -> &str { "upper" }                             // its full name is "<plugin id>/upper"
    fn title(&self) -> String { "Upper-case text".into() }
    fn formats(&self) -> Vec<String> { vec!["txt".into()] }     // file extensions, or "<family>.<ext>"
    fn produces(&self) -> String { "text".into() }               // the main asset type
    fn version(&self) -> String { "1".into() }                   // change it and old imports are offered again

    fn probe(&self, file: &Path, _format: &str) -> Result<Probe> {   // optional and cheap: is this a file for me?
        Ok((!std::fs::read(file)?.iter().take(512).any(|byte| *byte == 0)).into())
    }

    fn import_file(&self, job: &mut ImportJob) -> Result<()> {
        let text = std::fs::read_to_string(&job.file)?;
        job.write_as(".txt", text.to_uppercase(), "text", true)?;   // <into>/<item name>.txt, named in the answer
        if text.is_empty() {
            job.warn("the file is empty");
        }
        Ok(())
    }
}

pub fn plugin() -> Plugin<()> {
    Plugin::new(()).importer(Upper)
}

fn main() {
    plugin().run()
}
