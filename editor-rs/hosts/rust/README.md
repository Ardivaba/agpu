# hosts/rust: the crates.io ecosystem

Rust plugins are compiled programs, one process per plugin: there is no host program here, the SDK inside each
plugin speaks the protocol (`../../sdk/rust/README.md` has everything: surface, files, numbers).

- `demo/hello-rust/`: the contract's demo plugin (uses `heck` from crates.io, pinned in Cargo.lock; shouts through
  `echo-go`). `demo/.cargo/config.toml` points it at the SDK; `demo/target/` is the shared build folder.
- `test/drive.py`: the driver for both compiled ecosystems (`drive.py rust|go [--runs N]`): plays the editor on the
  plugin's stdio, 39 checks, then times one-line edits. Run it through the build lock.
