<script lang="ts">
  import { onMount } from "svelte";
  import { invoke } from "@tauri-apps/api/core";
  import { open as choosePath } from "@tauri-apps/plugin-dialog";
  import DialogShell from "#lib/components/custom/dialog/dialog-shell.svelte";
  import DialogButton from "#lib/components/custom/dialog/dialog-button.svelte";
  import CopyIcon from "@lucide/svelte/icons/copy";

  let { open = $bindable(false), initialFolder, windows }: {
    open?: boolean;
    initialFolder: string | null;
    windows: boolean;
  } = $props();

  let executable = $state("");
  let folder = $state<string | null>(null);
  let format = $state<"command" | "json">("command");
  let feedback = $state("");
  let error = $state("");
  const args = $derived(["mcp", "--root", folder ?? ""]);
  const configuration = $derived(executable && folder ? (
    format === "command"
      ? `codex mcp add lite-explorer -- ${[executable, ...args].map(quote).join(" ")}`
      : JSON.stringify({ mcpServers: { "lite-explorer": { command: executable, args } } }, null, 2)
  ) : "");

  function quote(value: string) {
    return `'${windows ? value.replace(/['‘’]/g, "$&$&") : value.replaceAll("'", "'\\''")}'`;
  }

  onMount(() => {
    folder = initialFolder;
    void invoke<string>("mcp_executable").then((path) => executable = path).catch((reason: unknown) => error = String(reason));
  });

  async function chooseFolder() {
    try {
      const next = await choosePath({ directory: true, multiple: false, defaultPath: folder ?? undefined });
      if (typeof next === "string") {
        folder = next;
        feedback = "";
        error = "";
      }
    } catch (reason) { error = String(reason); }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(configuration);
      feedback = "Copied to clipboard";
      error = "";
    } catch {
      feedback = "";
      error = "Couldn’t copy. Select the configuration and copy it manually.";
    }
  }
</script>

<DialogShell bind:open title="Lite Explorer MCP" description="Share a local folder with an MCP client for read-only file access." width={530}>
  <div class="setup">
    <div class="folder-row">
      <div class="folder">
        <span>Shared folder</span>
        <strong title={folder ?? undefined}>{folder ?? "Choose a folder to continue"}</strong>
      </div>
      <DialogButton onclick={chooseFolder}>Choose folder</DialogButton>
    </div>
    <div class="formats" aria-label="Configuration format" role="group">
      <button type="button" aria-pressed={format === "command"} onclick={() => { format = "command"; feedback = ""; }}>Codex command</button>
      <button type="button" aria-pressed={format === "json"} onclick={() => { format = "json"; feedback = ""; }}>MCP JSON</button>
    </div>
    {#if configuration}
      <p class="tip">{format === "command" ? `Paste into ${windows ? "PowerShell" : "a terminal"} to register the server.` : "Add this entry to your client’s MCP configuration."}</p>
      <textarea aria-label="MCP configuration" value={configuration} readonly rows={format === "json" ? 9 : 3}></textarea>
    {/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    {#if feedback}<p class="tip" role="status">{feedback}</p>{/if}
  </div>
  {#snippet footer()}
    <DialogButton onclick={() => open = false}>Done</DialogButton>
    <DialogButton variant="primary" disabled={!configuration} onclick={copy}><CopyIcon class="size-3.5" /> Copy {format === "command" ? "command" : "JSON"}</DialogButton>
  {/snippet}
</DialogShell>

<style>
  .setup { display: grid; gap: 9px; margin-top: 14px; }
  .folder-row { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .folder { display: grid; flex: 1; min-width: 0; gap: 3px; }
  .folder span { font-size: 11px; color: var(--app-fg-muted); }
  .folder strong {
    overflow: hidden;
    color: var(--app-fg);
    font: 12px var(--app-font-mono);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .formats { display: flex; gap: 4px; }
  .formats button {
    padding: 4px 8px;
    border-radius: 4px;
    color: var(--app-fg-muted);
    font-size: 12px;
  }
  .formats button:hover { background: var(--app-hover); }
  .formats button[aria-pressed="true"] { background: var(--app-hover-strong); color: var(--app-fg); }
  .tip, .error { margin: 0; font-size: 12px; color: var(--app-fg-muted); }
  .error { color: var(--app-danger-fg); }
  textarea {
    width: 100%;
    min-width: 0;
    resize: none;
    padding: 8px;
    border: 1px solid var(--app-border);
    border-radius: 4px;
    background: var(--app-input);
    color: var(--app-fg);
    font: 12px/1.5 var(--app-font-mono);
    overflow-wrap: anywhere;
  }
  textarea:focus-visible { outline: 1px solid var(--app-accent); outline-offset: 1px; }
</style>
