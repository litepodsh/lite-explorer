<script lang="ts">
  import { Channel, invoke } from "@tauri-apps/api/core";
  import { onMount } from "svelte";
  import { Terminal } from "@xterm/xterm";
  import { FitAddon } from "@xterm/addon-fit";
  import "@xterm/xterm/css/xterm.css";
  import XIcon from "@lucide/svelte/icons/x";

  let { path, onClose }: { path: string | null; onClose: () => void } = $props();
  let host: HTMLDivElement;
  let error = $state("");

  onMount(() => {
    const terminal = new Terminal({ cursorBlink: true, fontSize: 13, scrollback: 2000 });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(host);

    function applyTheme() {
      const theme = getComputedStyle(host);
      terminal.options.theme = {
        background: theme.getPropertyValue("--app-input").trim(),
        foreground: theme.getPropertyValue("--app-fg").trim(),
        cursor: theme.getPropertyValue("--app-accent").trim(),
      };
      // The bundled "Commit Mono" web font has no Nerd Font icons (prompt glyphs
      // render as its "404" .notdef box), so prefer an installed Nerd Font.
      terminal.options.fontFamily = `"CommitMono Nerd Font Mono", "Symbols Nerd Font Mono", ${theme.getPropertyValue("--app-font-mono").trim()}`;
      fit.fit();
    }
    applyTheme();
    const appearance = new MutationObserver(applyTheme);
    appearance.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(host);
    terminal.focus();

    let id: string | null = null;
    let disposed = false;
    let finished = false;
    let awaitingId = false;
    let writes = Promise.resolve();

    function acknowledgeOutput() {
      if (disposed) return;
      if (id) void invoke("terminal_output_ready", { id }).catch(() => {});
      else awaitingId = true;
    }
    const output = new Channel<ArrayBuffer>((buffer) => {
      if (disposed) return;
      if (buffer.byteLength === 0) {
        finished = true;
        terminal.writeln("\r\n[Session ended]");
        return;
      }
      terminal.write(new Uint8Array(buffer), acknowledgeOutput);
    });
    const close = (session: string) => void invoke("terminal_close", { id: session }).catch(() => {});
    const resize = (session: string) => void invoke("terminal_resize", {
      id: session, cols: terminal.cols, rows: terminal.rows,
    }).catch(() => {});

    const input = terminal.onData((data) => {
      writes = writes.then(async () => {
        if (!id || disposed || finished) return;
        await invoke("terminal_write", { id, data });
      }).catch((reason: unknown) => { if (!disposed && !finished) error = String(reason); });
    });
    const size = terminal.onResize(() => { if (id && !finished) resize(id); });

    void invoke<string>("terminal_start", { path, cols: terminal.cols, rows: terminal.rows, output })
      .then((session) => {
        if (disposed) close(session);
        else {
          id = session;
          if (awaitingId) acknowledgeOutput();
          if (!finished) resize(session);
        }
      })
      .catch((reason: unknown) => { if (!disposed) error = String(reason); });

    return () => {
      disposed = true;
      if (id) close(id);
      input.dispose();
      size.dispose();
      observer.disconnect();
      appearance.disconnect();
      terminal.dispose();
    };
  });
</script>

<section class="terminal-panel" aria-label="Terminal">
  <header>
    <span class="terminal-title">Terminal</span>
    <span class="terminal-path" title={path ?? "Home folder"}>{path ?? "Home folder"}</span>
    <button type="button" aria-label="Close terminal" title="Close terminal" onclick={onClose}><XIcon /></button>
  </header>
  {#if error}<p role="alert">{error}</p>{/if}
  <div class="terminal-host" data-terminal-input bind:this={host}></div>
</section>

<style>
  .terminal-panel {
    display: flex;
    flex: 0 0 clamp(144px, 29vh, 320px);
    flex-direction: column;
    min-height: 0;
    border-top: 1px solid var(--app-border);
    background: var(--app-input);
  }
  header {
    display: flex;
    flex: 0 0 30px;
    align-items: center;
    gap: 10px;
    min-width: 0;
    padding: 0 8px 0 12px;
    border-bottom: 1px solid var(--app-border);
    background: var(--app-bg);
    font: 11px var(--app-font-mono);
  }
  .terminal-title { color: var(--app-fg); font-weight: 600; }
  .terminal-path {
    flex: 1;
    overflow: hidden;
    color: var(--app-fg-muted);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  button {
    display: grid;
    width: 22px;
    height: 22px;
    place-items: center;
    border-radius: var(--finder-control-radius, 4px);
    color: var(--app-fg-muted);
  }
  button:hover { background: var(--app-hover-strong); color: var(--app-fg); }
  button :global(svg) { width: 14px; height: 14px; }
  .terminal-host { flex: 1; min-height: 0; overflow: hidden; }
  .terminal-host :global(.xterm) { padding: 6px 8px; }
  p { margin: 4px 12px; color: var(--app-danger-fg); font-size: 12px; }
</style>
