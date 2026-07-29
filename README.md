# Reading Progress and Bookmarks

[简体中文](https://github.com/IronUnicorn66/reading-progress-bookmarks/blob/main/README.zh-CN.md)

An Obsidian desktop plugin that remembers reading positions and keeps one quick bookmark per Markdown or PDF file.

Version 1.0.0 has been verified with Markdown and PDF files on Obsidian 1.12.7 for macOS. Windows and Linux testing is still welcome.

## Features

### Markdown

- Works in Reading view, Live Preview, and Source mode.
- Shows progress, current line, total lines, and bookmark position in the status bar.
- Restores by line when possible, so small document edits do not immediately invalidate a saved position.
- Highlights the bookmarked paragraph.
- Lets heading and block links take precedence over saved progress.

### PDF

- Works with Obsidian's built-in PDF viewer and is designed to coexist with PDF++.
- Stores the current page, total pages, and offset within the page.
- Highlights the bookmarked page.
- Lets `#page=` links take precedence over saved progress.
- Stops automatic restore attempts as soon as the user starts scrolling.

### Shared behavior

- Resumes the most recent reading position on ordinary opens.
- Keeps one quick bookmark per file.
- Can restart from the top once after a configurable completion threshold is reached.
- Can optionally reuse an already open tab for the same file. This is off by default.
- Moves stored state when a file is renamed and removes it when a file is deleted.
- Coalesces scroll measurements into one animation frame and persists them with a 1.5-second debounce.

## Commands and status bar

Click the reading status, or focus it with the keyboard and press `Enter` or `Space`, to open the action menu.

The command palette provides actions to:

- Add or update the bookmark at the current position.
- Go to the current file's bookmark.
- Remove the current file's bookmark.
- Reset reading progress without deleting the bookmark.

The interface follows Obsidian's locale for English and Simplified Chinese. Other locales use English.

## Privacy and local data

The plugin does not modify Markdown content, frontmatter, or PDF files. Reading state is stored in:

`<Vault>/.obsidian/plugins/reading-progress-bookmarks/data.json`

Local debug logging is off by default. When enabled, JSON Lines are written to `debug.log`, with one rotated backup at `debug.log.1`. Logs may contain vault-relative file paths, view types, workspace events, and plugin settings. They exclude note content, selections, API keys, cookies, and account credentials.

Use **Settings → Reading Progress and Bookmarks → Delete debug logs** to remove both log files. Disabling logging only stops future writes.

## Installation

Install **Reading Progress and Bookmarks** from **Settings → Community plugins → Browse** in Obsidian.

### Manual installation

1. Download `main.js`, `manifest.json`, and `styles.css` from the [latest release](https://github.com/IronUnicorn66/reading-progress-bookmarks/releases/latest).
2. Create `<Vault>/.obsidian/plugins/reading-progress-bookmarks/`.
3. Copy the three files into that directory.
4. Reload Obsidian and enable **Reading Progress and Bookmarks** under **Settings → Community plugins**.

## Development

Requires Node.js 20 or later.

```shell {.line-numbers}
npm install
npm test
npm run lint
npm run build
```

`npm run build` runs TypeScript checks and generates `main.js`.

To publish a release, update the package version with `npm version <version>`, commit the generated manifest changes, then push a tag matching the exact version without a `v` prefix. The release workflow creates a draft GitHub release containing `main.js`, `manifest.json`, and `styles.css`.

## Compatibility and limitations

- Desktop only. The manifest allows macOS, Windows, and Linux; the current verified environment is macOS.
- Pop-out windows have not yet been included in compatibility testing.
- PDF support reads DOM produced by Obsidian's bundled PDF.js viewer because Obsidian does not expose a public PDF View API.
- Obsidian or PDF++ changes to `.pdf-viewer-container` or `.page[data-page-number]` may temporarily affect PDF page detection, restore, or highlighting.
- Double-page layouts, extreme zoom, or unusual page spacing can briefly place the reported page one page away from the toolbar.
- Deep-link protection depends on Obsidian retaining navigation targets in the leaf view state.

## Reporting a bug

Open a GitHub issue with the Obsidian version, operating system, file type, view mode, and reproduction steps. If the issue involves restore timing, enable local debug logging only for the reproduction, review the file paths in the logs, and attach them if you are comfortable sharing those paths.

## License

[MIT](https://github.com/IronUnicorn66/reading-progress-bookmarks/blob/main/LICENSE). Third-party projects consulted during independent development are listed in [UPSTREAM.md](https://github.com/IronUnicorn66/reading-progress-bookmarks/blob/main/UPSTREAM.md).
