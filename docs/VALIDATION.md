# Alpha validation

Recorded on 2026-12-30 for Forma 0.1.0-alpha.1.

| Target | Local verification |
| --- | --- |
| macOS Apple Silicon | Desktop build, Rust tests, UI navigation, MCP SDK, native backup recovery, native save-before-close, light/dark switching, bundled font loading |
| macOS Intel | Cross-target compilation check |
| Windows x64 | Desktop cross-compilation and executable packaging with WebView2Loader.dll. Interactive Windows testing is pending |
| Ubuntu 24.04 ARM64 | Native compilation, Rust tests, UI navigation, recovery tests, an Xvfb desktop startup check through WebKit IPC, and native dark theme and font loading checks |

The CI workflow includes Apple Silicon and Intel macOS, Windows x64, and Ubuntu x64. Local checks do not establish that the GitHub-hosted jobs have run.

## Storage

The backup regression uses a live WAL database. It captures embedded image resources, restores an independent project, reopens a complete snapshot, checks undo, rejects invalid snapshot paths, and checks manual snapshot retention.

A read-only copy of the development workspace's six existing projects was opened, exported, and recovered from a snapshot. All six retained their layer trees and image resources. The original workspace was used only as a read source for that check.

An actual macOS window was closed with a queued edit. The persisted SQLite revision contained that edit. The native appearance check loaded the embedded Inter font, switched both the UI and window theme to dark, persisted the choice, switched back to light, and verified that document JSON stayed identical.

Both native WebKit engines loaded Inter and reported the dark UI surface as `rgb(32, 34, 39)`. The Ubuntu test also verified the native window's dark mode and unchanged document JSON. The virtual X server used software rendering and reported DRI3 and accessibility bus warnings.

## Performance sample

Measured on the development Apple Silicon Mac with release builds and synthetic rectangles through the JSON bridge.

| Layers | Import | Median single-layer edit |
| --- | --- | --- |
| 1,000 | 20 ms | 11 ms |
| 5,000 | 61 ms | 51 ms |
| 10,000 | 128 ms | 104 ms |

The bridge measurement includes JSON, database work, and SVG scene generation. Browser painting and interaction latency are outside this measurement. These figures describe the generated fixture and its development machine.

## Remaining alpha limits

Interactive Windows testing and an actual Intel Mac session are pending. The UI currently uses Russian labels. Native window decorations and file dialogs depend on the operating system. Fonts selected inside design documents depend on the installed fonts. The README lists the current feature and document limits.
