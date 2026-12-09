export type NavRoute =
  | "discover"
  | "search"
  | "player"
  | "live"
  | "history"
  | "downloads"
  | "settings";

export type ThemePreference = "system" | "light" | "dark";
export type RecommendationSource = "douban" | "bangumi" | "hotlist";
export type DiscoverCategory = "all" | "movie" | "tv" | "anime" | "variety";

export type SourceHealth = "unknown" | "healthy" | "degraded" | "disabled";

export interface VodSource {
  id: string;
  name: string;
  baseUrl: string;
  detailUrl?: string;
  enabled: boolean;
  isAdult?: boolean;
  latencyMs?: number;
  health: SourceHealth;
  failCount: number;
  cooldownUntil?: number;
}

export interface VodEpisode {
  index: number;
  title: string;
  url: string;
  localPath?: string;
}

export interface VodItem {
  id: string;
  sourceId: string;
  sourceName: string;
  title: string;
  originalTitle?: string;
  year?: string;
  category?: string;
  area?: string;
  rating?: string;
  remarks?: string;
  poster?: string;
  backdrop?: string;
  description?: string;
  actors?: string[];
  director?: string;
  episodes: VodEpisode[];
  latencyMs?: number;
}

export interface AggregatedSearchGroup {
  key: string;
  title: string;
  year?: string;
  category?: string;
  rating?: string;
  poster?: string;
  remarks?: string;
  description?: string;
  sources: VodItem[];
}

export interface DiscoverCard {
  id: string;
  title: string;
  subtitle: string;
  year: string;
  category: DiscoverCategory;
  rating: string;
  poster: string;
  backdrop?: string;
  overview: string;
  sourceFeed: RecommendationSource;
  remarks?: string;
}

export interface SkipMarkers {
  introStartSec: number;
  introEndSec: number;
  outroStartSec: number;
  autoSkip: boolean;
}

export interface HistoryRecord {
  id: string;
  title: string;
  poster?: string;
  sourceId: string;
  sourceName: string;
  vodId: string;
  episodeIndex: number;
  episodeTitle: string;
  totalEpisodes: number;
  positionSec: number;
  durationSec: number;
  updatedAt: number;
  streamUrl?: string;
}

export type DownloadStatus = "queued" | "downloading" | "paused" | "completed" | "failed";

export interface DownloadTask {
  id: string;
  title: string;
  poster?: string;
  posterVerified?: boolean;
  year?: string;
  episodeTitle: string;
  sourceId: string;
  sourceName: string;
  vodId: string;
  episodeIndex: number;
  streamUrl: string;
  fallbackSources?: Array<{ sourceId: string; sourceName: string; vodId?: string; streamUrl: string }>;
  status: DownloadStatus;
  progress: number;
  completedSegments: number;
  totalSegments: number;
  bytesDownloaded: number;
  speedBytesPerSec: number;
  localPath?: string;
  error?: string;
  createdAt: number;
}

export interface IptvSubscription {
  id: string;
  name: string;
  m3uUrl: string;
  epgUrl?: string;
  enabled: boolean;
  lastUpdatedAt?: number;
  channelCount: number;
}

export interface LiveChannel {
  id: string;
  subscriptionId: string;
  name: string;
  url: string;
  group: string;
  tvgId: string;
  tvgName: string;
  logo: string;
  favorite: boolean;
}

export interface EpgProgram {
  channelId: string;
  title: string;
  startMs: number;
  endMs: number;
  description?: string;
}

export interface ServerSyncConfig {
  enabled: boolean;
  serverUrl: string;
  authPassword: string;
  lastSyncAt?: number;
  lastError?: string;
}

export interface ClientSettings {
  themeMode: ThemePreference;
  adFilterEnabled: boolean;
  autoSwitchFastestSource: boolean;
  reduceMotionOverride: boolean;
  upstreamProxy: string;
  defaultPlaybackRate: number;
  defaultVolume: number;
  volumeBoostPercent: number;
  autoSkipIntroOutro: boolean;
  autoCheckUpdates?: boolean;
  skippedUpdateVersion?: string;
}

export interface PlayerSession {
  title: string;
  vodId: string;
  sourceId: string;
  sourceName: string;
  poster?: string;
  episodes: VodEpisode[];
  episodeIndex: number;
  alternatives: VodItem[];
  localFilePath?: string;
  resumePositionSec: number;
  streamResolution?: string;
  removedAdSegments?: number;
}

export interface PersistedAppState {
  sources: VodSource[];
  iptvSubscriptions: IptvSubscription[];
  channels: LiveChannel[];
  history: HistoryRecord[];
  downloads: DownloadTask[];
  skipMarkersByShow: Record<string, SkipMarkers>;
  searchHistory: string[];
  settings: ClientSettings;
  serverSync: ServerSyncConfig;
  lastLiveChannelId?: string;
  previousLiveChannelId?: string;
}
