<script lang="ts">
  import { agentConfiguration, formats } from "./agent-config.js";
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
  let format = $state<typeof formats[number]>("CLI");
  let feedback = $state("");
  let error = $state("");
  const configuration = $derived(agentConfiguration(format, executable, folder, windows));

  onMount(() => {
    folder = initialFolder;
    void invoke<string>("agent_executable").then((path) => executable = path).catch((reason: unknown) => error = String(reason));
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

<DialogShell bind:open title="CLI &amp; MCP for agents" description="List, search, inspect and read files in a local folder. Hidden files are included." width={530}>
  <div class="setup">
    <div class="formats" aria-label="Setup format" role="group">
      {#each formats as option}
        <button type="button" aria-pressed={format === option} onclick={() => { format = option; feedback = ""; }}>{option}</button>
      {/each}
    </div>
    <div class="folder-row">
      <div class="folder">
        <span>Shared folder</span>
        <strong title={folder ?? undefined}>{folder ?? "Choose a folder to continue"}</strong>
      </div>
      <DialogButton onclick={chooseFolder}>Choose folder</DialogButton>
    </div>
    {#if configuration}
      <p class="tip">
        {#if format === "CLI"}
          Run lite-explorer --help --json in a new terminal. This command uses the full path so it also works before PATH refreshes.
        {:else if format === "Agent prompt"}
          Paste into a trusted agent with shell access. It can change the root on later calls.
        {:else if format === "Codex MCP"}
          Paste into {windows ? "PowerShell" : "a terminal"} to register the read-only MCP server.
        {:else}
          Add this entry to your client’s MCP configuration.
        {/if}
      </p>
      <textarea aria-label={format} value={configuration} readonly rows={format === "MCP JSON" || format === "Agent prompt" ? 9 : 3}></textarea>
    {/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    {#if feedback}<p class="tip" role="status">{feedback}</p>{/if}
  </div>
  {#snippet footer()}
    <DialogButton onclick={() => open = false}>Done</DialogButton>
    <DialogButton variant="primary" disabled={!configuration} onclick={copy}><CopyIcon class="size-3.5" /> Copy {format === "MCP JSON" ? "JSON" : format === "Agent prompt" ? "prompt" : "command"}</DialogButton>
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
  .formats { display: flex; flex-wrap: wrap; gap: 4px; }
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
