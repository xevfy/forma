# Changelog

## 0.1.0-alpha.3

- Export fill-width auto-layout frames as responsive HTML, with optional semantic tags and category filters.
- Preserve HTML layout declarations, embedded image references, and masked content during export.
- Reuse the committed editor state and replace updated SVG branches while preserving the other layers.
- Test the local MCP server from the setup dialog and scope its tools to one project.
- Group components into variants, share text styles within a project, and copy components with their dependencies between projects.
- Edit keyframe poses on the canvas, select multiple keys, and customize easing with a Bézier curve.

## 0.1.0-alpha.2

- Windows per-user .exe installer and Linux AppImage packaging.
- Configurable prototype transitions, including Smart Animate for matching layer names.
- Resizable timeline with time zoom, draggable keyframes, easing, copy and paste, and loop playback.
- Native tray menu for the editor, projects and MCP setup.
- MCP client setup for Codex, OpenCode, Claude Code, Cursor and VS Code.
- GIF export and MP4 export through an installed FFmpeg executable.
- Shared keyframe evaluation for editor previews, prototype playback and export.

## 0.1.0-alpha.1

- Local projects, project tabs, folder navigation, SVG and image import.
- Editable components, local instance overrides, layout, vector tools, and exports.
- Eight MCP tools work with the same SQLite documents as the editor.
- Database requests and scene generation run on a serialized background worker.
- Daily SQLite snapshots retain seven daily and three manual copies.
- A project can be recovered from a snapshot into a separate tab.
- Snapshot recovery preserves embedded image resources. Complete snapshots also include undo history and workspace preferences.
- The project library shares thumbnail requests that are already in flight.
- The interface respects reduced-motion preferences.
- Light, dark, and system appearance modes persist across sessions. Inter is embedded for the UI, including Latin and Cyrillic glyphs.
- Closing a desktop window waits for queued edits and saves workspace preferences.
- Figma import has been removed.
