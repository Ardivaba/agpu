# Project templates

What "New project" in the editor copies (crates/agpu-editor/src/project.rs, `create`).

- `empty/`: the Empty template: a floor, a sun, a camera and one box with a tiny GPU# component (`Code/Spinner.gs`)
  so Play shows something moving. `{{name}}` in `project.json` and `README.md` becomes the project's name.
- `gitignore`: written as `.gitignore` into every new project (caches and build output).
- `plugins/Editor.gitignore`: written as `Editor/.gitignore` when the project gets editor plugins.

"From example" copies a folder of `examples/` instead (without `.sgpu`, `.git`, build output and package folders:
`SKIP_DIRS` in project.rs). The hello plugins come from `hosts/<eco>/demo/hello-<lang>`. Their packages
are installed by the editor when it first starts them.
