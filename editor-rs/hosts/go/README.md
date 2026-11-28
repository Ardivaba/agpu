# hosts/go: the Go modules ecosystem

Go plugins are compiled programs, one process per plugin: there is no host program here, the SDK inside each plugin
speaks the protocol (`../../sdk/go/README.md` has everything: surface, files, numbers).

- `demo/hello-go/`: the contract's demo plugin (uses `github.com/dustin/go-humanize`, pinned in go.sum; shouts
  through `echo-node`). `demo/go.work` points it at the SDK.
- The test driver is shared with Rust: `../rust/test/drive.py go [--runs N]`, through the build lock.
