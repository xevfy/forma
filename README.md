# Forma

A local vector design editor with a Rust core and a built-in MCP server. Designers and AI agents work on the same editable documents.

**0.1.0-alpha.3 · MIT · macOS, Windows, Linux**

[Русская документация](README.ru.md) · [Contributing](CONTRIBUTING.md) · [Changes](CHANGELOG.md) · [Validation](docs/VALIDATION.md)

Forma is an early public alpha. The desktop interface currently uses Russian labels. macOS on Apple Silicon has been exercised locally. The repository includes CI jobs for Apple Silicon, Intel macOS, Windows, and Linux.

## What you can do

- Organize local projects in folders, mark favourites, and work across tabs.
- Draw frames, text, paths, shapes, images, and masks.
- Use row, column, wrapping, and basic grid layouts.
- Create component variants, edit local instance overrides, and share text styles within a file.
- Insert a component from another project, with its variants and dependencies.
- Preview simple click-through prototypes.
- Import editable SVG and embedded PNG, JPEG, GIF, or WebP images.
- Save portable `.forma` documents and export SVG, PNG, CSS, or HTML.
- Give an MCP client access to the same projects and see its edits in the editor.
- Choose a light, dark, or system theme. The bundled Inter UI font is shared across platforms.

Projects and revision history live in a local SQLite database. The application uses the system webview. Node.js is needed only for development tests.

![Forma editor showing the included Alto sample](docs/images/editor.png)

## Downloads

Release assets include a per-user Windows `.exe` installer and portable ZIP, Linux AppImage and tar archives, and macOS application bundles. The Windows build uses WebView2 Runtime. AppImage packages GTK and WebKit with their helper processes. Linux compatibility still depends on the system graphics stack and glibc version.

## Build and run

Install stable Rust 1.92 or newer with Cargo and a C compiler.

On macOS, install the Xcode command-line tools. On Windows, install the Visual Studio C++ build tools and WebView2 Runtime. On Ubuntu 24.04, install the desktop dependencies.

```sh
sudo apt-get update
sudo apt-get install -y pkg-config libgtk-3-dev libwebkit2gtk-4.1-dev libxdo-dev libwayland-dev libxkbcommon-dev libssl-dev fonts-dejavu-core
```

Run from the source directory.

```sh
cargo run --release --locked
```

For a server-only build, use `cargo build --release --locked --no-default-features`. Start the resulting executable with `--mcp`.

Package a desktop executable using the platform script.

| Platform | Command | Output |
| --- | --- | --- |
| macOS | `./scripts/macos.sh` | `dist/Forma.app` |
| Windows PowerShell | `./scripts/windows.ps1` | `dist/Forma.exe` |
| Linux | `./scripts/linux.sh` | `dist/forma` |

The Linux executable uses the GTK and WebKit libraries installed on its host. The Windows executable uses WebView2.

## Connect an AI client

Open **MCP** and choose Codex, OpenCode, Claude Code, Cursor, VS Code or another stdio client. Forma shows the command or JSON to copy for that client.

The system tray or macOS menu bar icon opens the editor, projects and MCP setup. It also offers Hide and Quit. On Linux, the desktop panel needs StatusNotifierItem support.

Forma exposes eight stdio MCP tools.

| Tool | Purpose |
| --- | --- |
| `list_files` | Find local projects |
| `create_file` | Create a project |
| `design_guide` | Read the document model and operations |
| `read_design` | Read layers and the current revision |
| `apply_design` | Apply an atomic batch with a revision check |
| `render_design` | Render a frame or layer |
| `export_design` | Export a document or layer |
| `undo_design` | Undo a revision |

For Codex, point to the installed application executable.

```sh
codex mcp add forma -- "/absolute/path/to/forma" --mcp
```

For a macOS application bundle, the executable is `/absolute/path/Forma.app/Contents/MacOS/forma`.

For other MCP clients, configure a stdio server.

```json
{
  "mcpServers": {
    "forma": {
      "command": "/absolute/path/to/forma",
      "args": ["--mcp"]
    }
  }
}
```

Ask the agent to call `design_guide` and `read_design` before editing. `apply_design` checks the supplied revision and commits the batch as one operation. Read the updated revision after a conflict. The editor notices external changes while idle.

Select one project in **MCP** to limit that connection's tools to the chosen file. The generated command uses `--mcp --file ID`. **Проверить сервер** launches Forma over stdio and checks the handshake, tools and project list. A client with workspace scope can read and write every local project. Set `FORMA_HOME` in the MCP server environment to use a separate workspace.

### Responsive HTML export

Export an auto-layout frame with `fillW` enabled to produce a frame that adjusts to the viewport. Wrapped rows, flexible children, minimum widths and height-to-content are preserved in the HTML. An MCP client can set `exportTag` and `exportLabel` for semantic markup. Use `exportFilter: {target, value}` on buttons and `exportCategory` on the target's direct children for category filtering. The reserved filter value `all` resets the list.

## Animation

Open the clock button to show the timeline. Drag the top edge to adjust its height. Use **−** and **+** to zoom time, or click the percentage to fit the duration. Select a layer and use **Key** to capture its values. Set the time and adjust properties in the inspector to animate position, size, rotation, opacity, fill opacity, colour, corner radius, stroke width, font size and blur.

Click a diamond to edit its easing or exact time. Shift-click selects additional keys. Drag the selection to retime it, with Shift snapping to 100 ms. Use Delete, Backspace or the trash button to remove selected keys. Copy and paste an individual key with Ctrl+C and Ctrl+V (⌘ on Mac). The curve editor sets custom Bézier easing. On the paused timeline, move, resize or rotate a layer on the canvas to record its pose. The loop button repeats playback.

The Prototype tab supports Instant, Fade, Slide and Smart Animate transitions, with duration and easing controls. Smart Animate matches sibling layers with the same name and type. Unmatched layers fade. Geometry morphing between different vector paths is outside this version.

The timeline export button saves a selected frame as GIF or MP4. GIF encoding is built in. MP4 requires an FFmpeg executable in PATH with the libx264 encoder. Export supports 15, 30 and 60 FPS. The export and preview use the same keyframe sampler. A sample project is included in `examples/animation.forma`.

## Files and backups

Open **Forma → Оформление** to choose **Как в системе**, **Светлая**, or **Тёмная**. The choice is saved in the workspace. Interface themes affect the editor chrome and the default workspace background. Document fills, explicit canvas colours, images, and exports retain their values.

Use **Импорт** or **⌘O** to open the system file picker. On Windows and Linux use Ctrl. A `.forma` file opens as a separate project. SVG import shows a preview and creates editable layers.

Automatic SQLite snapshots run on the first opening of an existing database each UTC day. A running desktop app checks hourly for the next daily snapshot. Forma retains the seven most recent daily snapshots and three manual snapshots. A snapshot includes the database's committed WAL data, revision history, images, and workspace preferences.

Open **Резервные копии** from the main menu or project library. **Создать копию сейчас** creates a snapshot. Choose a snapshot and press **Восстановить** beside a project to open a restored copy in a new tab.

| System | Default data directory |
| --- | --- |
| macOS | `~/Library/Application Support/FormaStudio` |
| Windows | `%LOCALAPPDATA%\FormaStudio` |
| Linux | `$XDG_DATA_HOME/FormaStudio` or `~/.local/share/FormaStudio` |

Snapshots live in the `backups` subdirectory. `FORMA_HOME` overrides the data directory.

To recover an entire workspace from a snapshot, first quit Forma and its MCP processes. Preserve the existing data directory as a separate copy. In a fresh data directory, place the snapshot at `studio.sqlite3` and start Forma with `FORMA_HOME` pointing there. This also restores the recorded undo history.

## Development

```sh
./scripts/dev.sh
```

The development build reloads files in `ui/` and keeps the current workspace. Rust changes need a rebuild. A separate data directory helps isolate experiments.

```sh
FORMA_HOME="$PWD/test-results/workspace" ./scripts/dev.sh
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for tests and the code map. CI runs Rust checks and UI navigation tests on each configured platform.

## Current limits

The model validates each committed edit and renders the page. The editor replaces changed SVG branches and retains the others when the layer order stays the same. Large SVG trees and image-heavy projects can consume substantial CPU and memory. The bridge benchmark under `scripts/benchmark.py` measures core operations independently of browser rendering.

Documents support up to 50,000 nodes, 64 MB of layer JSON, and a separate embedded image resource table. Operation batches support up to 5,000 operations. PNG output supports 40 million pixels and a maximum side of 16,384 pixels.

Cloud collaboration, automatic sync of shared libraries, a plugin ecosystem, multidimensional variant properties and advanced prototyping are future work. HTML and CSS exports approximate supported layout properties. The file format may evolve during the alpha.

## License

Forma uses the [MIT license](LICENSE). Lucide icons retain their [upstream license](ui/LUCIDE-LICENSE). The bundled Inter font uses the [SIL Open Font License](ui/INTER-LICENSE).

