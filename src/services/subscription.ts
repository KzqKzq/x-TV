import type { IptvSubscription, VodSource } from "../types";
import { nativeHttpGet } from "./nativeBridge";

export interface ImportedSubscriptionBundle {
  vodSources: VodSource[];
  iptvSubscriptions: IptvSubscription[];
  formatLabel: string;
}

/**
 * Parses LibreTV `api_site` JSON, TVBox `sites`/`lives` JSON, or source-catalog arrays
 * into normalized desktop VOD sources & IPTV subscriptions.
 */
export function parseSubscriptionPayload(raw: string): ImportedSubscriptionBundle {
  const clean = raw.trim().replace(/^[\uFEFF]/, "");
  const json = JSON.parse(clean) as Record<string, unknown>;

  const vodSources: VodSource[] = [];
  const iptvSubscriptions: IptvSubscription[] = [];
  let formatLabel = "LibreTV / CMS JSON";

  // 1. LibreTV native `api_site` object map: `{ ffzy: { api, name, detail?, adult? } }`
  const apiSite = json.api_site;
  if (apiSite && typeof apiSite === "object" && !Array.isArray(apiSite)) {
    formatLabel = "LibreTV 配置包";
    for (const [id, val] of Object.entries(apiSite as Record<string, Record<string, unknown>>)) {
      const apiUrl = String(val?.api ?? "").trim();
      if (!apiUrl) continue;
      vodSources.push({
        id: sanitizeId(id),
        name: String(val?.name ?? id).trim(),
        baseUrl: apiUrl,
        detailUrl: val?.detail ? String(val.detail).trim() : undefined,
        isAdult: Boolean(val?.adult || val?.is_adult),
        enabled: true,
        health: "unknown",
        failCount: 0,
      });
    }
  }

  // 2. TVBox `sites` array: `sites: [{ key, name, api, type }]`
  if (Array.isArray(json.sites)) {
    formatLabel = "TVBox 订阅源";
    for (const entry of json.sites as Array<Record<string, unknown>>) {
      const apiUrl = String(entry?.api ?? "").trim();
      if (!(apiUrl.startsWith("http://") || apiUrl.startsWith("https://"))) continue;
      const name = String(entry?.name ?? entry?.key ?? "未命名源").trim();
      const id = sanitizeId(String(entry?.key ?? name));
      vodSources.push({
        id,
        name,
        baseUrl: apiUrl,
        enabled: true,
        health: "unknown",
        failCount: 0,
      });
    }
  }

  // 3. TVBox `lives` array: `lives: [{ name, url, epg }]`
  if (Array.isArray(json.lives)) {
    for (const live of json.lives as Array<Record<string, unknown>>) {
      const url = String(live?.url ?? "").trim();
      if (!(url.startsWith("http://") || url.startsWith("https://"))) continue;
      const name = String(live?.name ?? "电视直播订阅").trim();
      iptvSubscriptions.push({
        id: `iptv-${sanitizeId(name)}-${iptvSubscriptions.length + 1}`,
        name,
        m3uUrl: url,
        epgUrl: live?.epg ? String(live.epg).trim() : undefined,
        enabled: true,
        channelCount: 0,
      });
    }
  }

  // 4. Direct array catalog or `{ sources: [...] }`
  const list = Array.isArray(json)
    ? (json as Array<Record<string, unknown>>)
    : Array.isArray(json.sources)
      ? (json.sources as Array<Record<string, unknown>>)
      : [];

  if (list.length > 0) {
    formatLabel = "接口目录索引";
    for (const item of list) {
      const url = String(item?.baseUrl ?? item?.api ?? item?.url ?? "").trim();
      if (!(url.startsWith("http://") || url.startsWith("https://"))) continue;
      const name = String(item?.name ?? item?.title ?? "自定义源").trim();
      const id = sanitizeId(String(item?.id ?? item?.key ?? name));
      vodSources.push({
        id,
        name,
        baseUrl: url,
        detailUrl: item?.detailUrl ? String(item.detailUrl).trim() : undefined,
        enabled: item?.enabled !== false,
        health: "unknown",
        failCount: 0,
      });
    }
  }

  if (vodSources.length === 0 && iptvSubscriptions.length === 0) {
    throw new Error("未在订阅内容中识别到有效的点播或直播源");
  }

  return { vodSources: uniqueSourceIds(vodSources), iptvSubscriptions, formatLabel };
}

const BARE_URL_RE = /^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+(\/\S*)?$/;

/** Returns a normalized `http(s)://` URL if `raw` looks like a subscription link (with or without scheme), else `null`. */
export function normalizeSubscriptionUrl(raw: string): string | null {
  const clean = raw.trim().replace(/\s+/g, "");
  if (!clean || clean.startsWith("{") || clean.startsWith("[")) return null;
  if (clean.startsWith("http://") || clean.startsWith("https://")) return clean;
  if (BARE_URL_RE.test(clean)) return `https://${clean}`;
  return null;
}

/** Downloads and parses a remote subscription JSON URL. */
export async function importSubscriptionFromUrl(
  url: string,
): Promise<ImportedSubscriptionBundle> {
  const clean = normalizeSubscriptionUrl(url);
  if (!clean) {
    throw new Error("请输入有效的订阅链接（如 https://...）");
  }
  const text = await nativeHttpGet(clean, {}, 12000);
  return parseSubscriptionPayload(text);
}

function sanitizeId(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "src"
  );
}

// Keep existing IDs stable. Names from non-Latin catalogs can all sanitize
// to the same key, and even explicitly supplied keys can collide.
export function uniqueSourceIds(incoming: VodSource[], existing: VodSource[] = []): VodSource[] {
  const used = new Set(existing.map(s => s.id));
  const reserved = new Set(incoming.map(s => s.id));
  return incoming.map(source => {
    if (source.id && !used.has(source.id)) {
      used.add(source.id);
      return source;
    }
    let hash = 2166136261;
    for (const ch of source.baseUrl) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619);
    const key = "src-" + (hash >>> 0).toString(36);
    let id = key;
    for (let i = 2; used.has(id) || reserved.has(id); i++) id = key + "-" + i;
    used.add(id);
    return { ...source, id };
  });
}
