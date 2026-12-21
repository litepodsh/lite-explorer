<script lang="ts">
  import { formatSize } from "#lib/components/custom/preview/format.js";
  import type { TreemapEntry } from "./types.js";
  import { squarify, tileHeat } from "./treemap.js";

  let {
    entries,
    restBytes,
    restHasHidden,
    totalBytes,
    height = 320,
    onEnter,
    onOpen,
    onContextMenu,
    selectedPaths,
  }: {
    entries: TreemapEntry[];
    restBytes: number;
    restHasHidden: boolean;
    totalBytes: number;
    height?: number;
    onEnter: (entry: TreemapEntry, event: MouseEvent) => void;
    onOpen?: (entry: TreemapEntry) => void;
    onContextMenu?: (entry: TreemapEntry) => void;
    selectedPaths?: Set<string>;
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

  function fill(entry: TreemapEntry, heat: number) {
    const tint = entry.is_hidden
      ? "var(--app-fg-muted)"
      : entry.is_dir
        ? "var(--app-accent)"
        : "var(--app-warning)";
    return `color-mix(in oklch, ${tint} ${Math.round(18 + heat * 72)}%, var(--app-surface))`;
  }
</script>

<div
  class="treemap"
  style:height="{height}px"
  bind:clientWidth={width}
  role="group"
  aria-label="Sizes as tiles">
  {#each tiles as tile (tile.item.id)}
    {@const entry = tile.item.entry}
    {@const w = Math.max(0, tile.width - GAP)}
    {@const h = Math.max(0, tile.height - GAP)}
    {@const showName = w > 54 && h > 30}
    {@const showSize = showName && h > 46}
    {@const showShare = showSize && h > 62 && w > 96}
    {#if entry && (entry.is_dir || onOpen)}
      {@const action = entry.is_dir ? "Look inside" : "Select file"}
      {@const heat = tileHeat(entry.bytes, largest)}
      <button
        type="button"
        class="tile"
        class:tile-folder={entry.is_dir}
        aria-pressed={selectedPaths?.has(entry.path)}
        class:tile-hot={showName && heat > 0.55}
        style:left="{tile.x}px"
        style:top="{tile.y}px"
        style:width="{w}px"
        style:height="{h}px"
        style:background-color={fill(entry, heat)}
        title="{entry.path}&#10;{formatSize(entry.bytes)} · {share(entry.bytes)}&#10;{action}{onOpen ? " · Double-click to open" : ""}"
        aria-label="{entry.name}, {formatSize(entry.bytes)}. {action}"
        onclick={(event) => onEnter(entry, event)}
        ondblclick={(event) => { if (!event.shiftKey) onOpen?.(entry); }}
        oncontextmenu={() => onContextMenu?.(entry)}>
        {#if showName}
          <span class="tile-name">{entry.name}</span>
          {#if showSize}<span class="tile-size"
              >{formatSize(entry.bytes)}{#if showShare}<i>{share(entry.bytes)}</i>{/if}</span
            >{/if}
        {/if}
      </button>
    {:else if entry}
      {@const heat = tileHeat(entry.bytes, largest)}
      <div
        role="img"
        class="tile"
        class:tile-hot={showName && heat > 0.55}
        style:left="{tile.x}px"
        style:top="{tile.y}px"
        style:width="{w}px"
        style:height="{h}px"
        style:background-color={fill(entry, heat)}
        title="{entry.path}&#10;{formatSize(entry.bytes)} · {share(entry.bytes)}"
        aria-label="{entry.name}, {formatSize(entry.bytes)}">
        {#if showName}
          <span class="tile-name">{entry.name}</span>
          {#if showSize}<span class="tile-size"
              >{formatSize(entry.bytes)}{#if showShare}<i>{share(entry.bytes)}</i>{/if}</span
            >{/if}
        {/if}
      </div>
    {:else}
      {@const label = `Other${restHasHidden ? ", including hidden" : ""}`}
      <div
        role="img"
        class="tile tile-rest"
        style:left="{tile.x}px"
        style:top="{tile.y}px"
        style:width="{w}px"
        style:height="{h}px"
        title="Other files and folders&#10;{formatSize(tile.item.value)} · {share(tile.item.value)}"
        aria-label="{label}, {formatSize(tile.item.value)}">
        {#if showName}
          <span class="tile-name">{label}</span>
          {#if showSize}<span class="tile-size">{formatSize(tile.item.value)}</span>{/if}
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
    padding: 0;
    min-width: 0;
    min-height: 0;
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
    color: white;
    background-image: linear-gradient(to top, rgb(0 0 0 / 55%), rgb(0 0 0 / 42%) 36px, transparent 84px);
  }
  .tile-rest {
    background: var(--app-surface-raised);
    color: var(--app-fg-muted);
  }
  .tile-folder {
    cursor: zoom-in;
  }
  button.tile:hover {
    filter: brightness(1.14);
  }
  button.tile[aria-pressed="true"] {
    box-shadow: inset 0 0 0 2px var(--app-fg), inset 0 0 0 4px var(--app-surface);
  }
  button.tile:focus-visible {
    outline: 2px solid var(--app-fg);
    outline-offset: -2px;
  }
  .tile-name, .tile-size {
    margin-inline: 9px;
  }
  .tile > :last-child {
    margin-bottom: 7px;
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
    white-space: nowrap;
  }
  .tile-size i {
    font-style: normal;
    opacity: 0.9;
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
