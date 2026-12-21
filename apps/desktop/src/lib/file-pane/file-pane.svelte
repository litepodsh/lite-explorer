<script lang="ts">
  import DirectoryMap from "./directory-map.svelte";
  import FileInfoDialog from "#lib/components/custom/preview/file-info-dialog.svelte";
  let infoOpen = $state(false);
  let infoEntry = $state<DirectoryEntry | null>(null);
  function showInfo(entry: DirectoryEntry) { infoEntry = { ...entry }; infoOpen = true; }
  import CalculatorIcon from "@lucide/svelte/icons/calculator";
  import { onDestroy } from "svelte";
  import { Channel, invoke } from "@tauri-apps/api/core";
  import Clock3Icon from "@lucide/svelte/icons/clock-3";
  import ExternalLinkIcon from "@lucide/svelte/icons/external-link";
  import FolderIcon from "@lucide/svelte/icons/folder";
  import FolderInputIcon from "@lucide/svelte/icons/folder-input";
  import FolderOpenIcon from "@lucide/svelte/icons/folder-open";
  import FolderPlusIcon from "@lucide/svelte/icons/folder-plus";
  import FilePlusIcon from "@lucide/svelte/icons/file-plus";
  import CopyIcon from "@lucide/svelte/icons/copy";
  import CopyPlusIcon from "@lucide/svelte/icons/copy-plus";
  import ScissorsIcon from "@lucide/svelte/icons/scissors";
  import SquarePlusIcon from "@lucide/svelte/icons/square-plus";
  import StarIcon from "@lucide/svelte/icons/star";
  import StarOffIcon from "@lucide/svelte/icons/star-off";
  import Trash2Icon from "@lucide/svelte/icons/trash-2";
  import PencilIcon from "@lucide/svelte/icons/pencil";
  import UploadIcon from "@lucide/svelte/icons/upload";
  import DownloadIcon from "@lucide/svelte/icons/download";
  import DatabaseIcon from "@lucide/svelte/icons/database";
  import Settings2Icon from "@lucide/svelte/icons/settings-2";
  import AppWindowIcon from "@lucide/svelte/icons/app-window";
  import ArchiveIcon from "@lucide/svelte/icons/archive";
  import ImageIcon from "@lucide/svelte/icons/image";
  import ZapIcon from "@lucide/svelte/icons/zap";
  import FilmIcon from "@lucide/svelte/icons/film";
  import MusicIcon from "@lucide/svelte/icons/music";
  import FolderOutputIcon from "@lucide/svelte/icons/folder-output";
  import RefreshCwIcon from "@lucide/svelte/icons/refresh-cw";
  import InfoIcon from "@lucide/svelte/icons/info";
  import PackageOpenIcon from "@lucide/svelte/icons/package-open";
  import type { Location } from "#lib/tabs/tabs.js";
  import { networkStatus } from "#lib/remote/network-status.svelte.js";
  import { isArchive } from "#lib/file-ops/archive.js";
  import { isAppBundle } from "#lib/file-ops/bundles.js";
  import { quickLabel } from "#lib/file-ops/convert.js";
  import { quickMediaLabel } from "#lib/file-ops/transcode-model.js";
  import { platformState } from "#lib/state/platform.svelte.js";
  import { drag } from "#lib/file-drag/drag.svelte.js";
  import type { DraggedEntry } from "#lib/file-drag/drag.svelte.js";
  import { isNetworkPath } from "#lib/remote/network-locations.js";
  import { canFavorite } from "#lib/favorites/favorites.js";
  import PathStatusBar from "#lib/components/custom/status-bar/path-status-bar.svelte";
  import PaneStatus from "#lib/components/custom/status-bar/pane-status.svelte";
  import CompressDialog from "#lib/components/custom/dialog/compress-dialog.svelte";
  import ConvertDialog from "#lib/components/custom/dialog/convert-dialog.svelte";
  import TranscodeDialog from "#lib/components/custom/dialog/transcode-dialog.svelte";
  import RenameDialog from "#lib/components/custom/dialog/rename-dialog.svelte";
  import { ListPanel, type DirectoryEntry } from "#lib/components/custom/file-list/index.js";
  import * as ContextMenu from "#lib/components/ui/context-menu/index.js";
  import { folderScan, OverviewPanel } from "#lib/components/custom/overview/index.js";
  import { TabBar } from "#lib/components/custom/tabs/index.js";
  import { formatCount, formatSize } from "#lib/components/custom/preview/format.js";
  import { swipeTransforms } from "#lib/swipe/gesture.js";
  import type { FilePaneController } from "./controller.svelte.js";

  let {
    controller,
    active = false,
    onActivate = () => {},
    showHiddenFiles = false,
    itemCheckboxes = false,
    onEnableCheckboxes = () => {},
    showFps = false,
    revealLabel = "Show in Finder",
    transferActivity = null,
    onOpenBucketSettings = (_entry: DirectoryEntry) => {},
    onNewBucket = () => {},
    onReconnect = (_location: Location) => {},
    onExternalDrop = (_entries: DraggedEntry[], _destination?: string) => {},
    onCrossPaneDrop = (_from: string, _to: string, _fromIndex: number, _toIndex: number) => {},
    favoritePaths = new Set<string>(),
    pastedPaths = new Set<string>(),
    onToggleFavorite = (_entry: DirectoryEntry, _add: boolean) => {},
    keyboardMode = "standard",
    pendingKeys = "",
    gridZoom = 1,
    onGridZoom,
  }: {
    controller: FilePaneController;
    active?: boolean;
    onActivate?: () => void;
    showHiddenFiles?: boolean;
    /** Shows selection checkboxes in the file list. */
    itemCheckboxes?: boolean;
    onEnableCheckboxes?: () => void;
    showFps?: boolean;
    revealLabel?: string;
    transferActivity?: string | null;
    onOpenBucketSettings?: (entry: DirectoryEntry) => void;
    onNewBucket?: () => void;
    onReconnect?: (location: Location) => void;
    onExternalDrop?: (entries: DraggedEntry[], destination?: string) => void;
    onCrossPaneDrop?: (fromPaneId: string, toPaneId: string, fromIndex: number, toIndex: number) => void;
    /** Paths of the sidebar favorites, to offer adding or removing a folder. */
    favoritePaths?: Set<string>;
    pastedPaths?: Set<string>;
    onToggleFavorite?: (entry: DirectoryEntry, add: boolean) => void;
    keyboardMode?: "standard" | "yazi";
    pendingKeys?: string;
    gridZoom?: number;
    onGridZoom?: (delta: number) => void;
  } = $props();

  onDestroy(() => controller.cancelSizeScan());

  let statusPath = $derived(controller.tabs.active.location.kind === "overview" ? "" : controller.listingPath);

  // Lets archive entries dragged from any preview extract into this pane.
  $effect(() => {
    const id = controller.paneId;
    const localListing = () =>
      controller.tabs.active.location.kind !== "overview" &&
      controller.tabs.active.location.kind !== "recents" &&
      !!controller.listingPath &&
      !controller.remoteListing &&
      !isNetworkPath(controller.listingPath);
    const handle = {
      folder: () => (localListing() ? controller.listingPath : null),
      isFolder: (path: string) =>
        localListing() && controller.entries.some((entry) => entry.path === path && entry.is_directory && !entry.kind),
    };
    drag.paneFolders.set(id, handle);
    const isFolder = (path: string) => controller.entries.some((entry) => entry.path === path && entry.is_directory);
    drag.paneEntryFolders.set(id, isFolder);
    return () => {
      if (drag.paneFolders.get(id) === handle) drag.paneFolders.delete(id);
      if (drag.paneEntryFolders.get(id) === isFolder) drag.paneEntryFolders.delete(id);
    };
  });
  // Folds in what other apps add, remove or rename (a finished download, a saved file) while
  // a local folder is shown. Shares and remote folders keep the manual refresh.
  let watchedPath = $derived(
    controller.isBrowsableFolder() &&
      !controller.remoteListing &&
      !isNetworkPath(controller.listingPath) &&
      !networkStatus.mountFor(controller.listingPath)
      ? controller.listingPath
      : "",
  );
  $effect(() => {
    const path = watchedPath;
    const paneId = controller.paneId;
    if (!path) return;
    const channel = new Channel<string[]>();
    channel.onmessage = (paths) => void controller.applyFolderChanges(path, paths);
    // Folders that can't be watched (inside an archive, gone) still browse normally.
    void invoke("watch_directory", { paneId, path, onChange: channel }).catch(() => {});
    return () => {
      channel.onmessage = () => {};
      void invoke("unwatch_directory", { paneId, path }).catch(() => {});
    };
  });
  let reconnecting = $derived(
    controller.disconnected ? networkStatus.status(controller.disconnected.path).state === "connecting" : false,
  );

  let swipe = $derived(swipeTransforms(controller.swipeAmount, controller.canBack, controller.canForward));
  let incoming = $derived(
    controller.swipeActive && controller.swipeDirection
      ? controller.swipeTarget(controller.swipeDirection)
      : null,
  );
</script>

<FileInfoDialog bind:open={infoOpen} entry={infoEntry} onChanged={() => void controller.refreshListing(controller.listingPath)} />

{#snippet diskMap()}
  <DirectoryMap {controller} showHidden={showHiddenFiles} />
{/snippet}

{#snippet favoriteItem(target: DirectoryEntry)}
  {#if canFavorite(target)}
    {#if favoritePaths.has(target.path)}
      <ContextMenu.Item onSelect={() => onToggleFavorite(target, false)}>
        <StarOffIcon class="size-4" />
        Remove from Favorites
      </ContextMenu.Item>
    {:else}
      <ContextMenu.Item onSelect={() => onToggleFavorite(target, true)}>
        <StarIcon class="size-4" />
        Add to Favorites
      </ContextMenu.Item>
    {/if}
  {/if}
{/snippet}

<section class="file-pane" aria-label="File pane" class:active onmouseenter={onActivate}>
  <TabBar
    tabs={controller.tabs.tabs}
    activeId={controller.tabs.activeId}
    paneId={controller.paneId}
    onSelect={(id) => controller.tabs.select(id)}
    onClose={(id) => controller.closeTab(id)}
    onMove={(from, to) => controller.tabs.move(from, to)}
    onCrossPaneDrop={onCrossPaneDrop}
    onNew={() => controller.tabs.open()} />

  <div
    class="swipe-stage"
    class:swiping={controller.swipeActive}
    class:settling={controller.swipeSettling}>
    {#if controller.swipeActive && controller.swipeDirection}
      <div class="swipe-pane incoming" style:transform={`translate3d(${swipe.incoming}%, 0, 0)`}>
        {#if incoming?.entries}
          <div class="swipe-incoming-fill" inert>
            <ListPanel
              previewing
              entries={incoming.entries}
              view={controller.listView}
              {gridZoom}
              {onGridZoom}
              showHidden={showHiddenFiles}
              sortKey={incoming.path}
              previewOpen={false}
              scrollTop={0} />
          </div>
        {:else}
          <PaneStatus kind="loading" title="Loading…" />
        {/if}
      </div>
    {/if}
    <div class="swipe-pane current" style:transform={`translate3d(${swipe.current}%, 0, 0)`}>
  {#key controller.tabs.locationKey}
  {#if controller.tabs.active.location.kind === "overview"}
    <OverviewPanel
      showHidden={showHiddenFiles}
      onOpen={(entry) => controller.openLocation({ name: entry.name, path: entry.path, kind: "folder" })} />
  {:else if controller.listing && controller.entries.length === 0}
    <PaneStatus kind="loading" title={`Loading ${controller.selected}…`} />
  {:else if controller.disconnected}
    <PaneStatus
      kind="connection"
      title={`“${controller.disconnected.name}” is disconnected`}
      detail="The share was ejected or the server connection ended.">
      <button
        type="button"
        disabled={reconnecting}
        onclick={() => controller.disconnected && onReconnect(controller.disconnected)}
        >{reconnecting ? "Reconnecting…" : "Reconnect"}</button>
    </PaneStatus>
  {:else if controller.listingError}
    <PaneStatus kind="folder" title={`Can’t open ${controller.selected}`} detail={controller.listingError}>
      <button type="button" onclick={() => controller.refresh()}>Retry</button>
    </PaneStatus>
  {:else if controller.tabs.active.location.kind === "recents" && controller.recentEntries.length}
    <div class="flex min-h-0 flex-1 flex-col">
      <div class="flex items-center justify-end px-3 pt-2">
        <button
          class="flex items-center gap-1.5 rounded-md border-0 bg-transparent px-2 py-1 text-[13px] text-[var(--app-fg-muted)] hover:bg-[var(--app-surface-raised)] hover:text-[var(--app-fg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--app-accent)]"
          aria-label="Clear recents history"
          onclick={() => void controller.clearRecents()}><Trash2Icon class="size-4" /> Clear history</button>
      </div>
      <ContextMenu.Root bind:open={controller.contextMenuOpen} onOpenChange={(open) => controller.onContextMenuOpenChange(open)}>
        <ContextMenu.Trigger class="flex min-h-0 min-w-0 flex-1">
          <ListPanel
            entries={controller.recentEntries}
            sortKey="recents"
            view={controller.listView}
            {gridZoom}
            {onGridZoom}
            showHidden={showHiddenFiles}
            paneId={controller.paneId}
            {pastedPaths}
            selectedPaths={controller.selectedSet}
            focusPath={controller.focusPath}
            checkboxes={itemCheckboxes}
            onItemClick={(entry, modifiers) => controller.clickEntry(entry, modifiers)}
            onToggle={(entry) => controller.toggleEntry(entry)}
            onRegisterNavigator={(navigator) => controller.registerNavigator(navigator)}
          onToggleAll={() => controller.toggleAll()}
          {onEnableCheckboxes}
            onClearSelection={() => controller.clearSelection()}
            onOpen={(entry, options) => controller.openEntry(entry, options)}
            onContextMenu={(entry) => controller.handleContextMenu(entry)}
            onExternalDrop={onExternalDrop}
            previewPath={controller.previewEntryPath}
            previewOpen={controller.previewOpen}
            scrollTop={controller.scrollPositions.get(controller.tabs.activeId) ?? 0}
            onScroll={(top: number) => controller.scrollPositions.set(controller.tabs.activeId, top)} />
        </ContextMenu.Trigger>
        <ContextMenu.Content>
          {#if controller.contextTargets.length > 1}
            <ContextMenu.Item onSelect={() => controller.copyContextPaths()}>
              <CopyIcon class="size-4" />
              Copy {controller.contextTargets.length} Paths
            </ContextMenu.Item>
          {:else if controller.contextTarget}
            <ContextMenu.Item onSelect={() => showInfo(controller.contextTarget!)}>
              <InfoIcon class="size-4" />
              Get Info
            </ContextMenu.Item>
            <ContextMenu.Item onSelect={() => controller.openContextTargetInApp()}>
              <FolderOpenIcon class="size-4" />
              {controller.contextTarget.is_directory ? "Open Folder" : "Open File"}
            </ContextMenu.Item>
            <ContextMenu.Item onSelect={() => controller.openContextTargetLocationInApp()}>
              <FolderInputIcon class="size-4" />
              {controller.contextTarget.is_directory ? "Open Folder Location" : "Open File Location"}
            </ContextMenu.Item>
            <ContextMenu.Item onSelect={() => controller.openContextTargetInFinder()}>
              <ExternalLinkIcon class="size-4" />
              {revealLabel}
            </ContextMenu.Item>
            <ContextMenu.Item onSelect={() => controller.copyContextPaths()}>
              <CopyIcon class="size-4" />
              Copy Path
            </ContextMenu.Item>
            {@render favoriteItem(controller.contextTarget)}
          {/if}
        </ContextMenu.Content>
      </ContextMenu.Root>
    </div>
  {:else if controller.tabs.active.location.kind === "recents"}
    <section class="finder-empty" aria-live="polite">
      <Clock3Icon />
      <h1>Recents</h1>
      <p>No recent items in the last 30 days.</p>
    </section>
  {:else if controller.listingPath}
    <ContextMenu.Root bind:open={controller.contextMenuOpen} onOpenChange={(open) => controller.onContextMenuOpenChange(open)}>
      <ContextMenu.Trigger class={`flex min-h-0 min-w-0 flex-1${controller.remoteDropActive ? " remote-drop-active" : ""}`}>
        <ListPanel
          map={controller.viewMode === "map" ? diskMap : undefined}
          onFilesChanged={() => void controller.refreshListing(controller.listingPath)}
          onNeedDetails={(paths: string[]) => controller.requestDetails(paths)}
          entries={controller.visibleEntries}
          searchQuery={controller.searchMode === "content" ? controller.searchQuery.trim() : ""}
          sortKey={controller.listingPath}
          tree={!controller.searchResults && !controller.remoteListing}
          view={controller.listView}
          {gridZoom}
          {onGridZoom}
          showHidden={showHiddenFiles}
          paneId={controller.paneId}
          {pastedPaths}
          selectedPaths={controller.selectedSet}
          focusPath={controller.focusPath}
          checkboxes={itemCheckboxes}
          renamingPath={controller.renamingPath}
          onItemClick={(entry, modifiers) => controller.clickEntry(entry, modifiers)}
          onToggle={(entry) => controller.toggleEntry(entry)}
          onRegisterNavigator={(navigator) => controller.registerNavigator(navigator)}
          onToggleAll={() => controller.toggleAll()}
          {onEnableCheckboxes}
          onClearSelection={() => controller.clearSelection()}
          onOpen={(entry, options) => controller.openEntry(entry, options)}
          scrollTop={controller.scrollPositions.get(controller.tabs.activeId) ?? 0}
          onScroll={(top: number) => controller.scrollPositions.set(controller.tabs.activeId, top)}
          onContextMenu={(entry) => controller.handleContextMenu(entry)}
          onExternalDrop={onExternalDrop}
          previewPath={controller.previewEntryPath}
          previewOpen={controller.previewOpen}
          onReorder={(reordered: DirectoryEntry[]) => (controller.entries = reordered)}
          onRename={(oldPath, newName) => controller.renameItem(oldPath, newName)}
          onRenameCancel={() => controller.cancelRename()} />
      </ContextMenu.Trigger>
      <ContextMenu.Content onCloseAutoFocus={(event) => { if (controller.renamingPath) event.preventDefault(); }}>
        {#if controller.contextTargets.length}
          {@const target = controller.contextTarget}
          {@const count = controller.contextTargets.length}
          {#if target?.is_directory}
            <ContextMenu.Item onSelect={() => controller.openContextTargetInNewTab()}>
              <SquarePlusIcon class="size-4" />
              Open in New Tab
            </ContextMenu.Item>
            {@render favoriteItem(target)}
          {/if}
          {#if target}
            <ContextMenu.Item onSelect={() => showInfo(target)}>
              <InfoIcon class="size-4" />
              Get Info
            </ContextMenu.Item>
            <ContextMenu.Item onSelect={() => controller.openContextTarget()}>
              <FolderOpenIcon class="size-4" />
              Open
              {#if controller.defaultApp}
                <ContextMenu.Shortcut class="flex max-w-24 min-w-0 items-center gap-1 pl-3 text-[9px]">
                  {#if controller.defaultApp.icon}<img src={controller.defaultApp.icon} alt="" class="size-4 shrink-0" draggable="false" />{/if}
                  <span class="min-w-0 truncate">{controller.defaultApp.name}</span>
                </ContextMenu.Shortcut>
              {/if}
            </ContextMenu.Item>
            {#if isAppBundle(target, platformState.current)}
              <ContextMenu.Item onSelect={() => controller.showContextTargetPackageContents()}>
                <PackageOpenIcon class="size-4" />
                Show Package Contents
              </ContextMenu.Item>
            {/if}
            {#if !controller.remoteListing && !controller.serverRoot}
              <ContextMenu.Sub>
                <ContextMenu.SubTrigger>
                  <AppWindowIcon class="size-4" />
                  Open With
                </ContextMenu.SubTrigger>
                <ContextMenu.SubContent>
                  {#if controller.openWithApps.length === 0}
                    <ContextMenu.Label>No applications</ContextMenu.Label>
                  {:else}
                    {#each controller.openWithApps as app (app.path)}
                      <ContextMenu.Item onSelect={() => controller.openWithContextTarget(app.path)}>
                        {#if app.icon}
                          <img src={app.icon} alt="" class="size-4 shrink-0" draggable="false" />
                        {:else}
                          <AppWindowIcon class="size-4" />
                        {/if}
                        {app.name}
                        {#if app.path === controller.defaultApp?.path}
                          <span class="text-white/40">(default)</span>
                        {/if}
                      </ContextMenu.Item>
                    {/each}
                  {/if}
                  <ContextMenu.Separator />
                  <ContextMenu.Item onSelect={() => void controller.openWithOtherApplication()}>Other…</ContextMenu.Item>
                </ContextMenu.SubContent>
              </ContextMenu.Sub>
            {/if}
          {/if}
          <ContextMenu.Item onSelect={() => controller.copyContextPaths()}>
            <CopyIcon class="size-4" />
            {count > 1 ? `Copy ${count} Paths` : "Copy Path"}
          </ContextMenu.Item>
          {#if count === 1 && target}
            <ContextMenu.Item onSelect={() => controller.openContextTargetLocationInApp()}>
              <FolderInputIcon class="size-4" />
              {target.is_directory ? "Open Folder Location" : "Open File Location"}
            </ContextMenu.Item>
          {/if}
          {#if !controller.serverRoot}
            <ContextMenu.Item onSelect={() => controller.enqueueContextTargets("copy")}>
              <CopyIcon class="size-4" />
              {count > 1 ? `Copy ${count} Items` : "Copy"}
            </ContextMenu.Item>
            <ContextMenu.Item onSelect={() => controller.enqueueContextTargets("move")}>
              <ScissorsIcon class="size-4" />
              {count > 1 ? `Move ${count} Items` : "Move"}
            </ContextMenu.Item>
          {/if}
          {#if !controller.remoteRoot && !controller.serverRoot}
            <ContextMenu.Separator />
            {#if target}
              <ContextMenu.Item onSelect={() => controller.renameContextTarget()}>
                <PencilIcon class="size-4" />
                Rename
              </ContextMenu.Item>
            {:else if controller.canBatchRenameContextTargets}
              <ContextMenu.Item onSelect={() => controller.openBatchRename()}>
                <PencilIcon class="size-4" />
                Rename {count} Items…
              </ContextMenu.Item>
            {/if}
            <ContextMenu.Item onSelect={() => void controller.duplicateContextTargets()}>
              <CopyPlusIcon class="size-4" />
              {count > 1 ? `Duplicate ${count} Items` : "Duplicate"}
            </ContextMenu.Item>
          {/if}
          {#if controller.serverRoot}
            <!-- Shares of an SMB server only open. -->
          {:else if !controller.remoteListing}
            <ContextMenu.Item onSelect={() => void controller.moveContextTargetsTo()}>
              <ScissorsIcon class="size-4" />
              Move to…
            </ContextMenu.Item>
            <ContextMenu.Item onSelect={() => void controller.copyContextTargetsTo()}>
              <FolderInputIcon class="size-4" />
              Copy to…
            </ContextMenu.Item>
            <ContextMenu.Separator />
            <ContextMenu.Item onSelect={() => void controller.openCompressDialog()}>
              <ArchiveIcon class="size-4" />
              {target ? `Compress “${target.name}”…` : `Compress ${count} Items…`}
            </ContextMenu.Item>
            {#if controller.canConvertContextTargets}
              <ContextMenu.Item onSelect={() => controller.openConvertDialog()}>
                <ImageIcon class="size-4" />
                {count > 1 ? `Convert ${count} Images…` : "Convert Image…"}
              </ContextMenu.Item>
              <ContextMenu.Sub>
                <ContextMenu.SubTrigger>
                  <ZapIcon class="size-4" />
                  Quick Convert
                </ContextMenu.SubTrigger>
                <ContextMenu.SubContent>
                  {#each controller.quickConvertKinds as kind (kind)}
                    <ContextMenu.Item onSelect={() => void controller.quickConvert(kind)}>
                      {quickLabel(kind)}
                    </ContextMenu.Item>
                  {/each}
                </ContextMenu.SubContent>
              </ContextMenu.Sub>
            {/if}
            {#if controller.mediaContextKind}
              {@const mediaKind = controller.mediaContextKind}
              <ContextMenu.Item onSelect={() => controller.openTranscodeDialog()}>
                {#if mediaKind === "audio"}<MusicIcon class="size-4" />{:else}<FilmIcon class="size-4" />{/if}
                {count > 1
                  ? `Convert ${count} ${mediaKind === "audio" ? "Audio Files" : "Videos"}…`
                  : mediaKind === "audio"
                    ? "Convert Audio…"
                    : "Convert Video…"}
              </ContextMenu.Item>
              <ContextMenu.Sub>
                <ContextMenu.SubTrigger>
                  <ZapIcon class="size-4" />
                  Quick Convert
                </ContextMenu.SubTrigger>
                <ContextMenu.SubContent>
                  {#each controller.quickMediaKinds as kind (kind)}
                    <ContextMenu.Item onSelect={() => void controller.quickTranscode(kind)}>
                      {quickMediaLabel(kind, mediaKind)}
                    </ContextMenu.Item>
                  {/each}
                </ContextMenu.SubContent>
              </ContextMenu.Sub>
            {/if}
            {#if target && isArchive(target.name)}
              <ContextMenu.Item onSelect={() => void controller.extractContextTargetHere()}>
                <FolderOutputIcon class="size-4" />
                Extract Here
              </ContextMenu.Item>
              <ContextMenu.Item onSelect={() => void controller.extractContextTargetTo()}>
                <FolderInputIcon class="size-4" />
                Extract to…
              </ContextMenu.Item>
            {/if}
          {:else}
            <ContextMenu.Item onSelect={() => void controller.downloadContextTargets()}>
              <DownloadIcon class="size-4" />
              {count > 1 ? `Download ${count} Items…` : "Download…"}
            </ContextMenu.Item>
            {#if controller.remoteRoot && target}
              <ContextMenu.Item onSelect={() => onOpenBucketSettings(target)}>
                <Settings2Icon class="size-4" />
                Bucket Settings…
              </ContextMenu.Item>
            {/if}
            <ContextMenu.Item variant="destructive" onSelect={() => controller.deleteContextTargets()}>
              <Trash2Icon class="size-4" />
              {controller.remoteRoot
                ? count > 1 ? `Delete ${count} Buckets…` : "Delete Bucket…"
                : count > 1 ? `Delete ${count} Items…` : "Delete…"}
            </ContextMenu.Item>
          {/if}
        {/if}
        {#if !controller.contextTargets.length && controller.canCalculateSizes}
          <ContextMenu.Item onSelect={() => controller.sizeScanning ? controller.cancelSizeScan() : void controller.calculateSizes()}>
            <CalculatorIcon class="size-4" />
            {controller.sizeScanning ? "Cancel Size Calculation" : "Calculate Sizes"}
          </ContextMenu.Item>
        {/if}
        {#if controller.contextTargets.length || controller.canCalculateSizes}
          <ContextMenu.Separator />
        {/if}
        <ContextMenu.Item onSelect={() => controller.refresh()}>
          <RefreshCwIcon class="size-4" />
          Refresh
        </ContextMenu.Item>
        {#if !controller.remoteRoot && !controller.serverRoot}
          <ContextMenu.Item onSelect={() => void controller.createItem("folder")}>
            <FolderPlusIcon class="size-4" />
            New Folder
          </ContextMenu.Item>
          <ContextMenu.Item onSelect={() => void controller.createItem("file")}>
            <FilePlusIcon class="size-4" />
            New File
          </ContextMenu.Item>
        {/if}
        {#if controller.remoteRoot}
          <ContextMenu.Item onSelect={onNewBucket}>
            <DatabaseIcon class="size-4" />
            New Bucket…
          </ContextMenu.Item>
        {/if}
        {#if controller.remoteListing && !controller.remoteRoot}
          <ContextMenu.Item onSelect={() => void controller.chooseFilesToUpload()}>
            <UploadIcon class="size-4" />
            Upload Files…
          </ContextMenu.Item>
        {/if}
      </ContextMenu.Content>
    </ContextMenu.Root>
  {:else}
    <section class="finder-empty" aria-live="polite">
      <FolderIcon />
      <h1>{controller.selected}</h1>
      <p>Select a favorite or location to view its files.</p>
    </section>
  {/if}
  {/key}
    </div>
  </div>

  <PathStatusBar
    {showFps}
    sizeScanning={controller.sizeScanning}
    sizeScanMessage={controller.sizeScanMessage}
    onCancelSizeScan={() => controller.cancelSizeScan()}
    {keyboardMode}
    {pendingKeys}
    visual={Boolean(controller.visual)}
    location={statusPath}
    entries={controller.tabs.active.location.kind === "recents"
      ? controller.recentEntries
      : controller.tabs.active.location.kind === "overview"
        ? []
        : controller.entries}
    selectedEntries={controller.tabs.active.location.kind === "overview" ? [] : controller.selectedEntries}
    activity={transferActivity ??
      (folderScan.scanning
        ? `Analyzing ${folderScan.rootName}… ${formatSize(folderScan.scannedBytes)}`
        : controller.listingPartial
          ? `Loading ${controller.selected}… ${formatCount(controller.entries.length)} items so far`
          : null)} />
  <TranscodeDialog
    bind:open={controller.transcodeDialogOpen}
    targets={controller.transcodeTargets}
    onConvert={(options, suffix, replaceOriginal) =>
      void controller.transcodeSelected(options, suffix, replaceOriginal)} />
  <RenameDialog
    bind:open={controller.renameDialogOpen}
    targets={controller.renameTargets}
    onRename={(steps) => void controller.renameSelectedBatch(steps)} />
  <ConvertDialog
    bind:open={controller.convertDialogOpen}
    targets={controller.convertTargets}
    writable={controller.convertWritable}
    onConvert={(options, replaceOriginal) => void controller.convertSelected(options, replaceOriginal)} />
  <CompressDialog
    bind:open={controller.compressDialogOpen}
    targets={controller.compressTargets}
    sevenZipPath={controller.sevenZipPath}
    onCreate={(name, format) => void controller.createCompressed(name, format)} />
</section>

<style>
  .swipe-stage {
    position: relative;
    display: flex;
    min-width: 0;
    min-height: 0;
    flex: 1;
    overflow: hidden;
  }
  .swipe-pane {
    position: absolute;
    inset: 0;
    display: flex;
    min-width: 0;
    min-height: 0;
    flex-direction: column;
    background: var(--app-bg);
    will-change: transform;
  }
  .swipe-pane.current {
    z-index: 1;
  }
  .swipe-incoming-fill {
    display: flex;
    min-width: 0;
    min-height: 0;
    flex: 1;
    flex-direction: column;
    pointer-events: none;
  }
  /* Following the finger is instant; releasing settles with a short slide. */
  .swipe-stage.swiping .swipe-pane {
    transition: none;
  }
  .swipe-stage.settling .swipe-pane {
    transition: transform 260ms cubic-bezier(0.32, 0.72, 0, 1);
  }
  @media (prefers-reduced-motion: reduce) {
    .swipe-stage.settling .swipe-pane {
      transition: none;
    }
  }
</style>
