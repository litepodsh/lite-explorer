<script lang="ts">
  import { dev } from '$app/env';
  import { invoke } from "@tauri-apps/api/core";
  import { open } from "@tauri-apps/plugin-dialog";
  import { isWithinFolder } from "#lib/settings/automatic-sizes.js";
  import { emit } from "@tauri-apps/api/event";
  import { getCurrentWindow } from "@tauri-apps/api/window";
  import { onMount, tick } from "svelte";
  import KeyboardIcon from "@lucide/svelte/icons/keyboard";
  import PaletteIcon from "@lucide/svelte/icons/palette";
  import SlidersHorizontalIcon from "@lucide/svelte/icons/sliders-horizontal";
  import WrenchIcon from "@lucide/svelte/icons/wrench";
  import WindowControls from "#lib/components/custom/titlebar/window-controls.svelte";
  import { ConfirmHost, DialogSwitch, confirmation } from "#lib/components/custom/dialog/index.js";
  import SegmentedControl from "#lib/settings/segmented-control.svelte";
  import ThemePicker from "#lib/settings/theme-picker.svelte";
  import TerminalPicker, { type TerminalOption } from "#lib/settings/terminal-picker.svelte";
  import { settings } from "#lib/settings/settings.svelte.js";
  import { detectTerminals, type TerminalInfo } from "#lib/file-ops/open.js";
  import { analytics } from "#lib/analytics/analytics.svelte.js";
  import type { ChordTimeout, Elevation, KeyboardMode, Radius, TerminalApp, Theme, WindowControlsMode } from "#lib/settings/settings.js";
  import { settingsKeyAction } from "#lib/settings/settings-keys.js";
  import { eventToken, toKeyPlatform } from "#lib/keyboard/keys.js";
  import { platformState } from "#lib/state/platform.svelte.js";

  settings.load();

  const sections = [
    { id: "keyboard", label: "Keyboard", icon: KeyboardIcon },
    { id: "appearance", label: "Appearance", icon: PaletteIcon },
    { id: "general", label: "General", icon: SlidersHorizontalIcon },
    { id: "advanced", label: "Advanced", icon: WrenchIcon },
  ] as const;
  type SectionId = (typeof sections)[number]["id"];

  let active = $state<SectionId>("keyboard");
  let platform = $state<"macos" | "windows" | "linux" | "unknown">("unknown");
  let navButtons = $state<HTMLButtonElement[]>([]);
  let sizePathError = $state("");
  let choosingSizePath = $state(false);
  let terminals = $state<TerminalInfo[]>([]);
  const current = $derived(settings.current);

  /** System default and Custom are always offered; the rest comes from detection. */
  const terminalOptions = $derived.by<TerminalOption[]>(() => {
    const options: TerminalOption[] = [
      { id: "system", name: "System default", icon: null },
      ...terminals.map((terminal) => ({ id: terminal.id, name: terminal.name, icon: terminal.icon })),
      { id: "custom", name: "Custom…", icon: null },
    ];
    if (!options.some((option) => option.id === current.terminalApp)) {
      options.splice(options.length - 1, 0, { id: current.terminalApp, name: current.terminalApp, icon: null });
    }
    return options;
  });

  onMount(() => {
    void analytics.load();
    void detectTerminals().then((detected) => terminals = detected).catch(() => {});

    void invoke<string>("os_detection").then((detected) => {
      platform = detected as typeof platform;
      platformState.current = platform;
      document.documentElement.dataset.platform = detected;
    });
    return settings.listen();
  });

  async function selectSection(index: number, focus = true) {
    active = sections[index].id;
    if (!focus) return;
    await tick();
    navButtons[index]?.focus();
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.defaultPrevented || confirmation.open) return;
    const token = eventToken(event);
    if (!token) return;
    const target = event.target instanceof Element ? event.target : null;
    const action = settingsKeyAction(token, {
      platform: toKeyPlatform(platform),
      mode: current.keyboardMode,
      inNav: Boolean(target?.closest("[data-settings-nav]")),
      sectionCount: sections.length,
    });
    if (!action) return;
    event.preventDefault();
    if (action.kind === "close") void getCurrentWindow().close();
    else if (action.kind === "section") void selectSection(action.index);
    else {
      const index = sections.findIndex((section) => section.id === active);
      void selectSection((index + action.delta + sections.length) % sections.length);
    }
  }

  async function addSizePath() {
    choosingSizePath = true;
    sizePathError = "";
    try {
      const selected = await open({ directory: true, multiple: true, title: "Automatically calculate folder sizes" });
      if (!selected) return;
      const paths = [...settings.current.automaticSizePaths];
      for (const path of typeof selected === "string" ? [selected] : selected) {
        if (!paths.some((existing) => isWithinFolder(path, existing) && isWithinFolder(existing, path))) {
          paths.push(path);
        }
      }
      settings.set("automaticSizePaths", paths);
    } catch (error) {
      sizePathError = `Couldn’t choose a folder: ${String(error)}`;
    } finally {
      choosingSizePath = false;
    }
  }

  function confirmReset() {
    confirmation.ask({
      title: "Reset all settings?",
      description: "Keyboard, General and Advanced settings go back to their defaults. Window and column sizes stay as they are.",
      confirmLabel: "Reset",
      pendingLabel: "Resetting…",
      variant: "destructive",
      onconfirm: () => settings.reset(),
    });
  }
</script>

<svelte:head><title>Settings - Lite Explorer</title></svelte:head>
<svelte:window onkeydown={handleKeydown}></svelte:window>

<div class="settings-window" data-platform={platform}>
  <header class="settings-titlebar" data-tauri-drag-region>
    <span class="settings-title" data-tauri-drag-region>Settings</span>
    {#if platform === "windows" || platform === "linux"}
      <WindowControls platform={platform} />
    {/if}
  </header>

  <div class="settings-body">
    <nav class="settings-nav" aria-label="Settings sections" data-settings-nav>
      {#each sections as section, index (section.id)}
        <button
          bind:this={navButtons[index]}
          type="button"
          aria-current={active === section.id ? "page" : undefined}
          tabindex={active === section.id ? 0 : -1}
          onclick={() => void selectSection(index, false)}>
          <section.icon class="size-4" />
          <span>{section.label}</span>
        </button>
      {/each}
    </nav>

    <main class="settings-content">
      {#if active === "keyboard"}
        <h1>Keyboard</h1>
        <div class="card"><div class="card-core">
            <SegmentedControl
              label="Keyboard mode"
              description="Yazi mode adds single keys like j, k and g g. Not recommended with a screen reader."
            options={[{ value: "standard", label: "Standard" }, { value: "yazi", label: "Yazi" }]}
              value={current.keyboardMode}
            onchange={(value) => settings.set("keyboardMode", value as KeyboardMode)} />
            <DialogSwitch
              label="Show which-key popup"
              description="Lists the keys that can follow while you type a chord."
              checked={current.showWhichKey}
            onchange={(checked) => settings.set("showWhichKey", checked)} />
            <SegmentedControl
              label="Chord timeout"
              description="Time to type the second key of a chord."
            options={[{ value: 1000, label: "1 s" }, { value: 1500, label: "1.5 s" }, { value: 3000, label: "3 s" }]}
              value={current.chordTimeoutMs}
            onchange={(value) => settings.set("chordTimeoutMs", value as ChordTimeout)} />
        </div></div>
        <div class="card"><div class="card-core reset-row">
            <div>
              <span class="reset-label">All keyboard shortcuts</span>
              <p>Opens the searchable shortcuts list in the main window.</p>
            </div>
          <button type="button" class="secondary-button" onclick={() => void emit("open-shortcuts")}>View shortcuts</button>
        </div></div>
      {:else if active === "appearance"}
        <h1>Appearance</h1>
        <div class="card"><div class="card-core">
          <ThemePicker
            value={current.theme}
            onchange={(value) => settings.set("theme", value as Theme)} />
          <DialogSwitch
            label="Use system appearance"
            description="Follows your system light or dark setting, flipping inside the selected theme pair. Turn off to pin one theme."
            checked={current.themeMode === "system"}
            onchange={(checked) => settings.set("themeMode", checked ? "system" : "manual")} />
        </div></div>
        <div class="card"><div class="card-core">
          <SegmentedControl
            label="Corner style"
            description="Changes the shape of controls and surfaces."
            options={[{ value: "compact", label: "Compact" }, { value: "soft", label: "Soft" }, { value: "round", label: "Round" }]}
            value={current.radius}
            onchange={(value) => settings.set("radius", value as Radius)} />
          <SegmentedControl
            label="Surface depth"
            description="Controls elevation throughout the interface."
            options={[{ value: "flat", label: "Flat" }, { value: "soft", label: "Soft" }, { value: "lifted", label: "Lifted" }]}
            value={current.elevation}
            onchange={(value) => settings.set("elevation", value as Elevation)} />
          <DialogSwitch
            label="Paper texture"
            description="Adds a subtle static grain. Disabled when reduced transparency is requested."
            checked={current.texture === "paper"}
            onchange={(checked) => settings.set("texture", checked ? "paper" : "none")} />
          <DialogSwitch
            label="Reduce visual effects"
            description="Turns off backdrop blur and animations to use less GPU and CPU."
            checked={current.reduceEffects}
            onchange={(checked) => settings.set("reduceEffects", checked)} />
        </div></div>
      {:else if active === "general"}
        <h1>General</h1>
        <div class="card"><div class="card-core">
            {#if platform === "windows" || platform === "linux"}
              <div class="field">
                <div class="field-copy">
                  <label for="settings-window-controls">Window controls</label>
                  <p>Automatic reveals controls on hover in Hyprland and shows them elsewhere. Keyboard focus also reveals them.</p>
                </div>
                <select
                  id="settings-window-controls"
                  value={current.windowControls}
                onchange={(event) => settings.set("windowControls", event.currentTarget.value as WindowControlsMode)}>
                  <option value="automatic">Automatic</option>
                  <option value="visible">Always visible</option>
                  <option value="hover">Reveal on hover</option>
                  <option value="hidden">Hidden</option>
                </select>
              </div>
            {/if}
            <DialogSwitch
              label="Show hidden files"
              checked={current.showHiddenFiles}
            onchange={(checked) => settings.set("showHiddenFiles", checked)} />
            <DialogSwitch
              label="Show folders before files"
              description="Keeps folders at the top of every list, whatever the sort column or direction."
              checked={current.foldersFirst}
            onchange={(checked) => settings.set("foldersFirst", checked)} />
            <DialogSwitch
              label="Automatically calculate folder sizes in Home"
              description="Calculate recursive folder sizes whenever you open your user folder or any folder inside it. Keeps your current sort order."
              checked={current.automaticSizesInHome}
            onchange={(checked) => settings.set("automaticSizesInHome", checked)} />
            <div class="size-paths">
              <div class="reset-row size-paths-heading">
                <div>
                  <span class="reset-label">Other folders with automatic sizes</span>
                  <p>Includes subfolders. File sizes are always shown, regardless of these settings.</p>
                </div>
              <button type="button" class="secondary-button" disabled={choosingSizePath} onclick={() => void addSizePath()}>Add folder…</button>
              </div>
              {#each current.automaticSizePaths as path (path)}
                <div class="size-path-row">
                  <span class="size-path" title={path}>{path}</span>
                <button type="button" class="secondary-button" aria-label={`Remove ${path}`} onclick={() => settings.set("automaticSizePaths", current.automaticSizePaths.filter((item) => item !== path))}>Remove</button>
                </div>
              {/each}
            {#if sizePathError}<p class="size-path-error" role="alert">{sizePathError}</p>{/if}
            </div>
            <DialogSwitch
              label="Send anonymous crash reports and usage statistics"
              description={analytics.locked
                ? "Enabled while Lite Explorer is before 1.0. Anonymized and only used to fix crashes and see which features get used on each operating system."
                : "Anonymized and only used to fix crashes and see which features get used on each operating system."}
              checked={analytics.enabled || analytics.locked}
              disabled={analytics.locked}
            onchange={(checked) => void analytics.setEnabled(checked)} />
            <SegmentedControl
              label="View for new tabs"
            options={[{ value: "list", label: "List" }, { value: "grid", label: "Icons" }]}
              value={current.defaultViewMode}
            onchange={(value) => settings.set("defaultViewMode", value as "list" | "grid")} />
            <DialogSwitch
              label="Open preview in new panes"
              checked={current.previewOpenByDefault}
            onchange={(checked) => settings.set("previewOpenByDefault", checked)} />
            <SegmentedControl
              label="Pane layout"
            options={[{ value: "row", label: "Side by side" }, { value: "column", label: "Stacked" }]}
              value={current.panesLayout}
            onchange={(value) => settings.set("panesLayout", value as "row" | "column")} />
            {#if platform === "macos"}
              <DialogSwitch
                label="Swipe to navigate"
                description="Swipe on the trackpad to go back and forward in the open folder, with a drag-follow animation."
                checked={current.swipeNavigation}
              onchange={(checked) => settings.set("swipeNavigation", checked)} />
            {/if}
            <TerminalPicker
              label="Terminal"
              description="App opened by “Open Terminal Here”. Detected from what's installed."
              options={terminalOptions}
              value={current.terminalApp}
            onchange={(id) => settings.set("terminalApp", id)} />
            {#if current.terminalApp === "custom"}
              <div class="field">
                <div class="field-copy">
                  <label for="settings-terminal-command">Command</label>
                <p>Use <code>{'{path}'}</code> for the focused folder.</p>
                </div>
                <input
                  id="settings-terminal-command"
                  type="text"
                  value={current.terminalCommand}
                  placeholder={"kitty --directory {path}"}
                  spellcheck="false"
                onchange={(event) => settings.set("terminalCommand", event.currentTarget.value)} />
              </div>
            {/if}
        </div></div>
      {:else}
        <h1>Advanced</h1>
        <div class="card"><div class="card-core">
            <DialogSwitch
              label="Show FPS meter"
              checked={current.showFps}
            onchange={(checked) => settings.set("showFps", checked)} />
            {#if dev}
              <DialogSwitch
                label="Show prototype switcher"
                description="Development builds only."
                checked={current.prototypeSwitcher}
              onchange={(checked) => settings.set("prototypeSwitcher", checked)} />
            {/if}
        </div></div>
        <div class="card"><div class="card-core reset-row">
            <div>
              <span class="reset-label">Reset settings</span>
              <p>Restores every setting on this page to its default.</p>
            </div>
          <button type="button" class="reset-button" onclick={confirmReset}>Reset…</button>
        </div></div>
      {/if}
    </main>
  </div>
</div>
<ConfirmHost />

<style>
  :global(html),
  :global(body) {
    height: 100%;
    background: var(--app-bg);
  }
  .settings-window {
    display: flex;
    height: 100vh;
    flex-direction: column;
    background: var(--app-bg);
    color: var(--app-fg);
  }
  .settings-titlebar {
    position: relative;
    display: flex;
    height: 44px;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    border-bottom: 1px solid var(--app-border);
    background: color-mix(in srgb, var(--app-surface) 88%, transparent);
    backdrop-filter: blur(20px) saturate(125%);
  }
  /* Same height as the main window toolbar, so the traffic lights at y 27 sit centered. */
  .settings-window[data-platform="macos"] .settings-titlebar {
    height: 52px;
  }
  .settings-window:not([data-platform="macos"]) .settings-titlebar {
    justify-content: space-between;
    padding-left: 14px;
  }
  .settings-title {
    color: var(--app-fg-muted);
    font-size: 13px;
    font-weight: 600;
  }
  .settings-body {
    display: flex;
    min-height: 0;
    flex: 1;
  }
  .settings-nav {
    display: flex;
    width: 176px;
    flex-shrink: 0;
    flex-direction: column;
    gap: 2px;
    padding: 12px 8px;
    border-right: 1px solid var(--app-border);
  }
  .settings-nav button {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 10px;
    border: 0;
    border-radius: calc(var(--app-radius) - 4px);
    background: transparent;
    color: var(--app-fg-muted);
    font-size: 13px;
    text-align: left;
    transition: background-color 180ms cubic-bezier(0.32, 0.72, 0, 1);
  }
  .settings-nav button:hover {
    background: color-mix(in srgb, var(--app-fg) 6%, transparent);
  }
  .settings-nav button[aria-current="page"] {
    background: var(--app-accent);
    color: var(--app-accent-fg);
  }
  .settings-nav button:focus-visible {
    outline: 2px solid var(--app-accent);
    outline-offset: 1px;
  }
  .settings-content {
    min-width: 0;
    flex: 1;
    overflow-y: auto;
    padding: 20px 24px 28px;
  }
  h1 {
    margin: 0 0 12px;
    color: var(--app-fg);
    font-size: 15px;
    font-weight: 600;
  }
  .card {
    margin-bottom: 12px;
    padding: 4px;
    border-radius: var(--app-radius);
    background: color-mix(in srgb, var(--app-fg) 4%, transparent);
    box-shadow: 0 0 0 1px var(--app-border);
  }
  .card-core {
    display: flex;
    flex-direction: column;
    gap: 16px;
    padding: 14px 16px;
    border-radius: calc(var(--app-radius) - 4px);
    background: var(--app-surface);
    box-shadow:
      inset 0 1px 0 var(--app-inset-highlight),
      var(--app-shadow);
  }
  .reset-row {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
  }
  .reset-label {
    color: var(--app-fg);
    font-size: 13px;
    font-weight: 500;
  }
  .reset-row p {
    margin: 3px 0 0;
    color: var(--app-fg-muted);
    font-size: 12px;
  }
  .reset-button {
    flex-shrink: 0;
    padding: 5px 12px;
    border: 0;
    border-radius: var(--radius-md);
    background: color-mix(in srgb, var(--app-danger) 16%, transparent);
    color: var(--app-danger-fg);
    font-size: 12px;
    font-weight: 500;
    transition: background-color 180ms cubic-bezier(0.32, 0.72, 0, 1);
  }
  .reset-button:hover {
    background: color-mix(in srgb, var(--app-danger) 24%, transparent);
  }
  .reset-button:focus-visible {
    outline: 2px solid var(--app-danger);
    outline-offset: 2px;
  }
  .size-paths { display: flex; flex-direction: column; gap: 10px; }
  .size-paths-heading, .size-path-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .size-path-row { padding-top: 8px; border-top: 1px solid var(--app-border); }
  .size-path { min-width: 0; overflow-wrap: anywhere; color: var(--app-fg-muted); font-size: 12px; }
  .size-path-error { color: var(--app-danger-fg); font-size: 12px; }
  .secondary-button {
    flex-shrink: 0;
    padding: 5px 12px;
    border: 0;
    border-radius: calc(var(--app-radius) - 4px);
    background: var(--app-surface-raised);
    color: var(--app-fg);
    font-size: 12px;
    font-weight: 500;
    transition: background-color 180ms cubic-bezier(0.32, 0.72, 0, 1);
  }
  .secondary-button:hover {
    background: color-mix(in srgb, var(--app-surface-raised) 82%, var(--app-fg));
  }
  .secondary-button:focus-visible {
    outline: 2px solid var(--app-accent);
    outline-offset: 2px;
  }
  .field {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }
  .field-copy {
    min-width: 0;
  }
  .field-copy label {
    color: var(--app-fg);
    font-size: 13px;
    font-weight: 500;
  }
  .field-copy p {
    margin: 3px 0 0;
    color: var(--app-fg-muted);
    font-size: 12px;
    line-height: 1.4;
  }
  .field-copy code {
    padding: 1px 4px;
    border-radius: 4px;
    background: var(--app-hover-strong);
    font-size: 11px;
  }
  .field select {
    padding: 5px 8px;
    border: 1px solid var(--app-border);
    border-radius: calc(var(--app-radius) - 4px);
    background: var(--app-input);
    color: var(--app-fg);
    font-size: 12px;
    flex-shrink: 0;
  }
  .field input {
    flex-shrink: 0;
    width: 220px;
    max-width: 220px;
    padding: 5px 8px;
    border: 1px solid var(--app-border);
    border-radius: calc(var(--app-radius) - 4px);
    background: var(--app-input);
    color: var(--app-fg);
    font-size: 12px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  .field select:focus-visible,
  .field input:focus-visible {
    outline: 2px solid var(--app-accent);
    outline-offset: 1px;
  }
  @media (prefers-reduced-motion: reduce) {
    .settings-nav button,
    .reset-button {
      transition: none;
    }
  }
</style>
