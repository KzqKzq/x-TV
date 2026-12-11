export interface OfflineResource {
  url: string;
  fileName: string;
  segments: number;
}

/** Preserve the original timeline, key rotation, IVs, init segments and byte-range offsets.
 * Ranged URIs share a complete local resource, so their original offsets remain valid. */
export function planOfflineHls(playlist: string, baseUrl: string) {
  if (!playlist.trimStart().startsWith("#EXTM3U") || playlist.includes("#EXT-X-STREAM-INF")) {
    throw new Error("未获取到有效的 HLS 媒体清单");
  }
  const resources: OfflineResource[] = [];
  const byUrl = new Map<string, OfflineResource>();
  let segmentCount = 0;
  const resource = (uri: string, segment: boolean) => {
    const url = new URL(uri, baseUrl).toString();
    if (!/^https?:\/\//i.test(url)) throw new Error("不支持的 HLS 资源地址协议");
    let item = byUrl.get(url);
    if (!item) {
      const ext = /\.(ts|m4s|mp4|aac|key)(?:$|\?)/i.exec(new URL(url).pathname)?.[1] ?? "bin";
      item = { url, fileName: `asset-${String(resources.length).padStart(5, "0")}.${ext}`, segments: 0 };
      byUrl.set(url, item);
      resources.push(item);
    }
    if (segment) { item.segments++; segmentCount++; }
    return item.fileName;
  };
  const lines = playlist.split(/\r?\n/).map(line => {
    const trimmed = line.trim();
    if (!trimmed) return "";
    if (!trimmed.startsWith("#")) return resource(trimmed, true);
    if (trimmed.startsWith("#EXT-X-KEY:")) {
      const method = /METHOD=([^,]+)/.exec(trimmed)?.[1];
      const format = /KEYFORMAT="([^"]+)"/.exec(trimmed)?.[1];
      if ((method !== "NONE" && method !== "AES-128") || (format && format !== "identity")) {
        throw new Error("离线缓存暂不支持此 HLS 加密方式");
      }
    }
    return trimmed.replace(/URI="([^"]+)"/g, (_, uri: string) => `URI="${resource(uri, false)}"`);
  });
  if (!segmentCount) throw new Error("未在 M3U8 中解析到视频分片");
  if (!lines.includes("#EXT-X-ENDLIST")) lines.push("#EXT-X-ENDLIST");
  return { resources, segmentCount, manifest: lines.join("\n") + "\n" };
}
