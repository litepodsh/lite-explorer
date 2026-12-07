<script lang="ts">
  import ChevronRightIcon from "@lucide/svelte/icons/chevron-right";
  import EllipsisIcon from "@lucide/svelte/icons/ellipsis";
  import FolderIcon from "@lucide/svelte/icons/folder";
  import HouseIcon from "@lucide/svelte/icons/house";
  import LayoutGridIcon from "@lucide/svelte/icons/layout-grid";
  import ListIcon from "@lucide/svelte/icons/list";
  import { flip } from "svelte/animate";
  import { baseName } from "#lib/file-ops/files.js";
  import LoaderCircleIcon from "@lucide/svelte/icons/loader-circle";
  import RefreshCwIcon from "@lucide/svelte/icons/refresh-cw";
  import { formatSize } from "#lib/components/custom/preview/format.js";
  import { UsageBar } from "#lib/components/custom/usage-bar/index.js";
  import { FolderDrill } from "./folder-drill.svelte.js";
  import FolderTreemap from "./folder-treemap.svelte";
  import type { FolderUsage, FolderUsageEntry, TreemapEntry } from "./types.js";
  import { formatAge, summarizeFolders } from "./usage.js";

  let {
    usage,
    scanning,
    scannedBytes,
    currentFolder,
    error,
    showHidden,
    nowSeconds,
    onRefresh,
    onOpen,
  }: {
    usage: FolderUsage | null;
    scanning: boolean;
    scannedBytes: number;
    currentFolder: string | null;
    error: string;
    showHidden: boolean;
    nowSeconds: number;
    onRefresh: () => void;
    onOpen: (entry: FolderUsageEntry) => void;
  } = $props();

  const rootName = $derived(usage ? baseName(usage.root) : "");
  const hasData = $derived(!!usage && usage.entries.length > 0);
  const totalBytes = $derived(usage ? Math.max(usage.total_bytes, scanning && usage.scanned_at === null ? scannedBytes : 0) : 0);
  const summary = $derived(summarizeFolders(usage?.entries ?? [], totalBytes, { showHidden }));
  const largest = $derived(summary.top[0]?.bytes ?? 0);

  const VIEW_KEY = "overview.folderView";
  const TREEMAP_LIMIT = 40;
  type View = "list" | "map";
  let view = $state<View>(readView());
  const drill = new FolderDrill();
  $effect(() => () => drill.dispose());

  // The home scan only lists folders; loose files there are part of "Other".
  const homeTiles = $derived<TreemapEntry[]>((usage?.entries ?? []).map((entry) => ({ ...entry, is_dir: true })));
  const levelTotal = $derived(
    drill.path ? drill.entries.reduce((sum, entry) => sum + entry.bytes, 0) : totalBytes,
  );
  const mapSummary = $derived(
    view === "map"
      ? summarizeFolders(drill.path ? drill.entries : homeTiles, levelTotal, { showHidden, limit: TREEMAP_LIMIT })
      : null,
  );

  function openCurrent() {
    const path = drill.path;
    if (!path) return;
    const name = baseName(path);
    onOpen({ name, path, bytes: levelTotal, is_hidden: name.startsWith(".") });
  }

  function readView(): View {
    try {
      return localStorage.getItem(VIEW_KEY) === "map" ? "map" : "list";
    } catch {
      return "list";
    }
  }

  function setView(next: View) {
    view = next;
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      // Storage can be unavailable; the choice just won't stick.
    }
  }
</script>

<article class="ov-card">
  <header class="ov-card-head">
    <div class="min-w-0">
      <span class="ov-kicker"><HouseIcon />Home folder</span>
      <h2 class="ov-title">What’s using your space</h2>
      <p class="ov-sub truncate">{rootName || "Home"}</p>
    </div>
    <div class="ov-num ml-auto flex shrink-0 items-center gap-2 text-[11px] tabular-nums text-[var(--app-fg-muted)]" aria-live="polite">
      {#if scanning}
        <LoaderCircleIcon class="size-3.5 animate-spin text-[var(--app-accent)] motion-reduce:animate-none" />
        <span title={currentFolder ?? undefined}>Refreshing… {formatSize(scannedBytes)}</span>
      {:else}
        {#if usage?.scanned_at}<span>Updated {formatAge(usage.scanned_at, nowSeconds)}</span>{/if}
      {/if}
      <div class="ov-view-toggle" role="radiogroup" aria-label="Folder view">
        <button
          role="radio"
          aria-checked={view === "list"}
          aria-label="Show as a list"
          title="List"
          onclick={() => setView("list")}><ListIcon class="size-3.5" /></button>
        <button
          role="radio"
          aria-checked={view === "map"}
          aria-label="Show as a map of tiles"
          title="Map"
          onclick={() => setView("map")}><LayoutGridIcon class="size-3.5" /></button>
      </div>
      {#if !scanning}
        <button
          class="ov-btn ov-btn-icon"
          aria-label="Refresh folder sizes"
          title="Refresh folder sizes"
          onclick={onRefresh}><RefreshCwIcon class="size-3.5" /></button>
      {/if}
    </div>
  </header>

  <div class="grid">
    {#if error}
      <p class="ov-row text-xs text-[var(--app-danger)]">{error}</p>
    {/if}
    {#if mapSummary && (hasData || drill.path)}
      <div class="ov-section grid gap-3">
        <div class="flex min-h-7 items-center gap-2">
          <nav class="ov-crumbs" aria-label="Folder path">
            <button
              type="button"
              aria-current={drill.path ? undefined : "location"}
              onclick={() => drill.goTo(0)}><HouseIcon class="size-3.5" />{rootName || "Home"}</button>
            {#each drill.trail as path, index (path)}
              <ChevronRightIcon class="size-3 shrink-0 text-[var(--app-fg-faint)]" />
              <button
                type="button"
                title={path}
                aria-current={index === drill.trail.length - 1 ? "location" : undefined}
                onclick={() => drill.goTo(index + 1)}>{baseName(path)}</button>
            {/each}
          </nav>
          <div class="ov-num ml-auto flex shrink-0 items-center gap-2 text-[11px] tabular-nums text-[var(--app-fg-muted)]">
            {#if drill.path}
              {#if drill.scanning}
                <LoaderCircleIcon class="size-3.5 animate-spin text-[var(--app-accent)] motion-reduce:animate-none" />
                <span>Measuring… {formatSize(levelTotal)}</span>
              {:else}
                <span>{formatSize(levelTotal)}</span>
                <button
                  class="ov-btn ov-btn-icon"
                  aria-label="Measure this folder again"
                  title="Measure again"
                  onclick={() => drill.refresh()}><RefreshCwIcon class="size-3.5" /></button>
              {/if}
              <button class="ov-btn" onclick={openCurrent}><FolderIcon />Open</button>
            {:else}
              <span>Click a folder to look inside</span>
            {/if}
          </div>
        </div>
        {#if drill.error}
          <p class="text-xs text-[var(--app-danger)]">Couldn’t measure this folder: {drill.error}</p>
        {:else if drill.path && mapSummary.top.length === 0 && mapSummary.restBytes === 0}
          <div class="ov-map-empty">
            {#if drill.scanning}
              <LoaderCircleIcon class="size-5 animate-spin text-[var(--app-accent)] motion-reduce:animate-none" />
              <span>Measuring {baseName(drill.path)}…</span>
            {:else}
              <span>Nothing here takes up space.</span>
            {/if}
          </div>
        {:else}
          {#key drill.path}
            <FolderTreemap
              entries={mapSummary.top}
              restBytes={mapSummary.restBytes}
              restHasHidden={mapSummary.restHasHidden}
              totalBytes={levelTotal}
              onEnter={(entry) => drill.enter(entry.path)} />
          {/key}
        {/if}
      </div>
    {:else if hasData}
      {#each summary.top as entry, index (entry.path)}
        <button
          animate:flip={{ duration: 320 }}
          class="ov-row grid grid-cols-[18px_minmax(0,1fr)_76px] items-center gap-x-2.5 gap-y-2 text-left"
          title={entry.path}
          onclick={() => onOpen(entry)}>
          <FolderIcon class="size-4 stroke-[1.8] {entry.is_hidden ? 'text-[var(--app-fg-faint)]' : 'text-[var(--app-folder)]'}" />
          <span class="truncate text-[13px] {entry.is_hidden ? 'text-[var(--app-fg-muted)]' : 'text-[var(--app-fg)]'}">{entry.name}</span>
          <span class="text-right font-mono text-xs tabular-nums text-[var(--app-fg)]">{formatSize(entry.bytes)}</span>
          <UsageBar
            class="col-start-2 col-end-4"
            height={3}
            gap={0}
            delay={index * 45}
            total={largest}
            segments={[{ id: entry.path, value: entry.bytes, color: entry.is_hidden ? "var(--app-fg-muted)" : undefined }]} />
        </button>
      {/each}
      {#if summary.restBytes > 0}
        <div class="ov-row grid grid-cols-[18px_minmax(0,1fr)_76px] items-center gap-x-2.5 gap-y-2">
          <EllipsisIcon class="size-4 text-[var(--app-fg-faint)]" />
          <span class="truncate text-[13px] text-[var(--app-fg-muted)]"
            >Other files and folders{summary.restHasHidden ? ", including hidden" : ""}</span>
          <span class="text-right font-mono text-xs tabular-nums text-[var(--app-fg-muted)]">{formatSize(summary.restBytes)}</span>
          <UsageBar
            class="col-start-2 col-end-4"
            height={3}
            gap={0}
            delay={summary.top.length * 45}
            total={Math.max(largest, summary.restBytes)}
            segments={[{ id: "rest", value: summary.restBytes, color: "var(--app-fg-faint)" }]} />
        </div>
      {/if}
    {:else if scanning}
      <p class="ov-row text-xs text-[var(--app-fg-muted)]">Measuring your home folder for the first time. This can take a minute.</p>
      {#each [72, 58, 44, 40, 26, 14] as width (width)}
        <div class="grid grid-cols-[18px_minmax(0,1fr)_76px] items-center gap-x-2.5 gap-y-2 ov-row" aria-hidden="true">
          <span class="size-4 rounded bg-[var(--app-surface-raised)]"></span>
          <span class="h-2.5 animate-pulse rounded bg-[var(--app-surface-raised)] motion-reduce:animate-none" style:width="{width}%"></span>
          <span class="ml-auto h-2.5 w-12 animate-pulse rounded bg-[var(--app-surface-raised)] motion-reduce:animate-none"></span>
          <span class="col-start-2 col-end-4 h-[3px] rounded-full bg-[var(--app-input)]"></span>
        </div>
      {/each}
    {:else if !error}
      <p class="ov-row text-xs text-[var(--app-fg-muted)]">No folder sizes yet. Refresh to measure your home folder.</p>
    {/if}
  </div>
</article>
