import { rename, stat, unlink } from "fs/promises";
import { appInfo, openUrl, signal } from "nsh";
import * as nshUpdater from "nsh/updater";
import path from "path";
import { nativeDownloadToFile, nativeHttpGet } from "./nativeBridge";
import { settings, updateSettings } from "../store";
import { showToast } from "../ui";

export const GITHUB_REPO = "KzqKzq/x-TV";
export const PROJECT_HOMEPAGE = `https://github.com/${GITHUB_REPO}`;
export const UPSTREAM_HOMEPAGE = "https://github.com/LibreSpark/LibreTV";
export const GITHUB_RELEASES_API = `https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=8`;
export const GITHUB_RELEASES_PAGE = `${PROJECT_HOMEPAGE}/releases`;

export interface AvailableAppUpdate {
  version: string;
  tagName: string;
  notes: string;
  releaseUrl: string;
  downloadUrl?: string;
  assetName?: string;
  assetSize?: number;
  prerelease: boolean;
  publishedAt?: string;
  mode: "native" | "github-release";
  canInstallInPlace: boolean;
}

export const availableUpdate = signal<AvailableAppUpdate | null>(null);
export const updateModalOpen = signal(false);
export const updateChecking = signal(false);
export const updateDownloading = signal(false);
export const updateDownloadProgress = signal(0);
export const updateDownloadedBytes = signal(0);
export const updateTotalBytes = signal(0);
export const updateReadyToInstall = signal(false);
export const updateSavedFilePath = signal<string | null>(null);
export const updateError = signal<string | null>(null);
export const lastUpdateCheckedAt = signal<number | null>(null);
export const lastUpdateStatusText = signal<string | null>(null);

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  pre: Array<string | number>;
}

function parseSemver(raw: string): ParsedSemver | null {
  const cleaned = raw.trim().replace(/^v/i, "").split("+")[0];
  if (!cleaned) return null;
  const dashIdx = cleaned.indexOf("-");
  const core = dashIdx >= 0 ? cleaned.slice(0, dashIdx) : cleaned;
  const preStr = dashIdx >= 0 ? cleaned.slice(dashIdx + 1) : "";
  const parts = core.split(".");
  if (parts.length === 0 || parts.length > 3) return null;
  const nums = [0, 0, 0];
  for (let i = 0; i < parts.length; i++) {
    if (!/^\d+$/.test(parts[i])) return null;
    nums[i] = Number.parseInt(parts[i], 10);
  }
  const pre = preStr
    ? preStr.split(".").map((id) => (/^\d+$/.test(id) ? Number.parseInt(id, 10) : id))
    : [];
  return { major: nums[0], minor: nums[1], patch: nums[2], pre };
}

/** Compares two semantic version strings (supporting `-beta.1` / `-rc.1`). Returns >0 if a > b, <0 if a < b, 0 if equal. */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return a.localeCompare(b);
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  if (pa.patch !== pb.patch) return pa.patch - pb.patch;

  if (pa.pre.length === 0 && pb.pre.length === 0) return 0;
  if (pa.pre.length === 0) return 1; // Stable release > pre-release
  if (pb.pre.length === 0) return -1;

  const len = Math.max(pa.pre.length, pb.pre.length);
  for (let i = 0; i < len; i++) {
    const ia = pa.pre[i];
    const ib = pb.pre[i];
    if (ia === undefined) return -1;
    if (ib === undefined) return 1;
    if (typeof ia === "number" && typeof ib === "number") {
      if (ia !== ib) return ia - ib;
    } else if (typeof ia === "number") {
      return -1; // Numeric identifiers have lower precedence than non-numeric
    } else if (typeof ib === "number") {
      return 1;
    } else if (ia !== ib) {
      return ia < ib ? -1 : 1;
    }
  }
  return 0;
}

export function getAppVersion(): { version: string; build: number; nshVersion: string; development: boolean } {
  try {
    const info = appInfo();
    const shell = nshUpdater.shellInfo();
    return {
      version: shell.version || info.version || "0.1.0",
      build: shell.build ?? info.build ?? 1,
      nshVersion: shell.nshVersion || "0.8.1",
      development: Boolean(info.development),
    };
  } catch {
    return { version: "0.1.0", build: 1, nshVersion: "0.8.1", development: true };
  }
}

interface GithubReleaseAsset {
  name?: string;
  size?: number;
  browser_download_url?: string;
}

interface GithubReleasePayload {
  tag_name?: string;
  name?: string;
  body?: string;
  html_url?: string;
  draft?: boolean;
  prerelease?: boolean;
  published_at?: string;
  assets?: GithubReleaseAsset[];
}

/** Parses GitHub Releases JSON and returns the newest release greater than `currentVersion`, or `null`. */
export function parseGithubReleaseUpdate(
  rawJson: string,
  currentVersion: string,
): AvailableAppUpdate | null {
  const parsed = JSON.parse(rawJson) as GithubReleasePayload | GithubReleasePayload[];
  const list = Array.isArray(parsed) ? parsed : [parsed];

  let best: AvailableAppUpdate | null = null;
  for (const rel of list) {
    if (!rel || rel.draft || !rel.tag_name) continue;
    const version = rel.tag_name.trim().replace(/^v/i, "");
    if (!parseSemver(version)) continue;
    if (compareSemver(version, currentVersion) <= 0) continue;
    if (best && compareSemver(version, best.version) <= 0) continue;

    const assets = Array.isArray(rel.assets) ? rel.assets : [];
    const exeAsset = assets.find((a) => a.name?.toLowerCase().endsWith(".exe"));
    const zipAsset = assets.find((a) => a.name?.toLowerCase().endsWith(".zip"));
    const preferred = exeAsset ?? zipAsset;

    best = {
      version,
      tagName: rel.tag_name.trim(),
      notes: (rel.body ?? "").trim() || `发现新版本 v${version}，推荐立即更新。`,
      releaseUrl: rel.html_url || GITHUB_RELEASES_PAGE,
      downloadUrl: preferred?.browser_download_url,
      assetName: preferred?.name,
      assetSize: preferred?.size,
      prerelease: Boolean(rel.prerelease) || version.includes("-"),
      publishedAt: rel.published_at,
      mode: "github-release",
      canInstallInPlace: false,
    };
  }
  return best;
}

/** Checks NSH native updater manifest first, falling back to GitHub Releases API; opens in-app popup when an update exists. */
export async function checkForAppUpdates(options: { quiet?: boolean } = {}): Promise<AvailableAppUpdate | null> {
  if (updateChecking()) return availableUpdate();
  updateChecking.set(true);
  updateError.set(null);

  const quiet = Boolean(options.quiet);
  const current = getAppVersion().version;

  try {
    let found: AvailableAppUpdate | null = null;

    // 1. Try built-in NSH updater (supported on packaged desktop builds with `latest.json`)
    try {
      const nativeRes = await nshUpdater.checkForUpdate({ locale: "zh-CN" });
      if (nativeRes) {
        found = {
          version: nativeRes.version,
          tagName: nativeRes.version.startsWith("v") ? nativeRes.version : `v${nativeRes.version}`,
          notes: nativeRes.notes?.trim() || `发现新版本 v${nativeRes.version}，支持软件内一键增量更新。`,
          releaseUrl: nativeRes.url || GITHUB_RELEASES_PAGE,
          downloadUrl: nativeRes.url,
          prerelease: nativeRes.version.includes("-"),
          mode: "native",
          canInstallInPlace: Boolean(nativeRes.canInstall),
        };
      }
    } catch {
      // Fall back to GitHub Releases API (handles dev runs, pre-releases, or offline manifest)
    }

    // 2. Fallback to GitHub Releases API (supports pre-releases and portable builds)
    if (!found) {
      const raw = await nativeHttpGet(
        GITHUB_RELEASES_API,
        {
          Accept: "application/vnd.github+json",
          "User-Agent": "LibreTV-Desktop",
        },
        9000,
      );
      found = parseGithubReleaseUpdate(raw, current);
    }

    lastUpdateCheckedAt.set(Date.now());
    if (!found) {
      lastUpdateStatusText.set(`当前已是最新版本 (v${current})`);
      if (!quiet) {
        showToast(`当前已是最新版本 (v${current})`, { tone: "success" });
      }
      return null;
    }

    lastUpdateStatusText.set(`发现新版本 ${found.tagName}`);
    if (quiet && settings().skippedUpdateVersion === found.version) {
      lastUpdateStatusText.set(`已跳过更新 ${found.tagName}`);
      return null;
    }

    availableUpdate.set(found);
    updateReadyToInstall.set(false);
    updateSavedFilePath.set(null);
    updateDownloadProgress.set(0);
    updateDownloadedBytes.set(0);
    updateTotalBytes.set(found.assetSize ?? 0);
    updateModalOpen.set(true);
    return found;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "检查更新失败";
    lastUpdateCheckedAt.set(Date.now());
    lastUpdateStatusText.set(`上次检查失败：${msg}`);
    if (!quiet) {
      showToast(`检查更新失败：${msg}`, { tone: "error" });
    }
    return null;
  } finally {
    updateChecking.set(false);
  }
}

let transfer: AbortController | undefined;

export function cancelUpdateDownload() {
  transfer?.abort();
}

// The GitHub fallback streams directly to disk, without native progress events.
async function downloadAsset(url: string, dest: string, total: number) {
  const controller = new AbortController();
  transfer = controller;
  const partial = dest + "." + Date.now() + ".part";
  const timer = setInterval(async () => {
    try {
      const { size } = await stat(partial);
      if (transfer !== controller || size <= updateDownloadedBytes()) return;
      updateDownloadedBytes.set(size);
      if (total > 0) updateDownloadProgress.set(Math.min(99, Math.floor(size * 100 / total)));
    } catch { /* File is created after the server responds. */ }
  }, 500);
  try {
    const bytes = await nativeDownloadToFile(url, partial, controller.signal);
    if (bytes === null) return null;
    if (bytes <= 0 || (total > 0 && bytes !== total)) throw new Error("安装包不完整，请重试");
    await rename(partial, dest);
    return bytes;
  } finally {
    clearInterval(timer);
    transfer = undefined;
    try { await unlink(partial); } catch { /* Already moved or removed. */ }
  }
}

/** Downloads the pending update: uses NSH native `downloadUpdate` when available, else downloads release archive to `${dataDir}/updates`. */
export async function downloadAvailableUpdate(): Promise<void> {
  const upd = availableUpdate();
  if (!upd || updateDownloading()) return;

  updateDownloading.set(true);
  updateError.set(null);
  updateDownloadProgress.set(0);
  updateDownloadedBytes.set(0);

  try {
    if (upd.mode === "native" && upd.canInstallInPlace) {
      await nshUpdater.downloadUpdate((progress) => {
        updateDownloadedBytes.set(progress.received);
        if (progress.total && progress.total > 0) {
          updateTotalBytes.set(progress.total);
          updateDownloadProgress.set(
            Math.min(100, Math.round((progress.received / progress.total) * 100)),
          );
        }
      });
      updateDownloadProgress.set(100);
      updateReadyToInstall.set(true);
      showToast(`新版本 v${upd.version} 已下载并校验通过`, { tone: "success" });
      return;
    }

    if (upd.downloadUrl && upd.assetName) {
      const base =
        typeof process !== "undefined" && "dataDir" in process && typeof process.dataDir === "string"
          ? process.dataDir
          : ".";
      const dest = path.join(base, "updates", upd.assetName);
      const written = await downloadAsset(upd.downloadUrl, dest, upd.assetSize ?? 0);
      if (written !== null) {
        updateDownloadedBytes.set(written);
        updateTotalBytes.set(written);
        updateDownloadProgress.set(100);
        updateSavedFilePath.set(dest);
        showToast(`更新包已下载至：${dest}`, { tone: "success" });
        return;
      }
    }

    await openUrl(upd.downloadUrl || upd.releaseUrl);
    updateModalOpen.set(false);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "下载更新失败";
    if (msg.includes("下载已取消")) return;
    updateError.set(msg);
    showToast(`下载更新失败：${msg}`, { tone: "error" });
  } finally {
    updateDownloading.set(false);
  }
}

export async function applyUpdateAndRestart(): Promise<void> {
  try {
    await nshUpdater.installAndRestart();
  } catch (err) {
    const msg = err instanceof Error ? err.message : "安装重启失败";
    updateError.set(msg);
    showToast(msg, { tone: "error" });
  }
}

export async function applyUpdateOnQuit(): Promise<void> {
  try {
    await nshUpdater.installOnQuit();
    updateModalOpen.set(false);
    showToast("将在退出软件时自动完成版本升级", { tone: "success" });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "设置退出更新失败";
    updateError.set(msg);
    showToast(msg, { tone: "error" });
  }
}

export function skipThisUpdateVersion(): void {
  const upd = availableUpdate();
  if (upd) {
    updateSettings({ skippedUpdateVersion: upd.version });
  }
  updateModalOpen.set(false);
}

export async function openUpdateReleasePage(): Promise<void> {
  const url = availableUpdate()?.releaseUrl || GITHUB_RELEASES_PAGE;
  await openUrl(url);
}

export async function openProjectHomepage(): Promise<void> {
  await openUrl(PROJECT_HOMEPAGE);
}

export async function openUpstreamHomepage(): Promise<void> {
  await openUrl(UPSTREAM_HOMEPAGE);
}

/** Deterministic reset for headless tests. */
export function resetUpdaterForTest(): void {
  availableUpdate.set(null);
  updateModalOpen.set(false);
  updateChecking.set(false);
  updateDownloading.set(false);
  updateDownloadProgress.set(0);
  updateDownloadedBytes.set(0);
  updateTotalBytes.set(0);
  updateReadyToInstall.set(false);
  updateSavedFilePath.set(null);
  updateError.set(null);
  lastUpdateCheckedAt.set(null);
  lastUpdateStatusText.set(null);
}
