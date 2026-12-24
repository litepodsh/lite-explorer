<div align="center">

<img src="assets/app-icon.png" alt="Lite Explorer icon" width="128" height="128" />

# Lite Explorer

### A calm, native-feeling file explorer for your desktop.

Built with Tauri, SvelteKit, and TypeScript.

**English** · [Español](README.es.md)

![Lite Explorer overview](assets/preview-overview.webp)

</div>

## Less chrome. More room for your files.

Lite Explorer is an experimental desktop file browser with a familiar
macOS-inspired layout: quick navigation, a focused toolbar, and a roomy content
area. Its [built-in CLI and MCP server](#cli-and-mcp-for-agents) give agents
read-only access to local files.

## CLI and MCP for agents

Open a local folder and select **CLI & MCP** next to **Terminal**, or search for
`CLI` in the command palette. Copy a ready-to-run command or choose **Agent prompt**
for instructions that include the executable and folder paths. **Codex MCP** and
**MCP JSON** configure the same operations over stdio.

The desktop executable doubles as the CLI. In the integrated terminal on macOS
or Linux, try `"$LITE_EXPLORER" list --root "$PWD"`. In PowerShell, run
`& $env:LITE_EXPLORER list --root $PWD.Path | Out-String`. No open window
is required when calling the executable from another process.

### Automatic CLI setup

- **Windows** installs `lite-explorer.exe` in the application's `bin` folder and
  adds it to the user or machine `PATH` according to the installation scope.
  Uninstalling removes the entry Lite Explorer added.
- **macOS** offers a system-wide `.pkg` that creates `/usr/local/bin/lite-explorer`.
  With the DMG, copy the app and open it once.
- **Linux** includes `/usr/bin/lite-explorer` in DEB and RPM packages.
  Save the AppImage in its final location and launch it once.

On first launch from a DMG copy or AppImage, the app creates
`~/.local/bin/lite-explorer` and, when needed, appends that directory to
`PATH` in your zsh, bash, fish or sh profile. It preserves existing commands
and skips symlinked profiles. For managed profiles, add the directory manually
or use the absolute path in **CLI & MCP**. To undo per-user setup, remove
the link and the line marked `# Lite Explorer`.

Start a new terminal or restart the agent to pick up the new `PATH`.
Try these examples from a project containing a README.

```sh
lite-explorer --help --json
lite-explorer list --root "$PWD"
lite-explorer search --root "$PWD" readme
lite-explorer info --root "$PWD" README.md
lite-explorer read --root "$PWD" README.md
```

- Pass an absolute folder to `--root` and relative paths for items. Use `--`
  before names starting with a dash. Hidden files are included.
- `list [folder]` returns up to 200 entries. Pass `--offset` with the returned
  `nextOffset` until it is null. `search <query> [folder]` matches names
  recursively, ignoring case, up to 200 matches or 20,000 entries.
- `info` returns kind, size and modification time. `read` returns up to 64 KiB
  of UTF-8 text. Check `truncated` for both reading and searching.
- File commands print one JSON object to stdout on success (exit 0). Errors
  go to stderr as JSON (exit 1 for operation failures, 2 for invalid arguments).

The root applies per invocation. An agent with shell access can choose another
root. For a fixed folder, give the client only the MCP connection started with
`lite-explorer mcp --root "$PWD"`. Choose a folder without secrets.

## Highlights

### Command palette

Press <kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>P</kbd> and type. One search box finds
commands, folders by path, quick-access places, favorites, locations, and
recent folders, so you rarely need to reach for the mouse.

### Transfer clipboard and Activity drawer

Copy (<kbd>⌘</kbd> <kbd>C</kbd>) or cut (<kbd>⌘</kbd> <kbd>X</kbd>) files into
the transfer clipboard, then paste (<kbd>⌘</kbd> <kbd>V</kbd>) them wherever
you go next. Every long-running job lands in the Activity drawer: copies,
moves, deletes, archive extraction and compression, uploads, and downloads.
Filter jobs by **All**, **Active**, **Done**, or **Failed**, and follow their
progress without blocking the window.

### Overview

See your disk at a glance: total capacity, free space, mounted volumes, what
is using your home folder, and your Trash.

### And more

- Tabs and a second pane for side-by-side browsing
- Built-in preview for code, Markdown, CSV, PDF, and images
- Standard or yazi-style keyboard shortcuts
- Collapsible, resizable sidebar with favorites, locations, and tags
- Dark, keyboard-friendly interface

<div align="center">

![Lite Explorer file list with the preview panel](assets/preview-files.webp)

</div>

## Install on macOS

Choose the [Apple Silicon or Intel build](https://github.com/litepodsh/lite-explorer/releases/latest).
For a personal installation, open the DMG and drag the app to `~/Applications`.
For all users, run the PKG with administrator privileges. The app uses a
self-signed certificate. The PKG is unsigned and Apple has not notarized these downloads.

## Development

```bash
cd apps/desktop

# List available just recipes
just

# Install dependencies
just install

# Run development server
just dev
```

## Stack

Tauri 2 · SvelteKit · TypeScript

## Origins

Lite Explorer is an extraction of several tools built before it:

- An interface for connecting to **S3** and **SMB**. Projects like
  [Nicebucket](https://github.com/nicebucket-org/nicebucket) did not save the
  connections you made, so you had to re-enter them every time. That was the
  original motivation for saving and reusing connections here.
- A **SFTP** client, which became the base for the file explorer side.
- A couple of internal tools used in the backoffice at work.

So this was not "vibe-coded". AI was used to port existing code from those
previous projects into this one — which, up to that point, was maybe better
described as *vibe-copied*.

The user interface takes inspiration from macOS **Finder** and
[Spacedrive](https://github.com/spacedriveapp/spacedrive).


## License

[MIT](LICENSE) © 2026 Litepod Studio
