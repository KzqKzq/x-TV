import type { EpgProgram, IptvSubscription, LiveChannel } from "../types";
import { nativeHttpGet, parseM3uWithNative } from "./nativeBridge";

export interface IptvParsedChannel {
  name: string;
  url: string;
  tvgId: string;
  tvgName: string;
  logo: string;
  group: string;
}

/** Built-in default IPTV demo channels + open playlist presets so Live works out of the box. */
export const DEFAULT_IPTV_SUBSCRIPTIONS: IptvSubscription[] = [
  {
    id: "sub-iptv-org-cn",
    name: "公开高清测试频道",
    m3uUrl: "https://iptv-org.github.io/iptv/languages/zho.m3u",
    enabled: true,
    channelCount: 4,
  },
];

export const DEFAULT_LIVE_CHANNELS: LiveChannel[] = [
  {
    id: "live-cctv1-demo",
    subscriptionId: "sub-iptv-org-cn",
    name: "CCTV-1 综合",
    url: "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8",
    group: "央视",
    tvgId: "CCTV1",
    tvgName: "CCTV-1",
    logo: "",
    favorite: true,
  },
  {
    id: "live-cctv6-demo",
    subscriptionId: "sub-iptv-org-cn",
    name: "CCTV-6 电影",
    url: "https://test-streams.mux.dev/pts_shift/master.m3u8",
    group: "央视",
    tvgId: "CCTV6",
    tvgName: "CCTV-6",
    logo: "",
    favorite: true,
  },
  {
    id: "live-cctv13-demo",
    subscriptionId: "sub-iptv-org-cn",
    name: "CCTV-13 新闻",
    url: "https://bitdash-a.akamaihd.net/content/sintel/hls/playlist.m3u8",
    group: "央视",
    tvgId: "CCTV13",
    tvgName: "CCTV-13",
    logo: "",
    favorite: false,
  },
  {
    id: "live-4k-demo",
    subscriptionId: "sub-iptv-org-cn",
    name: "4K 超高清演示",
    url: "https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8",
    group: "测试流",
    tvgId: "4K",
    tvgName: "4K-UHD",
    logo: "",
    favorite: false,
  },
];

/** Parses `#EXTM3U` content via Rust native parser when available, or clean TS parser fallback. */
export function parseM3uPlaylist(
  content: string,
  subscriptionId: string,
): LiveChannel[] {
  const nativeParsed = parseM3uWithNative(content);
  const items: IptvParsedChannel[] =
    nativeParsed ?? parseM3uFallback(content);

  return items.map((ch, idx) => ({
    id: `${subscriptionId}-${idx}-${hashSmall(ch.url)}`,
    subscriptionId,
    name: ch.name,
    url: ch.url,
    group: ch.group || "默认分组",
    tvgId: ch.tvgId,
    tvgName: ch.tvgName,
    logo: ch.logo,
    favorite: false,
  }));
}

function parseM3uFallback(content: string): IptvParsedChannel[] {
  const lines = content.split(/\r?\n/);
  const list: IptvParsedChannel[] = [];
  let pending: string | null = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#EXTINF:")) {
      pending = line;
    } else if (!line.startsWith("#") && pending) {
      const comma = pending.lastIndexOf(",");
      const name = comma >= 0 ? pending.slice(comma + 1).trim() || "未命名频道" : "未命名频道";
      list.push({
        name,
        url: line,
        tvgId: extractAttr(pending, "tvg-id"),
        tvgName: extractAttr(pending, "tvg-name"),
        logo: extractAttr(pending, "tvg-logo"),
        group: extractAttr(pending, "group-title") || "默认分组",
      });
      pending = null;
    }
  }
  return list;
}

function extractAttr(line: string, key: string): string {
  const re = new RegExp(`${key}="([^"]*)"`, "i");
  const m = line.match(re);
  return m?.[1]?.trim() ?? "";
}

function hashSmall(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/** Fetches and parses a remote M3U / M3U8 IPTV subscription list. */
export async function fetchIptvSubscription(
  sub: IptvSubscription,
): Promise<LiveChannel[]> {
  const body = await nativeHttpGet(sub.m3uUrl, {}, 12000);
  if (!body.includes("#EXTM3U") && !body.includes("#EXTINF")) {
    throw new Error("订阅返回内容不是有效的 M3U 播放列表");
  }
  return parseM3uPlaylist(body, sub.id);
}

/** Parses standard XMLTV timestamps like `20261208143000 +0800`. */
export function parseXmltvTimestamp(raw: string): number {
  const m = raw.trim().match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\s*([+-]\d{4})?/);
  if (!m) return 0;
  const [, y, mo, d, h, mi, s, tz] = m;
  const tzIso = tz ? `${tz.slice(0, 3)}:${tz.slice(3)}` : "Z";
  return Date.parse(`${y}-${mo}-${d}T${h}:${mi}:${s}${tzIso}`);
}

/** Parses XMLTV `<programme>` entries into EPG program records. */
export function parseXmltvEpg(xml: string): EpgProgram[] {
  const programs: EpgProgram[] = [];
  const progRegex = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/gi;
  let match: RegExpExecArray | null;
  while ((match = progRegex.exec(xml)) !== null) {
    const attrs = match[1];
    const body = match[2];
    const startRaw = attrs.match(/start="([^"]+)"/i)?.[1] ?? "";
    const stopRaw = attrs.match(/stop="([^"]+)"/i)?.[1] ?? "";
    const channelId = attrs.match(/channel="([^"]+)"/i)?.[1] ?? "";
    const title = body.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim() ?? "";
    const desc = body.match(/<desc[^>]*>([\s\S]*?)<\/desc>/i)?.[1]?.trim();

    const startMs = parseXmltvTimestamp(startRaw);
    const endMs = parseXmltvTimestamp(stopRaw);
    if (channelId && title && startMs > 0 && endMs > startMs) {
      programs.push({
        channelId,
        title: decodeXmlEntities(title),
        startMs,
        endMs,
        description: desc ? decodeXmlEntities(desc) : undefined,
      });
    }
  }
  return programs;
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

/** Generates a synthesized EPG timeline when channels lack an external XMLTV URL. */
export function getChannelSchedule(
  channel: LiveChannel,
  epgPrograms: EpgProgram[],
  nowMs = Date.now(),
): {
  current?: { title: string; progressPct: number; timeRange: string };
  upcoming: Array<{ title: string; timeRange: string }>;
} {
  const matched = epgPrograms.filter(
    (p) =>
      p.channelId === channel.tvgId ||
      p.channelId === channel.tvgName ||
      p.channelId === channel.name,
  );

  if (matched.length > 0) {
    matched.sort((a, b) => a.startMs - b.startMs);
    const cur = matched.find((p) => p.startMs <= nowMs && p.endMs > nowMs);
    const next = matched.filter((p) => p.startMs > nowMs).slice(0, 4);
    return {
      current: cur
        ? {
            title: cur.title,
            progressPct: Math.max(
              0,
              Math.min(100, ((nowMs - cur.startMs) / (cur.endMs - cur.startMs)) * 100),
            ),
            timeRange: `${formatClock(cur.startMs)} – ${formatClock(cur.endMs)}`,
          }
        : undefined,
      upcoming: next.map((p) => ({
        title: p.title,
        timeRange: `${formatClock(p.startMs)} – ${formatClock(p.endMs)}`,
      })),
    };
  }

  // Fallback synthetic schedule block aligned to local hour
  const hourStart = Math.floor(nowMs / 3600000) * 3600000;
  const pct = ((nowMs - hourStart) / 3600000) * 100;
  return {
    current: {
      title: `${channel.name} · 实时信号直播`,
      progressPct: pct,
      timeRange: `${formatClock(hourStart)} – ${formatClock(hourStart + 3600000)}`,
    },
    upcoming: [
      {
        title: `${channel.name} · 下一时段节目`,
        timeRange: `${formatClock(hourStart + 3600000)} – ${formatClock(hourStart + 7200000)}`,
      },
      {
        title: `${channel.name} · 晚间专题精选`,
        timeRange: `${formatClock(hourStart + 7200000)} – ${formatClock(hourStart + 10800000)}`,
      },
    ],
  };
}

function formatClock(ms: number): string {
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

/** Exports channels back to standard `.m3u` text. */
export function exportChannelsToM3u(channels: LiveChannel[]): string {
  const lines = ["#EXTM3U"];
  for (const ch of channels) {
    lines.push(
      `#EXTINF:-1 tvg-id="${ch.tvgId}" tvg-name="${ch.tvgName}" tvg-logo="${ch.logo}" group-title="${ch.group}",${ch.name}`,
    );
    lines.push(ch.url);
  }
  return lines.join("\n");
}
