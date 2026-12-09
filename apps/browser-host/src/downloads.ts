// Feature #8 (files): chrome.downloads for the server browser, over CDP. The real extension worker (background.ts, D-158)
// listens to chrome.downloads.onCreated / onChanged and reads the finished file with chrome.downloads.search; in the
// owner's Chrome it re-fetches the URL, because an extension cannot open the Downloads folder. Here the host IS the
// browser, so the file is given straight to the worker and nothing is fetched again (a POST download, a blob the page
// revoked and a URL on a private address all work or fail safe, and the host never makes a request a page named).
//
// Rules kept here:
//  - Chrome writes into ONE directory per user (`allowAndName`: the file is named by its guid). The directory is 0700 and
//    never shared: user A's shim reads only A's directory (isolation test).
//  - A page never names a path. The only file ever opened is `<dir>/<guid>` where the guid is the one Chrome's own event
//    carried and must match GUID_RE; it is opened O_NOFOLLOW, must be a regular file and at most DOWNLOAD_MAX_BYTES.
//  - No file stays on disk: the bytes are read into memory at the moment the download completes and the disk copy is
//    removed at once (also a cancelled or interrupted one, also any left over after DISK_TTL_MS). The memory copy lives until
//    the worker's search took it, or MEMORY_TTL_MS (the server's own grace for a late receipt is 2 minutes).
//  - R2: only code handles the bytes. The worker uploads them to the app's evidence store; the AI sees a masked name and type.
import { constants, type Stats } from "node:fs";
import { chmod, mkdir, open, readdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DOWNLOAD_MAX_BYTES, DOWNLOAD_TYPES, baseName, bytesMatchType, type DownloadType } from "@orchesh/shared";
import type { CdpEvent, CdpLike } from "./cdp.ts";
import { event } from "./chrome-shim.ts";
import { profileName } from "./chrome-launch.ts";

export { GUID_RE } from "./guid.ts";
import { GUID_RE } from "./guid.ts";
/** How long a finished file's bytes wait in memory for the worker to take them. */
export const MEMORY_TTL_MS = 120_000;
/** The longest a download may stay on disk (running, or left behind by a crash of the worker). */
export const DISK_TTL_MS = 30 * 60_000;
/** Downloads remembered per user (the oldest go first). */
const MAX_ITEMS = 50;
/** L4: bytes held in memory per user at once; over it the oldest finished files lose their bytes (the worker then notes `file_unread`). */
export const MAX_HELD_BYTES = 30 * 1024 * 1024;

/** The per-user download directory: next to, never inside, any Chrome profile. */
export const downloadDirFor = (profileRoot: string, userId: string): string => join(profileRoot, "_downloads", profileName(userId));

/** The `chrome.downloads.DownloadItem` fields the worker reads (downloads.ts DownloadInfo) plus the usual ones. */
export interface DownloadItem {
  id: number;
  url: string;
  finalUrl: string;
  referrer: string;
  filename: string;
  mime: string;
  fileSize: number;
  totalBytes: number;
  bytesReceived: number;
  state: "in_progress" | "interrupted" | "complete";
  paused: boolean;
  canResume: boolean;
  danger: "safe";
  exists: boolean;
  startTime: string;
  incognito: false;
  error?: string;
}

interface Entry {
  item: DownloadItem;
  guid: string;
  /** The finished file, until the worker's search takes it (or the TTL). */
  bytes?: Buffer;
  /** Completion order (L-a): evicting goes by this, not by the order the downloads began. */
  doneSeq?: number;
  timer?: NodeJS.Timeout;
}

/** File access for a download directory the host process cannot open itself (launcher-backed). Every method is for ONE user's directory. */
export interface DownloadFiles {
  /** Empty the directory (create it when missing), owned by the user's Chrome uid, mode 0700. */
  prepare(): Promise<void>;
  /** The bytes of `<dir>/<guid>` (a regular file, no symlink, at most `max` bytes), else undefined. */
  read(guid: string, max: number): Promise<Buffer | undefined>;
  /** Remove `<dir>/<guid>` and its `.crdownload`. */
  wipe(guid: string): Promise<void>;
  list(): Promise<string[]>;
}

export interface DownloadsOptions {
  /** The user's own download directory (created 0700). */
  dir: string;
  /** URL of a tab's main frame by CDP frame id: the download's referrer. Unknown frame: no referrer. */
  frameUrl?: (frameId: string) => string | undefined;
  /** true = refuse this URL (SSRF rules). A refused download is cancelled and never shown to the worker. */
  blocked?: (url: string) => Promise<boolean>;
  /** The files live where the host's own uid cannot reach (Chrome runs as the user's own uid): the root launcher does the file work. */
  files?: DownloadFiles;
  maxBytes?: number;
  /** Total bytes of finished files held in memory (default MAX_HELD_BYTES). */
  maxHeldBytes?: number;
  memoryTtlMs?: number;
  diskTtlMs?: number;
}

type Delta = { id: number; state?: { previous?: string; current: string }; error?: { current: string }; fileSize?: { previous?: number; current: number }; exists?: { current: boolean } };

export class ServerDownloads {
  readonly onCreated = event<[DownloadItem]>();
  readonly onChanged = event<[Delta]>();
  private readonly dir: string;
  private readonly max: number;
  private readonly heldMax: number;
  private readonly memTtl: number;
  private readonly diskTtl: number;
  private readonly entries = new Map<number, Entry>();
  private readonly byGuid = new Map<string, Entry>();
  private next = 1;
  private doneCount = 0;
  private chain: Promise<unknown> = Promise.resolve();
  private off: (() => void) | undefined;
  private closed = false;

  constructor(private readonly cdp: CdpLike, private readonly o: DownloadsOptions) {
    this.dir = resolve(o.dir);
    this.max = o.maxBytes ?? DOWNLOAD_MAX_BYTES;
    this.heldMax = o.maxHeldBytes ?? MAX_HELD_BYTES;
    this.memTtl = o.memoryTtlMs ?? MEMORY_TTL_MS;
    this.diskTtl = o.diskTtlMs ?? DISK_TTL_MS;
  }

  /** Create the directory (empty, 0700), tell Chrome to save into it and report every download. */
  async start(): Promise<void> {
    if (this.o.files) await this.o.files.prepare(); // the root launcher owns the directory (Chrome runs as another uid)
    else {
      await rm(this.dir, { recursive: true, force: true }); // nothing from an earlier session stays
      await mkdir(this.dir, { recursive: true, mode: 0o700 });
      await chmod(this.dir, 0o700);
    }
    this.off = this.cdp.on((e) => this.handle(e));
    await this.cdp.send("Browser.setDownloadBehavior", { behavior: "allowAndName", downloadPath: this.dir, eventsEnabled: true });
  }

  /** Stop, drop everything held and remove the directory. */
  async dispose(): Promise<void> {
    this.closed = true;
    this.off?.();
    for (const e of this.entries.values()) {
      clearTimeout(e.timer);
      e.bytes = undefined;
    }
    this.entries.clear();
    this.byGuid.clear();
    if (this.o.files) await this.o.files.prepare().catch(() => undefined); // empties the directory
    else await rm(this.dir, { recursive: true, force: true }).catch(() => undefined);
  }

  /** CDP events (browser level, no session). Handled one after the other, so a download's events keep their order. */
  handle(e: CdpEvent): void {
    if (this.closed || e.sessionId) return;
    if (e.method !== "Browser.downloadWillBegin" && e.method !== "Browser.downloadProgress") return;
    this.chain = this.chain.then(() => (e.method === "Browser.downloadWillBegin" ? this.begin(e.params) : this.progress(e.params))).catch(() => undefined);
  }

  /** Test hook: resolves when every event handled so far is done. */
  idle(): Promise<void> {
    return this.chain.then(() => undefined);
  }

  /**
   * chrome.downloads.search. Only `search({id})` (one item) hands over a finished file's bytes, once, as a data: URL
   * (see file header). A search without an id lists the items and never encodes or releases any bytes (L4).
   */
  async search(q: { id?: number } = {}): Promise<DownloadItem[]> {
    const one = q.id !== undefined;
    const all = one ? [this.entries.get(q.id!)].filter((x): x is Entry => !!x) : [...this.entries.values()];
    return all.map((en) => {
      const out: DownloadItem = { ...en.item };
      if (en.item.state === "complete") {
        const mime = en.item.mime || "application/octet-stream";
        // Bytes held and asked for by id: the worker reads them from this URL (readWay "data"). Otherwise (taken already,
        // expired, evicted, unreadable, too big, or a list call): a URL it can never fetch, so the host makes no request.
        out.finalUrl = one && en.bytes ? `data:${mime};base64,${en.bytes.toString("base64")}` : "about:blank";
        if (one && en.bytes) this.release(en);
      }
      return out;
    });
  }

  /**
   * L4: keep the held bytes of all finished files under the cap, dropping the one that finished longest ago first (the entry
   * stays, without bytes). L-a: the order is completion, not begin; the file that just completed (`keep`) is never evicted.
   */
  private evictBytes(keep: Entry): void {
    let held = 0;
    for (const e of this.entries.values()) held += e.bytes?.length ?? 0;
    const order = [...this.entries.values()].filter((e) => e !== keep && e.bytes).sort((a, b) => (a.doneSeq ?? 0) - (b.doneSeq ?? 0));
    for (const e of order) {
      if (held <= this.heldMax) break;
      held -= e.bytes!.length;
      this.release(e);
    }
  }

  // ── events ──────────────────────────────────────────────────────────────────────────────────────────────────

  private async begin(p: Record<string, unknown>): Promise<void> {
    const guid = typeof p.guid === "string" ? p.guid : "";
    const url = typeof p.url === "string" ? p.url : "";
    if (!GUID_RE.test(guid) || this.byGuid.has(guid)) return;
    if (this.o.blocked && /^https?:/i.test(url) && (await this.o.blocked(url).catch(() => true))) {
      await this.cdp.send("Browser.cancelDownload", { guid }).catch(() => undefined);
      await this.wipe(guid);
      return;
    }
    const name = baseName(typeof p.suggestedFilename === "string" ? p.suggestedFilename : "") || guid;
    const frameId = typeof p.frameId === "string" ? p.frameId : "";
    const item: DownloadItem = {
      id: this.next++, url, finalUrl: url, referrer: (frameId && this.o.frameUrl?.(frameId)) || "",
      // Chrome's `filename` is a full path; this one only names the file (the worker keeps the base name). The file itself is not kept here.
      filename: join(this.dir, name), mime: "", fileSize: -1, totalBytes: -1, bytesReceived: 0,
      state: "in_progress", paused: false, canResume: false, danger: "safe", exists: false, startTime: new Date().toISOString(), incognito: false,
    };
    const en: Entry = { item, guid };
    this.entries.set(item.id, en);
    this.byGuid.set(guid, en);
    en.timer = setTimeout(() => void this.expire(en, true), this.diskTtl);
    en.timer.unref();
    while (this.entries.size > MAX_ITEMS) this.forget([...this.entries.values()][0]!);
    this.onCreated.fire({ ...item });
  }

  private async progress(p: Record<string, unknown>): Promise<void> {
    const guid = typeof p.guid === "string" ? p.guid : "";
    const en = this.byGuid.get(guid);
    if (!en || en.item.state !== "in_progress") return;
    const state = p.state;
    const received = Number(p.receivedBytes);
    const total = Number(p.totalBytes);
    if (Number.isFinite(received)) en.item.bytesReceived = received;
    if (Number.isFinite(total) && total > 0) en.item.totalBytes = total;
    if (state === "inProgress") {
      // A file bigger than the cap is stopped while it runs: the disk is the limit, not the worker's later check.
      // shortcut: a download over the cap is `interrupted` (the worker skips it silently, no `file_size` note) — upgrade: report it complete with its real fileSize so the worker notes it
      if (en.item.bytesReceived > this.max || en.item.totalBytes > this.max) await this.interrupt(en, "FILE_TOO_LARGE", true);
      return;
    }
    if (state === "canceled") return void (await this.interrupt(en, "USER_CANCELED", false));
    if (state !== "completed") return;
    const size = en.item.bytesReceived;
    const bytes = size > this.max ? undefined : await this.readFile(guid);
    await this.wipe(guid);
    if (bytes) {
      en.bytes = bytes;
      en.item.mime = sniffMime(bytes);
      en.item.fileSize = bytes.length;
      en.item.totalBytes = bytes.length;
      en.item.exists = true;
    } else {
      en.item.fileSize = size;
    }
    en.item.state = "complete";
    en.doneSeq = ++this.doneCount;
    this.evictBytes(en);
    clearTimeout(en.timer);
    en.timer = setTimeout(() => void this.expire(en, false), this.memTtl);
    en.timer.unref();
    this.onChanged.fire({ id: en.item.id, state: { previous: "in_progress", current: "complete" }, fileSize: { current: en.item.fileSize }, exists: { current: en.item.exists } });
  }

  private async interrupt(en: Entry, error: string, cancel: boolean): Promise<void> {
    if (cancel) await this.cdp.send("Browser.cancelDownload", { guid: en.guid }).catch(() => undefined);
    await this.wipe(en.guid);
    en.item.state = "interrupted";
    en.item.error = error;
    clearTimeout(en.timer);
    en.timer = setTimeout(() => this.forget(en), this.memTtl);
    en.timer.unref();
    this.onChanged.fire({ id: en.item.id, state: { previous: "in_progress", current: "interrupted" }, error: { current: error } });
  }

  // ── files ───────────────────────────────────────────────────────────────────────────────────────────────────

  /** `<dir>/<guid>` — and only that: the guid is checked, the path re-checked to sit directly inside the user's directory. */
  filePath(guid: string, suffix = ""): string | undefined {
    if (!GUID_RE.test(guid)) return undefined;
    const path = resolve(this.dir, guid + suffix);
    return path === join(this.dir, guid + suffix) && path.startsWith(this.dir + "/") ? path : undefined;
  }

  private async readFile(guid: string): Promise<Buffer | undefined> {
    const path = this.filePath(guid);
    if (!path) return undefined;
    if (this.o.files) return this.o.files.read(guid, this.max).catch(() => undefined);
    let h;
    try {
      h = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW); // a symlink is refused here (ELOOP)
      const st: Stats = await h.stat();
      if (!st.isFile() || st.size > this.max) return undefined;
      const buf = Buffer.alloc(st.size);
      const { bytesRead } = await h.read(buf, 0, st.size, 0);
      return bytesRead === st.size && st.size > 0 ? buf : undefined;
    } catch {
      return undefined;
    } finally {
      await h?.close().catch(() => undefined);
    }
  }

  /** Remove the finished file and Chrome's partial one. Never anything else. */
  private async wipe(guid: string): Promise<void> {
    if (this.o.files) return void (await this.o.files.wipe(guid).catch(() => undefined));
    for (const s of ["", ".crdownload"]) {
      const p = this.filePath(guid, s);
      if (p) await rm(p, { force: true }).catch(() => undefined);
    }
  }

  /** The worker took the bytes: drop the memory copy now. */
  private release(en: Entry): void {
    en.bytes = undefined;
    en.item.exists = false;
  }

  private async expire(en: Entry, runningToo: boolean): Promise<void> {
    if (en.item.state === "in_progress") {
      if (!runningToo) return;
      await this.interrupt(en, "FILE_FAILED", true); // stuck for DISK_TTL_MS: stopped, partial file removed
      return;
    }
    this.forget(en);
  }

  private forget(en: Entry): void {
    clearTimeout(en.timer);
    en.bytes = undefined;
    this.entries.delete(en.item.id);
    this.byGuid.delete(en.guid);
    void this.wipe(en.guid);
  }

  /** Files left in the directory (tests: "no file stays on the server disk"). */
  async leftOnDisk(): Promise<string[]> {
    return this.o.files ? this.o.files.list().catch(() => []) : readdir(this.dir).catch(() => []);
  }
}

/** The mime of a finished file from its first bytes (pdf, png, jpeg, zip). Unknown: empty (the file name decides). */
function sniffMime(b: Uint8Array): string {
  for (const t of ["pdf", "png", "jpeg", "zip"] as DownloadType[]) if (bytesMatchType(b, t)) return DOWNLOAD_TYPES[t].mime;
  return "";
}
