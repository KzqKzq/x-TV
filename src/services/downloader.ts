import { exists, mkdir, readFile, readdir, rename, rmdir, stat, unlink, writeFile } from "fs/promises";
import path from "path";
import type { DownloadTask } from "../types";
import {
  buildPlayableStreamUrl,
  nativeDownloadToFile,
  nativeHttpGet,
  stripAdsNative,
} from "./nativeBridge";

import { planOfflineHls } from "./offlineHls";
const activeRuns = new Map<string, { controller: AbortController; done: Promise<void> }>();
/** NSH `fs.writeFile` enforces an 8 MiB per-call ceiling; keep JS writes safely below it. */
const SAFE_JS_WRITE_LIMIT = 7 * 1024 * 1024;

export function getDownloadsRootDir(): string {
  const base =
    typeof process !== "undefined" && "dataDir" in process && typeof process.dataDir === "string"
      ? process.dataDir
      : ".";
  return path.join(base, "downloads");
}

function resolveUrl(base: string, rel: string): string {
  try {
    return new URL(rel, base).toString();
  } catch {
    return rel;
  }
}

function formatDownloadError(err: unknown, triedCount: number): string {
  const raw = err instanceof Error ? err.message : String(err ?? "网络错误");
  const suffix =
    triedCount > 1 ? `（已自动尝试 ${triedCount} 条线路均不可用）` : "（请切换其他片源线路重试）";
  if (raw.includes("502") || raw.includes("503") || raw.includes("504")) {
    return `片源 CDN 节点返回 502/源站异常${suffix}`;
  }
  if (raw.includes("404") || raw.includes("403")) {
    return `片源地址已失效或被拒绝访问${suffix}`;
  }
  if (raw.toLowerCase().includes("timeout") || raw.includes("超时")) {
    return `片源节点连接超时${suffix}`;
  }
  return triedCount > 1 ? `${raw}${suffix}` : raw;
}

async function fetchBinaryWithRetry(url: string, signal: AbortSignal): Promise<Uint8Array> {
  // Route remote fetches through the local Rust proxy when available so User-Agent, Referer, upstream proxy, and retries apply.
  const targetUrl =
    url.startsWith("http://127.0.0.1:") || url.startsWith("http://localhost:")
      ? url
      : buildPlayableStreamUrl(url, { stripAds: false });

  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (signal.aborted) throw new Error("已取消");
    try {
      const res = await fetch(targetUrl, { signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = await res.arrayBuffer();
      return new Uint8Array(buf);
    } catch (err) {
      lastErr = err;
      if (signal.aborted) throw err;
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("分片下载失败");
}

async function clearDirectory(dirPath: string): Promise<void> {
  try {
    if (!(await exists(dirPath))) return;
    const entries = await readdir(dirPath);
    for (const name of entries) {
      try {
        await unlink(path.join(dirPath, name));
      } catch {
        // Ignore individual cleanup errors
      }
    }
    await rmdir(dirPath);
  } catch {
    // Directory may not exist or already removed
  }
}

async function resolveMediaPlaylist(url: string, depth = 0): Promise<{ finalUrl: string; body: string }> {
  let lastErr: unknown;
  let body = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      body = await nativeHttpGet(url, {}, 12000);
      lastErr = undefined;
      break;
    } catch (err) {
      lastErr = err;
      if (attempt === 0) await new Promise((r) => setTimeout(r, 300));
    }
  }
  if (lastErr) throw lastErr;

  if (depth < 2 && body.includes("#EXT-X-STREAM-INF")) {
    const lines = body.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].startsWith("#EXT-X-STREAM-INF") && lines[i + 1] && !lines[i + 1].startsWith("#")) {
        const nextUrl = resolveUrl(url, lines[i + 1].trim());
        return resolveMediaPlaylist(nextUrl, depth + 1);
      }
    }
  }
  return { finalUrl: url, body };
}

function checkCancelled(signal: AbortSignal): void {
  if (signal.aborted) throw new Error("下载已取消");
}

/** Only complete, atomically promoted files can be reused on resume. */
async function downloadFile(url: string, destination: string, signal: AbortSignal): Promise<number> {
  const temporary = `${destination}.part`;
  try {
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      checkCancelled(signal);
      try {
        let bytes = await nativeDownloadToFile(url, temporary, signal);
        if (bytes === null) {
          const data = await fetchBinaryWithRetry(url, signal);
          checkCancelled(signal);
          if (data.byteLength > SAFE_JS_WRITE_LIMIT) throw new Error("当前宿主无法缓存超过 7 MB 的资源，请使用完整桌面客户端");
          await writeFile(temporary, data);
          bytes = data.byteLength;
        }
        checkCancelled(signal);
        if (bytes <= 0) throw new Error("片源返回了空文件");
        if (await exists(destination)) await unlink(destination);
        checkCancelled(signal);
        await rename(temporary, destination);
        checkCancelled(signal);
        return bytes;
      } catch (error) {
        checkCancelled(signal);
        lastError = error;
        if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)));
      }
    }
    throw lastError;
  } finally {
    try { await unlink(temporary); } catch { /* no unfinished files to reuse */ }
  }
}

/** One owner per task; every previous run and failed source drains before files are reused. */
export async function runDownloadTask(
  task: DownloadTask,
  options: { stripAds: boolean; onUpdate: (patch: Partial<DownloadTask>) => void },
): Promise<void> {
  const previous = activeRuns.get(task.id);
  previous?.controller.abort();
  const controller = new AbortController();
  let finish!: () => void;
  const done = new Promise<void>(resolve => { finish = resolve; });
  const run = { controller, done };
  activeRuns.set(task.id, run);
  const ownsTask = () => activeRuns.get(task.id) === run;
  const update = (patch: Partial<DownloadTask>) => {
    if (ownsTask() && !controller.signal.aborted) options.onUpdate(patch);
  };
  const root = getDownloadsRootDir();
  const taskDir = getTaskDirectory(task);
  const safeName = `${task.title}-${task.episodeTitle}`.replace(/[\\/:*?"<>|\s]+/g, "_");
  const candidates = [
    { sourceId: task.sourceId, sourceName: task.sourceName, vodId: task.vodId, streamUrl: task.streamUrl },
    ...(task.fallbackSources ?? []).filter((candidate, index, list) =>
      candidate.streamUrl && candidate.streamUrl !== task.streamUrl && list.findIndex(c => c.streamUrl === candidate.streamUrl) === index),
  ];
  try {
    await previous?.done;
    checkCancelled(controller.signal);
    await mkdir(root, { recursive: true });
    update({ status: "downloading", error: undefined, speedBytesPerSec: 0 });
    let lastError: unknown;
    for (const candidate of candidates) {
      checkCancelled(controller.signal);
      const attempt = new AbortController();
      const cancelAttempt = () => attempt.abort();
      controller.signal.addEventListener("abort", cancelAttempt, { once: true });
      try {
        if (candidate.streamUrl !== task.streamUrl) {
          await clearDirectory(taskDir);
          checkCancelled(attempt.signal);
          update({ sourceId: candidate.sourceId, sourceName: candidate.sourceName,
            vodId: candidate.vodId ?? task.vodId, streamUrl: candidate.streamUrl,
            progress: 0, completedSegments: 0, totalSegments: 0, bytesDownloaded: 0, speedBytesPerSec: 0 });
        }
        if (!candidate.streamUrl.toLowerCase().includes(".m3u8")) {
          const destination = path.join(root, `${safeName}-${task.id}.mp4`);
          const bytes = await downloadFile(candidate.streamUrl, destination, attempt.signal);
          update({ status: "completed", progress: 100, completedSegments: 1, totalSegments: 1,
            bytesDownloaded: bytes, localPath: destination, speedBytesPerSec: 0 });
          return;
        }
        const { finalUrl, body } = await resolveMediaPlaylist(candidate.streamUrl);
        checkCancelled(attempt.signal);
        // Removing encrypted/ranged entries changes implicit IV/offset numbering. Preserve their timeline.
        const canStrip = !/#EXT-X-(KEY|BYTERANGE):/.test(body);
        const filtered = options.stripAds && canStrip ? stripAdsNative(body, finalUrl).content : body;
        const plan = planOfflineHls(filtered, finalUrl);
        const identity = JSON.stringify({ source: finalUrl, manifest: plan.manifest });
        let savedIdentity: string | undefined;
        try { savedIdentity = await readFile(path.join(taskDir, "plan.json"), "utf8"); } catch { /* first run */ }
        checkCancelled(attempt.signal);
        if (savedIdentity !== identity) await clearDirectory(taskDir);
        await mkdir(taskDir, { recursive: true });
        checkCancelled(attempt.signal);
        await writeFile(path.join(taskDir, "plan.json"), identity);
        let completed = 0, totalBytes = 0, sessionBytes = 0, cursor = 0, lastEmitAt = 0;
        let failure: unknown;
        const started = Date.now();
        update({ totalSegments: plan.segmentCount, completedSegments: 0, progress: 0 });
        const emitProgress = () => {
          const now = Date.now();
          if (now - lastEmitAt < 250 && completed !== plan.segmentCount) return;
          lastEmitAt = now;
          update({ completedSegments: completed, totalSegments: plan.segmentCount, bytesDownloaded: totalBytes,
            speedBytesPerSec: Math.round(sessionBytes / Math.max(0.2, (now - started) / 1000)),
            progress: Math.round(completed / plan.segmentCount * 100) });
        };
        const worker = async () => {
          try {
            while (!attempt.signal.aborted) {
              const resource = plan.resources[cursor++];
              if (!resource) return;
              const destination = path.join(taskDir, resource.fileName);
              let size = 0;
              try { size = (await stat(destination)).size; } catch { /* no completed resource */ }
              checkCancelled(attempt.signal);
              if (size <= 0) {
                size = await downloadFile(resource.url, destination, attempt.signal);
                sessionBytes += size;
              }
              checkCancelled(attempt.signal);
              completed += resource.segments;
              totalBytes += size;
              emitProgress();
            }
          } catch (error) {
            failure ??= error;
            attempt.abort();
            throw error;
          }
        };
        // A rejection stops siblings, then we wait for every write/cancel to finish before failover.
        await Promise.allSettled(Array.from({ length: Math.min(4, plan.resources.length) }, worker));
        if (failure) throw failure;
        checkCancelled(attempt.signal);
        const index = path.join(taskDir, "index.m3u8");
        await writeFile(index, plan.manifest);
        checkCancelled(attempt.signal);
        update({ status: "completed", progress: 100, completedSegments: plan.segmentCount,
          totalSegments: plan.segmentCount, bytesDownloaded: totalBytes, localPath: index, speedBytesPerSec: 0 });
        return;
      } catch (error) {
        checkCancelled(controller.signal);
        lastError = error;
      } finally {
        attempt.abort();
        controller.signal.removeEventListener("abort", cancelAttempt);
      }
    }
    throw new Error(formatDownloadError(lastError, candidates.length));
  } catch (error) {
    if (controller.signal.aborted) {
      if (ownsTask()) options.onUpdate({ status: "paused", speedBytesPerSec: 0 });
    } else {
      update({ status: "failed", speedBytesPerSec: 0, error: error instanceof Error ? error.message : String(error) });
    }
  } finally {
    if (ownsTask()) activeRuns.delete(task.id);
    finish();
  }
}

export async function pauseDownloadTask(taskId: string): Promise<void> {
  const run = activeRuns.get(taskId);
  run?.controller.abort();
  await run?.done;
}

export function getTaskDirectory(task: Pick<DownloadTask, "id" | "title" | "episodeTitle">): string {
  const safeName = `${task.title}-${task.episodeTitle}`.replace(/[\\/:*?"<>|\s]+/g, "_");
  return path.join(getDownloadsRootDir(), `${safeName}-${task.id}`);
}

export async function removeDownloadedFile(
  localPath?: string,
  task?: Pick<DownloadTask, "id" | "title" | "episodeTitle">,
): Promise<void> {
  if (task) await pauseDownloadTask(task.id);
  if (localPath) {
    const baseName = path.basename(localPath).toLowerCase();
    // Clean up segmented download folder (`.../downloads/<taskDir>/index.m3u8`)
    if (baseName === "index.m3u8") {
      const parentDir = path.dirname(localPath);
      if (path.resolve(parentDir) !== path.resolve(getDownloadsRootDir())) {
        await clearDirectory(parentDir);
        return;
      }
    }
    // Backward-compatible cleanup for flat `.mp4` / `.m3u8` + `.ts` files
    const targets = [localPath];
    if (baseName.endsWith(".m3u8")) {
      targets.push(`${localPath.slice(0, -5)}.ts`);
    }
    for (const file of targets) {
      try {
        await unlink(file);
      } catch {
        // File may already be deleted by user
      }
    }
  }
  // Also remove any partially downloaded segment folder if task was paused/failed before completion
  if (task) {
    await clearDirectory(getTaskDirectory(task));
    const mp4 = getTaskDirectory(task) + ".mp4";
    for (const file of [mp4, mp4 + ".part"]) { try { await unlink(file); } catch {} }
  }
}
