import type { AggregatedSearchGroup, VodEpisode, VodItem, VodSource } from "../types";
import { nativeHttpGet } from "./nativeBridge";

interface CmsListEntry {
  vod_id?: string | number;
  vod_name?: string;
  vod_en?: string;
  vod_year?: string;
  type_name?: string;
  vod_area?: string;
  vod_score?: string;
  vod_remarks?: string;
  vod_pic?: string;
  vod_blurb?: string;
  vod_content?: string;
  vod_actor?: string;
  vod_director?: string;
  vod_play_from?: string;
  vod_play_url?: string;
}

interface CmsResponse {
  code?: number;
  list?: CmsListEntry[];
}

/** Default built-in LibreTV-compatible public CMS sources (users can toggle, probe, or replace anytime). */
export const DEFAULT_VOD_SOURCES: VodSource[] = [
  {
    id: "ffzy",
    name: "非凡影视",
    baseUrl: "https://ffzy5.tv/api.php/provide/vod",
    enabled: true,
    health: "unknown",
    failCount: 0,
  },
  {
    id: "lzzy",
    name: "量子资源",
    baseUrl: "https://cj.lziapi.com/api.php/provide/vod",
    enabled: true,
    health: "unknown",
    failCount: 0,
  },
  {
    id: "bfzy",
    name: "暴风资源",
    baseUrl: "https://bfzyapi.com/api.php/provide/vod",
    enabled: true,
    health: "unknown",
    failCount: 0,
  },
  {
    id: "tyyszy",
    name: "天涯资源",
    baseUrl: "https://tyyszy.com/api.php/provide/vod",
    enabled: true,
    health: "unknown",
    failCount: 0,
  },
  {
    id: "zy360",
    name: "360资源",
    baseUrl: "https://360zy.com/api.php/provide/vod",
    enabled: true,
    health: "unknown",
    failCount: 0,
  },
  {
    id: "heimuer",
    name: "黑木耳",
    baseUrl: "https://json.heimuer.xyz/api.php/provide/vod",
    enabled: true,
    health: "unknown",
    failCount: 0,
  },
];

/** Normalizes CMS play_from + play_url strings into structured episodes preferring M3U8 lines. */
export function parsePlayUrlEpisodes(playFromRaw?: string, playUrlRaw?: string): VodEpisode[] {
  if (!playUrlRaw) return [];
  const fromGroups = (playFromRaw ?? "").split("$$$");
  const urlGroups = playUrlRaw.split("$$$");

  // Prefer m3u8 group when multiple players exist (`dyttm3u8$$$dyttyun`)
  let bestIdx = 0;
  for (let i = 0; i < urlGroups.length; i++) {
    const label = (fromGroups[i] ?? "").toLowerCase();
    const urls = urlGroups[i] ?? "";
    if (label.includes("m3u8") || urls.includes(".m3u8")) {
      bestIdx = i;
      break;
    }
  }

  const chosen = urlGroups[bestIdx] ?? urlGroups[0] ?? "";
  const lines = chosen.split("#").filter((s) => s.trim().length > 0);
  const episodes: VodEpisode[] = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    const sep = raw.indexOf("$");
    const title = sep >= 0 ? raw.slice(0, sep).trim() || `第 ${i + 1} 集` : `第 ${i + 1} 集`;
    const url = sep >= 0 ? raw.slice(sep + 1).trim() : raw;
    if (url.startsWith("http://") || url.startsWith("https://")) {
      episodes.push({ index: episodes.length, title, url });
    }
  }
  return episodes;
}

const HTML_ENTITY_MAP: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: "\"",
  apos: "'",
  ldquo: "“",
  rdquo: "”",
  lsquo: "‘",
  rsquo: "’",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  middot: "·",
};

/** Decodes common named and numeric HTML entities returned by Apple CMS APIs. */
export function decodeHtmlEntities(raw: string): string {
  return raw.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (full, entity: string) => {
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : full;
    }
    if (entity.startsWith("#")) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : full;
    }
    return HTML_ENTITY_MAP[entity.toLowerCase()] ?? full;
  });
}

function stripHtmlTags(raw?: string): string {
  if (!raw) return "";
  return decodeHtmlEntities(raw.replace(/<[^>]+>/g, " "))
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function mapCmsEntry(entry: CmsListEntry, source: VodSource, latencyMs?: number): VodItem {
  const episodes = parsePlayUrlEpisodes(entry.vod_play_from, entry.vod_play_url);
  return {
    id: String(entry.vod_id ?? entry.vod_name ?? Math.random()),
    sourceId: source.id,
    sourceName: source.name,
    title: (entry.vod_name ?? "未命名影片").trim(),
    originalTitle: entry.vod_en?.trim(),
    year: entry.vod_year == null ? undefined : String(entry.vod_year).trim(),
    category: entry.type_name?.trim(),
    area: entry.vod_area?.trim(),
    rating: entry.vod_score == null ? undefined : String(entry.vod_score).trim(),
    remarks: entry.vod_remarks?.trim(),
    poster: entry.vod_pic?.trim(),
    description: stripHtmlTags(entry.vod_content || entry.vod_blurb),
    actors: entry.vod_actor
      ? entry.vod_actor
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : [],
    director: entry.vod_director?.trim(),
    episodes,
    latencyMs,
  };
}

function buildApiUrl(base: string, params: Record<string, string>): string {
  const clean = base.replace(/\/+$/, "");
  const sep = clean.includes("?") ? "&" : "?";
  const qs = Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");
  return `${clean}${sep}${qs}`;
}

/** Searches a single Apple CMS source and measures latency. */
export async function searchSingleSource(
  source: VodSource,
  keyword: string,
): Promise<{ sourceId: string; latencyMs: number; items: VodItem[] }> {
  const t0 = Date.now();
  const url = buildApiUrl(source.baseUrl, { ac: "detail", wd: keyword });
  const raw = await nativeHttpGet(url, {}, 9000);
  const latencyMs = Math.max(1, Date.now() - t0);
  const parsed = JSON.parse(raw) as CmsResponse;
  if (!Array.isArray(parsed.list)) throw new Error("无效的片源搜索响应");
  const list = parsed.list;
  const items = list
    .map((e) => mapCmsEntry(e, source, latencyMs))
    .filter((item) => item.episodes.length > 0 || item.title.length > 0);
  return { sourceId: source.id, latencyMs, items };
}

/** Fetches full detail + episode URLs when search items lack episode playlists. */
export async function fetchVodDetail(source: VodSource, vodId: string): Promise<VodItem | null> {
  const base = source.detailUrl || source.baseUrl;
  const url = buildApiUrl(base, { ac: "detail", ids: vodId });
  const t0 = Date.now();
  const raw = await nativeHttpGet(url, {}, 10000);
  const latencyMs = Math.max(1, Date.now() - t0);
  const parsed = JSON.parse(raw) as CmsResponse;
  const entry = parsed.list?.[0];
  if (!entry) return null;
  return mapCmsEntry(entry, source, latencyMs);
}

/** Probes a source endpoint health (`?ac=list&pg=1`) returning latency ms or throwing error. */
export async function probeVodSource(source: VodSource): Promise<number> {
  const url = buildApiUrl(source.baseUrl, { ac: "list", pg: "1" });
  const t0 = Date.now();
  const raw = await nativeHttpGet(url, {}, 7000);
  const parsed = JSON.parse(raw) as CmsResponse;
  if (!Array.isArray(parsed.list) && parsed.code === undefined) {
    throw new Error("无效 CMS JSON 响应");
  }
  return Math.max(1, Date.now() - t0);
}

/** Aggregates concurrent search results across enabled, active (non-cooling) sources. */
export async function searchAggregated(
  sources: VodSource[],
  keyword: string,
  options?: {
    retryCooling?: boolean;
    onSourceSuccess?: (sourceId: string, latencyMs: number) => void;
    onSourceFailure?: (sourceId: string) => void;
  },
): Promise<AggregatedSearchGroup[]> {
  const q = keyword.trim();
  if (!q) return [];
  const now = Date.now();
  const active = sources.filter(
    (s) => s.enabled && (options?.retryCooling || !s.cooldownUntil || s.cooldownUntil <= now),
  );

  const settled = await Promise.allSettled(
    active.map(async (src) => {
      try {
        const res = await searchSingleSource(src, q);
        options?.onSourceSuccess?.(src.id, res.latencyMs);
        return res.items;
      } catch (err) {
        options?.onSourceFailure?.(src.id);
        throw err;
      }
    }),
  );

  const flat: VodItem[] = [];
  for (const r of settled) {
    if (r.status === "fulfilled") {
      flat.push(...r.value);
    }
  }

  return groupSearchResults(flat);
}

/** Groups raw items from multiple sources by normalized title + year. */
export function groupSearchResults(items: VodItem[]): AggregatedSearchGroup[] {
  const map = new Map<string, AggregatedSearchGroup>();
  for (const item of items) {
    const normTitle = item.title
      .toLowerCase()
      .replace(/[\s·:：\-_.()（）[\]【】]+/g, "");
    const key = `${normTitle}::${item.year ?? ""}`;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, {
        key,
        title: item.title,
        year: item.year,
        category: item.category,
        rating: item.rating,
        poster: item.poster,
        remarks: item.remarks,
        description: item.description,
        sources: [item],
      });
    } else {
      const sameIdx = existing.sources.findIndex((s) => s.sourceId === item.sourceId);
      if (sameIdx >= 0) {
        if (item.episodes.length > existing.sources[sameIdx].episodes.length) {
          existing.sources[sameIdx] = item;
        }
      } else {
        existing.sources.push(item);
      }
      if (!existing.poster && item.poster) existing.poster = item.poster;
      if (!existing.description && item.description) existing.description = item.description;
      if (!existing.rating && item.rating) existing.rating = item.rating;
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    const scoreA = a.sources.filter((s) => s.episodes.length > 0).length * 10 + a.sources.length;
    const scoreB = b.sources.filter((s) => s.episodes.length > 0).length * 10 + b.sources.length;
    return scoreB - scoreA;
  });
}

/** Measures real stream manifest fetch latency for source speed comparison inside Player. */
export async function measureStreamSpeed(streamUrl: string): Promise<number> {
  const t0 = Date.now();
  await nativeHttpGet(streamUrl, {}, 6000);
  return Math.max(1, Date.now() - t0);
}
