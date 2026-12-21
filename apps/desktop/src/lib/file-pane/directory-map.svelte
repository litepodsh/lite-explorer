<script lang="ts">
  import { onDestroy } from "svelte";
  import FolderTreemap from "#lib/components/custom/overview/folder-treemap.svelte";
  import type { TreemapEntry } from "#lib/components/custom/overview/types.js";
  import { summarizeFolders } from "#lib/components/custom/overview/usage.js";
  import { formatSize } from "#lib/components/custom/preview/format.js";
  import { isAppBundle } from "#lib/file-ops/bundles.js";
  import { isPrimaryModifier, platformState } from "#lib/state/platform.svelte.js";
  import type { FilePaneController } from "./controller.svelte.js";

  let { controller, showHidden }: { controller: FilePaneController; showHidden: boolean } = $props();
  let height = $state(0);
  const partial = $derived(controller.sizeScanning || controller.entries.some((entry) => entry.size == null || entry.sizeComplete === false));
  const total = $derived(controller.entries.reduce((sum, entry) => sum + (entry.size ?? 0), 0));
  const summary = $derived(summarizeFolders(
    controller.entries.map((entry) => ({
      name: entry.name,
      path: entry.path,
      is_hidden: entry.is_hidden,
      is_dir: entry.is_directory && !isAppBundle(entry, platformState.current),
      bytes: entry.size ?? 0,
    })),
    total,
    { showHidden, limit: 40 },
  ));

  function lookup(tile: TreemapEntry) {
    const index = controller.entryIndex.get(tile.path);
    return index === undefined ? undefined : controller.entries[index];
  }

  // Wait for a possible double click before navigating away from the tile.
  let pending: ReturnType<typeof setTimeout> | undefined;
  onDestroy(() => clearTimeout(pending));

  function enter(tile: TreemapEntry, event: MouseEvent) {
    clearTimeout(pending);
    const entry = lookup(tile);
    if (!entry) return;
    const primary = isPrimaryModifier(event);
    if (!tile.is_dir || primary || event.shiftKey) {
      controller.clickEntry(entry, { primary, shift: event.shiftKey });
    } else if (event.detail === 0) {
      controller.openEntry(entry);
    } else {
      pending = setTimeout(() => {
        const current = lookup(tile);
        if (current?.is_directory && !isAppBundle(current, platformState.current)) controller.openEntry(current);
      }, 280);
    }
  }

  function open(tile: TreemapEntry) {
    clearTimeout(pending);
    const entry = lookup(tile);
    if (!entry) return;
    if (tile.is_dir) controller.tabs.update({ viewMode: "list" });
    controller.openEntry(entry);
  }

  function contextMenu(tile: TreemapEntry) {
    clearTimeout(pending);
    const entry = lookup(tile);
    if (entry) controller.handleContextMenu(entry);
  }
</script>

<section class="flex h-[56%] min-h-0 flex-col gap-2 px-2 pt-[var(--content-overlap,0px)]" aria-label="Disk usage map">
  <div class="flex items-center gap-3 px-2 pt-2 text-xs text-[var(--app-fg-muted)]">
    <span class="shrink-0 font-mono text-[var(--app-fg)]">{partial ? "≥ " : ""}{formatSize(total)}</span>
    <span class="truncate">{controller.sizeScanning ? "Measuring…" : "Click a folder to explore · Double-click to open"}</span>
  </div>
  <div class="min-h-0 flex-1" bind:clientHeight={height}>
    {#if total > 0}
      <FolderTreemap
        {height}
        entries={summary.top}
        restBytes={summary.restBytes}
        restHasHidden={summary.restHasHidden}
        totalBytes={total}
        selectedPaths={controller.selectedSet}
        onEnter={enter}
        onOpen={open}
        onContextMenu={contextMenu} />
    {:else}
      <p class="grid h-full place-items-center text-sm text-[var(--app-fg-muted)]">
        {controller.sizeScanning ? "Measuring folder sizes…" : partial ? "No sizes available. Calculate folder sizes to retry." : "Nothing here takes up space."}
      </p>
    {/if}
  </div>
</section>
