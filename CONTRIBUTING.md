# Contributing to Forma

Forma is a local vector design editor with a Rust core and a stdio MCP server. The first public version is an alpha. Reports from Windows and Linux are especially helpful.

## Run the application

Install stable Rust 1.92 or newer, a C compiler, and the platform packages listed in the README. Run these commands from the source directory.

```sh
cargo run --release --locked
```

For UI work, use the development launcher. It reloads files in `ui/` and preserves the workspace. Rust changes require a rebuild.

```sh
./scripts/dev.sh
```

Use a temporary data directory for destructive experiments.

```sh
FORMA_HOME="$PWD/test-results/workspace" ./scripts/dev.sh
```

In PowerShell, set `$env:FORMA_HOME` before starting `cargo run --release --locked --features live -- --dev`.

## Verify a change

```sh
cargo fmt --all --check
cargo clippy --all-targets --locked -- -D warnings
cargo test --release --locked
cargo test --release --locked --no-default-features
npm ci
npm test
```

The navigation test expects a release executable in `target/release`. Set `CARGO_TARGET_DIR` if the build uses a different directory. To test a packaged application, pass its executable to `node tests/navigation.cjs /path/to/forma`.

Tests create disposable workspaces. The SQLite backup regression exercises a live WAL database, embedded images, recovery into a separate project, reopening, and undo.

## Working in the codebase

| Area | Source |
| --- | --- |
| Document validation and operations | `src/model.rs` |
| Layout and components | `src/layout.rs`, `src/components.rs` |
| Curves and Boolean operations | `src/geometry.rs` |
| SVG scene, PNG, CSS and HTML | `src/render.rs` |
| SQLite revisions and project library | `src/storage.rs` |
| SQLite snapshots | `src/backup.rs` |
| Native event loop and serialized database worker | `src/desktop.rs` |
| MCP transport and tools | `src/mcp.rs` |
| Editor and project navigation | `ui/editor.js`, `ui/library.js` |

Keep storage operations transactional. Existing `.forma` documents and databases are part of the compatibility surface. When changing their interpretation, check an older fixture and cover the affected behaviour with a regression test. Avoid storing large image data repeatedly in the revision history.

Performance measurements can use the actual bridge with a generated workspace.

```sh
python3 scripts/benchmark.py target/release/forma --layers 1000 5000 10000
```

These numbers include request serialization, database work, and scene generation. They exclude browser layout, painting, and pointer latency. Include the operating system, CPU, build profile, layer count, and image sizes when sharing a result.

## Reports and pull requests

For a bug report, include the Forma version, operating system, steps, expected result, and actual result. A small `.forma` file that reproduces the problem is helpful when you can share it. Remove personal data before attaching a workspace or database.

Describe a pull request in terms of user behaviour and include the checks you ran. State any platform you could not verify. Contributions use the project's MIT license.
