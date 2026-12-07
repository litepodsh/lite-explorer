import { Channel, invoke } from "@tauri-apps/api/core";
import type { TreemapEntry } from "./types.js";
import { measuredEntries, type MeasuredSize } from "./usage.js";

type SizeProgress = { sizes: MeasuredSize[]; done: boolean; error: string | null };

/**
 * Lets the treemap step into a folder: measures its children with the same scan the file
 * list uses for "Calculate sizes", and keeps finished levels so going back up is instant.
 */
export class FolderDrill {
  /** Folders entered below the home folder, outermost first. Empty means the home level. */
  trail = $state<string[]>([]);
  entries = $state<TreemapEntry[]>([]);
  scanning = $state(false);
  error = $state("");

  path = $derived(this.trail.at(-1) ?? null);

  #cache = new Map<string, TreemapEntry[]>();
  #request = "";

  enter(path: string): void {
    this.trail = [...this.trail, path];
    this.#show(path);
  }

  /** Goes back to `depth` folders deep; 0 is the home level. */
  goTo(depth: number): void {
    if (depth >= this.trail.length) return;
    this.trail = this.trail.slice(0, depth);
    const path = this.path;
    if (path) this.#show(path);
    else this.#cancel();
  }

  /** Measures the current folder again, ignoring the saved result. */
  refresh(): void {
    const path = this.path;
    if (!path) return;
    this.#cache.delete(path);
    this.#show(path);
  }

  dispose(): void {
    this.#cancel();
  }

  #show(path: string): void {
    this.#cancel();
    this.error = "";
    const cached = this.#cache.get(path);
    if (cached) {
      this.entries = cached;
      return;
    }
    this.entries = [];
    void this.#scan(path);
  }

  #cancel(): void {
    const requestId = this.#request;
    this.#request = "";
    this.scanning = false;
    if (requestId) void invoke("cancel_directory_size_scan", { requestId }).catch(console.error);
  }

  async #scan(path: string): Promise<void> {
    const requestId = crypto.randomUUID();
    this.#request = requestId;
    this.scanning = true;
    const sizes = new Map<string, MeasuredSize>();
    const channel = new Channel<SizeProgress>();
    channel.onmessage = (update) => {
      if (this.#request !== requestId) return;
      for (const item of update.sizes) sizes.set(item.path, item);
      if (update.sizes.length > 0) this.entries = measuredEntries(sizes);
      if (!update.done) return;
      this.#request = "";
      this.scanning = false;
      if (update.error) this.error = update.error;
      else this.#cache.set(path, this.entries);
    };
    try {
      await invoke("scan_directory_sizes", { path, requestId, onProgress: channel });
      // The user may have moved on while the start command was being dispatched.
      if (this.#request !== requestId)
        void invoke("cancel_directory_size_scan", { requestId }).catch(console.error);
    } catch (reason) {
      if (this.#request !== requestId) return;
      this.#request = "";
      this.scanning = false;
      this.error = reason instanceof Error ? reason.message : String(reason);
    }
  }
}
