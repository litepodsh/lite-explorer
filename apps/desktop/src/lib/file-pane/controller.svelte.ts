import { activity } from "#lib/transfers/jobs.js";
import { homeDir } from "@tauri-apps/api/path";
import { shouldCalculateSizes } from "#lib/settings/automatic-sizes.js";
import { Channel, invoke } from "@tauri-apps/api/core";
import { message, open } from "@tauri-apps/plugin-dialog";
import {
  compressExtension,
  createArchive,
  detectSevenZip,
  type CompressFormat,
} from "#lib/file-ops/archive.js";
import {
  convertCapabilities,
  convertImages,
  isConvertible,
  quickKindsFor,
  quickOptions,
  type ConvertOptions,
  type ImageFormat,
  type QuickKind,
} from "#lib/file-ops/convert.js";
import {
  ffmpegStatus,
  mediaKindOf,
  transcodeRun,
  type TranscodeOptions,
} from "#lib/file-ops/transcode.js";
import {
  quickMediaKindsFor,
  quickMediaOptions,
  type QuickMediaKind,
} from "#lib/file-ops/transcode-model.js";
import { renameBatch } from "#lib/file-ops/rename.js";
import type { RenameStep } from "#lib/file-ops/rename-steps.js";
import { extraction } from "#lib/archive/extraction.svelte.js";
import { confirmation } from "#lib/components/custom/dialog/index.js";
import type { DirectoryEntry } from "#lib/components/custom/file-list/index.js";
import {
  chooseApplication,
  fetchDefaultApp,
  fetchOpenWithApps,
  openTarget,
  openWithTarget,
  revealPath,
  type OpenWithApp,
} from "#lib/file-ops/open.js";
import {
  baseName,
  copyItem,
  copyItems,
  deleteItems,
  moveItem,
  moveItems,
  parentPath,
  trashItems,
} from "#lib/file-ops/files.js";
import { createItemActions, nextDefaultName, type CreateKind } from "#lib/file-ops/items.js";
import { isNetworkPath, isServerPath } from "#lib/remote/network-locations.js";
import { networkStatus } from "#lib/remote/network-status.svelte.js";
import {
  deleteRemoteBucket,
  deleteRemoteItems,
  downloadRemoteFile,
  downloadRemoteItems,
  isRemotePath,
  toS3Uri,
  uploadRemoteFiles,
  type CreatedBucket,
} from "#lib/remote/remote-locations.js";
import type { Location } from "#lib/tabs/tabs.js";
import type { TabsStore } from "#lib/tabs/tabs.svelte.js";
import type { ClipboardMode, QueueEntry } from "#lib/transfer-clipboard/queue.js";
import {
  EMPTY_SELECTION,
  addRange,
  applyNav,
  focusAfterRemoval,
  halfPageTarget,
  invert,
  navTarget,
  prune,
  selectAll,
  selectOnly,
  selectRange,
  toggle,
  visualRange,
  type NavKey,
  type NavLayout,
  type Selection,
  type VisualState,
} from "#lib/selection/selection.js";
import { settings } from "#lib/settings/settings.svelte.js";
import { platformState } from "#lib/state/platform.svelte.js";
import { isAppBundle } from "#lib/file-ops/bundles.js";
import { TypeSelectBuffer, typeSelectTarget } from "#lib/keyboard/type-select.js";
import type { SortColumn, SortDir } from "#lib/components/custom/file-list/sort.js";
import {
  applyListingChanges,
  mergeListing,
  removePaths,
  renameEntry,
  upsertEntry,
  type ListingChange,
} from "./listing-merge.js";
import type { CopyTextKind } from "#lib/keyboard/context.js";
import { fileStem } from "#lib/keyboard/text.js";
import type { SwipeDirection } from "#lib/swipe/gesture.js";

type Recent = { name: string; path: string; kind: string; opened_at: number };
export type SearchMode = "fuzzy" | "content";
export type SearchEntry = DirectoryEntry & {
  relative_path: string;
  snippet?: string;
  inner_path?: string;
};
type SearchProgress = {
  results: SearchEntry[];
  skipped: number;
  limited: boolean;
  done: boolean;
  error: string | null;
};
type DirectoryListingProgress = { entries: DirectoryEntry[]; done: boolean; error: string | null };
type EntryDetails = {
  path: string;
  size: number | null;
  created: number | null;
  modified: number | null;
};

/** Rows asked for at once, and the pause that lets scrolling settle before asking. */
const DETAILS_BATCH = 256;
const DETAILS_DELAY = 60;
/** Most changed rows a watcher update patches in; a bigger burst re-reads the folder. */
const WATCH_PATCH_LIMIT = 256;
/** How often streamed rows reach the list. Each update copies and merges the whole listing,
 *  so batches arriving faster than this are shown together. */
const STREAM_FLUSH_MS = 250;

/** What the mounted file list exposes so keyboard selection follows its visible order and layout. */
export type ListNavigator = {
  /** Visible entries in display order (sorted, hidden files filtered). */
  order(): DirectoryEntry[];
  view(): "list" | "grid";
  columns(): number;
  pageRows(): number;
  scrollToIndex(index: number): void;
  /** Sorts the list by a column and remembers it for the folder. */
  sort(column: SortColumn, dir: SortDir): void;
};

/** A click previews after this delay, so a double-click can open instead without flashing the preview. */
const PREVIEW_CLICK_DELAY = 250;

/** S3 objects and SFTP/FTP files: changed through backend commands and opened from a cached download. */
function isRemoteLike(path: string): boolean {
  return isRemotePath(path) || isServerPath(path);
}
function targetLabel(targets: DirectoryEntry[]): string {
  return targets.length === 1 ? targets[0].name : `${targets.length} items`;
}

export class FilePaneController {
  /** Raw state: rows are replaced, never mutated, so a big listing isn't wrapped in a proxy
   *  per row. Change rows with `#patchEntries`. */
  entries = $state.raw<DirectoryEntry[]>([]);
  searchQuery = $state("");
  searchMode = $state<SearchMode>("fuzzy");
  /** Raw like `entries`: batches replace the array instead of being proxied row by row. */
  searchResults = $state.raw<SearchEntry[] | null>(null);
  searchPending = $state(false);
  searchSkipped = $state(0);
  searchLimited = $state(false);
  #searchRequest = 0;
  /** Backend id of the running search, cancelled when a newer query replaces it. */
  #searchId = "";
  #searchTimer: ReturnType<typeof setTimeout> | undefined;
  recents = $state<Recent[]>([]);
  listing = $state(false);
  listingError = $state("");
  sizeScanning = $state(false);
  sizeScanMessage = $state("");
  #sizeRequest = "";
  #listingRequest = "";
  /** Paths already sent to `entry_details`, so scrolling back does not ask again. */
  #detailsAsked = new Set<string>();
  #detailsWanted = new Set<string>();
  #detailsTimer: ReturnType<typeof setTimeout> | undefined;

  get canCalculateSizes() {
    return (
      this.isBrowsableFolder() &&
      !this.remoteListing &&
      !isNetworkPath(this.listingPath) &&
      !this.listing &&
      !this.listingError &&
      !this.disconnected &&
      !this.searchQuery.trim()
    );
  }

  async calculateSizes({ preserveSort = false }: { preserveSort?: boolean } = {}) {
    if (!this.canCalculateSizes || this.sizeScanning) return;
    const path = this.listingPath;
    const requestId = crypto.randomUUID();
    this.#sizeRequest = requestId;
    this.sizeScanning = true;
    this.sizeScanMessage = "";
    this.setEntries(
      this.entries.map((entry) =>
        entry.is_directory ? { ...entry, size: undefined, sizeComplete: false } : entry,
      ),
    );
    if (!preserveSort) this.navigator?.sort("size", "desc");
    const channel = new Channel<{
      sizes: { path: string; size: number; complete: boolean }[];
      done: boolean;
      error: string | null;
    }>();
    channel.onmessage = (update) => {
      if (this.#sizeRequest !== requestId || this.listingPath !== path) return;
      this.#patchEntries(
        update.sizes.map((item) => [item.path, { size: item.size, sizeComplete: item.complete }]),
      );
      if (update.done) {
        this.#sizeRequest = "";
        this.sizeScanning = false;
        this.sizeScanMessage = update.error
          ? `Couldn’t calculate sizes: ${update.error}`
          : this.entries.some((entry) => entry.sizeComplete === false)
            ? "Sizes calculated · some items could not be read"
            : "Sizes calculated";
      }
    };
    try {
      await invoke("scan_directory_sizes", { path, requestId, onProgress: channel });
      // Cancellation can arrive while the start command is still being dispatched.
      if (this.#sizeRequest !== requestId)
        void invoke("cancel_directory_size_scan", { requestId }).catch(console.error);
    } catch (error) {
      if (this.#sizeRequest !== requestId) return;
      this.#sizeRequest = "";
      this.sizeScanning = false;
      this.sizeScanMessage = `Couldn’t calculate sizes: ${String(error)}`;
    }
  }

  cancelSizeScan() {
    const requestId = this.#sizeRequest;
    this.#sizeRequest = "";
    if (!requestId) return;
    this.sizeScanning = false;
    this.sizeScanMessage = "Calculation cancelled · partial sizes kept";
    void invoke("cancel_directory_size_scan", { requestId }).catch(console.error);
  }
  /** Trackpad swipe in progress: the listing follows the finger. Amount is -1..1. */
  swipeActive = $state(false);
  swipeSettling = $state(false);
  swipeAmount = $state(0);
  swipeDirection = $state<SwipeDirection | null>(null);
  /** Bumped when the adjacent-folder cache changes, so `swipeEntries` stays reactive. */
  prefetchVersion = $state(0);
  /** Saved network location whose share or session is gone, shown with a Reconnect button. */
  disconnected = $state<Location | null>(null);
  renamingPath = $state("");
  /** Entries the open context menu acts on: the selection when the menu opened on it. */
  contextTargets = $state<DirectoryEntry[]>([]);
  /** Targets captured while the compress dialog is open. */
  compressTargets = $state<DirectoryEntry[]>([]);
  compressDialogOpen = $state(false);
  /** Detected 7-Zip binary path, `null` when it is not installed. */
  sevenZipPath = $state<string | null>(null);
  #sevenZipLoaded = false;
  previewEntryPath = $state("");
  previewOpen = $state(settings.current.previewOpenByDefault);
  /** Yazi visual mode: keyboard moves select a range from its anchor. */
  visual = $state<VisualState | null>(null);
  contextMenuOpen = $state(false);
  remoteDropActive = $state(false);
  openWithApps = $state<OpenWithApp[]>([]);
  defaultApp = $state<OpenWithApp | null>(null);
  /** Set by the app shell so both panes feed the same transfer clipboard. */
  onTransferClipboard: (entry: QueueEntry) => void = () => {};

  scrollPositions = new Map<string, number>();
  /** Registered by the mounted file list. */
  navigator: ListNavigator | null = null;
  #previewTimer: ReturnType<typeof setTimeout> | undefined;
  #typeSelect = new TypeSelectBuffer();
  /** Directory listings of adjacent history locations, keyed by path. */
  #listingCache = new Map<string, DirectoryEntry[]>();
  #prefetchTimer: ReturnType<typeof setTimeout> | undefined;
  #swipeToken = 0;

  recentEntries = $derived(
    this.recents.map((recent) => ({
      name: recent.name,
      path: recent.path,
      is_directory: recent.kind !== "file",
      is_hidden: false,
      opened_at: recent.opened_at,
    })),
  );
  entryIndex = $derived(
    new Map(this.entries.map((entry, i) => [entry.path, i] as [string, number])),
  );

  get canShowMap() {
    return this.canCalculateSizes && !networkStatus.mountFor(this.listingPath);
  }

  get viewMode() {
    const mode = this.tabs.active.viewMode;
    return mode === "map" && !this.canShowMap ? "list" : mode;
  }

  get listView() {
    return this.viewMode === "grid" ? "grid" : "list";
  }

  showMap() {
    if (!this.canShowMap) return;
    if (this.viewMode !== "map") this.tabs.update({ viewMode: "map" });
    if (this.entries.some((entry) => entry.size == null || entry.sizeComplete === false)) {
      void this.calculateSizes({ preserveSort: true });
    }
  }
  get canBack() {
    return this.tabs.active.back.length > 0;
  }
  get canForward() {
    return this.tabs.active.forward.length > 0;
  }
  get listingPath() {
    return this.tabs.active.location.path;
  }
  get remoteListing() {
    return isRemoteLike(this.listingPath);
  }
  get remoteRoot() {
    return this.remoteListing && toS3Uri(this.listingPath) === "s3://";
  }
  /** The share list of an SMB server: entries open or mount shares, nothing else applies. */
  get serverRoot() {
    return isNetworkPath(this.listingPath) && !isServerPath(this.listingPath);
  }
  /** Opens a share that isn't mounted yet (`smb://<id>/<share>`). Set by the page. */
  openShare: (path: string, options: { newTab?: boolean }) => void = () => {};
  get selection(): Selection {
    return this.tabs.active.selection;
  }
  get focusPath() {
    return this.tabs.active.selection.focus;
  }
  /** Single entry the context menu acts on; null when it opened on several. */
  get contextTarget(): DirectoryEntry | null {
    return this.contextTargets.length === 1 ? this.contextTargets[0] : null;
  }
  selectedSet = $derived(new Set(this.selection.paths));
  /** Selected entries in display order, including rows inside folders opened in place. */
  selectedEntries = $derived.by(() => {
    const selected = this.selectedSet;
    if (selected.size === 0) return [];
    const listed = this.sourceEntries.filter((entry) => selected.has(entry.path));
    if (listed.length === selected.size) return listed;
    // Rows inside folders opened in place are shown but not listed: take the shown order.
    const shown = (this.navigator?.order() ?? []).filter((entry) => selected.has(entry.path));
    return shown.length > listed.length ? shown : listed;
  });
  get sourceEntries(): DirectoryEntry[] {
    return this.tabs.active.location.kind === "recents" ? this.recentEntries : this.visibleEntries;
  }
  get selected() {
    return this.tabs.active.location.name;
  }
  get visibleEntries(): DirectoryEntry[] {
    return this.searchResults ?? this.entries;
  }

  setSearchQuery(query: string) {
    this.searchQuery = query;
    this.runSearch();
  }
  setSearchMode(mode: SearchMode) {
    this.searchMode = mode;
    this.runSearch();
  }
  clearSearch() {
    clearTimeout(this.#searchTimer);
    this.#cancelSearch();
    this.#searchRequest++;
    this.searchQuery = "";
    this.searchResults = null;
    this.searchPending = false;
    this.searchSkipped = 0;
    this.searchLimited = false;
  }
  #cancelSearch() {
    const requestId = this.#searchId;
    this.#searchId = "";
    if (requestId) void invoke("cancel_search", { requestId }).catch(() => {});
  }
  private runSearch() {
    clearTimeout(this.#searchTimer);
    // Each keystroke starts over; the previous walk stops instead of running to the end.
    this.#cancelSearch();
    const query = this.searchQuery.trim();
    const path = this.listingPath;
    const request = ++this.#searchRequest;
    if (!query || !path || this.remoteListing || this.serverRoot) {
      this.searchResults = null;
      this.searchPending = false;
      return;
    }
    this.searchPending = true;
    this.#searchTimer = setTimeout(() => {
      const requestId = crypto.randomUUID();
      this.#searchId = requestId;
      const current = () =>
        request === this.#searchRequest &&
        path === this.listingPath &&
        query === this.searchQuery.trim();
      // The previous query's results stay until this one has something to show.
      let first = true;
      const channel = new Channel<SearchProgress>();
      channel.onmessage = (update) => {
        if (!current()) return;
        if (update.error) {
          console.error("search_directory failed", update.error);
          this.searchResults = null;
          this.searchSkipped = 0;
          this.searchLimited = false;
        } else if (first || update.results.length > 0) {
          this.searchResults =
            first || !this.searchResults ? update.results : this.searchResults.concat(update.results);
          first = false;
        }
        if (update.done) {
          if (!update.error) {
            this.searchSkipped = update.skipped;
            this.searchLimited = update.limited;
          }
          this.searchPending = false;
          if (this.#searchId === requestId) this.#searchId = "";
        }
      };
      invoke("search_directory", { path, query, mode: this.searchMode, requestId, onProgress: channel })
        .then(() => {
          // A newer query can arrive while this one is still being dispatched.
          if (!current()) void invoke("cancel_search", { requestId }).catch(() => {});
        })
        .catch((error) => {
          if (current()) {
            this.searchResults = null;
            this.searchSkipped = 0;
            this.searchLimited = false;
            this.searchPending = false;
          }
          console.error("search_directory failed", error);
        });
    }, 120);
  }

  constructor(
    readonly paneId: string,
    readonly tabs: TabsStore,
    private readonly onWindowClose: () => void,
  ) {}

  /** Called by the mounted file list; returns its unregister function. */
  registerNavigator(navigator: ListNavigator): () => void {
    this.navigator = navigator;
    return () => {
      if (this.navigator === navigator) this.navigator = null;
    };
  }

  /** Stores the selection on the tab. One selected entry is previewed; several show a summary. */
  setSelection(selection: Selection, { delayPreview = false }: { delayPreview?: boolean } = {}) {
    this.tabs.update({ selection });
    clearTimeout(this.#previewTimer);
    const path = selection.paths.length === 1 ? selection.paths[0] : "";
    if (delayPreview && path && path !== this.previewEntryPath) {
      this.#previewTimer = setTimeout(() => (this.previewEntryPath = path), PREVIEW_CLICK_DELAY);
    } else {
      this.previewEntryPath = path;
    }
  }

  selectEntry(entry: DirectoryEntry) {
    this.setSelection(selectOnly(entry.path));
  }

  clearSelection() {
    this.setSelection(EMPTY_SELECTION);
  }

  /** Paths of the listed entries in display order. */
  private orderPaths(): string[] {
    return (this.navigator?.order() ?? this.sourceEntries).map((entry) => entry.path);
  }

  /** Click with Explorer modifiers: primary toggles, Shift selects a range, both add a range. */
  clickEntry(entry: DirectoryEntry, { primary, shift }: { primary: boolean; shift: boolean }) {
    const current = this.selection;
    let next: Selection;
    if (shift && primary) next = addRange(current, this.orderPaths(), entry.path);
    else if (shift) next = selectRange(current, this.orderPaths(), entry.path);
    else if (primary) next = toggle(current, entry.path);
    else next = selectOnly(entry.path);
    this.setSelection(next, { delayPreview: !shift && !primary });
  }

  toggleEntry(entry: DirectoryEntry) {
    this.setSelection(toggle(this.selection, entry.path));
  }

  /** Header checkbox: selects everything unless everything is already selected. */
  toggleAll() {
    const order = this.orderPaths();
    const all = order.length > 0 && order.every((path) => this.selectedSet.has(path));
    this.setSelection(all ? EMPTY_SELECTION : selectAll(order));
  }

  /** Keeps only selected paths that are still listed. */
  pruneSelection() {
    // Rows inside folders opened in place are shown but not part of the listing itself.
    const listed = this.sourceEntries.map((entry) => entry.path);
    const shown = this.navigator?.order().map((entry) => entry.path) ?? [];
    const next = prune(this.selection, shown.length ? [...new Set([...listed, ...shown])] : listed);
    if (next !== this.selection) this.setSelection(next);
  }

  enqueueSelected(mode: ClipboardMode): boolean {
    if (this.serverRoot) return false;
    const entries = this.selectedEntries;
    if (entries.length === 0) return false;
    this.enqueue(entries, mode);
    return true;
  }

  enqueueContextTargets(mode: ClipboardMode) {
    if (this.serverRoot) return;
    this.enqueue(this.contextTargets, mode);
  }

  private enqueue(entries: DirectoryEntry[], mode: ClipboardMode) {
    for (const entry of entries) {
      this.onTransferClipboard({
        path: entry.path,
        name: entry.name,
        isDirectory: entry.is_directory,
        mode,
      });
    }
  }

  openLocation(location: Location, options: { newTab?: boolean } = {}) {
    if (options.newTab) {
      this.tabs.open(location);
    } else {
      this.scrollPositions.delete(this.tabs.activeId);
      this.tabs.navigate(location);
    }
    if (
      location.path &&
      !isRemoteLike(location.path) &&
      !isNetworkPath(location.path) &&
      !networkStatus.mountFor(location.path)
    ) {
      void invoke("record_recent", {
        path: location.path,
        name: location.name,
        kind: location.kind,
      }).catch(() => {});
    }
  }

  async loadLocation(location: Location) {
    this.cancelSizeScan();
    this.cancelDirectoryListing();
    this.sizeScanMessage = "";
    this.#endSwipe();
    this.clearSearch();
    clearTimeout(this.#previewTimer);
    this.previewEntryPath = this.selection.paths.length === 1 ? this.selection.paths[0] : "";
    this.visual = null;
    const token = ++this.loadToken;
    this.renamingPath = "";
    this.listingError = "";
    this.disconnected = null;
    if (location.kind === "recents") {
      this.listing = true;
      this.entries = [];
      try {
        const result = await invoke<Recent[]>("recents");
        if (token === this.loadToken) {
          this.recents = result;
          this.pruneSelection();
        }
      } catch (error) {
        if (token === this.loadToken) this.listingError = String(error);
      } finally {
        if (token === this.loadToken) this.listing = false;
      }
      return;
    }
    if (!location.path) {
      this.listing = false;
      this.entries = [];
      return;
    }
    const smbMount =
      !isNetworkPath(location.path) &&
      Boolean(networkStatus.mountFor(location.path)) &&
      networkStatus.ownerOf(location.path)?.kind === "smb";
    // Going back or forward to a prefetched folder shows it right away, then refreshes.
    const cached = this.#listingCache.get(location.path);
    if (cached) {
      this.entries = cached;
      this.listing = false;
    } else {
      this.entries = [];
      this.listing = true;
    }
    if (smbMount) {
      try {
        await this.loadSmbListing(location.path, token);
      } catch (error) {
        if (token === this.loadToken)
          this.listingError = error instanceof Error ? error.message : String(error);
      } finally {
        if (token === this.loadToken) this.listing = false;
      }
      return;
    }
    try {
      const result = await invoke<DirectoryEntry[]>("read_directory", { path: location.path });
      if (token !== this.loadToken) return;
      this.entries = result;
      this.#listingCache.set(location.path, result);
      this.prefetchAdjacent();
      this.pruneSelection();
      const owner = isNetworkPath(location.path) ? networkStatus.ownerOf(location.path) : null;
      if (owner && !isServerPath(location.path)) {
        const mounted = result.filter((entry) => !isNetworkPath(entry.path));
        networkStatus.rememberShares(
          owner,
          mounted.map((entry) => ({ name: entry.name, path: entry.path })),
        );
      }
    } catch (error) {
      if (token !== this.loadToken) return;
      this.entries = [];
      const owner = networkStatus.ownerOf(location.path);
      const gone = owner ? !(await networkStatus.isConnected(owner).catch(() => true)) : false;
      if (token !== this.loadToken) return;
      if (gone) this.disconnected = owner;
      else this.listingError = error instanceof Error ? error.message : String(error);
    } finally {
      if (token === this.loadToken) this.listing = false;
    }
    // Size scans over a network share would read the whole server.
    if (
      token === this.loadToken &&
      !isRemoteLike(location.path) &&
      !isNetworkPath(location.path) &&
      !networkStatus.mountFor(location.path)
    ) {
      if (this.viewMode === "map") {
        this.showMap();
        return;
      }
      const home = settings.current.automaticSizesInHome ? await homeDir().catch(() => "") : "";
      if (token !== this.loadToken) return;
      if (shouldCalculateSizes(location.path, home, settings.current)) {
        void this.calculateSizes({ preserveSort: true });
      }
    }
  }

  private loadToken = 0;

  private cancelDirectoryListing() {
    clearTimeout(this.#detailsTimer);
    this.#detailsTimer = undefined;
    this.#detailsAsked.clear();
    this.#detailsWanted.clear();
    const requestId = this.#listingRequest;
    this.#listingRequest = "";
    if (requestId) void invoke("cancel_directory_listing", { requestId }).catch(() => {});
  }

  private async loadSmbListing(path: string, token: number) {
    const requestId = crypto.randomUUID();
    this.#listingRequest = requestId;
    this.entries = [];
    // Rows collect here and reach `entries` at most every STREAM_FLUSH_MS: each update copies
    // the listing, so one per batch would be quadratic over a million entries.
    const streamed: DirectoryEntry[] = [];
    let shown = 0;
    let flushTimer: ReturnType<typeof setTimeout> | undefined;
    const current = () =>
      requestId === this.#listingRequest && token === this.loadToken && path === this.listingPath;
    const flush = () => {
      clearTimeout(flushTimer);
      flushTimer = undefined;
      if (!current() || shown === streamed.length) return;
      this.entries = this.entries.concat(streamed.slice(shown));
      shown = streamed.length;
    };
    await new Promise<void>((resolve, reject) => {
      const channel = new Channel<DirectoryListingProgress>();
      channel.onmessage = (update) => {
        if (!current()) {
          clearTimeout(flushTimer);
          return;
        }
        for (const entry of update.entries) streamed.push(entry);
        if (!update.done) {
          // The first rows show right away; later ones wait for the next flush.
          if (shown === 0) flush();
          else flushTimer ??= setTimeout(flush, STREAM_FLUSH_MS);
          return;
        }
        flush();
        this.#listingRequest = "";
        if (update.error) reject(new Error(update.error));
        else {
          this.#listingCache.set(path, this.entries);
          this.pruneSelection();
          resolve();
          // Rows shown during the stream asked for details and were held back; read them now.
          if (this.#detailsWanted.size && !this.#detailsTimer) {
            this.#detailsTimer = setTimeout(() => void this.#loadDetails(path), DETAILS_DELAY);
          }
        }
      };
      invoke("read_directory_progressively", { path, requestId, onProgress: channel }).catch(
        reject,
      );
    });
  }

  /** Whether the folder is still streaming rows in. */
  get listingPartial() {
    return this.listing && this.entries.length > 0;
  }

  /** Asks for the size and dates of rows the list just showed. A streamed network listing
   *  carries names only, so details are read for what is on screen. */
  requestDetails(paths: string[]) {
    let queued = false;
    for (const path of paths) {
      if (this.#detailsAsked.has(path) || this.#detailsWanted.has(path)) continue;
      this.#detailsWanted.add(path);
      queued = true;
    }
    // While names are still streaming in, every stat competes with the listing for the
    // share's round trips, so details wait for the listing to finish.
    if (!queued || this.listing || this.#detailsTimer) return;
    const path = this.listingPath;
    this.#detailsTimer = setTimeout(() => void this.#loadDetails(path), DETAILS_DELAY);
  }

  async #loadDetails(path: string) {
    this.#detailsTimer = undefined;
    const wanted = [...this.#detailsWanted].slice(0, DETAILS_BATCH);
    for (const entry of wanted) {
      this.#detailsWanted.delete(entry);
      this.#detailsAsked.add(entry);
    }
    if (!wanted.length || path !== this.listingPath) return;
    const details = await invoke<EntryDetails[]>("entry_details", { paths: wanted }).catch(
      () => [],
    );
    if (path === this.listingPath) {
      this.#patchEntries(
        details.map((detail) => [
          detail.path,
          {
            size: detail.size ?? undefined,
            created: detail.created ?? undefined,
            modified: detail.modified ?? undefined,
          },
        ]),
      );
    }
    if (this.#detailsWanted.size && !this.#detailsTimer) {
      this.#detailsTimer = setTimeout(
        () => void this.#loadDetails(this.listingPath),
        DETAILS_DELAY,
      );
    }
  }

  /** Lists the active tab's folder again, for example after reconnecting its share. */
  reload() {
    void this.loadLocation(this.tabs.active.location);
  }

  /** User-requested refresh. Local folders fold in a fresh read; S3, SFTP/FTP and SMB
   *  folders are listed again from scratch with the loading state, clearing any error. */
  refresh() {
    const path = this.listingPath;
    const remote =
      isRemoteLike(path) || isNetworkPath(path) || Boolean(networkStatus.mountFor(path));
    if (this.isBrowsableFolder() && !remote && !this.listingError && !this.disconnected) {
      const token = this.loadToken;
      void this.refreshListing(path).then(() => {
        if (token === this.loadToken && this.viewMode === "map") {
          void this.calculateSizes({ preserveSort: true });
        }
      });
      return;
    }
    this.#listingCache.delete(path);
    this.reload();
  }

  /** Reads the adjacent history folders ahead of a swipe, so the incoming list can slide in.
   *  Remote and network locations are left to the regular loading state. */
  prefetchAdjacent() {
    clearTimeout(this.#prefetchTimer);
    this.#prefetchTimer = setTimeout(() => {
      const tab = this.tabs.active;
      for (const location of [tab.back.at(-1), tab.forward[0]]) {
        if (this.#canPrefetch(location)) void this.#prefetch(location);
      }
    }, 250);
  }

  #canPrefetch(location: Location | undefined): location is Location {
    return (
      !!location &&
      !!location.path &&
      location.kind === "folder" &&
      !isRemoteLike(location.path) &&
      !isNetworkPath(location.path)
    );
  }

  async #prefetch(location: Location) {
    if (this.#listingCache.has(location.path)) return;
    try {
      const entries = await invoke<DirectoryEntry[]>("read_directory", { path: location.path });
      this.#listingCache.set(location.path, entries);
      this.prefetchVersion++;
    } catch {
      // Prefetch is best effort; a real navigation reports the error.
    }
  }

  /** First adjacent location on a side and its prefetched entries, or null without history. */
  swipeTarget(
    direction: SwipeDirection,
  ): { path: string; entries: DirectoryEntry[] | null } | null {
    void this.prefetchVersion;
    const tab = this.tabs.active;
    const location = direction === "back" ? tab.back.at(-1) : tab.forward[0];
    if (!location) return null;
    return { path: location.path, entries: this.#listingCache.get(location.path) ?? null };
  }

  /** Address shown and copied for a path: the server address for network locations. */
  displayPath(path: string): string {
    return networkStatus.address(path) ?? toS3Uri(path);
  }

  async clearRecents() {
    this.recents = [];
    await activity.action("Clear Recents", "", () => invoke("clear_recents")).catch(() => {});
  }

  /** Returns true when the window should close. */
  closeTab(id: string): boolean {
    if (this.tabs.close(id)) {
      this.onWindowClose();
      return true;
    }
    this.scrollPositions.delete(id);
    return false;
  }

  openEntry(entry: DirectoryEntry, options: { newTab?: boolean } = {}) {
    clearTimeout(this.#previewTimer);
    if (entry.kind === "share" && isNetworkPath(entry.path)) {
      this.openShare(entry.path, options);
      return;
    }
    if (entry.is_directory && !isAppBundle(entry, platformState.current)) {
      this.openLocation({ name: entry.name, path: entry.path, kind: "folder" }, options);
      return;
    }
    if (isRemoteLike(entry.path)) {
      void this.openPath(entry.path);
      return;
    }
    void openTarget(entry.path).catch((error) => {
      this.listingError = error instanceof Error ? error.message : String(error);
    });
    void invoke("record_recent", { path: entry.path, name: entry.name, kind: "file" }).catch(
      () => {},
    );
  }

  /** Opens a file with its default app. Remote objects are downloaded to the app cache first;
   *  edits to that copy are not uploaded. */
  async openPath(path: string) {
    if (!isRemoteLike(path)) {
      await openTarget(path);
      return;
    }
    if (path.endsWith("/")) {
      const name = toS3Uri(path).split("/").filter(Boolean).pop() ?? path;
      this.openLocation({ name, path, kind: "folder" });
      return;
    }
    try {
      await openTarget(await downloadRemoteFile(path));
    } catch (error) {
      await message(error instanceof Error ? error.message : String(error), {
        title: "Couldn’t open file",
        kind: "error",
      });
    }
  }

  isBrowsableFolder(): boolean {
    return (
      Boolean(this.listingPath) &&
      this.tabs.active.location.kind !== "overview" &&
      this.tabs.active.location.kind !== "recents" &&
      !this.remoteRoot &&
      !this.serverRoot
    );
  }

  async createItem(kind: CreateKind) {
    if (!this.isBrowsableFolder()) return;
    const name = nextDefaultName(kind);
    try {
      const entry = await createItemActions[kind].create(this.listingPath, name);
      this.addEntry(entry);
      this.selectEntry(entry);
      this.renamingPath = entry.path;
    } catch (error) {
      if (this.remoteListing) return this.showError(`Couldn’t create ${name}`, error);
      this.listingError = error instanceof Error ? error.message : String(error);
    }
  }

  async renameItem(oldPath: string, newName: string) {
    try {
      await activity.track(
        "rename",
        `Rename: ${baseName(oldPath)} → ${newName}`,
        parentPath(oldPath),
        () => invoke("rename_item", { path: oldPath, newName }),
      );
      this.applyRename(oldPath, newName);
    } catch (error) {
      if (isRemoteLike(oldPath)) void this.showError("Couldn’t rename", error);
      else this.listingError = error instanceof Error ? error.message : String(error);
    } finally {
      this.renamingPath = "";
    }
  }

  /** Renames the listed entry without re-reading the folder, so its measured size stays. */
  private applyRename(oldPath: string, newName: string) {
    const index = this.entryIndex.get(oldPath);
    if (index === undefined) return;
    const newPath = `${parentPath(oldPath)}${newName}`;
    this.setEntries(renameEntry(this.entries, oldPath, newPath, newName));
    const { paths, anchor, focus } = this.selection;
    if (!paths.includes(oldPath) && anchor !== oldPath && focus !== oldPath) return;
    const swap = (path: string) => (path === oldPath ? newPath : path);
    this.setSelection({
      paths: paths.map(swap),
      anchor: swap(anchor),
      focus: swap(focus),
    });
  }

  /** Adds a created or pasted entry to the listing without re-reading the folder. */
  addEntry(entry: DirectoryEntry) {
    this.setEntries(upsertEntry(this.entries, entry));
  }

  /** Drops deleted entries from the listing right away, keeping the sizes already measured. */
  removeEntries(paths: string[]) {
    if (paths.length === 0) return;
    this.setEntries(removePaths(this.entries, paths));
    this.pruneSelection();
  }

  /** Replaces the listed rows at the given paths with updated copies, in one update. */
  #patchEntries(patches: [path: string, changes: Partial<DirectoryEntry>][]) {
    let next: DirectoryEntry[] | null = null;
    for (const [path, changes] of patches) {
      const index = this.entryIndex.get(path);
      if (index === undefined) continue;
      next ??= this.entries.slice();
      next[index] = { ...next[index], ...changes };
    }
    if (next) this.setEntries(next);
  }

  /** Replaces the listing and keeps the copy used by history navigation in sync. */
  private setEntries(entries: DirectoryEntry[]) {
    this.entries = entries;
    if (this.listingPath) this.#listingCache.set(this.listingPath, entries);
  }

  async showError(title: string, error: unknown) {
    await message(error instanceof Error ? error.message : String(error), { title, kind: "error" });
  }

  /** Folds a fresh read of the folder into the listing: measured sizes and the scan survive. */
  /** Changed paths waiting while a watcher update is applied; `null` asks for a full re-read. */
  #folderChanges: string[] | null = [];
  #folderChangesPath = "";
  #applyingFolderChanges = false;

  /** Folds in what the folder watcher reported. A few changed rows are read again one by one,
   *  so a download finishing in a huge folder does not re-list it; bursts arriving meanwhile
   *  are merged into the next pass. */
  async applyFolderChanges(path: string, changed: string[]) {
    if (this.#folderChangesPath !== path) {
      this.#folderChangesPath = path;
      this.#folderChanges = [];
    }
    if (this.#folderChanges) {
      this.#folderChanges.push(...changed);
      if (this.#folderChanges.length > WATCH_PATCH_LIMIT) this.#folderChanges = null;
    }
    if (this.#applyingFolderChanges) return;
    this.#applyingFolderChanges = true;
    try {
      while (this.#folderChangesPath === path && this.#folderChanges?.length !== 0) {
        const paths = this.#folderChanges;
        this.#folderChanges = [];
        if (!paths || !(await this.#patchListing(path, paths))) await this.refreshListing(path);
      }
    } finally {
      this.#applyingFolderChanges = false;
    }
  }

  /** Re-reads `paths` and patches them into the listing. False when the folder needs a full read. */
  async #patchListing(path: string, paths: string[]): Promise<boolean> {
    if (this.listingPath !== path || this.listing) return false;
    const token = this.loadToken;
    const changes = await invoke<ListingChange[] | null>("listing_changes", {
      folder: path,
      paths,
    }).catch(() => null);
    if (!changes) return false;
    if (this.listingPath !== path || token !== this.loadToken) return true;
    this.setEntries(applyListingChanges(this.entries, changes));
    this.pruneSelection();
    return true;
  }

  async refreshListing(path: string) {
    if (this.listingPath !== path || !path || this.tabs.active.location.kind === "recents") return;
    const token = this.loadToken;
    try {
      const result = await invoke<DirectoryEntry[]>("read_directory", { path });
      if (this.listingPath !== path || token !== this.loadToken) return;
      this.setEntries(mergeListing(this.entries, result));
      this.pruneSelection();
    } catch (error) {
      if (this.listingPath !== path || token !== this.loadToken) return;
      this.listingError = error instanceof Error ? error.message : String(error);
    }
  }

  renameContextTarget() {
    if (this.contextTarget) this.renamingPath = this.contextTarget.path;
  }

  /** Items the batch rename dialog is open for. */
  renameDialogOpen = $state(false);
  renameTargets = $state<DirectoryEntry[]>([]);

  /** Batch rename works on two or more local items. */
  canBatchRename(targets: readonly DirectoryEntry[]): boolean {
    return (
      targets.length >= 2 &&
      !this.remoteRoot &&
      !this.serverRoot &&
      targets.every((target) => !isRemoteLike(target.path))
    );
  }

  get canBatchRenameContextTargets(): boolean {
    return this.canBatchRename(this.contextTargets);
  }

  openBatchRename(targets: readonly DirectoryEntry[] = this.contextTargets): boolean {
    if (!this.canBatchRename(targets)) return false;
    this.renameTargets = [...targets];
    this.renameDialogOpen = true;
    return true;
  }

  async renameSelectedBatch(steps: RenameStep[]) {
    const targets = this.renameTargets;
    this.renameDialogOpen = false;
    if (targets.length === 0) return;
    try {
      const outcome = await renameBatch(
        targets.map((target) => target.path),
        steps,
      );
      await this.refreshListing(this.listingPath);
      const paths = outcome.renamed.map((renamed) => renamed.to);
      if (paths.length > 0) {
        this.tabs.update({
          selection: { paths, anchor: paths[0], focus: paths[paths.length - 1] },
        });
      }
    } catch (error) {
      await this.showError(`Couldn’t rename ${targetLabel(targets)}`, error);
    }
  }

  deleteContextTargets() {
    if (this.contextTargets.length) this.deleteEntries(this.contextTargets, { permanent: true });
  }

  deleteEntries(targets: DirectoryEntry[], { permanent }: { permanent: boolean }) {
    if (targets.length === 0) return;
    const folder = this.listingPath;
    const bucket = this.remoteRoot;
    const remote = targets.some((target) => isRemoteLike(target.path));
    const irreversible = permanent || remote;
    const single = targets.length === 1 ? targets[0] : null;
    const order = this.orderPaths();
    const nextFocus = focusAfterRemoval(
      order,
      targets.map((target) => target.path),
    );
    const subject = single ? `“${single.name}”` : `${targets.length} items`;
    const bucketSubject = single ? `bucket “${single.name}”` : `${targets.length} buckets`;
    confirmation.ask({
      title: bucket
        ? `Delete ${bucketSubject}?`
        : irreversible
          ? `Permanently delete ${subject}?`
          : `Move ${subject} to the Trash?`,
      description: bucket
        ? "Only empty buckets can be deleted. This can’t be undone."
        : !irreversible
          ? single
            ? "You can restore it later from the Trash."
            : "You can restore them later from the Trash."
          : !single
            ? "The items and everything inside them are deleted from storage. This can’t be undone."
            : single.is_directory
              ? "The folder and everything inside it are deleted from storage. This can’t be undone."
              : "The file is deleted from storage. This can’t be undone.",
      confirmLabel: irreversible ? "Delete" : "Move to Trash",
      pendingLabel: irreversible ? "Deleting…" : "Moving…",
      globalHoldKeys: ["Delete", "Backspace"],
      // Start the deletion and let the sheet close immediately; progress lives
      // in the toast instead of the "Deleting…" pending state.
      onconfirm: () => {
        const paths = targets.map((target) => target.path);
        void (async () => {
          try {
            if (bucket) {
              for (const path of paths) await deleteRemoteBucket(path);
            } else if (remote) {
              await deleteRemoteItems(paths);
            } else {
              const label = `${irreversible ? "Delete" : "Move to Trash"}: ${subject}`;
              if (irreversible) await deleteItems(paths, label);
              else await trashItems(paths, label);
            }
          } catch (error) {
            await this.refreshListing(folder);
            if (remote || bucket)
              await this.showError(`Couldn’t delete ${targetLabel(targets)}`, error);
            else this.listingError = error instanceof Error ? error.message : String(error);
            return;
          }
          this.removeEntries(paths);
          if (nextFocus && this.selection.paths.length === 0) {
            this.setSelection({ paths: [], anchor: nextFocus, focus: nextFocus });
          }
        })();
      },
    });
  }

  openParent() {
    if (!this.isBrowsableFolder()) return;
    const path = parentPath(this.listingPath);
    if (!path || path === this.listingPath) return;
    // The root of an SFTP or FTP location has no parent inside the app.
    if (isServerPath(this.listingPath) && !isServerPath(path)) return;
    // A mounted share of an SMB server goes back to the server's share list.
    const server = networkStatus.serverOfShare(this.listingPath);
    if (server) {
      this.openLocation(server);
      return;
    }
    this.openBreadcrumb(path);
  }

  /** Opens a folder containing the listing, picked from the status bar's path. */
  openBreadcrumb(path: string) {
    if (path === this.listingPath) return;
    const name = toS3Uri(path).split(/[\\/]/).filter(Boolean).at(-1) ?? path;
    this.openLocation({ name, path, kind: "folder" });
  }

  async downloadContextTargets() {
    const targets = this.contextTargets;
    if (targets.length === 0) return;
    const destination = await open({ directory: true, title: "Download to…" });
    if (typeof destination !== "string") return;
    try {
      await downloadRemoteItems(
        targets.map((target) => target.path),
        destination,
      );
    } catch (error) {
      await this.showError(`Couldn’t download ${targetLabel(targets)}`, error);
    }
  }

  async uploadToListing(sources: string[]) {
    const folder = this.listingPath;
    try {
      await uploadRemoteFiles(folder, sources);
    } catch (error) {
      await this.showError("Upload failed", error);
    }
    await this.refreshListing(folder);
  }

  async chooseFilesToUpload() {
    const selection = await open({ multiple: true, title: "Upload" });
    const sources = Array.isArray(selection) ? selection : selection ? [selection] : [];
    if (sources.length) await this.uploadToListing(sources);
  }

  cancelRename() {
    this.renamingPath = "";
  }

  /** Right-click on a selected entry acts on the whole selection; on another entry it selects only that one. */
  handleContextMenu(entry: DirectoryEntry) {
    void this.#loadConvertCapabilities();
    if (this.selectedSet.has(entry.path)) {
      this.contextTargets = this.selectedEntries;
      this.tabs.update({ selection: { ...this.selection, focus: entry.path } });
      return;
    }
    this.contextTargets = [entry];
    // Highlight without previewing, like before multiple selection.
    this.tabs.update({ selection: selectOnly(entry.path) });
  }

  async refreshOpenWithApps() {
    const target = this.contextTarget;
    this.openWithApps = [];
    this.defaultApp = null;
    if (!target || isRemoteLike(target.path)) return;
    const [apps, fallback] = await Promise.all([
      fetchOpenWithApps(target.path).catch(() => []),
      target.is_directory ? null : fetchDefaultApp(target.path).catch(() => null),
    ]);
    if (this.contextTarget !== target) return;
    this.openWithApps = fallback
      ? [fallback, ...apps.filter((app) => app.path !== fallback.path)]
      : apps;
    this.defaultApp = fallback;
  }

  onContextMenuOpenChange(open: boolean) {
    this.contextMenuOpen = open;
    if (open) {
      void this.refreshOpenWithApps();
    } else {
      this.contextTargets = [];
      this.openWithApps = [];
      this.defaultApp = null;
    }
  }

  openContextTargetInNewTab() {
    if (!this.contextTarget?.is_directory) return;
    if (this.contextTarget.kind === "share")
      return this.openEntry(this.contextTarget, { newTab: true });
    this.openLocation(
      { name: this.contextTarget.name, path: this.contextTarget.path, kind: "folder" },
      { newTab: true },
    );
  }

  openContextTarget() {
    if (!this.contextTarget) return;
    if (this.contextTarget.kind === "share") return this.openEntry(this.contextTarget);
    if (isRemoteLike(this.contextTarget.path) && this.contextTarget.is_directory) {
      this.openEntryInApp(this.contextTarget);
      return;
    }
    void this.openPath(this.contextTarget.path);
  }

  /** Opens an entry inside the app: folders navigate in, files jump to their containing
   *  folder and get selected so the preview pane shows them. */
  openEntryInApp(entry: DirectoryEntry) {
    if (entry.is_directory) {
      this.openLocation({ name: entry.name, path: entry.path, kind: "folder" });
      return;
    }
    const parent = parentPath(entry.path) || entry.path;
    this.openLocation({
      name: baseName(parent) || parent,
      path: parent,
      kind: "folder",
    });
    this.selectEntry(entry);
    if (!isRemoteLike(entry.path)) {
      void invoke("record_recent", { path: entry.path, name: entry.name, kind: "file" }).catch(
        () => {},
      );
    }
  }

  /** Browses inside an app bundle instead of launching it, like Finder's "Show Package Contents". */
  showContextTargetPackageContents() {
    const entry = this.contextTarget;
    if (!entry?.is_directory) return;
    this.openLocation({ name: entry.name, path: entry.path, kind: "folder" });
  }

  openContextTargetInApp() {
    if (this.contextTarget) this.openEntryInApp(this.contextTarget);
  }

  openContextTargetLocationInApp() {
    const entry = this.contextTarget;
    if (!entry) return;
    const parent = parentPath(entry.path) || entry.path;
    this.openLocation({
      name: baseName(parent) || parent,
      path: parent,
      kind: "folder",
    });
    this.selectEntry(entry);
  }

  openContextTargetInFinder() {
    if (this.contextTarget) void revealPath(this.contextTarget.path);
  }

  openWithContextTarget(appPath: string) {
    if (this.contextTarget) void openWithTarget(this.contextTarget.path, appPath);
  }

  async openWithOtherApplication() {
    const path = this.contextTarget?.path;
    if (!path) return;
    const appPath = await chooseApplication();
    if (appPath) await openWithTarget(path, appPath);
  }

  copyContextPaths() {
    if (this.contextTargets.length === 0) return;
    // Files inside a mount copy their local path, which other apps can open.
    const copied = this.contextTargets
      .map(({ path }) => (isServerPath(path) ? this.displayPath(path) : toS3Uri(path)))
      .join("\n");
    void navigator.clipboard
      .writeText(copied)
      .catch((error: unknown) => this.showError("Couldn’t copy", error));
  }

  async duplicateContextTargets() {
    const targets = this.contextTargets;
    for (const target of targets) {
      try {
        if (isRemoteLike(target.path)) await copyItem(target.path, parentPath(target.path));
        else await copyItems([target.path], parentPath(target.path), `Duplicate: ${target.name}`);
      } catch (error) {
        if (isRemoteLike(target.path))
          void this.showError(`Couldn’t duplicate ${target.name}`, error);
        else this.listingError = error instanceof Error ? error.message : String(error);
        break;
      }
    }
    if (targets.length && this.isBrowsableFolder()) await this.refreshListing(this.listingPath);
  }

  async moveContextTargetsTo() {
    await this.transferContextTargets("Move to…", "move");
  }

  async copyContextTargetsTo() {
    await this.transferContextTargets("Copy to…", "copy");
  }

  private async transferContextTargets(title: string, mode: "copy" | "move") {
    const targets = this.contextTargets;
    if (targets.length === 0) return;
    const destination = await open({ directory: true, title, defaultPath: this.listingPath });
    if (typeof destination !== "string") return;
    const paths = targets.map((target) => target.path);
    const label = `${mode === "move" ? "Move" : "Copy"}: ${paths.length} items`;
    try {
      if (targets.some((target) => isRemoteLike(target.path))) {
        for (const path of paths) {
          if (mode === "move") await moveItem(path, destination);
          else await copyItem(path, destination);
        }
      } else if (mode === "move") {
        await moveItems(paths, destination, label);
      } else {
        await copyItems(paths, destination, label);
      }
    } catch (error) {
      this.listingError = error instanceof Error ? error.message : String(error);
    }
    if (this.isBrowsableFolder()) await this.refreshListing(this.listingPath);
  }

  /** Extensions the backend can convert; empty until loaded on the first right-click. */
  convertReadable = $state<string[]>([]);
  convertWritable = $state<ImageFormat[]>([]);
  convertDialogOpen = $state(false);
  convertTargets = $state<DirectoryEntry[]>([]);
  #convertLoaded = false;

  async #loadConvertCapabilities() {
    if (this.#convertLoaded) return;
    this.#convertLoaded = true;
    try {
      const capabilities = await convertCapabilities();
      this.convertReadable = capabilities.readableExtensions;
      this.convertWritable = capabilities.writable;
    } catch {
      this.#convertLoaded = false;
    }
  }

  get canConvertContextTargets(): boolean {
    const targets = this.contextTargets;
    if (targets.length === 0 || targets.some((target) => target.is_directory)) return false;
    if (targets.some((target) => isRemoteLike(target.path))) return false;
    return isConvertible(
      targets.map((target) => target.name),
      this.convertReadable,
    );
  }

  get quickConvertKinds(): QuickKind[] {
    return quickKindsFor(this.contextTargets.map((target) => target.name));
  }

  async #runConvert(
    targets: DirectoryEntry[],
    options: ConvertOptions,
    replaceOriginal: boolean,
  ) {
    try {
      const outcome = await convertImages(
        targets.map((target) => target.path),
        options,
        replaceOriginal,
      );
      if (outcome.failed.length) {
        await message(
          outcome.failed.map((failure) => `${failure.name}: ${failure.error}`).join("\n"),
          {
            title:
              outcome.failed.length === 1
                ? `Couldn’t convert “${outcome.failed[0].name}”`
                : `Couldn’t convert ${outcome.failed.length} images`,
            kind: "error",
          },
        );
      }
    } catch (error) {
      await this.showError(`Couldn’t convert ${targetLabel(targets)}`, error);
      return;
    }
    await this.refreshListing(this.listingPath);
  }

  async quickConvert(kind: QuickKind) {
    if (!this.canConvertContextTargets) return;
    await this.#runConvert(this.contextTargets, quickOptions(kind), false);
  }

  openConvertDialog() {
    if (!this.canConvertContextTargets || this.convertWritable.length === 0) return;
    this.convertTargets = this.contextTargets;
    this.convertDialogOpen = true;
  }

  async convertSelected(options: ConvertOptions, replaceOriginal: boolean) {
    const targets = this.convertTargets;
    this.convertDialogOpen = false;
    if (targets.length === 0) return;
    await this.#runConvert(targets, options, replaceOriginal);
  }

  /** Items the video and audio conversion dialog is open for. */
  transcodeDialogOpen = $state(false);
  transcodeTargets = $state<DirectoryEntry[]>([]);

  /** "video" or "audio" when every right-clicked item is a local file of that kind. */
  get mediaContextKind(): "video" | "audio" | null {
    const targets = this.contextTargets;
    if (targets.length === 0 || this.remoteRoot || this.serverRoot) return null;
    if (targets.some((target) => target.is_directory || isRemoteLike(target.path))) return null;
    return mediaKindOf(targets.map((target) => target.name));
  }

  get quickMediaKinds(): QuickMediaKind[] {
    return quickMediaKindsFor(this.contextTargets.map((target) => target.name));
  }

  openTranscodeDialog(): boolean {
    if (!this.mediaContextKind) return false;
    this.transcodeTargets = this.contextTargets;
    this.transcodeDialogOpen = true;
    return true;
  }

  async #runTranscode(
    targets: DirectoryEntry[],
    options: TranscodeOptions,
    suffix: string | null,
    replaceOriginal: boolean,
  ) {
    try {
      const outcome = await transcodeRun(
        targets.map((target) => target.path),
        options,
        suffix,
        replaceOriginal,
      );
      if (outcome.failed.length) {
        await message(
          outcome.failed.map((failure) => `${failure.name}: ${failure.error}`).join("\n"),
          {
            title:
              outcome.failed.length === 1
                ? `Couldn’t convert “${outcome.failed[0].name}”`
                : `Couldn’t convert ${outcome.failed.length} files`,
            kind: "error",
          },
        );
      }
    } catch (error) {
      await this.showError(`Couldn’t convert ${targetLabel(targets)}`, error);
      return;
    }
    await this.refreshListing(this.listingPath);
  }

  async transcodeSelected(options: TranscodeOptions, suffix: string | null, replaceOriginal: boolean) {
    const targets = this.transcodeTargets;
    this.transcodeDialogOpen = false;
    if (targets.length === 0) return;
    await this.#runTranscode(targets, options, suffix, replaceOriginal);
  }

  /** One-click conversion. Without ffmpeg it opens the dialog, which offers to download it. */
  async quickTranscode(kind: QuickMediaKind) {
    if (!this.mediaContextKind) return;
    const targets = this.contextTargets;
    const status = await ffmpegStatus().catch(() => null);
    if (!status?.available) {
      this.openTranscodeDialog();
      return;
    }
    const { options, suffix } = quickMediaOptions(kind);
    await this.#runTranscode(targets, options, suffix, false);
  }

  async openCompressDialog() {
    const targets = this.contextTargets;
    if (targets.length === 0 || targets.some((target) => isRemoteLike(target.path))) return;
    if (!this.#sevenZipLoaded) {
      try {
        this.sevenZipPath = await detectSevenZip();
      } catch {
        this.sevenZipPath = null;
      }
      this.#sevenZipLoaded = true;
    }
    this.compressTargets = targets;
    this.compressDialogOpen = true;
  }

  async createCompressed(name: string, format: CompressFormat) {
    const targets = this.compressTargets;
    if (targets.length === 0) return;
    const parent = parentPath(targets[0].path) || targets[0].path;
    const destination = `${parent}${name}${compressExtension(format)}`;
    this.compressDialogOpen = false;
    try {
      await createArchive(
        targets.map((target) => target.path),
        destination,
      );
    } catch (error) {
      await this.showError(`Couldn’t compress ${targetLabel(targets)}`, error);
      return;
    }
    await this.refreshListing(this.listingPath);
  }

  extractContextTargetHere() {
    const target = this.contextTarget;
    if (!target || isRemoteLike(target.path)) return;
    void extraction.run({
      archive: target.path,
      destination: parentPath(target.path) || target.path,
    });
  }

  async extractContextTargetTo() {
    const target = this.contextTarget;
    if (!target || isRemoteLike(target.path)) return;
    const destination = await open({
      directory: true,
      title: "Extract to…",
      defaultPath: parentPath(target.path) || target.path,
    });
    if (typeof destination !== "string") return;
    void extraction.run({ archive: target.path, destination });
  }

  goBack() {
    this.scrollPositions.delete(this.tabs.activeId);
    this.tabs.back();
  }

  goForward() {
    this.scrollPositions.delete(this.tabs.activeId);
    this.tabs.forward();
  }

  /** A trackpad swipe moved: follow the finger. Amount is -1..1, positive is back. */
  updateSwipe(amount: number) {
    if (amount === 0 || this.keyboardBlocked()) return;
    this.swipeActive = true;
    this.swipeSettling = false;
    this.swipeAmount = amount;
    this.swipeDirection = amount > 0 ? "back" : "forward";
  }

  /** The swipe ended: commit the navigation or spring back. */
  finishSwipe({ committed }: { committed: boolean }) {
    if (!this.swipeActive) return;
    const direction = this.swipeDirection;
    if (committed && direction) {
      if (direction === "back") this.goBack();
      else this.goForward();
      this.#endSwipe();
      return;
    }
    this.swipeSettling = true;
    this.swipeAmount = 0;
    const token = ++this.#swipeToken;
    setTimeout(() => {
      if (token === this.#swipeToken) this.#endSwipe();
    }, 260);
  }

  #endSwipe() {
    this.#swipeToken++;
    this.swipeActive = false;
    this.swipeSettling = false;
    this.swipeAmount = 0;
    this.swipeDirection = null;
  }

  /** Keys that act on the file list wait while renaming, a context menu or a confirmation is open. */
  keyboardBlocked(): boolean {
    return Boolean(this.renamingPath) || this.contextMenuOpen || confirmation.open;
  }

  keyboardView(): "list" | "grid" {
    return this.navigator?.view() ?? this.listView;
  }

  /** Entries in the order keyboard navigation follows: what the mounted list shows. */
  private keyboardOrder(showHidden: boolean): DirectoryEntry[] {
    return (
      this.navigator?.order() ??
      this.sourceEntries.filter((entry) => showHidden || !entry.is_hidden)
    );
  }

  private focusedEntry(showHidden: boolean): DirectoryEntry | undefined {
    return this.keyboardOrder(showHidden).find((entry) => entry.path === this.focusPath);
  }

  private navLayout(count: number): NavLayout {
    return {
      count,
      columns: this.navigator?.columns() ?? 1,
      pageRows: this.navigator?.pageRows() ?? 10,
      view: this.keyboardView(),
    };
  }

  /** Focuses `paths[index]`. In visual mode the range from the anchor is selected instead. */
  private moveTo(paths: string[], index: number, modifiers: { shift: boolean; primary: boolean }) {
    const target = paths[index];
    this.setSelection(
      this.visual
        ? visualRange(paths, this.visual, target)
        : applyNav(this.selection, paths, target, modifiers),
    );
    this.navigator?.scrollToIndex(index);
  }

  /** Windows Explorer rules: Shift extends the range, the primary modifier moves focus only. */
  moveFocus(
    key: NavKey,
    modifiers: { shift: boolean; primary: boolean },
    showHidden: boolean,
  ): boolean {
    if (this.tabs.active.location.kind === "overview") return false;
    const paths = this.keyboardOrder(showHidden).map((entry) => entry.path);
    const index = navTarget(paths.indexOf(this.focusPath), key, this.navLayout(paths.length));
    if (index === null) return false;
    this.moveTo(paths, index, modifiers);
    return true;
  }

  /** Finder-style type-to-select: jumps to the first entry whose name starts with the typed text. */
  typeSelect(char: string, showHidden: boolean): boolean {
    if (this.tabs.active.location.kind === "overview" || this.visual) return false;
    const entries = this.keyboardOrder(showHidden);
    const query = this.#typeSelect.push(char, Date.now());
    const current = entries.findIndex((entry) => entry.path === this.focusPath);
    const index = typeSelectTarget(
      entries.map((entry) => entry.name),
      query,
      current,
    );
    if (index === null) return true;
    this.moveTo(
      entries.map((entry) => entry.path),
      index,
      { shift: false, primary: false },
    );
    return true;
  }

  moveHalfPage(direction: 1 | -1, showHidden: boolean): boolean {
    if (this.tabs.active.location.kind === "overview") return false;
    const paths = this.keyboardOrder(showHidden).map((entry) => entry.path);
    const index = halfPageTarget(
      paths.indexOf(this.focusPath),
      direction,
      this.navLayout(paths.length),
    );
    if (index === null) return false;
    this.moveTo(paths, index, { shift: false, primary: false });
    return true;
  }

  /** Opens the focused entry: folders in place, files with their default app. */
  enterOrOpenFocused(showHidden: boolean): boolean {
    if (this.tabs.active.location.kind === "overview") return false;
    const entry = this.focusedEntry(showHidden);
    if (!entry) return false;
    this.openEntry(entry);
    return true;
  }

  toggleFocusedAndNext(showHidden: boolean): boolean {
    this.visual = null;
    if (!this.selectFocused("toggle", showHidden)) return false;
    this.moveFocus("ArrowDown", { shift: false, primary: true }, showHidden);
    return true;
  }

  invertSelection(showHidden: boolean): boolean {
    if (this.tabs.active.location.kind === "overview") return false;
    this.setSelection(
      invert(
        this.selection,
        this.keyboardOrder(showHidden).map((entry) => entry.path),
      ),
    );
    return true;
  }

  startVisual(mode: "add" | "remove", showHidden: boolean): boolean {
    if (this.tabs.active.location.kind === "overview") return false;
    const paths = this.keyboardOrder(showHidden).map((entry) => entry.path);
    const anchor = paths.includes(this.focusPath) ? this.focusPath : paths[0];
    if (!anchor) return false;
    this.visual = { mode, anchor, base: this.selection.paths };
    this.setSelection(visualRange(paths, this.visual, anchor));
    return true;
  }

  exitVisual(): boolean {
    if (!this.visual) return false;
    this.visual = null;
    return true;
  }

  renameFocused(showHidden: boolean): boolean {
    if (this.tabs.active.location.kind === "overview" || this.remoteRoot || this.serverRoot)
      return false;
    // With several items selected, F2 opens the batch rename, like Finder.
    if (this.selectedEntries.length >= 2) return this.openBatchRename(this.selectedEntries);
    const entry =
      this.focusedEntry(showHidden) ??
      (this.selectedEntries.length === 1 ? this.selectedEntries[0] : undefined);
    if (!entry) return false;
    this.renamingPath = entry.path;
    return true;
  }

  createFromKeyboard(kind: CreateKind): boolean {
    if (!this.isBrowsableFolder()) return false;
    void this.createItem(kind);
    return true;
  }

  /** Copies paths or names of the selection (or the focused entry), one per line. */
  copyText(kind: CopyTextKind, showHidden: boolean): boolean {
    const shown = (path: string) => (isServerPath(path) ? this.displayPath(path) : toS3Uri(path));
    let text: string;
    if (kind === "dirPath") {
      if (!this.listingPath) return false;
      text = shown(this.listingPath);
    } else {
      const focused = this.focusedEntry(showHidden);
      const targets =
        this.selectedEntries.length > 0 ? this.selectedEntries : focused ? [focused] : [];
      if (targets.length === 0) return false;
      text = targets
        .map((entry) =>
          kind === "path" ? shown(entry.path) : kind === "name" ? entry.name : fileStem(entry.name),
        )
        .join("\n");
    }
    void navigator.clipboard
      .writeText(text)
      .catch((error: unknown) => this.showError("Couldn’t copy", error));
    return true;
  }

  sortFromKeyboard(column: SortColumn, dir: SortDir): boolean {
    if (!this.navigator) return false;
    this.navigator.sort(column, dir);
    return true;
  }

  /** Opens the focused folder; false when focus is not on a folder. */
  enterFocused(showHidden: boolean): boolean {
    if (this.tabs.active.location.kind === "overview") return false;
    const entry = this.focusedEntry(showHidden);
    if (!entry?.is_directory) return false;
    this.openEntry(entry);
    return true;
  }

  selectFocused(mode: "only" | "toggle", showHidden: boolean): boolean {
    if (this.tabs.active.location.kind === "overview") return false;
    const entry = this.focusedEntry(showHidden);
    if (!entry) return false;
    this.setSelection(
      mode === "toggle" ? toggle(this.selection, entry.path) : selectOnly(entry.path),
    );
    return true;
  }

  selectAllListed(showHidden: boolean): boolean {
    if (this.tabs.active.location.kind === "overview") return false;
    this.setSelection(selectAll(this.keyboardOrder(showHidden).map((entry) => entry.path)));
    return true;
  }

  clearSelectionIfAny(): boolean {
    if (this.tabs.active.location.kind === "overview" || this.selection.paths.length === 0)
      return false;
    this.clearSelection();
    return true;
  }

  trashSelection({ permanent }: { permanent: boolean }): boolean {
    if (this.tabs.active.location.kind === "overview") return false;
    const entries = this.selectedEntries;
    if (entries.length === 0) return false;
    this.deleteEntries(entries, { permanent });
    return true;
  }

  /** Opens the selected entries. With several selected, folders open in new tabs. */
  openSelection(): boolean {
    const entries = this.selectedEntries;
    if (entries.length === 0) return false;
    if (entries.length === 1) this.openEntry(entries[0]);
    else for (const entry of entries) this.openEntry(entry, { newTab: entry.is_directory });
    return true;
  }

  openParentFromKeyboard(): boolean {
    if (this.tabs.active.location.kind === "overview") return false;
    this.openParent();
    return true;
  }

  openCreatedBucket({ bucket, warning }: CreatedBucket) {
    void this.refreshListing(this.listingPath);
    this.openLocation({ name: bucket.name, path: bucket.path, kind: "folder" });
    if (warning) void message(warning, { title: "Bucket created with warnings", kind: "warning" });
  }
}
