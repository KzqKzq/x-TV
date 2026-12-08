import { mkdir, unlink, writeFile } from "fs/promises";
import path from "path";
import type { DownloadTask } from "../types";
import { nativeHttpGet, stripAdsNative } from "./nativeBridge";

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

async function fetchBinary(url: string, signal: AbortSignal): Promise<Uint8Array> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = await res.arrayBuffer();
  return new Uint8Array(buf);
}

async function resolveMediaPlaylist(url: string, depth = 0): Promise<{ finalUrl: string; body: string }> {
  const body = await nativeHttpGet(url, {}, 12000);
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

/** Downloads an HLS or direct MP4 episode into local storage with concurrent segment fetching. */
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
  await mkdir(root, { recursive: true });

  options.onUpdate({ status: "downloading", error: undefined, speedBytesPerSec: 0 });

  try {
    if (!task.streamUrl.toLowerCase().includes(".m3u8")) {
      const bytes = await fetchBinary(task.streamUrl, controller.signal);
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

    const { finalUrl, body } = await resolveMediaPlaylist(task.streamUrl);
    const filtered = options.stripAds
      ? stripAdsNative(body, finalUrl).content
      : body;

    const segmentUrls = filtered
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith("#"))
      .map((l) => resolveUrl(finalUrl, l));

    if (segmentUrls.length === 0) {
      throw new Error("未在 M3U8 中解析到视频分片");
    }

    const chunks: Array<Uint8Array | null> = new Array(segmentUrls.length).fill(null);
    let completed = 0;
    let totalBytes = 0;
    let cursor = 0;
    const t0 = Date.now();
    const concurrency = Math.min(4, segmentUrls.length);

    options.onUpdate({ totalSegments: segmentUrls.length, completedSegments: 0, progress: 0 });

    const worker = async () => {
      while (!controller.signal.aborted) {
        const idx = cursor++;
        if (idx >= segmentUrls.length) break;
        const data = await fetchBinary(segmentUrls[idx], controller.signal);
        chunks[idx] = data;
        completed++;
        totalBytes += data.byteLength;
        const elapsedSec = Math.max(0.2, (Date.now() - t0) / 1000);
        options.onUpdate({
          completedSegments: completed,
          totalSegments: segmentUrls.length,
          bytesDownloaded: totalBytes,
          speedBytesPerSec: Math.round(totalBytes / elapsedSec),
          progress: Math.round((completed / segmentUrls.length) * 100),
        });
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

    const outPath = path.join(root, `${safeName}-${task.id}.ts`);
    await writeFile(outPath, merged);
    options.onUpdate({
      status: "completed",
      progress: 100,
      localPath: outPath,
      speedBytesPerSec: 0,
    });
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
  try {
    await unlink(localPath);
  } catch {
    // File may already be deleted by user
  }
}
