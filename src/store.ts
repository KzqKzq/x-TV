import { Storage, batch, colorScheme, computed, setColorScheme, signal } from "nsh";
import type {
  AggregatedSearchGroup,
  ClientSettings,
  DiscoverCard,
  DiscoverCategory,
  DownloadTask,
  EpgProgram,
  HistoryRecord,
  IptvSubscription,
  LiveChannel,
  NavRoute,
  PersistedAppState,
  PlayerSession,
  RecommendationSource,
  ServerSyncConfig,
  SkipMarkers,
  VodSource,
  VodItem,
} from "./types";
import {
  DEFAULT_VOD_SOURCES,
  fetchVodDetail,
  pickNextFallbackSource,
  probeVodSource,
  searchAggregated,
  searchSingleSource,
  sortVodItemsByReliability,
} from "./services/cms";
import { CURATED_DISCOVER_CATALOG, fetchDiscoverFeed } from "./services/recommend";
import {
  DEFAULT_IPTV_SUBSCRIPTIONS,
  DEFAULT_LIVE_CHANNELS,
  fetchIptvSubscription,
  parseXmltvEpg,
} from "./services/live";
import {
  applyUpstreamProxy,
  ensureProxyOrigin,
  nativeHttpGet,
} from "./services/nativeBridge";
import {
  pauseDownloadTask,
  removeDownloadedFile,
  runDownloadTask,
} from "./services/downloader";
import {
  importSubscriptionFromUrl,
  uniqueSourceIds,
  parseSubscriptionPayload,
} from "./services/subscription";
import { syncWithLibreTvServer } from "./services/serverSync";
import { layoutEase } from "./motion";
import { showToast } from "./ui";

const STORAGE_KEY = "libretv.desktop.state.v1";

function defaultSettings(): ClientSettings {
  return {
    themeMode: "system",
    adFilterEnabled: true,
    autoSwitchFastestSource: false,
    reduceMotionOverride: false,
    upstreamProxy: "",
    defaultPlaybackRate: 1.0,
    defaultVolume: 0.9,
    volumeBoostPercent: 100,
    autoSkipIntroOutro: true,
    autoCheckUpdates: true,
  };
}

function defaultServerSync(): ServerSyncConfig {
  return {
    enabled: false,
    serverUrl: "",
    authPassword: "",
  };
}

function defaultState(): PersistedAppState {
  return {
    sources: DEFAULT_VOD_SOURCES.map((s) => ({ ...s })),
    iptvSubscriptions: DEFAULT_IPTV_SUBSCRIPTIONS.map((s) => ({ ...s })),
    channels: DEFAULT_LIVE_CHANNELS.map((c) => ({ ...c })),
    history: [],
    downloads: [],
    skipMarkersByShow: {},
    searchHistory: [],
    settings: defaultSettings(),
    serverSync: defaultServerSync(),
    lastLiveChannelId: DEFAULT_LIVE_CHANNELS[0].id,
  };
}

// Reactive signals
export const activeRoute = signal<NavRoute>("discover");
export const activeDiscoverFeed = signal<RecommendationSource>("douban");
export const activeDiscoverCategory = signal<DiscoverCategory>("all");
export const discoverItems = signal<DiscoverCard[]>(CURATED_DISCOVER_CATALOG);
export const discoverLoading = signal(false);
export const discoverFeedStatus = signal<"remote" | "cached" | "fallback">("fallback");
export const discoverUpdatedAt = signal(0);
let discoverRequestId = 0;
export const heroIndex = signal(0);

export const searchKeyword = signal("");
export const searchGroups = signal<AggregatedSearchGroup[]>([]);
export const searchLoading = signal(false);
export const searchReport = signal("");
let searchRequestId = 0;
export const searchError = signal<string | null>(null);
export const detailGroup = signal<AggregatedSearchGroup | null>(null);
export const detailSearching = signal(false);

export const playerSession = signal<PlayerSession | null>(null);
export const playerSidebarOpen = signal(false);
export const playerSidebarTab = signal<"episodes" | "sources" | "skip">("episodes");

export const sources = signal<VodSource[]>(defaultState().sources);
export const streamSourceFailures = signal<Record<string, number>>({});
export const iptvSubscriptions = signal<IptvSubscription[]>(defaultState().iptvSubscriptions);
export const channels = signal<LiveChannel[]>(defaultState().channels);
export const activeLiveChannelId = signal<string>(DEFAULT_LIVE_CHANNELS[0].id);
export const previousLiveChannelId = signal<string>(DEFAULT_LIVE_CHANNELS[1].id);
export const epgPrograms = signal<EpgProgram[]>([]);

export const history = signal<HistoryRecord[]>(defaultState().history);
export const downloads = signal<DownloadTask[]>([]);
export const skipMarkersByShow = signal<Record<string, SkipMarkers>>({});
export const searchHistory = signal<string[]>(defaultState().searchHistory);
export const settings = signal<ClientSettings>(defaultSettings());
export const serverSync = signal<ServerSyncConfig>(defaultServerSync());

export const isProbingSources = signal(false);
export const currentLiveChannel = computed<LiveChannel | undefined>(() =>
  channels().find((c) => c.id === activeLiveChannelId()) ?? channels()[0],
);

let initialized = false;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function schedulePersist() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    void persistNow();
  }, 300);
}

export async function persistNow(): Promise<void> {
  try {
    const payload: PersistedAppState = {
      sources: sources(),
      iptvSubscriptions: iptvSubscriptions(),
      channels: channels(),
      history: history(),
      downloads: downloads().map((d) =>
        d.status === "downloading" ? { ...d, status: "paused", speedBytesPerSec: 0 } : d,
      ),
      skipMarkersByShow: skipMarkersByShow(),
      searchHistory: searchHistory(),
      settings: settings(),
      serverSync: serverSync(),
      lastLiveChannelId: activeLiveChannelId(),
      previousLiveChannelId: previousLiveChannelId(),
    };
    await Storage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore persistence errors inside sandboxed tests
  }
}

// A shared legacy ID also shared failure counters. Only reset affected sources.
export function repairSourceIds(state: Partial<PersistedAppState>): boolean {
  const old = state.sources;
  if (!Array.isArray(old)) return false;
  const fixed = uniqueSourceIds(old);
  const affected = new Set(old.filter((s, i) => s.id !== fixed[i].id).map(s => s.id));
  if (!affected.size) return false;
  state.sources = fixed.map((s, i) => affected.has(old[i].id)
    ? { ...s, health: "unknown", failCount: 0, cooldownUntil: undefined, latencyMs: undefined }
    : s);
  const relink = (ref: { sourceId: string; sourceName: string }) => {
    if (!affected.has(ref.sourceId)) return;
    const index = old.findIndex(s => s.id === ref.sourceId && s.name === ref.sourceName);
    if (index >= 0) ref.sourceId = fixed[index].id;
  };
  state.history?.forEach(relink);
  state.downloads?.forEach(task => {
    relink(task);
    task.fallbackSources?.forEach(relink);
  });
  return true;
}

/**
 * Upgrades legacy default source lists where `ffzy` (currently returning HTTP 403 on M3U8 CDN)
 * sat at index 0 before verified 200-OK defaults (`ryzy`, `modu`) existed.
 * Leaves custom user source lists untouched.
 */
export function upgradeLegacyDefaultSources(saved: VodSource[]): { sources: VodSource[]; changed: boolean } {
  if (saved.length === 0 || saved[0].id !== "ffzy") {
    return { sources: saved, changed: false };
  }
  const existingIds = new Set(saved.map((s) => s.id));
  const existingUrls = new Set(saved.map((s) => s.baseUrl));
  const addedReliable = DEFAULT_VOD_SOURCES.filter(
    (s) => (s.id === "ryzy" || s.id === "modu") && !existingIds.has(s.id) && !existingUrls.has(s.baseUrl),
  ).map((s) => ({ ...s }));
  const withoutLeadFfzy = saved.slice(1);
  const reordered = [...addedReliable, ...withoutLeadFfzy, saved[0]];
  return { sources: reordered, changed: true };
}

export async function initStore(): Promise<void> {
  if (initialized) return;
  initialized = true;
  ensureProxyOrigin();

  try {
    const raw = await Storage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedAppState>;
      const repaired = repairSourceIds(parsed);
      let migratedSources = false;
      batch(() => {
        if (Array.isArray(parsed.sources) && parsed.sources.length > 0) {
          const upgraded = upgradeLegacyDefaultSources(parsed.sources);
          migratedSources = upgraded.changed;
          sources.set(upgraded.sources);
        }
        if (Array.isArray(parsed.iptvSubscriptions) && parsed.iptvSubscriptions.length > 0) {
          iptvSubscriptions.set(parsed.iptvSubscriptions);
        }
        if (Array.isArray(parsed.channels) && parsed.channels.length > 0) {
          channels.set(parsed.channels);
        }
        if (Array.isArray(parsed.history)) {
          // Drop sample records that earlier builds seeded into saved state.
          history.set(parsed.history.filter((h) => !h.id.startsWith("demo-hist-")));
        }
        if (Array.isArray(parsed.searchHistory)) {
          const seeded = ["沙丘 2", "庆余年 第二季", "葬送的芙莉莲", "奥本海默"];
          const same =
            parsed.searchHistory.length === seeded.length &&
            seeded.every((s, i) => parsed.searchHistory![i] === s);
          searchHistory.set(same ? [] : parsed.searchHistory);
        }
        if (Array.isArray(parsed.downloads)) downloads.set(parsed.downloads);
        if (parsed.skipMarkersByShow) skipMarkersByShow.set(parsed.skipMarkersByShow);
        if (parsed.settings) settings.set({ ...defaultSettings(), ...parsed.settings });
        if (parsed.serverSync) serverSync.set({ ...defaultServerSync(), ...parsed.serverSync });
        if (parsed.lastLiveChannelId) activeLiveChannelId.set(parsed.lastLiveChannelId);
        if (parsed.previousLiveChannelId) previousLiveChannelId.set(parsed.previousLiveChannelId);
      });
      if (repaired || migratedSources) schedulePersist();
    }
  } catch {
    // Use defaults cleanly
  }

  applyThemePreference(settings().themeMode);
  applyUpstreamProxy(settings().upstreamProxy);
  void loadDiscoverFeed(activeDiscoverFeed(), activeDiscoverCategory());
}

export function applyThemePreference(pref: ClientSettings["themeMode"]): void {
  // The video canvas is always dark; its controls and the native caption must match it.
  // Keep the saved preference intact so leaving the cinema restores the rest of the app.
  const cinema = activeRoute() === "live" || (activeRoute() === "player" && Boolean(playerSession()));
  setColorScheme(cinema ? "dark" : pref);
}

export function toggleQuickTheme(): void {
  const effectiveDark =
    settings().themeMode === "dark" ||
    (settings().themeMode === "system" && colorScheme() === "dark");
  const next = effectiveDark ? "light" : "dark";
  updateSettings({ themeMode: next });
}

export function navigate(route: NavRoute): void {
  if (detailGroup()) closeDetailSheet();
  if (activeRoute() === route) return;
  layoutEase();
  activeRoute.set(route);
}

export async function loadDiscoverFeed(
  feed = activeDiscoverFeed(),
  category = activeDiscoverCategory(),
  force = false,
): Promise<void> {
  const requestId = ++discoverRequestId;
  layoutEase();
  batch(() => {
    activeDiscoverFeed.set(feed);
    activeDiscoverCategory.set(category);
    discoverLoading.set(true);
    heroIndex.set(0);
  });
  try {
    const result = await fetchDiscoverFeed(feed, category, force);
    if (requestId !== discoverRequestId) return;
    layoutEase();
    batch(() => {
      discoverItems.set(result.items);
      discoverFeedStatus.set(result.origin);
      discoverUpdatedAt.set(result.updatedAt);
    });
  } finally {
    if (requestId === discoverRequestId) discoverLoading.set(false);
  }
}

function updateSourceHealth(sourceId: string, ok: boolean, latencyMs?: number) {
  const now = Date.now();
  sources.set(
    sources().map((s) => {
      if (s.id !== sourceId) return s;
      if (ok) {
        return {
          ...s,
          health: "healthy",
          failCount: 0,
          cooldownUntil: undefined,
          latencyMs: latencyMs ?? s.latencyMs,
        };
      }
      const nextFails = s.failCount + 1;
      // Gradient cooldown: 2m -> 5m -> 15m
      const cooldownMins = nextFails === 1 ? 2 : nextFails === 2 ? 5 : 15;
      return {
        ...s,
        health: nextFails >= 3 ? "disabled" : "degraded",
        failCount: nextFails,
        cooldownUntil: now + cooldownMins * 60_000,
      };
    }),
  );
  schedulePersist();
}

/** Demotes a source that failed real video stream playback (e.g. HTTP 403/404 M3U8) so subsequent clicks avoid it. */
export function recordStreamSourceFailure(sourceId: string): void {
  if (!sourceId) return;
  const cur = streamSourceFailures();
  const nextCount = (cur[sourceId] ?? 0) + 1;
  streamSourceFailures.set({ ...cur, [sourceId]: nextCount });
  if (nextCount >= 2) {
    updateSourceHealth(sourceId, false);
  }
}

/** Restores stream reliability priority once a source loads video metadata cleanly. */
export function recordStreamSourceSuccess(sourceId: string): void {
  if (!sourceId) return;
  const cur = streamSourceFailures();
  if (cur[sourceId]) {
    const next = { ...cur };
    delete next[sourceId];
    streamSourceFailures.set(next);
  }
}

export async function performSearch(rawKeyword: string): Promise<void> {
  const request = ++searchRequestId;
  searchReport.set("");
  const q = rawKeyword.trim();
  searchKeyword.set(rawKeyword);
  if (!q) {
    searchLoading.set(false);
    searchGroups.set([]);
    searchError.set(null);
    return;
  }

  // Record in search history (keep latest 12 unique queries)
  const hist = [q, ...searchHistory().filter((x) => x !== q)].slice(0, 12);
  searchHistory.set(hist);
  schedulePersist();

  searchLoading.set(true);
  searchGroups.set([]);
  searchError.set(null);
  const enabled = sources().filter(s => s.enabled);
  let failed = 0;
  try {
    if (!enabled.length) throw new Error("请先在设置中启用片源");
    const groups = await searchAggregated(enabled, q, {
      // An explicit search retries enabled sources. Background lookups keep cooldowns.
      retryCooling: true,
      streamFailCounts: streamSourceFailures(),
      onSourceSuccess: (id, ms) => {
        if (request === searchRequestId) updateSourceHealth(id, true, ms);
      },
      onSourceFailure: id => {
        failed++;
        if (request === searchRequestId) updateSourceHealth(id, false);
      },
    });
    if (request !== searchRequestId) return;
    const hits = new Set(groups.flatMap(group => group.sources.map(item => item.sourceId))).size;
    searchReport.set(`已查 ${enabled.length} · 有结果 ${hits} · 失败 ${failed}`);
    if (failed === enabled.length) throw new Error("所有片源均请求失败，请检查网络或片源地址");
    layoutEase();
    searchGroups.set(groups);
  } catch (err) {
    if (request === searchRequestId) searchError.set(err instanceof Error ? err.message : "搜索失败");
  } finally {
    if (request === searchRequestId) searchLoading.set(false);
  }
}

function isCommentaryOrTrailer(title: string): boolean {
  return /解说|预告|花絮|片段|先导|特辑/.test(title);
}

/** Picks and merges the best matching group sources for a Discover card title. */
function selectMatchedGroupSources(
  groups: AggregatedSearchGroup[],
  cleanQuery: string,
  expectedYear?: string,
): { best: AggregatedSearchGroup; mergedSources: VodItem[] } {
  const normQuery = normalizeShowKey(cleanQuery);
  const normWithYear = expectedYear ? normalizeShowKey(`${cleanQuery}${expectedYear}`) : "";

  const scoreGroup = (g: AggregatedSearchGroup): number => {
    const normTitle = normalizeShowKey(g.title);
    const playableCount = g.sources.filter((s) => s.episodes.length > 0).length;
    let score = playableCount * 10 + g.sources.length;
    if (normTitle === normQuery) score += 120;
    else if (normWithYear && normTitle === normWithYear) score += 100;
    else if (normTitle.startsWith(normQuery)) score += 40;
    if (expectedYear && g.year === expectedYear) score += 25;
    if (isCommentaryOrTrailer(g.title) && !isCommentaryOrTrailer(cleanQuery)) score -= 90;
    return score;
  };

  const ordered = [...groups].sort((a, b) => scoreGroup(b) - scoreGroup(a));
  const best = ordered[0];
  const merged: VodItem[] = [];
  const seenSourceIds = new Set<string>();

  for (const g of ordered) {
    const normTitle = normalizeShowKey(g.title);
    const exactish =
      g === best ||
      normTitle === normQuery ||
      (Boolean(normWithYear) && normTitle === normWithYear);
    if (!exactish) continue;
    if (isCommentaryOrTrailer(g.title) && !isCommentaryOrTrailer(cleanQuery) && g !== best) continue;
    for (const srcItem of g.sources) {
      if (seenSourceIds.has(srcItem.sourceId)) continue;
      seenSourceIds.add(srcItem.sourceId);
      merged.push(srcItem);
    }
  }

  const ranked = sortVodItemsByReliability(merged, {
    sourcePriority: sources().map((s) => s.id),
    streamFailCounts: streamSourceFailures(),
  });
  return { best, mergedSources: ranked };
}

/** Opens detail drawer for any Discover card, pre-populating metadata & triggering live source lookup. */
export async function openDetailFromCard(card: DiscoverCard): Promise<void> {
  const placeholderGroup: AggregatedSearchGroup = {
    key: card.id,
    title: card.title.split(" · ")[0],
    year: card.year,
    category: card.subtitle,
    rating: card.rating,
    poster: card.poster,
    remarks: card.remarks,
    description: card.overview,
    sources: [],
  };
  detailGroup.set(placeholderGroup);
  detailSearching.set(true);

  // Trigger multi-source lookup in background and enrich detail sheet if matched
  const cleanQuery = card.title.split(" · ")[0].trim();
  try {
    const groups = await searchAggregated(sources(), cleanQuery, {
      streamFailCounts: streamSourceFailures(),
      onSourceSuccess: (id, ms) => updateSourceHealth(id, true, ms),
      onSourceFailure: (id) => updateSourceHealth(id, false),
    });
    if (detailGroup()?.key === placeholderGroup.key && groups.length > 0) {
      const { best, mergedSources } = selectMatchedGroupSources(groups, cleanQuery, card.year);
      detailGroup.set({
        ...placeholderGroup,
        sources: mergedSources,
        remarks: best.remarks || placeholderGroup.remarks,
        description: placeholderGroup.description || best.description,
      });
    }
  } finally {
    if (detailGroup()?.key === placeholderGroup.key) {
      detailSearching.set(false);
    }
  }
}

export function openDetailGroup(group: AggregatedSearchGroup): void {
  detailSearching.set(false);
  detailGroup.set(group);
}

export function closeDetailSheet(): void {
  detailSearching.set(false);
  detailGroup.set(null);
}

/** Hydrates episode list if needed and starts playback on the Cinema Player route. */
export async function playVodItem(
  item: VodItem,
  episodeIndex = 0,
  resumeSec = 0,
  alternatives: VodItem[] = [],
): Promise<void> {
  let hydrated = item;
  if (hydrated.episodes.length === 0) {
    const src = sources().find((s) => s.id === item.sourceId);
    if (src) {
      try {
        const fetched = await fetchVodDetail(src, item.id);
        if (fetched && fetched.episodes.length > 0) {
          hydrated = fetched;
        }
      } catch {
        // Keep hydrated as-is
      }
    }
  }

  const safeEp = Math.max(0, Math.min(episodeIndex, Math.max(0, hydrated.episodes.length - 1)));
  const existingRec = history().find(
    (h) =>
      h.title === hydrated.title &&
      h.sourceId === hydrated.sourceId &&
      h.episodeIndex === safeEp,
  );
  const existingHist = resumeSec > 0 ? resumeSec : existingRec?.positionSec ?? 0;

  batch(() => {
    playerSession.set({
      title: hydrated.title,
      vodId: hydrated.id,
      sourceId: hydrated.sourceId,
      sourceName: hydrated.sourceName,
      poster: hydrated.poster,
      episodes: hydrated.episodes,
      episodeIndex: safeEp,
      alternatives: alternatives.length > 0 ? alternatives : [hydrated],
      resumePositionSec: existingHist,
      removedAdSegments: 0,
    });
    detailGroup.set(null);
    activeRoute.set("player");
  });

  const ep = hydrated.episodes[safeEp];
  if (ep) {
    upsertHistory({
      id: `${hydrated.title}::${hydrated.sourceId}`,
      title: hydrated.title,
      poster: hydrated.poster,
      sourceId: hydrated.sourceId,
      sourceName: hydrated.sourceName,
      vodId: hydrated.id,
      episodeIndex: safeEp,
      episodeTitle: ep.title,
      totalEpisodes: hydrated.episodes.length || 1,
      positionSec: existingHist,
      durationSec: existingRec?.durationSec ?? 0,
      updatedAt: Date.now(),
      streamUrl: ep.url,
    });
  }
}

export function playHistoryRecord(rec: HistoryRecord): void {
  const item: VodItem = {
    id: rec.vodId,
    sourceId: rec.sourceId,
    sourceName: rec.sourceName,
    title: rec.title,
    poster: rec.poster,
    episodes: rec.streamUrl
      ? [{ index: rec.episodeIndex, title: rec.episodeTitle, url: rec.streamUrl }]
      : [],
  };
  void playVodItem(item, rec.episodeIndex, rec.positionSec);
}

export function playLocalDownload(task: DownloadTask): void {
  if (!task.localPath) {
    showToast("本地缓存文件尚未完成", { tone: "warning" });
    return;
  }
  const key = task.title.trim();
  const siblings = downloads()
    .filter((d) => d.title.trim() === key && d.status === "completed" && Boolean(d.localPath))
    .sort((a, b) => a.episodeIndex - b.episodeIndex || a.createdAt - b.createdAt);

  const episodes =
    siblings.length > 0
      ? siblings.map((d) => ({
          index: d.episodeIndex,
          title: d.episodeTitle,
          url: d.streamUrl,
          localPath: d.localPath,
        }))
      : [{ index: task.episodeIndex, title: task.episodeTitle, url: task.streamUrl, localPath: task.localPath }];

  const startIdx = Math.max(
    0,
    siblings.findIndex((d) => d.id === task.id),
  );

  batch(() => {
    playerSession.set({
      title: task.title,
      vodId: task.vodId,
      sourceId: task.sourceId,
      sourceName: `${task.sourceName} · 本地缓存`,
      poster: task.poster,
      episodes,
      episodeIndex: startIdx,
      alternatives: [],
      localFilePath: task.localPath,
      resumePositionSec: 0,
    });
    activeRoute.set("player");
  });
}

export function selectPlayerEpisode(index: number): void {
  const sess = playerSession();
  if (!sess || index < 0 || index >= sess.episodes.length) return;
  playerSession.set({
    ...sess,
    episodeIndex: index,
    resumePositionSec: 0,
  });
}

/** Switches stream source seamlessly while retaining current episode & playback timestamp. */
export async function switchPlayerSource(
  altItem: VodItem,
  currentPosSec: number,
  options?: { silent?: boolean },
): Promise<void> {
  const sess = playerSession();
  if (!sess) return;
  await playVodItem(altItem, sess.episodeIndex, currentPosSec, sess.alternatives);
  if (!options?.silent) {
    showToast(`已切换片源：${altItem.sourceName}`, { tone: "success" });
  }
}

/**
 * Automatically switches to the next healthy backup source when the active stream fails.
 * If playback started from History with no cached alternatives, performs a live rescue search.
 */
export async function failoverPlayerSource(
  failedSourceId: string,
  triedSourceIds: ReadonlySet<string>,
  currentPosSec: number,
): Promise<{ switched: boolean; fromName: string; toName?: string }> {
  const sess = playerSession();
  if (!sess || sess.localFilePath) {
    return { switched: false, fromName: sess?.sourceName ?? "" };
  }

  const fromName = sess.sourceName;
  recordStreamSourceFailure(failedSourceId);

  const rankOpts = {
    sourcePriority: sources().map((s) => s.id),
    streamFailCounts: streamSourceFailures(),
  };

  let alternatives = sess.alternatives;
  let nextAlt = pickNextFallbackSource(
    alternatives,
    failedSourceId,
    triedSourceIds,
    sess.episodeIndex,
    rankOpts,
  );

  // Rescue path: e.g. resumed from History where only 1 source was recorded
  if (!nextAlt && alternatives.length <= 1) {
    try {
      const cleanQuery = sess.title.split(" · ")[0].trim();
      const groups = await searchAggregated(sources(), cleanQuery, {
        streamFailCounts: streamSourceFailures(),
        onSourceSuccess: (id, ms) => updateSourceHealth(id, true, ms),
        onSourceFailure: (id) => updateSourceHealth(id, false),
      });
      if (groups.length > 0) {
        const { mergedSources } = selectMatchedGroupSources(groups, cleanQuery);
        const existingIds = new Set(alternatives.map((a) => a.sourceId));
        alternatives = [
          ...alternatives,
          ...mergedSources.filter((item) => !existingIds.has(item.sourceId)),
        ];
        nextAlt = pickNextFallbackSource(
          alternatives,
          failedSourceId,
          triedSourceIds,
          sess.episodeIndex,
          rankOpts,
        );
      }
    } catch {
      // Fall through to terminal error state
    }
  }

  // Ensure user hasn't navigated away or switched titles while awaiting rescue lookup
  const latest = playerSession();
  if (!latest || latest.title !== sess.title || latest.episodeIndex !== sess.episodeIndex) {
    return { switched: false, fromName };
  }
  if (!nextAlt) {
    return { switched: false, fromName };
  }

  await playVodItem(nextAlt, latest.episodeIndex, currentPosSec, alternatives);
  return { switched: true, fromName, toName: nextAlt.sourceName };
}

function upsertHistory(record: HistoryRecord) {
  const rest = history().filter((h) => h.title !== record.title);
  history.set([record, ...rest].slice(0, 80));
  schedulePersist();
}

export function recordPlaybackProgress(positionSec: number, durationSec: number): void {
  const sess = playerSession();
  if (!sess) return;
  const ep = sess.episodes[sess.episodeIndex];
  upsertHistory({
    id: `${sess.title}::${sess.sourceId}`,
    title: sess.title,
    poster: sess.poster,
    sourceId: sess.sourceId,
    sourceName: sess.sourceName,
    vodId: sess.vodId,
    episodeIndex: sess.episodeIndex,
    episodeTitle: ep?.title ?? `第 ${sess.episodeIndex + 1} 集`,
    totalEpisodes: sess.episodes.length || 1,
    positionSec: Math.floor(positionSec),
    durationSec: Math.max(Math.floor(durationSec), 1),
    updatedAt: Date.now(),
    streamUrl: ep?.url,
  });
}

export function saveSkipMarkers(showTitle: string, patch: Partial<SkipMarkers>): void {
  const current = skipMarkersByShow()[showTitle] ?? {
    introStartSec: 0,
    introEndSec: 90,
    outroStartSec: 2400,
    autoSkip: true,
  };
  skipMarkersByShow.set({
    ...skipMarkersByShow(),
    [showTitle]: { ...current, ...patch },
  });
  schedulePersist();
}

export function enqueueDownload(
  item: VodItem,
  episodeIndex: number,
  alternatives: VodItem[] = [],
): void {
  const ep = item.episodes[episodeIndex] ?? item.episodes[0];
  if (!ep) {
    showToast("该分集暂无可缓存地址", { tone: "warning" });
    return;
  }
  const fallbackSources = alternatives
    .filter((alt) => alt.sourceId !== item.sourceId)
    .map((alt) => {
      const altEp =
        alt.episodes.find((e) => e.title === ep.title) ??
        alt.episodes[episodeIndex] ??
        alt.episodes[0];
      return altEp?.url
        ? { sourceId: alt.sourceId, sourceName: alt.sourceName, vodId: alt.id, streamUrl: altEp.url }
        : null;
    })
    .filter((x): x is { sourceId: string; sourceName: string; vodId: string; streamUrl: string } => Boolean(x));

  const fallbackPoster =
    item.poster || alternatives.find((alt) => Boolean(alt.poster))?.poster;
  const task: DownloadTask = {
    id: `dl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    title: item.title,
    poster: fallbackPoster,
    posterVerified: Boolean(fallbackPoster),
    year: item.year,
    episodeTitle: ep.title,
    sourceId: item.sourceId,
    sourceName: item.sourceName,
    vodId: item.id,
    episodeIndex,
    streamUrl: ep.url,
    fallbackSources,
    status: "downloading",
    progress: 0,
    completedSegments: 0,
    totalSegments: 0,
    bytesDownloaded: 0,
    speedBytesPerSec: 0,
    createdAt: Date.now(),
  };
  layoutEase();
  downloads.set([task, ...downloads()]);
  schedulePersist();
  showToast(`已加入缓存队列：${item.title} · ${ep.title}`, { tone: "success" });

  void runDownloadTask(task, {
    stripAds: settings().adFilterEnabled,
    onUpdate: (patch) => {
      downloads.set(downloads().map((d) => (d.id === task.id ? { ...d, ...patch } : d)));
      if (patch.status === "completed" || patch.status === "failed") {
        schedulePersist();
      }
    },
  });
}

export function pauseDownload(taskId: string): void {
  pauseDownloadTask(taskId);
  downloads.set(
    downloads().map((d) => (d.id === taskId ? { ...d, status: "paused", speedBytesPerSec: 0 } : d)),
  );
  schedulePersist();
}

export function resumeDownload(taskId: string): void {
  const task = downloads().find((d) => d.id === taskId);
  if (!task) return;
  void runDownloadTask(task, {
    stripAds: settings().adFilterEnabled,
    onUpdate: (patch) => {
      downloads.set(downloads().map((d) => (d.id === task.id ? { ...d, ...patch } : d)));
      if (patch.status === "completed" || patch.status === "failed") {
        schedulePersist();
      }
    },
  });
}

export async function deleteDownloadCollection(titleKey: string): Promise<void> {
  const normalized = titleKey.trim();
  const targets = downloads().filter((d) => d.title.trim() === normalized);
  for (const task of targets) {
    pauseDownloadTask(task.id);
    await removeDownloadedFile(task.localPath, task);
  }
  layoutEase();
  downloads.set(downloads().filter((d) => d.title.trim() !== normalized));
  schedulePersist();
}

const posterBackfillAttempted = new Set<string>();

function normalizeShowKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s·:：\-_.()（）[\]【】]+/g, "");
}

function showTitlesMatch(candidate: string, expected: string): boolean {
  const a = normalizeShowKey(candidate);
  const b = normalizeShowKey(expected);
  return Boolean(a && b && a === b);
}

/** Fetches & verifies cover posters for legacy/cached tasks (and corrects mismatched unverified posters). */
export async function backfillDownloadPosters(): Promise<void> {
  const missing = downloads().filter((d) => !d.poster || !d.posterVerified);
  if (missing.length === 0) return;

  const byTitle = new Map<string, DownloadTask>();
  for (const task of missing) {
    const key = task.title.trim();
    if (!key || posterBackfillAttempted.has(key) || byTitle.has(key)) continue;
    byTitle.set(key, task);
  }
  if (byTitle.size === 0) return;

  for (const [key, sample] of byTitle.entries()) {
    posterBackfillAttempted.add(key);
    let resolvedPoster: string | undefined;

    // 1. Check in-memory history / discover / search results first using strict normalized title match
    resolvedPoster =
      history().find((h) => h.poster && showTitlesMatch(h.title, key))?.poster ??
      discoverItems().find((d) => d.poster && showTitlesMatch(d.title, key))?.poster ??
      searchGroups().find((g) => g.poster && showTitlesMatch(g.title, key))?.poster;

    // 2. Fetch vod detail ONLY if the returned item's title matches (guards against stale vodId after failover)
    if (!resolvedPoster) {
      const src = sources().find((s) => s.id === sample.sourceId);
      if (src) {
        try {
          const detail = await fetchVodDetail(src, sample.vodId);
          if (detail?.poster && showTitlesMatch(detail.title, key)) {
            resolvedPoster = detail.poster;
          }
        } catch {
          // Fallback to title search below
        }
      }
    }

    // 3. Fallback: search enabled CMS sources using space-stripped & base-title query variants with strict title match
    if (!resolvedPoster) {
      const baseTitle = key.split(" · ")[0].trim();
      const queryVariants = Array.from(
        new Set([baseTitle.replace(/\s+/g, ""), baseTitle, baseTitle.split(/\s+/)[0]].filter(Boolean)),
      );
      const candidateSources = sources()
        .filter((s) => s.enabled)
        .sort((a, b) => (a.id === sample.sourceId ? -1 : b.id === sample.sourceId ? 1 : 0))
        .slice(0, 3);
      outer: for (const query of queryVariants) {
        for (const src of candidateSources) {
          try {
            const res = await searchSingleSource(src, query);
            const match = res.items.find((i) => i.poster && showTitlesMatch(i.title, key));
            if (match?.poster) {
              resolvedPoster = match.poster;
              break outer;
            }
          } catch {
            // Try next source
          }
        }
      }
    }

    if (resolvedPoster) {
      downloads.set(
        downloads().map((d) =>
          d.title.trim() === key
            ? { ...d, poster: resolvedPoster, posterVerified: true }
            : d,
        ),
      );
      schedulePersist();
    }
  }
}

export async function deleteDownload(taskId: string): Promise<void> {
  pauseDownloadTask(taskId);
  const found = downloads().find((d) => d.id === taskId);
  if (found) {
    await removeDownloadedFile(found.localPath, found);
  }
  layoutEase();
  downloads.set(downloads().filter((d) => d.id !== taskId));
  schedulePersist();
}

export function selectLiveChannel(channel: LiveChannel): void {
  const cur = activeLiveChannelId();
  if (cur && cur !== channel.id) {
    previousLiveChannelId.set(cur);
  }
  activeLiveChannelId.set(channel.id);
  schedulePersist();
}

export function stepLiveChannel(delta: 1 | -1, list = channels()): void {
  if (list.length === 0) return;
  const idx = Math.max(
    0,
    list.findIndex((c) => c.id === activeLiveChannelId()),
  );
  const next = list[(idx + delta + list.length) % list.length];
  if (next) selectLiveChannel(next);
}

export function jumpPreviousLiveChannel(): void {
  const prevId = previousLiveChannelId();
  const prev = channels().find((c) => c.id === prevId);
  if (prev) selectLiveChannel(prev);
}

export function toggleChannelFavorite(channelId: string): void {
  channels.set(
    channels().map((c) => (c.id === channelId ? { ...c, favorite: !c.favorite } : c)),
  );
  schedulePersist();
}

export async function addAndFetchIptvSubscription(
  name: string,
  m3uUrl: string,
  epgUrl?: string,
): Promise<number> {
  const sub: IptvSubscription = {
    id: `iptv-${Date.now().toString(36)}`,
    name: name.trim() || "自定义 IPTV 订阅",
    m3uUrl: m3uUrl.trim(),
    epgUrl: epgUrl?.trim() || undefined,
    enabled: true,
    channelCount: 0,
  };
  const parsed = await fetchIptvSubscription(sub);
  sub.channelCount = parsed.length;
  sub.lastUpdatedAt = Date.now();

  batch(() => {
    iptvSubscriptions.set([sub, ...iptvSubscriptions()]);
    channels.set([...parsed, ...channels().filter((c) => c.subscriptionId !== sub.id)]);
    if (parsed[0]) activeLiveChannelId.set(parsed[0].id);
  });

  if (sub.epgUrl) {
    try {
      const xml = await nativeHttpGet(sub.epgUrl, {}, 12000);
      epgPrograms.set(parseXmltvEpg(xml));
    } catch {
      // Optional EPG failures shouldn't fail channel import
    }
  }
  schedulePersist();
  return parsed.length;
}

export async function refreshAllIptvSubscriptions(): Promise<void> {
  const subs = iptvSubscriptions().filter((s) => s.enabled);
  let loadedCount = 0;
  for (const sub of subs) {
    try {
      const parsed = await fetchIptvSubscription(sub);
      if (parsed.length > 0) {
        loadedCount += parsed.length;
        channels.set([
          ...channels().filter((c) => c.subscriptionId !== sub.id),
          ...parsed,
        ]);
        iptvSubscriptions.set(
          iptvSubscriptions().map((s) =>
            s.id === sub.id ? { ...s, channelCount: parsed.length, lastUpdatedAt: Date.now() } : s,
          ),
        );
      }
      if (sub.epgUrl) {
        try {
          const xml = await nativeHttpGet(sub.epgUrl, {}, 12000);
          epgPrograms.set(parseXmltvEpg(xml));
        } catch {
          // Ignore optional XMLTV errors
        }
      }
    } catch {
      // Keep cached channels when offline
    }
  }
  schedulePersist();
  showToast(
    loadedCount > 0 ? `已刷新 ${loadedCount} 个直播频道` : "未能拉取远端更新，保留本地缓存频道",
    { tone: loadedCount > 0 ? "success" : "info" },
  );
}

export async function probeAllSources(): Promise<void> {
  if (isProbingSources()) return;
  isProbingSources.set(true);
  try {
    await Promise.all(
      sources().map(async (src) => {
        try {
          const ms = await probeVodSource(src);
          updateSourceHealth(src.id, true, ms);
        } catch {
          updateSourceHealth(src.id, false);
        }
      }),
    );
    showToast("片源探活测速已完成", { tone: "success" });
  } finally {
    isProbingSources.set(false);
  }
}

export function resetAllSourcesHealth(): void {
  streamSourceFailures.set({});
  sources.set(
    sources().map((s) => ({
      ...s,
      health: "unknown",
      failCount: 0,
      cooldownUntil: undefined,
    })),
  );
  schedulePersist();
  showToast("已恢复全部片源健康状态", { tone: "info" });
}

export function toggleSourceEnabled(sourceId: string, enabled: boolean): void {
  sources.set(sources().map((s) => (s.id === sourceId ? { ...s, enabled } : s)));
  schedulePersist();
}

export function addCustomVodSource(name: string, baseUrl: string): void {
  const cleanUrl = baseUrl.trim();
  if (!(cleanUrl.startsWith("http://") || cleanUrl.startsWith("https://"))) {
    throw new Error("请输入以 http:// 或 https:// 开头的采集接口地址");
  }
  const src: VodSource = {
    id: `custom-${Date.now().toString(36)}`,
    name: name.trim() || "自定义片源",
    baseUrl: cleanUrl,
    enabled: true,
    health: "unknown",
    failCount: 0,
  };
  layoutEase();
  sources.set([...uniqueSourceIds([src], sources()), ...sources()]);
  schedulePersist();
}

export function removeVodSource(sourceId: string): void {
  layoutEase();
  sources.set(sources().filter((s) => s.id !== sourceId));
  schedulePersist();
}

function mergeImportedBundle(
  bundle: { vodSources: VodSource[]; iptvSubscriptions: IptvSubscription[]; formatLabel: string },
): string {
  const existingUrls = new Set(sources().map((s) => s.baseUrl));
  const addedVod = uniqueSourceIds(bundle.vodSources.filter(s => {
    if (existingUrls.has(s.baseUrl)) return false;
    existingUrls.add(s.baseUrl);
    return true;
  }), sources());
  const existingIptv = new Set(iptvSubscriptions().map((s) => s.m3uUrl));
  const addedIptv = bundle.iptvSubscriptions.filter((s) => !existingIptv.has(s.m3uUrl));

  batch(() => {
    if (addedVod.length > 0) sources.set([...addedVod, ...sources()]);
    if (addedIptv.length > 0) iptvSubscriptions.set([...addedIptv, ...iptvSubscriptions()]);
  });
  schedulePersist();
  return `已从${bundle.formatLabel}导入 ${addedVod.length} 个点播源、${addedIptv.length} 个直播订阅`;
}

export async function importSubscriptionByUrl(url: string): Promise<string> {
  const bundle = await importSubscriptionFromUrl(url);
  return mergeImportedBundle(bundle);
}

export function importSubscriptionByText(raw: string): string {
  const bundle = parseSubscriptionPayload(raw);
  return mergeImportedBundle(bundle);
}

export function clearWatchHistory(): void {
  layoutEase();
  history.set([]);
  schedulePersist();
}

export function clearSearchHistory(): void {
  searchHistory.set([]);
  schedulePersist();
}

export function updateSettings(patch: Partial<ClientSettings>): void {
  const next = { ...settings(), ...patch };
  settings.set(next);
  if (patch.themeMode !== undefined) {
    applyThemePreference(patch.themeMode);
  }
  if (patch.upstreamProxy !== undefined) {
    applyUpstreamProxy(patch.upstreamProxy);
  }
  schedulePersist();
}

export function updateServerSync(patch: Partial<ServerSyncConfig>): void {
  serverSync.set({ ...serverSync(), ...patch });
  schedulePersist();
}

export async function triggerServerSync(): Promise<void> {
  try {
    const res = await syncWithLibreTvServer(serverSync(), {
      history: history(),
      sources: sources(),
    });
    serverSync.set({ ...serverSync(), lastSyncAt: res.syncedAt, lastError: undefined });
    schedulePersist();
    showToast("已与自建服务端完成数据同步", { tone: "success" });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "同步失败";
    serverSync.set({ ...serverSync(), lastError: msg });
    showToast(msg, { tone: "error" });
  }
}

export function exportUserBackupJson(): string {
  return JSON.stringify(
    {
      version: 1,
      exportedAt: Date.now(),
      sources: sources(),
      iptvSubscriptions: iptvSubscriptions(),
      history: history(),
      skipMarkersByShow: skipMarkersByShow(),
      settings: settings(),
    },
    null,
    2,
  );
}

export function importUserBackupJson(raw: string): void {
  const data = JSON.parse(raw) as Partial<PersistedAppState>;
  repairSourceIds(data);
  batch(() => {
    if (Array.isArray(data.sources) && data.sources.length > 0) sources.set(data.sources);
    if (Array.isArray(data.iptvSubscriptions)) iptvSubscriptions.set(data.iptvSubscriptions);
    if (Array.isArray(data.history)) history.set(data.history);
    if (data.skipMarkersByShow) skipMarkersByShow.set(data.skipMarkersByShow);
    if (data.settings) updateSettings(data.settings);
  });
  schedulePersist();
}

/** Deterministic reset helper for unit/UI tests. */
export function resetStoreForTest(): void {
  ++discoverRequestId;
  ++searchRequestId;
  searchReport.set("");
  posterBackfillAttempted.clear();
  const def = defaultState();
  batch(() => {
    activeRoute.set("discover");
    activeDiscoverFeed.set("douban");
    activeDiscoverCategory.set("all");
    discoverItems.set(CURATED_DISCOVER_CATALOG);
    discoverLoading.set(false);
    discoverFeedStatus.set("fallback");
    discoverUpdatedAt.set(0);
    heroIndex.set(0);
    searchKeyword.set("");
    searchGroups.set([]);
    searchLoading.set(false);
    searchError.set(null);
    detailGroup.set(null);
    playerSession.set(null);
    playerSidebarOpen.set(false);
    sources.set(def.sources);
    streamSourceFailures.set({});
    iptvSubscriptions.set(def.iptvSubscriptions);
    channels.set(def.channels);
    activeLiveChannelId.set(def.channels[0].id);
    previousLiveChannelId.set(def.channels[1].id);
    epgPrograms.set([]);
    history.set(def.history);
    downloads.set([]);
    skipMarkersByShow.set({});
    searchHistory.set(def.searchHistory);
    settings.set(defaultSettings());
    serverSync.set(defaultServerSync());
  });
}
