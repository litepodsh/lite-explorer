<script lang="ts" module>
  export type DirectoryEntry = { name: string; path: string; is_directory: boolean; is_hidden: boolean; size?: number; sizeComplete?: boolean; opened_at?: number; created?: number; modified?: number; kind?: "bucket" | "share"; relative_path?: string; snippet?: string; inner_path?: string };
</script>

<script lang="ts">
  import DownloadIndicator from "#lib/transfers/download-indicator.svelte";
  import type { DownloadSnapshot } from "#lib/transfers/download-progress.js";
  import EntryIcon from "#lib/file-icons/entry-icon.svelte";
  import { DEFAULT_COLUMNS, type ListColumn } from "./columns.js";
  import { entryType } from "./sort.js";
  import HardDriveIcon from "@lucide/svelte/icons/hard-drive";
  import { canDragOut } from "#lib/file-drag/native-drag.js";
  import { formatSize, formatDate } from "#lib/components/custom/preview/format.js";
  import { isPrimaryModifier, platformState } from "#lib/state/platform.svelte.js";
  import { isAppBundle } from "#lib/file-ops/bundles.js";
  import SelectionCheckbox from "./selection-checkbox.svelte";
  import { checkboxReveal } from "./checkbox-reveal.js";
  import { treeEnter, treeExit } from "./tree-motion.js";
  import ChevronRightIcon from "@lucide/svelte/icons/chevron-right";
  let {
    entry,
    downloadSnapshot,
    downloadStale = false,
    view = "list",
    columns = DEFAULT_COLUMNS,
    draggedColumn,
    selected = false,
    focused = false,
    joinPrev = false,
    joinNext = false,
    checkboxes = false,
    revealDelay = 0,
    renaming = false,
    rowIndex,
    zebra = false,
    onItemClick,
    onToggle,
    onOpen,
    onPointerDown,
    dropTarget = false,
    pasted = false,
    onRename,
    onRenameCancel,
    onContextMenu,
    style = "",
    searchQuery = "",
    gridZoom = 1,
    gridTileHeight = 96,
    thumbnail,
    treeMode = false,
    depth = 0,
    expandable = false,
    expanded = false,
    loadingChildren = false,
    treeOffset,
    onToggleExpand,
  } = $props<{
    entry: DirectoryEntry;
    downloadSnapshot?: DownloadSnapshot;
    downloadStale?: boolean;
    view?: "list" | "grid";
    columns?: ListColumn[];
    draggedColumn?: ListColumn;
    selected?: boolean;
    /** Keyboard focus is on this item. */
    focused?: boolean;
    /** The item before or after is selected too, so the highlight joins into one block. */
    joinPrev?: boolean;
    joinNext?: boolean;
    /** Shows a selection checkbox. */
    checkboxes?: boolean;
    /** Stagger (ms) for the checkbox reveal when checkboxes are turned on or off. */
    revealDelay?: number;
    renaming?: boolean;
    rowIndex?: number;
    /** Alternating row shading, based on the visible row index. */
    zebra?: boolean;
    onItemClick?: (entry: DirectoryEntry, modifiers: { primary: boolean; shift: boolean }) => void;
    onToggle?: (entry: DirectoryEntry) => void;
    onOpen?: (entry: DirectoryEntry, options?: { newTab: boolean }) => void;
    /** Starts a pointer drag of the item. */
    onPointerDown?: (event: PointerEvent, entry: DirectoryEntry) => void;
    /** A dragged item from the same list is over this one. */
    dropTarget?: boolean;
    pasted?: boolean;
    onRename?: (oldPath: string, newName: string) => void;
    onRenameCancel?: () => void;
    onContextMenu?: (entry: DirectoryEntry) => void;
    /** Stale partial: looks like an in-progress download but no active transfer matches it. */
    /** Content-search query to highlight inside the snippet. */
    searchQuery?: string;
    style?: string;
    gridZoom?: number;
    gridTileHeight?: number;
    thumbnail?: string | null;
    /** List rows show a disclosure chevron and nest the contents of open folders. */
    treeMode?: boolean;
    /** Nesting level inside folders opened in place; 0 for the listed folder itself. */
    depth?: number;
    expandable?: boolean;
    expanded?: boolean;
    loadingChildren?: boolean;
    /** Distance (px) to the folder that just opened or closed, for the unfold/fold motion. */
    treeOffset?: () => number;
    onToggleExpand?: (entry: DirectoryEntry) => void;
  }>();
  // Nested chevrons line up under their parent's icon: chevron (16px) plus the cell gap (8px).
  const TREE_INDENT = 24;

  // Local files get the OS icon; archive-inner entries are pseudo-paths with no
  // real file to query.
  function usesNativeIcon(entry: DirectoryEntry): boolean {
    return entry.inner_path == null && canDragOut(entry);
  }

  let editName = $state("");
  let wasRenaming = false;
  $effect(() => {
    if (renaming && !wasRenaming) editName = entry.name;
    wasRenaming = renaming;
  });

  // Selection follows the click right away; the controller delays the preview so a
  // double-click can open instead. Right-click never previews: it only opens the context menu.
  function handleClick(event: MouseEvent) {
    onItemClick?.(entry, { primary: isPrimaryModifier(event), shift: event.shiftKey });
  }

  function handleDblClick(event: MouseEvent) {
    if (event.shiftKey) return;
    onOpen?.(entry, { newTab: event.metaKey || event.ctrlKey });
  }

  function focusRename(node: HTMLInputElement) {
    node.focus();
    node.select();
  }

  // Folder part of a search result's path; empty for results directly in the searched folder.
  const resultFolder = $derived.by(() => {
    const path = entry.relative_path?.replaceAll("\\", "/") ?? "";
    const slash = path.lastIndexOf("/");
    return slash > 0 ? path.slice(0, slash) : "";
  });

  // Splits the snippet around the first case-insensitive query match so it can be highlighted.
  const snippetParts = $derived.by(() => {
    const text = entry.snippet ?? "";
    const lower = text.toLowerCase();
    // Lowercasing can change string length (e.g. "İ"); offsets would then not map back, so skip the highlight.
    const at = searchQuery && lower.length === text.length ? lower.indexOf(searchQuery.toLowerCase()) : -1;
    if (at < 0) return { before: text, match: "", after: "" };
    // Keep the match visible when the line is long: drop leading text far before it.
    const cut = Math.max(0, at - 40);
    return { before: (cut > 0 ? "…" : "") + text.slice(cut, at), match: text.slice(at, at + searchQuery.length), after: text.slice(at + searchQuery.length) };
  });

  function commitRename() {
    const value = editName.trim();
    if (value === "" || value === entry.name) onRenameCancel?.();
    else onRename?.(entry.path, value);
  }

  // Space left for the icon once padding (16), name (16), size (16) and row gaps (8) are taken,
  // so icons and thumbnails never spill onto the label at small zoom levels.
  const gridMediaMax = $derived(Math.max(24, gridTileHeight - 56));
  const gridIconSize = $derived(Math.min(Math.max(40, Math.round(32 * gridZoom)), gridMediaMax));
  const thumbnailSize = $derived(Math.min(160, gridMediaMax));
  const listIconSize = 17;
</script>

{#snippet listIcon()}
{#if thumbnail}<span class="size-[17px] shrink-0 overflow-hidden" style={`width: ${listIconSize}px; height: ${listIconSize}px; border-radius: 3px`}><img src={thumbnail} alt="" draggable="false" class="size-full object-contain" /></span>{:else if entry.kind === "share"}<HardDriveIcon class="size-[17px] text-blue-400 stroke-[1.7]" style={`width: ${listIconSize}px; height: ${listIconSize}px`} />{:else}<EntryIcon path={entry.path} name={entry.name} directory={entry.is_directory && !isAppBundle(entry, platformState.current)} native={usesNativeIcon(entry)} size={listIconSize} />{/if}
{/snippet}

{#snippet disclosure()}
{#if expandable}
  <button
    type="button"
    class="tree-toggle"
    data-expanded={expanded || undefined}
    data-loading={loadingChildren || undefined}
    aria-label={`${expanded ? "Collapse" : "Expand"} ${entry.name}`}
    aria-expanded={expanded}
    tabindex="-1"
    onpointerdown={(event) => event.stopPropagation()}
    onmousedown={(event) => event.preventDefault()}
    ondblclick={(event) => event.stopPropagation()}
    onclick={(event) => { event.stopPropagation(); onToggleExpand?.(entry); }}>
    <ChevronRightIcon class="size-3.5" strokeWidth={2.2} />
  </button>
{:else}
  <span class="tree-toggle-spacer" aria-hidden="true"></span>
{/if}
{/snippet}

{#snippet sizeLabel()}
  {#if entry.size != null}
    {#key `${entry.size}:${entry.sizeComplete}`}
      <span class:measured-size={entry.sizeComplete != null} title={entry.sizeComplete === false ? "Partial size · some contents are still unmeasured" : undefined}>{entry.sizeComplete === false ? "≥ " : ""}{formatSize(entry.size)}</span>
    {/key}
  {:else}
    <span title={entry.sizeComplete === false ? "Size not calculated" : undefined}>—</span>
  {/if}
{/snippet}

{#if view === "list"}
  <div
    role="row"
    style={style}
    class="file-row grid h-9 cursor-default items-center text-[13px] text-[var(--app-fg)] {dropTarget ? 'entry-drop-target' : ''} {pasted ? 'entry-pasted' : ''}"
    aria-label={entry.name}
    aria-selected={selected}
    aria-rowindex={rowIndex}
    tabindex="-1"
    data-entry-path={entry.path}
    data-selected={selected || undefined}
    data-focused={focused || undefined}
    data-join-prev={joinPrev || undefined}
    data-join-next={joinNext || undefined}
    data-zebra={zebra || undefined}
    aria-level={treeMode ? depth + 1 : undefined}
    aria-expanded={expandable ? expanded : undefined}
    in:treeEnter|global={{ enabled: depth > 0, offset: treeOffset?.() ?? 0 }}
    out:treeExit|global={{ enabled: depth > 0, offset: treeOffset?.() ?? 0 }}
    onclick={handleClick}
    onkeydown={() => {}}
    onpointerdown={(event) => onPointerDown?.(event, entry)}
    oncontextmenu={() => {
      // Don't preventDefault: the surrounding ContextMenu.Trigger ignores events that
      // are already default-prevented, so the menu would never open on an item.
      onContextMenu?.(entry);
    }}
    ondblclick={handleDblClick}>
    <div role="gridcell" class="flex items-center gap-2 px-2">{#if checkboxes}<span class="flex" transition:checkboxReveal={{ delay: revealDelay }}><SelectionCheckbox checked={selected} label={`Select ${entry.name}`} onToggle={() => onToggle?.(entry)} /></span>{/if}{#if !treeMode}{@render listIcon()}{:else if depth === 0}{@render disclosure()}{/if}</div>
    {#each columns as column (column)}
    {#if column === "name"}
    <div role="gridcell" class:column-source={draggedColumn === column} class="flex min-w-0 items-center gap-2 px-2" style={treeMode && depth > 1 ? `padding-left: calc(0.5rem + ${(depth - 1) * TREE_INDENT}px)` : undefined}>
      {#if treeMode}{#if depth > 0}{@render disclosure()}{/if}{@render listIcon()}{/if}
      <span class="min-w-0 flex-1 truncate">
      {#if renaming}
        <span class="relative flex w-full items-center gap-0.5 overflow-hidden rounded-sm border border-[var(--app-accent)]/60 bg-[var(--app-input)] pr-1 transition-colors duration-300 motion-reduce:transition-none">
          <input
            bind:value={editName}
            use:focusRename
            class="min-w-0 flex-1 bg-transparent px-1 text-[var(--app-fg)] outline-none"
            onclick={(event) => event.stopPropagation()}
            onkeydown={(event) => {
              if (event.key === "Enter") commitRename();
              else if (event.key === "Escape") onRenameCancel?.();
            }}
            onblur={commitRename} />
        </span>
      {:else}
        {#if entry.relative_path != null}
          <span class="search-result">
            <span class="search-result-name">{entry.name}</span>
            <span class="search-result-meta">
              {#if resultFolder}<span class="search-result-folder">{resultFolder}</span>{/if}
              {#if entry.inner_path}<span class="search-result-inner" title={entry.inner_path}>{entry.inner_path}</span>{/if}
              {#if entry.snippet}<span class="search-result-snippet">{snippetParts.before}{#if snippetParts.match}<mark>{snippetParts.match}</mark>{/if}{snippetParts.after}</span>{/if}
            </span>
          </span>
        {:else}
          {entry.name}
        {/if}
      {/if}
      </span>
      {#if usesNativeIcon(entry)}<DownloadIndicator path={entry.path} name={entry.name} snapshot={downloadSnapshot} stale={downloadStale} />{/if}
    </div>
    {:else if column === "type"}
    <div role="gridcell" class:column-source={draggedColumn === column} class="file-meta px-2 text-xs text-[var(--app-fg-muted)]">{entryType(entry)}</div>
    {:else if column === "size"}
    <div role="gridcell" class:column-source={draggedColumn === column} class="file-meta px-2 text-right text-xs tabular-nums text-[var(--app-fg-muted)]">{@render sizeLabel()}</div>
    {:else}
    {@const date = column === "date" ? entry.created : entry.modified}
    <div role="gridcell" class:column-source={draggedColumn === column} class="file-meta truncate px-2 text-right text-xs tabular-nums text-[var(--app-fg-muted)]" title={date == null ? "Unavailable" : new Date(date).toLocaleString()}>{date == null ? "—" : formatDate(date)}</div>
    {/if}
    {/each}
  </div>
{:else}
  <button
    style={`height: ${gridTileHeight}px`}
    class="file-tile relative grid h-24 w-full min-w-0 grid-rows-[minmax(0,1fr)_1rem_1rem] items-center gap-1 rounded-md border-0 bg-transparent p-2 text-center text-[13px] text-[var(--app-fg)] {dropTarget ? 'entry-drop-target' : ''} {pasted ? 'entry-pasted' : ''}"
    aria-label={entry.name}
    aria-pressed={selected}
    data-entry-path={entry.path}
    data-selected={selected || undefined}
    data-focused={focused || undefined}
    onclick={handleClick}
    onmousedown={(event) => {
      // Keeps focus off the tile so arrow keys still reach the file list; the rename field still takes it.
      if (!(event.target instanceof Element && event.target.closest("input"))) event.preventDefault();
    }}
    onpointerdown={(event) => onPointerDown?.(event, entry)}
    oncontextmenu={() => {
      // Don't preventDefault: the surrounding ContextMenu.Trigger ignores events that
      // are already default-prevented, so the menu would never open on an item.
      onContextMenu?.(entry);
    }}
    ondblclick={handleDblClick}>
    {#if checkboxes}
      <span class="absolute left-2 top-2 flex" transition:checkboxReveal={{ delay: revealDelay }}>
        <SelectionCheckbox checked={selected} label={`Select ${entry.name}`} onToggle={() => onToggle?.(entry)} />
      </span>
    {/if}
    <span class="flex items-center justify-center gap-1.5">
    {#if thumbnail}<span class="inline-block shrink-0 overflow-hidden" style={`width: ${thumbnailSize}px; height: ${thumbnailSize}px; border-radius: 12px`}><img src={thumbnail} alt="" draggable="false" class="size-full object-contain" /></span>{:else if entry.kind === "share"}<HardDriveIcon class="size-[17px] text-blue-400 stroke-[1.7]" style={`width: ${gridIconSize}px; height: ${gridIconSize}px`} />{:else}<EntryIcon path={entry.path} name={entry.name} directory={entry.is_directory && !isAppBundle(entry, platformState.current)} native={usesNativeIcon(entry)} size={gridIconSize} />{/if}
    {#if usesNativeIcon(entry)}<DownloadIndicator path={entry.path} name={entry.name} snapshot={downloadSnapshot} stale={downloadStale} />{/if}
    </span>
    {#if renaming}
      <span class="relative flex max-w-full items-center gap-0.5 overflow-hidden rounded-sm border border-[var(--app-accent)]/60 bg-[var(--app-input)] pr-1 transition-colors duration-300 motion-reduce:transition-none">
        <input
          bind:value={editName}
          use:focusRename
          class="min-w-0 flex-1 bg-transparent px-1 text-[var(--app-fg)] outline-none"
          onclick={(event) => event.stopPropagation()}
          onkeydown={(event) => {
            if (event.key === "Enter") commitRename();
            else if (event.key === "Escape") onRenameCancel?.();
          }}
          onblur={commitRename} />
      </span>
    {:else}
      <span class="max-w-full truncate leading-4" title={entry.name}>{entry.name}</span>
    {/if}
    {#if entry.sizeComplete != null}
      <span class="text-[10px] leading-4 tabular-nums text-[var(--app-fg-muted)]">{@render sizeLabel()}</span>
    {/if}
  </button>
{/if}

<style>
  .column-source { opacity: 0.35; }
  .measured-size {
    display: inline-block;
    animation: size-reveal 240ms cubic-bezier(0.2, 0, 0, 1) both;
  }
  @keyframes size-reveal {
    from { opacity: 0.3; transform: translateY(3px); color: #5cb9ff; }
    to { opacity: 1; transform: translateY(0); }
  }
  @media (prefers-reduced-motion: reduce) {
    .measured-size { animation: none; }
  }

  .file-row {
    --ease: cubic-bezier(0.32, 0.72, 0, 1);
    box-shadow: inset 0 -1px 0 var(--app-border);
    transition:
      transform 240ms cubic-bezier(0.2, 0, 0, 1),
      background-color 140ms var(--ease);
  }

  .tree-toggle,
  .tree-toggle-spacer {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
  }

  .tree-toggle {
    border-radius: 4px;
    color: var(--app-fg-muted);
    transition:
      color 140ms ease,
      background-color 140ms ease;
  }

  .tree-toggle:hover {
    color: var(--app-fg);
    background: color-mix(in srgb, var(--app-fg) 10%, transparent);
  }

  .tree-toggle :global(svg) {
    transition: transform 220ms cubic-bezier(0.2, 0, 0, 1);
  }

  .tree-toggle[data-expanded] :global(svg) {
    transform: rotate(90deg);
  }

  .tree-toggle[data-loading] :global(svg) {
    animation: tree-loading 900ms ease-in-out infinite;
  }

  @keyframes tree-loading {
    50% { opacity: 0.35; }
  }

  @media (prefers-reduced-motion: reduce) {
    .tree-toggle :global(svg) { transition: none; }
    .tree-toggle[data-loading] :global(svg) { animation: none; }
  }

  .file-row[data-zebra] {
    background: var(--app-hover);
  }

  .file-row:hover {
    background: var(--app-surface-raised);
  }

  .file-row[data-selected] {
    background: color-mix(in srgb, var(--app-accent) 18%, transparent);
    box-shadow: none;
    border-radius: calc(var(--app-radius) - 5px);
  }

  .file-row[data-selected]:hover {
    background: color-mix(in srgb, var(--app-accent) 25%, transparent);
  }

  /* Contiguous selected rows read as one block: only its outer corners are rounded. */
  .file-row[data-selected][data-join-prev] {
    border-top-left-radius: 0;
    border-top-right-radius: 0;
  }

  .file-row[data-selected][data-join-next] {
    border-bottom-left-radius: 0;
    border-bottom-right-radius: 0;
    box-shadow: inset 0 -1px 0 color-mix(in srgb, var(--app-accent) 10%, transparent);
  }

  /* Keyboard focus that is not selected (moved with Ctrl/Cmd + arrows). */
  .file-row[data-focused]:not([data-selected]) {
    border-radius: calc(var(--app-radius) - 5px);
    outline: 1px solid color-mix(in srgb, var(--app-accent) 60%, transparent);
    outline-offset: -1px;
  }

  .file-tile[data-focused]:not([data-selected]) {
    border-radius: calc(var(--app-radius) - 5px);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--app-accent) 60%, transparent);
  }

  .file-tile {
    transition: background-color 140ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .file-tile:hover {
    background: var(--app-surface-raised);
  }

  .file-tile[data-selected] {
    background: color-mix(in srgb, var(--app-accent) 18%, transparent);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--app-accent) 32%, transparent);
  }

  .file-tile[data-selected]:hover {
    background: color-mix(in srgb, var(--app-accent) 25%, transparent);
  }

  /* Like Explorer, the selection turns gray while its pane is not the active one. */
  :global(.file-pane:not(.active)) .file-row[data-selected] {
    background: color-mix(in srgb, var(--app-fg) 12%, transparent);
  }

  :global(.file-pane:not(.active)) .file-tile[data-selected] {
    background: var(--app-surface-raised);
    box-shadow: inset 0 0 0 1px var(--app-border-strong);
  }

  @media (prefers-reduced-motion: reduce) {
    .file-row,
    .file-tile {
      transition: none;
    }
  }
</style>
