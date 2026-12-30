# Changelog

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
