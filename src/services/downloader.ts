import { exists, mkdir, readdir, rmdir, stat, unlink, writeFile } from "fs/promises";
import path from "path";
import type { DownloadTask } from "../types";
import {
  buildPlayableStreamUrl,
  nativeDownloadToFile,
  nativeHttpGet,
  stripAdsNative,
} from "./nativeBridge";

const activeAbort = new Map<string, AbortController>();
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

interface ParsedSegment {
  url: string;
  duration: number;
}

function parseMediaSegments(playlist: string, baseUrl: string): ParsedSegment[] {
  const lines = playlist.split(/\r?\n/).map((l) => l.trim());
  const segments: ParsedSegment[] = [];
  let pendingDur = 6.0;
  for (const line of lines) {
    if (!line) continue;
    if (line.startsWith("#EXTINF:")) {
      const num = Number.parseFloat(line.slice(8).split(",")[0]);
      if (Number.isFinite(num) && num > 0) pendingDur = num;
      continue;
    }
    if (line.startsWith("#")) continue;
    segments.push({ url: resolveUrl(baseUrl, line), duration: pendingDur });
    pendingDur = 6.0;
  }
  return segments;
}

function segmentFileName(index: number): string {
  return `seg-${String(index).padStart(5, "0")}.ts`;
}

function buildSegmentedLocalManifest(segments: ParsedSegment[]): string {
  let maxDur = 1;
  const bodyLines: string[] = [];
  for (let i = 0; i < segments.length; i++) {
    const dur = Math.max(0.1, segments[i].duration);
    if (dur > maxDur) maxDur = dur;
    bodyLines.push(`#EXTINF:${dur.toFixed(3)},`);
    bodyLines.push(segmentFileName(i));
  }
  return [
    "#EXTM3U",
    "#EXT-X-VERSION:3",
    `#EXT-X-TARGETDURATION:${Math.ceil(maxDur)}`,
    "#EXT-X-MEDIA-SEQUENCE:0",
    "#EXT-X-PLAYLIST-TYPE:VOD",
    ...bodyLines,
    "#EXT-X-ENDLIST",
    "",
  ].join("\n");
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

/**
 * Downloads an HLS or direct MP4 episode into local storage:
 * - HLS segments are written incrementally per-segment (`seg-00000.ts`, ...) into a task folder so RAM stays low,
 *   NSH's 8 MiB `fs.writeFile` ceiling is never exceeded, and paused tasks resume cleanly without redownloading.
 * - Direct MP4 files (and any >7 MiB single segment) stream directly to disk via Rust native `downloadToFile`.
 */
export async function runDownloadTask(
  task: DownloadTask,
  options: {
    stripAds: boolean;
    onUpdate: (patch: Partial<DownloadTask>) => void;
  },
): Promise<void> {
  const controller = new AbortController();
  activeAbort.set(task.id, controller);

  const root = getDownloadsRootDir();
  const safeName = `${task.title}-${task.episodeTitle}`.replace(/[\\/:*?"<>|\s]+/g, "_");
  const taskDir = path.join(root, `${safeName}-${task.id}`);

  // Build ordered candidate list: primary source first, followed by deduplicated backup sources for the same episode.
  const candidates: Array<{ sourceId: string; sourceName: string; vodId?: string; streamUrl: string }> = [
    { sourceId: task.sourceId, sourceName: task.sourceName, vodId: task.vodId, streamUrl: task.streamUrl },
  ];
  for (const fb of task.fallbackSources ?? []) {
    if (fb.streamUrl && !candidates.some((c) => c.streamUrl === fb.streamUrl)) {
      candidates.push(fb);
    }
  }

  options.onUpdate({ status: "downloading", error: undefined, speedBytesPerSec: 0 });

  try {
    await mkdir(root, { recursive: true });

    let lastErr: unknown;
    let tried = 0;

    for (const candidate of candidates) {
      if (controller.signal.aborted) return;
      tried++;

      const switchedSource = candidate.streamUrl !== task.streamUrl;
      if (switchedSource) {
        // Switching to a different source: wipe partial segments from the failed source first.
        await clearDirectory(taskDir);
        options.onUpdate({
          sourceId: candidate.sourceId,
          sourceName: candidate.sourceName,
          vodId: candidate.vodId ?? task.vodId,
          streamUrl: candidate.streamUrl,
          progress: 0,
          completedSegments: 0,
          totalSegments: 0,
          bytesDownloaded: 0,
          speedBytesPerSec: 0,
        });
      }

      try {
        if (!candidate.streamUrl.toLowerCase().includes(".m3u8")) {
          const outPath = path.join(root, `${safeName}-${task.id}.mp4`);
          const nativeBytes = await nativeDownloadToFile(candidate.streamUrl, outPath);
          let byteLength = nativeBytes;
          if (byteLength === null) {
            const bytes = await fetchBinaryWithRetry(candidate.streamUrl, controller.signal);
            if (controller.signal.aborted) return;
            await writeFile(outPath, bytes);
            byteLength = bytes.byteLength;
          }
          if (controller.signal.aborted) return;
          options.onUpdate({
            status: "completed",
            progress: 100,
            completedSegments: 1,
            totalSegments: 1,
            bytesDownloaded: byteLength,
            localPath: outPath,
            speedBytesPerSec: 0,
          });
          return;
        }

        const { finalUrl, body } = await resolveMediaPlaylist(candidate.streamUrl);
        if (controller.signal.aborted) return;
        const filtered = options.stripAds ? stripAdsNative(body, finalUrl).content : body;
        const segments = parseMediaSegments(filtered, finalUrl);

        if (segments.length === 0) {
          throw new Error("未在 M3U8 中解析到视频分片");
        }

        await mkdir(taskDir, { recursive: true });

        let completed = 0;
        let totalBytes = 0;
        let sessionBytes = 0;
        let cursor = 0;
        let lastEmitAt = 0;
        const t0 = Date.now();
        const concurrency = Math.min(4, segments.length);

        options.onUpdate({ totalSegments: segments.length, completedSegments: 0, progress: 0 });

        const emitProgress = (force = false) => {
          const now = Date.now();
          if (!force && now - lastEmitAt < 250) return;
          lastEmitAt = now;
          const elapsedSec = Math.max(0.2, (now - t0) / 1000);
          options.onUpdate({
            completedSegments: completed,
            totalSegments: segments.length,
            bytesDownloaded: totalBytes,
            speedBytesPerSec: Math.round(sessionBytes / elapsedSec),
            progress: Math.round((completed / segments.length) * 100),
          });
        };

        const worker = async () => {
          while (!controller.signal.aborted) {
            const idx = cursor++;
            if (idx >= segments.length) break;
            const segPath = path.join(taskDir, segmentFileName(idx));

            // Reuse already-downloaded segment cleanly on pause/resume.
            if (await exists(segPath)) {
              try {
                const st = await stat(segPath);
                if (st.size > 0) {
                  completed++;
                  totalBytes += st.size;
                  emitProgress(completed === segments.length);
                  continue;
                }
              } catch {
                // Re-download if stat fails
              }
            }

            const data = await fetchBinaryWithRetry(segments[idx].url, controller.signal);
            if (controller.signal.aborted) return;

            if (data.byteLength <= SAFE_JS_WRITE_LIMIT) {
              await writeFile(segPath, data);
            } else {
              const streamed = await nativeDownloadToFile(segments[idx].url, segPath);
              if (streamed === null) {
                throw new Error("单个视频分片超过 8 MB 写入限制");
              }
            }

            completed++;
            totalBytes += data.byteLength;
            sessionBytes += data.byteLength;
            emitProgress(completed === segments.length);
          }
        };

        await Promise.all(Array.from({ length: concurrency }, () => worker()));
        if (controller.signal.aborted) return;

        const indexM3u8Path = path.join(taskDir, "index.m3u8");
        const manifest = buildSegmentedLocalManifest(segments);
        await writeFile(indexM3u8Path, manifest);

        options.onUpdate({
          status: "completed",
          progress: 100,
          completedSegments: segments.length,
          totalSegments: segments.length,
          bytesDownloaded: totalBytes,
          localPath: indexM3u8Path,
          speedBytesPerSec: 0,
        });
        return;
      } catch (err) {
        if (controller.signal.aborted) throw err;
        lastErr = err;
      }
    }

    throw new Error(formatDownloadError(lastErr, tried));
  } catch (err) {
    if (controller.signal.aborted) {
      options.onUpdate({ status: "paused", speedBytesPerSec: 0 });
    } else {
      options.onUpdate({
        status: "failed",
        speedBytesPerSec: 0,
        error: err instanceof Error ? err.message : "下载失败",
      });
    }
  } finally {
    activeAbort.delete(task.id);
  }
}

export function pauseDownloadTask(taskId: string): void {
  activeAbort.get(taskId)?.abort();
}

export function getTaskDirectory(task: Pick<DownloadTask, "id" | "title" | "episodeTitle">): string {
  const safeName = `${task.title}-${task.episodeTitle}`.replace(/[\\/:*?"<>|\s]+/g, "_");
  return path.join(getDownloadsRootDir(), `${safeName}-${task.id}`);
}

export async function removeDownloadedFile(
  localPath?: string,
  task?: Pick<DownloadTask, "id" | "title" | "episodeTitle">,
): Promise<void> {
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
  }
}
