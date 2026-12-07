<script lang="ts">
  import { formatSize } from "#lib/components/custom/preview/format.js";
  import type { FolderUsageEntry } from "./types.js";
  import { squarify, tileHeat } from "./treemap.js";

  let {
    entries,
    restBytes,
    restHasHidden,
    totalBytes,
    height = 320,
    onOpen,
  }: {
    entries: FolderUsageEntry[];
    restBytes: number;
    restHasHidden: boolean;
    totalBytes: number;
    height?: number;
    onOpen: (entry: FolderUsageEntry) => void;
  } = $props();

  const REST_ID = "\u0000rest";
  const GAP = 3;

  let width = $state(0);

  const items = $derived([
    ...entries.map((entry) => ({ id: entry.path, value: entry.bytes, entry })),
    ...(restBytes > 0 ? [{ id: REST_ID, value: restBytes, entry: null }] : []),
  ]);
  const tiles = $derived(squarify(items, width, height));
  const largest = $derived(entries.reduce((max, entry) => Math.max(max, entry.bytes), 0));

  function share(bytes: number) {
    if (totalBytes <= 0) return "";
    const percent = (bytes / totalBytes) * 100;
    return percent >= 10 ? `${Math.round(percent)}%` : `${percent.toFixed(1)}%`;
  }

  function fill(entry: FolderUsageEntry | null, heat: number) {
    if (!entry) return "var(--app-surface-raised)";
    const tint = entry.is_hidden ? "var(--app-fg-muted)" : "var(--app-accent)";
    return `color-mix(in oklch, ${tint} ${Math.round(18 + heat * 72)}%, var(--app-surface))`;
  }
</script>

<div class="treemap" style:height="{height}px" bind:clientWidth={width} role="group" aria-label="Folder sizes as tiles">
  {#each tiles as tile (tile.item.id)}
    {@const entry = tile.item.entry}
    {@const heat = entry ? tileHeat(entry.bytes, largest) : 0}
    {@const w = Math.max(0, tile.width - GAP)}
    {@const h = Math.max(0, tile.height - GAP)}
    {@const label = entry?.name ?? `Other${restHasHidden ? ", including hidden" : ""}`}
    {@const title = `${entry?.path ?? "Other files and folders"}\n${formatSize(tile.item.value)} · ${share(tile.item.value)}`}
    {#if entry}
      <button
        type="button"
        class="tile"
        class:tile-hot={heat > 0.55}
        style:left="{tile.x}px"
        style:top="{tile.y}px"
        style:width="{w}px"
        style:height="{h}px"
        style:background={fill(entry, heat)}
        {title}
        aria-label="{label}, {formatSize(tile.item.value)}"
        onclick={() => onOpen(entry)}>
        {#if w > 54 && h > 30}
          <span class="tile-name">{label}</span>
          {#if h > 46}<span class="tile-size">{formatSize(tile.item.value)}{#if h > 62 && w > 96}<i>{share(tile.item.value)}</i>{/if}</span>{/if}
        {/if}
      </button>
    {:else}
      <div
        role="img"
        class="tile tile-rest"
        style:left="{tile.x}px"
        style:top="{tile.y}px"
        style:width="{w}px"
        style:height="{h}px"
        style:background={fill(null, 0)}
        {title}
        aria-label="{label}, {formatSize(tile.item.value)}">
        {#if w > 54 && h > 30}
          <span class="tile-name">{label}</span>
          {#if h > 46}<span class="tile-size">{formatSize(tile.item.value)}</span>{/if}
        {/if}
      </div>
    {/if}
  {/each}
</div>

<style>
  .treemap {
    position: relative;
  }
  .tile {
    position: absolute;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    gap: 2px;
    overflow: hidden;
    padding: 7px 9px;
    border: 0;
    border-radius: 8px;
    color: var(--app-fg);
    font: inherit;
    text-align: left;
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--app-fg) 6%, transparent);
    animation: tile-in 520ms cubic-bezier(0.16, 1, 0.3, 1) both;
    transition:
      left 420ms cubic-bezier(0.16, 1, 0.3, 1),
      top 420ms cubic-bezier(0.16, 1, 0.3, 1),
      width 420ms cubic-bezier(0.16, 1, 0.3, 1),
      height 420ms cubic-bezier(0.16, 1, 0.3, 1),
      background-color 300ms ease,
      filter 150ms ease;
  }
  .tile-hot {
    color: var(--app-accent-fg);
  }
  .tile-rest {
    color: var(--app-fg-muted);
  }
  button.tile:hover {
    filter: brightness(1.14);
  }
  button.tile:focus-visible {
    outline: 2px solid var(--app-fg);
    outline-offset: -2px;
  }
  .tile-name {
    overflow: hidden;
    font-size: 12px;
    font-weight: 560;
    line-height: 1.2;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tile-size {
    display: flex;
    gap: 6px;
    overflow: hidden;
    font-family: var(--app-font-mono);
    font-size: 11px;
    font-variant-numeric: tabular-nums;
    opacity: 0.85;
    white-space: nowrap;
  }
  .tile-size i {
    font-style: normal;
    opacity: 0.7;
  }
  @keyframes tile-in {
    from {
      opacity: 0;
      transform: scale(0.96);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .tile {
      animation: none;
      transition: none;
    }
  }
</style>
