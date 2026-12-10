/**
 * HTML files and folders the user trusted to load remote images, styles and fonts
 * in the rendered preview. A trusted folder covers its subfolders too.
 */
type TrustStorage = Pick<Storage, "getItem" | "setItem">;
type TrustList = { files: string[]; folders: string[] };

const HTML_TRUST_STORAGE = "html-trust";
/** Oldest entries are forgotten past this many, so storage doesn't grow forever. */
export const HTML_TRUST_LIMIT = 500;

export type HtmlTrust = "file" | "folder" | null;

/** `/a/b/` and `/a/b` are the same path; a root like `/` stays as is. */
function normalize(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  return trimmed && !trimmed.endsWith(":") ? trimmed : path;
}

/** The folder that holds `path`, or `""` when it has none. */
export function parentFolder(path: string): string {
  const index = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (index < 0) return "";
  return index === 0 ? path.slice(0, 1) : path.slice(0, index);
}

function isInside(path: string, folder: string): boolean {
  if (path === folder) return true;
  const prefix = /[\\/]$/.test(folder) ? folder : folder + (folder.includes("\\") ? "\\" : "/");
  return path.startsWith(prefix);
}

function readAll(storage: TrustStorage): TrustList {
  try {
    const parsed = JSON.parse(storage.getItem(HTML_TRUST_STORAGE) ?? "{}") as Partial<TrustList>;
    const strings = (value: unknown) =>
      Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
    return { files: strings(parsed?.files), folders: strings(parsed?.folders) };
  } catch {
    return { files: [], folders: [] };
  }
}

function writeAll(list: TrustList, storage: TrustStorage) {
  try {
    storage.setItem(
      HTML_TRUST_STORAGE,
      JSON.stringify({
        files: list.files.slice(-HTML_TRUST_LIMIT),
        folders: list.folders.slice(-HTML_TRUST_LIMIT),
      }),
    );
  } catch {
    /* storage full or unavailable: trust still applies until the preview changes */
  }
}

/** How `path` is trusted: by itself, through a folder above it, or not at all. */
export function htmlTrust(path: string, storage: TrustStorage = localStorage): HtmlTrust {
  if (!path) return null;
  const key = normalize(path);
  const list = readAll(storage);
  if (list.folders.some((folder) => isInside(key, folder))) return "folder";
  return list.files.includes(key) ? "file" : null;
}

export function trustHtmlFile(path: string, storage: TrustStorage = localStorage) {
  if (!path) return;
  const key = normalize(path);
  const list = readAll(storage);
  list.files = [...list.files.filter((file) => file !== key), key];
  writeAll(list, storage);
}

/** Trusts every HTML file in `folder` and its subfolders. */
export function trustHtmlFolder(folder: string, storage: TrustStorage = localStorage) {
  if (!folder) return;
  const key = normalize(folder);
  const list = readAll(storage);
  list.folders = [...list.folders.filter((saved) => saved !== key), key];
  writeAll(list, storage);
}

/** Removes the file entry and every folder entry that covers `path`. */
export function untrustHtml(path: string, storage: TrustStorage = localStorage) {
  if (!path) return;
  const key = normalize(path);
  const list = readAll(storage);
  list.files = list.files.filter((file) => file !== key);
  list.folders = list.folders.filter((folder) => !isInside(key, folder));
  writeAll(list, storage);
}
