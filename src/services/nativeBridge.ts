import { LibreTvNative } from "libretv-native";
import type { IptvParsedChannel } from "./live";

let cachedProxyBaseUrl: string | null = null;

/** Ensures the Rust loopback CORS proxy is listening and returns its origin URL. */
export function ensureProxyOrigin(): string | null {
  if (cachedProxyBaseUrl) return cachedProxyBaseUrl;
  if (!LibreTvNative?.startProxy) return null;
  try {
    const parsed = JSON.parse(LibreTvNative.startProxy()) as { baseUrl?: string };
    if (parsed.baseUrl) {
      cachedProxyBaseUrl = parsed.baseUrl;
      return cachedProxyBaseUrl;
    }
  } catch {
    return null;
  }
  return null;
}

/** Syncs upstream HTTP/SOCKS5 proxy configuration into the Rust HTTP client. */
export function applyUpstreamProxy(upstreamProxy: string): void {
  if (!LibreTvNative?.setProxyConfig) return;
  try {
    LibreTvNative.setProxyConfig(
      JSON.stringify({
        upstreamProxy: upstreamProxy.trim() || null,
      }),
    );
  } catch {
    // Ignore when running outside host runtime
  }
}

/** Fetches UTF-8 text via Rust native HTTP client (bypassing browser CORS/Referer blocks) with fetch fallback. */
export async function nativeHttpGet(
  url: string,
  headers: Record<string, string> = {},
  timeoutMs = 12000,
): Promise<string> {
  if (LibreTvNative?.httpGet) {
    return await LibreTvNative.httpGet(url, JSON.stringify(headers));
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

/** Streams a remote file directly to disk via Rust (no 8 MiB JS fs.writeFile limit). Returns bytes written, or null if unavailable. */
export async function nativeDownloadToFile(url: string, destPath: string, signal?: AbortSignal): Promise<number | null> {
  if (signal) {
    if (signal.aborted) throw new Error("下载已取消");
    // Older/headless hosts fall back to abortable JS fetch rather than an uncancellable native call.
    if (!LibreTvNative?.downloadToFileCancellable || !LibreTvNative?.prepareDownload || !LibreTvNative?.cancelDownload) return null;
    const id = `file-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    LibreTvNative.prepareDownload(id);
    const cancel = () => LibreTvNative.cancelDownload(id);
    signal.addEventListener("abort", cancel, { once: true });
    try {
      if (signal.aborted) throw new Error("下载已取消");
      const raw = await LibreTvNative.downloadToFileCancellable(url, destPath, id);
      if (signal.aborted) throw new Error("下载已取消");
      return (JSON.parse(raw) as { bytes: number }).bytes;
    } finally {
      signal.removeEventListener("abort", cancel);
      cancel();
    }
  }
  if (!LibreTvNative?.downloadToFile) return null;
  const raw = await LibreTvNative.downloadToFile(url, destPath);
  const parsed = JSON.parse(raw) as { bytes?: number };
  return typeof parsed.bytes === "number" ? parsed.bytes : 0;
}

/** Strips discontinuity ad blocks via Rust native engine, returning cleaned M3U8 text + count. */
export function stripAdsNative(
  playlist: string,
  baseUrl: string,
): { content: string; removedSegments: number; removedSeconds: number } {
  if (LibreTvNative?.stripM3u8Ads) {
    try {
      return JSON.parse(LibreTvNative.stripM3u8Ads(playlist, baseUrl)) as {
        content: string;
        removedSegments: number;
        removedSeconds: number;
      };
    } catch {
      // Fallback below
    }
  }
  return { content: playlist, removedSegments: 0, removedSeconds: 0 };
}

/** Parses an M3U playlist using native Rust parser or TS fallback. */
export function parseM3uWithNative(content: string): IptvParsedChannel[] | null {
  if (!LibreTvNative?.parseIptvM3u) return null;
  try {
    return JSON.parse(LibreTvNative.parseIptvM3u(content)) as IptvParsedChannel[];
  } catch {
    return null;
  }
}

/**
 * Routes anti-hotlink poster images (e.g. doubanio.com) through the Rust loopback proxy with Referer.
 * When `hd: true`, upgrades small thumbnail paths (`s_ratio_poster`, `r/400`) to full HD originals.
 */
export function buildProxiedImageUrl(
  rawUrl?: string,
  options?: { hd?: boolean; proxyAll?: boolean },
): string | undefined {
  if (!rawUrl) return undefined;
  if (!(rawUrl.startsWith("http://") || rawUrl.startsWith("https://"))) {
    return rawUrl;
  }
  let target = rawUrl;
  if (target.startsWith("http://lain.bgm.tv/")) {
    target = `https://${target.slice("http://".length)}`;
  }
  if (options?.hd) {
    if (target.includes("doubanio.com/view/photo/")) {
      target = target.replace(/\/view\/photo\/[^/]+\/public\//, "/view/photo/l/public/");
    } else if (target.includes("lain.bgm.tv/r/")) {
      target = target.replace(/\/r\/\d+\//, "/");
    }
  }
  const origin = ensureProxyOrigin();
  if (!origin) return target;
  if (target.includes("doubanio.com")) {
    // img9 intermittently drops TLS connections; img3 serves the same files reliably.
    const stable = target.replace(/\/\/img\d\.doubanio\.com/, "//img3.doubanio.com");
    return `${origin}/stream?url=${encodeURIComponent(stable)}&ref=${encodeURIComponent(
      "https://movie.douban.com/",
    )}`;
  }
  if (target.includes("lain.bgm.tv")) {
    return `${origin}/stream?url=${encodeURIComponent(target)}&ref=${encodeURIComponent(
      "https://bgm.tv/",
    )}`;
  }
  if (options?.proxyAll) {
    return `${origin}/stream?url=${encodeURIComponent(target)}`;
  }
  return target;
}

/** Builds a WebView2-playable URL, routing remote HTTP(S) through Rust proxy when running natively. */
export function buildPlayableStreamUrl(
  rawUrl: string,
  options: { stripAds: boolean; referer?: string; localFilePath?: string },
): string {
  const origin = ensureProxyOrigin();
  if (options.localFilePath) {
    if (origin) {
      return `${origin}/local?path=${encodeURIComponent(options.localFilePath)}`;
    }
    return `file:///${options.localFilePath.replace(/\\/g, "/")}`;
  }
  if (!origin || !(rawUrl.startsWith("http://") || rawUrl.startsWith("https://"))) {
    return rawUrl;
  }
  const qs = [`url=${encodeURIComponent(rawUrl)}`, `strip_ads=${options.stripAds ? "1" : "0"}`];
  if (options.referer) {
    qs.push(`ref=${encodeURIComponent(options.referer)}`);
  }
  return `${origin}/stream?${qs.join("&")}`;
}
