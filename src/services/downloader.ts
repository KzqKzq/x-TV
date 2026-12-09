import { mkdir, unlink, writeFile } from "fs/promises";
import path from "path";
import type { DownloadTask } from "../types";
import { buildPlayableStreamUrl, nativeHttpGet, stripAdsNative } from "./nativeBridge";

const activeAbort = new Map<string, AbortController>();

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
  const suffix = triedCount > 1 ? `（已自动尝试 ${triedCount} 条线路均不可用）` : "（请切换其他片源线路重试）";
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

function buildLocalVodManifest(
  tsFileName: string,
  segments: ParsedSegment[],
  chunks: Array<Uint8Array | null>,
): string {
  let maxDur = 1;
  let offset = 0;
  const bodyLines: string[] = [];
  for (let i = 0; i < segments.length; i++) {
    const part = chunks[i];
    if (!part || part.byteLength === 0) continue;
    const dur = Math.max(0.1, segments[i].duration);
    if (dur > maxDur) maxDur = dur;
    bodyLines.push(`#EXTINF:${dur.toFixed(3)},`);
    bodyLines.push(`#EXT-X-BYTERANGE:${part.byteLength}@${offset}`);
    bodyLines.push(tsFileName);
    offset += part.byteLength;
  }
  return [
    "#EXTM3U",
    "#EXT-X-VERSION:4",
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

/** Downloads an HLS or direct MP4 episode into local storage with automatic source failover and throttled UI progress. */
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

  // Build ordered candidate list: primary source first, followed by deduplicated backup sources for the same episode.
  const candidates: Array<{ sourceId: string; sourceName: string; streamUrl: string }> = [
    { sourceId: task.sourceId, sourceName: task.sourceName, streamUrl: task.streamUrl },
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

      if (candidate.streamUrl !== task.streamUrl) {
        options.onUpdate({
          sourceId: candidate.sourceId,
          sourceName: candidate.sourceName,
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
          const bytes = await fetchBinaryWithRetry(candidate.streamUrl, controller.signal);
          if (controller.signal.aborted) return;
          const outPath = path.join(root, `${safeName}-${task.id}.mp4`);
          await writeFile(outPath, bytes);
          options.onUpdate({
            status: "completed",
            progress: 100,
            completedSegments: 1,
            totalSegments: 1,
            bytesDownloaded: bytes.byteLength,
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

        const chunks: Array<Uint8Array | null> = new Array(segments.length).fill(null);
        let completed = 0;
        let totalBytes = 0;
        let cursor = 0;
        let lastEmitAt = 0;
        const t0 = Date.now();
        const concurrency = Math.min(4, segments.length);

        options.onUpdate({ totalSegments: segments.length, completedSegments: 0, progress: 0 });

        const worker = async () => {
          while (!controller.signal.aborted) {
            const idx = cursor++;
            if (idx >= segments.length) break;
            const data = await fetchBinaryWithRetry(segments[idx].url, controller.signal);
            chunks[idx] = data;
            completed++;
            totalBytes += data.byteLength;
            const now = Date.now();
            // Throttle progress updates to ~4Hz to keep UI fluid without repaint storms.
            if (completed === segments.length || now - lastEmitAt >= 250) {
              lastEmitAt = now;
              const elapsedSec = Math.max(0.2, (now - t0) / 1000);
              options.onUpdate({
                completedSegments: completed,
                totalSegments: segments.length,
                bytesDownloaded: totalBytes,
                speedBytesPerSec: Math.round(totalBytes / elapsedSec),
                progress: Math.round((completed / segments.length) * 100),
              });
            }
          }
        };

        await Promise.all(Array.from({ length: concurrency }, () => worker()));
        if (controller.signal.aborted) return;

        const merged = new Uint8Array(totalBytes);
        let offset = 0;
        for (const part of chunks) {
          if (!part) continue;
          merged.set(part, offset);
          offset += part.byteLength;
        }

        const baseFile = `${safeName}-${task.id}`;
        const tsFileName = `${baseFile}.ts`;
        const tsPath = path.join(root, tsFileName);
        const m3u8Path = path.join(root, `${baseFile}.m3u8`);
        await writeFile(tsPath, merged);
        const manifest = buildLocalVodManifest(tsFileName, segments, chunks);
        await writeFile(m3u8Path, manifest);

        options.onUpdate({
          status: "completed",
          progress: 100,
          completedSegments: segments.length,
          totalSegments: segments.length,
          bytesDownloaded: totalBytes,
          localPath: m3u8Path,
          speedBytesPerSec: 0,
        });
        return;
      } catch (err) {
        if (controller.signal.aborted) throw err;
        lastErr = err;
        // Try next backup source if available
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

export async function removeDownloadedFile(localPath?: string): Promise<void> {
  if (!localPath) return;
  const targets = [localPath];
  if (localPath.toLowerCase().endsWith(".m3u8")) {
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
