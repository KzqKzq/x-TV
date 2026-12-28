import { Scroll, Text, View, computed, effect, signal } from "nsh";
import { Button as BaseButton } from "nsh/base";
import type { DownloadTask } from "../types";
import {
  backfillDownloadPosters,
  deleteDownload,
  deleteDownloadCollection,
  discoverItems,
  downloads,
  history,
  navigate,
  pauseDownload,
  playLocalDownload,
  resumeDownload,
  searchGroups,
} from "../store";
import { getDownloadsRootDir } from "../services/downloader";
import { MOTION_CLASS, createPageMotion, springTransformStyle, updatePageScroll } from "../motion";
import { isMobileLayout, pageBottomInset, pageTopInset } from "../platform";
import {
  Badge,
  Button,
  Dialog,
  Empty,
  Icon,
  ProgressBar,
  Separator,
  Surface,
  Tab,
  Tabs,
  confirmAction,
} from "../ui";
import { cardPressedStyle, continuousCorners, tabularNumsStyle } from "../ui/glass";
import { PosterImage } from "../components/PosterImage";

export interface DownloadCollection {
  key: string;
  title: string;
  poster?: string;
  year?: string;
  sourceNames: string[];
  tasks: DownloadTask[];
  completedCount: number;
  downloadingCount: number;
  pausedCount: number;
  failedCount: number;
  totalBytes: number;
  activeSpeed: number;
  aggregateProgress: number;
  latestCreatedAt: number;
}

type BookletFilter = "all" | "active" | "completed";

function formatBytes(bytes: number): string {
  if (bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

/** Groups individual episode download tasks into series-level Magazine Booklets sorted by recency. */
export function groupDownloadCollections(
  tasks: DownloadTask[],
  fallbackPosters: Record<string, string> = {},
): DownloadCollection[] {
  const buckets = new Map<string, DownloadTask[]>();
  for (const task of tasks) {
    const key = task.title.trim() || "未命名影片";
    const list = buckets.get(key);
    if (list) list.push(task);
    else buckets.set(key, [task]);
  }

  const collections: DownloadCollection[] = [];
  for (const [key, list] of buckets.entries()) {
    const sortedTasks = [...list].sort(
      (a, b) => a.episodeIndex - b.episodeIndex || a.createdAt - b.createdAt,
    );
    const sourceNames: string[] = [];
    let poster: string | undefined;
    let year: string | undefined;
    let completedCount = 0;
    let downloadingCount = 0;
    let pausedCount = 0;
    let failedCount = 0;
    let totalBytes = 0;
    let activeSpeed = 0;
    let progressSum = 0;
    let latestCreatedAt = 0;

    for (const t of sortedTasks) {
      if (!poster && t.poster) poster = t.poster;
      if (!year && t.year) year = t.year;
      if (t.sourceName && !sourceNames.includes(t.sourceName)) sourceNames.push(t.sourceName);
      if (t.status === "completed") completedCount++;
      else if (t.status === "downloading" || t.status === "queued") downloadingCount++;
      else if (t.status === "paused") pausedCount++;
      else if (t.status === "failed") failedCount++;

      totalBytes += t.bytesDownloaded;
      if (t.status === "downloading") activeSpeed += t.speedBytesPerSec;
      progressSum += t.status === "completed" ? 100 : t.progress;
      if (t.createdAt > latestCreatedAt) latestCreatedAt = t.createdAt;
    }

    const normKey = key.toLowerCase().replace(/\s+/g, "");
    if (!poster) poster = fallbackPosters[normKey] ?? fallbackPosters[key];

    collections.push({
      key,
      title: key,
      poster,
      year,
      sourceNames,
      tasks: sortedTasks,
      completedCount,
      downloadingCount,
      pausedCount,
      failedCount,
      totalBytes,
      activeSpeed,
      aggregateProgress: Math.round(progressSum / sortedTasks.length),
      latestCreatedAt,
    });
  }

  collections.sort((a, b) => b.latestCreatedAt - a.latestCreatedAt);
  return collections;
}

function sameStringArray(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/** Magazine-booklet style offline series collection manager with expandable episode directory spread. */
export function DownloadsPage() {
  const pageMotion = createPageMotion();
  const activeFilter = signal<BookletFilter>("all");
  const openedCollectionKey = signal<string | null>(null);

  let entrancePlayed = false;
  effect(() => {
    if (entrancePlayed) return;
    entrancePlayed = true;
    void pageMotion.play("fadeInUp", { duration: 220 });
  });
  // Run poster backfill outside reactive tracking so 250ms download progress ticks never re-trigger page entrance animations.
  queueMicrotask(() => {
    void backfillDownloadPosters();
  });

  const fallbackPosters = computed<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    const put = (title: string, poster?: string) => {
      if (!poster) return;
      const raw = title.trim();
      const norm = raw.toLowerCase().replace(/\s+/g, "");
      if (raw && !map[raw]) map[raw] = poster;
      if (norm && !map[norm]) map[norm] = poster;
    };
    for (const h of history()) put(h.title, h.poster);
    for (const g of searchGroups()) put(g.title, g.poster);
    for (const d of discoverItems()) put(d.title, d.poster);
    return map;
  });

  const collections = computed(() =>
    groupDownloadCollections(downloads(), fallbackPosters()),
  );

  const collectionMap = computed(() => {
    const map = new Map<string, DownloadCollection>();
    for (const col of collections()) map.set(col.key, col);
    return map;
  });

  const collectionOrder = computed(() => {
    const ord = new Map<string, number>();
    collections().forEach((col, i) => ord.set(col.key, i + 1));
    return ord;
  });

  let prevFilteredKeys: string[] = [];
  const filteredKeys = computed(() => {
    const f = activeFilter();
    const next = collections()
      .filter((col) => {
        if (f === "active") return col.downloadingCount > 0 || col.pausedCount > 0 || col.failedCount > 0;
        if (f === "completed") return col.completedCount === col.tasks.length && col.tasks.length > 0;
        return true;
      })
      .map((col) => col.key);
    if (sameStringArray(prevFilteredKeys, next)) return prevFilteredKeys;
    prevFilteredKeys = next;
    return next;
  });

  const taskById = computed(() => {
    const map = new Map<string, DownloadTask>();
    for (const t of downloads()) map.set(t.id, t);
    return map;
  });

  const openedCollection = computed(() => {
    const k = openedCollectionKey();
    return k ? collectionMap().get(k) ?? null : null;
  });

  let prevModalTaskIds: string[] = [];
  const modalTaskIds = computed(() => {
    const next = openedCollection()?.tasks.map((t) => t.id) ?? [];
    if (sameStringArray(prevModalTaskIds, next)) return prevModalTaskIds;
    prevModalTaskIds = next;
    return next;
  });

  // Auto-close booklet modal if all its episodes were deleted.
  effect(() => {
    const k = openedCollectionKey();
    if (k && !collectionMap().has(k)) {
      openedCollectionKey.set(null);
    }
  });

  const completedTotal = () => downloads().filter((d) => d.status === "completed").length;

  return (
    <Scroll class="flex-1 w-full" style={pageMotion.style} onScroll={(e) => updatePageScroll(e.offset.y)}>
      <View
        class={`mx-auto w-full max-w-[1400px] ${isMobileLayout() ? "gap-4 px-4" : "gap-6 px-8"}`}
        style={{ paddingTop: pageTopInset(), paddingBottom: pageBottomInset() }}
      >
        {/* Masthead */}
        <View class="flex-row flex-wrap items-center justify-between gap-4">
          <View class="flex-row flex-wrap items-center gap-3">
            <Text class="text-xl font-bold tracking-tight text-foreground">离线缓存</Text>
            <Badge label={`杂志合集 · ${collections().length} 部 · ${completedTotal()}/${downloads().length} 集就绪`} />
          </View>

          <View class="flex-row flex-wrap items-center gap-3">
            <Tabs variant="pill" accessibilityLabel="合集筛选">
              <Tab selected={activeFilter() === "all"} onPress={() => activeFilter.set("all")}>
                全部合集
              </Tab>
              <Tab selected={activeFilter() === "active"} onPress={() => activeFilter.set("active")}>
                缓存中
              </Tab>
              <Tab selected={activeFilter() === "completed"} onPress={() => activeFilter.set("completed")}>
                已完结
              </Tab>
            </Tabs>

            <If when={!isMobileLayout()}>
              <View class="flex-row items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5">
                <Icon name="folderOpen" size={13} color="muted-foreground" />
                <Text class="line-clamp-1 max-w-xs font-mono text-xs text-muted-foreground">
                  {getDownloadsRootDir()}
                </Text>
              </View>
            </If>
          </View>
        </View>

        <If
          when={filteredKeys().length > 0}
          else={
            <Empty
              icon="bookOpen"
              title={downloads().length === 0 ? "暂无缓存" : "暂无匹配合集"}
              description={
                downloads().length === 0
                  ? "在影片详情或选集页添加缓存。"
                  : "尝试切换上方筛选标签查看其余离线剧集。"
              }
              actionLabel={downloads().length === 0 ? "去查找影片" : undefined}
              onAction={downloads().length === 0 ? () => navigate("search") : undefined}
            />
          }
        >
          {/* Keyed by show title so GPU Liquid Glass shaders stay mounted without flicker during 250ms download ticks. */}
          <View
            testID="downloads-booklet-grid"
            class="grid w-full gap-5"
            style={{ gridTemplateColumns: isMobileLayout() ? "repeat(auto-fill, minmax(280px, 1fr))" : "repeat(auto-fill, minmax(340px, 1fr))" }}
          >
            <Each of={filteredKeys()} key={(k) => k}>
              {(keyAccessor) => {
                const col = () => collectionMap().get(keyAccessor());
                const issueNo = () => collectionOrder().get(keyAccessor()) ?? 1;
                let prevPreviewIds: string[] = [];
                const previewIds = computed(() => {
                  const next = (col()?.tasks ?? []).slice(0, 3).map((t) => t.id);
                  if (sameStringArray(prevPreviewIds, next)) return prevPreviewIds;
                  prevPreviewIds = next;
                  return next;
                });
                const firstCompleted = () =>
                  col()?.tasks.find((t) => t.status === "completed" && Boolean(t.localPath));
                const isDownloading = () => (col()?.downloadingCount ?? 0) > 0;
                const hasFailed = () => (col()?.failedCount ?? 0) > 0;
                const allCompleted = () => {
                  const c = col();
                  return Boolean(c && c.tasks.length > 0 && c.completedCount === c.tasks.length);
                };

                const badgeVariant = () =>
                  allCompleted()
                    ? ("success" as const)
                    : isDownloading()
                      ? ("primary" as const)
                      : hasFailed()
                        ? ("destructive" as const)
                        : ("neutral" as const);

                const badgeLabel = () => {
                  const c = col();
                  if (!c) return "";
                  if (allCompleted()) return "整册完结";
                  if (c.downloadingCount > 0) return `缓存中 ${c.aggregateProgress}%`;
                  if (c.failedCount > 0) return `${c.failedCount} 集异常`;
                  return "已暂停";
                };

                const footerLine = () => {
                  const c = col();
                  if (!c) return "";
                  if (c.downloadingCount > 0) {
                    return `${formatBytes(c.activeSpeed)}/s · ${c.completedCount}/${c.tasks.length} 集已完成`;
                  }
                  if (allCompleted()) {
                    return `共 ${c.tasks.length} 集 · 已就绪可离线连播`;
                  }
                  return `已缓存 ${c.completedCount}/${c.tasks.length} 集`;
                };

                return (
                  <View testID={`download-booklet-${keyAccessor()}`} class={`relative w-full min-w-0 ${isMobileLayout() ? "" : "pb-2 pr-2"}`}>
                    {/* Layered paper-edge silhouettes on desktop only (avoid translucent layer repaint glitches on Android HWUI) */}
                    <If when={!isMobileLayout()}>
                      <View style={continuousCorners} class="absolute bottom-0 left-2 right-0 top-2 rounded-(--radius-lg) border border-border/55 bg-card/35" />
                      <View style={continuousCorners} class="absolute bottom-1 left-1 right-1 top-1 rounded-(--radius-lg) border border-border/80 bg-card/65" />
                    </If>

                    <Surface plain={isMobileLayout()} class="relative overflow-hidden border border-border p-0">
                      <BaseButton
                        testID={`download-booklet-open-${keyAccessor()}`}
                        accessibilityLabel={`打开离线合集 ${keyAccessor()}`}
                        onPress={() => openedCollectionKey.set(keyAccessor())}
                        style={springTransformStyle()}
                        activeStyle={cardPressedStyle(0.985)}
                        class={`w-full text-left ${MOTION_CLASS.controlPress}`}
                      >
                        <View class="flex-row items-stretch">
                          {/* Left Magazine Portrait Cover + Issue Spine */}
                          <View class="relative h-48 w-32 shrink-0 border-r border-border/80 bg-muted">
                            <PosterImage
                              src={col()?.poster}
                              title={col()?.title ?? keyAccessor()}
                              class="size-full"
                            />
                            <View class="absolute inset-x-0 bottom-0 bg-stage/80 px-2.5 py-1.5">
                              <Text class="font-mono text-xs font-semibold tracking-wider text-stage-foreground">
                                {`VOL.${String(issueNo()).padStart(2, "0")} · ${col()?.tasks.length ?? 0} 集`}
                              </Text>
                            </View>
                          </View>

                          {/* Right Editorial Index Column */}
                          <View class="flex-1 justify-between gap-2 p-4">
                            <View class="gap-1.5">
                              <View class="flex-row items-center justify-between gap-2">
                                <Text class="min-w-0 flex-1 line-clamp-1 font-mono text-xs tracking-wider text-muted-foreground">
                                  {`ISSUE ${String(issueNo()).padStart(2, "0")} · ${(col()?.sourceNames ?? []).slice(0, 2).join(" / ")}`}
                                </Text>
                                <Badge variant={badgeVariant()} label={badgeLabel()} />
                              </View>

                              <Text class="line-clamp-1 text-base font-bold tracking-tight text-foreground">
                                {col()?.title ?? keyAccessor()}
                              </Text>

                              <Text style={tabularNumsStyle} class="font-mono text-xs text-muted-foreground">
                                {`${formatBytes(col()?.totalBytes ?? 0)} · 已就绪 ${col()?.completedCount ?? 0} / ${col()?.tasks.length ?? 0} 集`}
                              </Text>
                            </View>

                            {/* Table-of-contents preview */}
                            <View class="gap-1 border-t border-border/60 pt-2">
                              <Each of={previewIds()} key={(id) => id}>
                                {(epId) => {
                                  const ep = () => taskById().get(epId());
                                  const statusMeta = () => {
                                    const t = ep();
                                    if (!t) return "";
                                    if (t.status === "completed") return formatBytes(t.bytesDownloaded);
                                    if (t.status === "downloading") return `${t.progress}%`;
                                    if (t.status === "paused") return "暂停";
                                    if (t.status === "failed") return "失败";
                                    return "排队";
                                  };
                                  return (
                                    <View class="flex-row items-center justify-between gap-2">
                                      <Text class="min-w-0 flex-1 line-clamp-1 text-xs text-foreground/85">
                                        {`${String((ep()?.episodeIndex ?? 0) + 1).padStart(2, "0")}. ${ep()?.episodeTitle ?? ""}`}
                                      </Text>
                                      <Text class="shrink-0 font-mono text-xs text-muted-foreground">
                                        {statusMeta()}
                                      </Text>
                                    </View>
                                  );
                                }}
                              </Each>
                              <If when={(col()?.tasks.length ?? 0) > 3}>
                                <Text class="font-mono text-xs text-muted-foreground">
                                  {`+ 其余 ${(col()?.tasks.length ?? 0) - 3} 集 · 点击展开目录`}
                                </Text>
                              </If>
                            </View>
                          </View>
                        </View>
                      </BaseButton>

                      <If when={!allCompleted()}>
                        <View class="px-4 pb-1.5">
                          <ProgressBar value={col()?.aggregateProgress ?? 0} heightClass="h-1" />
                        </View>
                      </If>

                      {/* Bottom editorial action bar */}
                      <View class="flex-row items-center justify-between gap-2 border-t border-border/60 bg-muted/20 px-4 py-2.5">
                        <Text class="min-w-0 flex-1 line-clamp-1 text-xs text-muted-foreground">
                          {footerLine()}
                        </Text>
                        <View class="shrink-0 flex-row items-center gap-1.5">
                          <If when={firstCompleted()}>
                            {(first) => (
                              <Button
                                size="xs"
                                pill
                                variant="primary"
                                icon="play"
                                testID={`download-booklet-play-${keyAccessor()}`}
                                onPress={() => playLocalDownload(first())}
                              >
                                连播
                              </Button>
                            )}
                          </If>
                          <Button
                            size="xs"
                            pill
                            variant="outline"
                            icon="bookOpen"
                            onPress={() => openedCollectionKey.set(keyAccessor())}
                          >
                            {`目录 (${col()?.tasks.length ?? 0})`}
                          </Button>
                        </View>
                      </View>
                    </Surface>
                  </View>
                );
              }}
            </Each>
          </View>
        </If>
      </View>

      {/* Opened Magazine Booklet Spread Modal */}
      <Dialog
        solid
        open={openedCollectionKey() !== null}
        onClose={() => openedCollectionKey.set(null)}
        widthClass="w-[700px]"
        testID="download-booklet-dialog"
        title={openedCollection()?.title ?? "离线合集"}
        subtitle={
          openedCollection()
            ? `共 ${openedCollection()!.tasks.length} 集 · 已占用 ${formatBytes(openedCollection()!.totalBytes)}`
            : undefined
        }
      >
        <If when={openedCollectionKey() !== null}>
          {(() => {
            const col = () => openedCollection();
            const firstDone = () =>
              col()?.tasks.find((t) => t.status === "completed" && Boolean(t.localPath));
            const resumable = () =>
              col()?.tasks.filter((t) => t.status === "paused" || t.status === "failed") ?? [];
            const activeTasks = () =>
              col()?.tasks.filter((t) => t.status === "downloading" || t.status === "queued") ?? [];

            return (
              <View class="gap-3.5">
                {/* Editorial Masthead inside Modal */}
                <View class={`flex-row ${isMobileLayout() ? "gap-3 p-3" : "gap-4 p-3.5"} rounded-(--radius-lg) border border-border bg-muted/40`}>
                  <PosterImage
                    src={col()?.poster}
                    title={col()?.title ?? ""}
                    class={`${isMobileLayout() ? "h-28 w-20" : "h-32 w-24"} shrink-0 rounded-(--radius) border border-border`}
                  />
                  <View class="flex-1 justify-between gap-2">
                    <View class="gap-1.5">
                      <View class="flex-row flex-wrap items-center gap-1.5">
                        <Badge variant="primary" label={`已缓存 ${col()?.completedCount ?? 0} / ${col()?.tasks.length ?? 0} 集`} />
                        <Badge label={formatBytes(col()?.totalBytes ?? 0)} />
                        <If when={(col()?.sourceNames.length ?? 0) > 0}>
                          <Badge label={(col()?.sourceNames ?? []).slice(0, 2).join(" / ")} />
                        </If>
                      </View>
                      <Text class="text-xs text-muted-foreground">
                        已缓存的剧集可连续播放。
                      </Text>
                    </View>

                    <View class="flex-row flex-wrap items-center gap-2">
                      <If when={firstDone()}>
                        {(first) => (
                          <Button
                            size="sm"
                            pill
                            variant="primary"
                            icon="play"
                            onPress={() => {
                              openedCollectionKey.set(null);
                              playLocalDownload(first());
                            }}
                          >
                            连播已缓存剧集
                          </Button>
                        )}
                      </If>
                      <If when={resumable().length > 0}>
                        <Button
                          size="sm"
                          pill
                          variant="outline"
                          icon="refresh"
                          onPress={() => {
                            for (const t of resumable()) resumeDownload(t.id);
                          }}
                        >
                          {`续传 (${resumable().length})`}
                        </Button>
                      </If>
                      <If when={activeTasks().length > 0}>
                        <Button
                          size="sm"
                          pill
                          variant="outline"
                          icon="pause"
                          onPress={() => {
                            for (const t of activeTasks()) pauseDownload(t.id);
                          }}
                        >
                          全部暂停
                        </Button>
                      </If>
                      <Button
                        size="sm"
                        pill
                        variant="ghost"
                        icon="trash"
                        onPress={() => {
                          const c = col();
                          if (!c) return;
                          const targetKey = c.key;
                          void confirmAction({
                            title: `删除整册《${c.title}》`,
                            description: `将移除该合集下的全部 ${c.tasks.length} 集离线缓存文件，此操作不可撤销。`,
                            confirmLabel: "删除合集",
                            destructive: true,
                          }).then((ok) => {
                            if (ok) {
                              openedCollectionKey.set(null);
                              void deleteDownloadCollection(targetKey);
                            }
                          });
                        }}
                      >
                        删除合集
                      </Button>
                    </View>
                  </View>
                </View>

                <Separator />

                {/* Keyed Episode Directory List (zero flicker while downloading) */}
                <Scroll class="max-h-72">
                  <View class="gap-2.5 pr-1">
                    <Each of={modalTaskIds()} key={(id) => id}>
                      {(idAccessor) => {
                        const t = () => taskById().get(idAccessor());
                        const statusLine = () => {
                          const item = t();
                          if (!item) return "";
                          if (item.status === "completed") return "已完成 · 本地可播";
                          if (item.status === "downloading") {
                            return item.totalSegments > 0
                              ? `下载中 ${item.progress}% (${formatBytes(item.speedBytesPerSec)}/s · ${item.completedSegments}/${item.totalSegments})`
                              : "正在解析分片线路...";
                          }
                          if (item.status === "paused") return `已暂停 (${item.progress}%)`;
                          if (item.status === "failed") return `失败：${item.error ?? "网络错误"}`;
                          return "排队中";
                        };

                        return (
                          <View class="gap-2 rounded-(--radius) border border-border bg-muted/35 px-3.5 py-2.5">
                            {/* Row 1: Episode title + source badge (left) and file size (right) */}
                            <View class="flex-row items-center justify-between gap-2">
                              <View class="min-w-0 flex-1 flex-row items-center gap-2">
                                <Text style={tabularNumsStyle} class="shrink-0 font-mono text-xs font-semibold text-muted-foreground">
                                  {String((t()?.episodeIndex ?? 0) + 1).padStart(2, "0")}
                                </Text>
                                <Text class="min-w-0 flex-1 line-clamp-1 text-sm font-semibold text-foreground">
                                  {t()?.episodeTitle ?? ""}
                                </Text>
                                <Badge
                                  class="shrink-0"
                                  variant={
                                    t()?.status === "completed"
                                      ? "success"
                                      : t()?.status === "failed"
                                        ? "destructive"
                                        : "neutral"
                                  }
                                  label={t()?.sourceName ?? ""}
                                />
                              </View>
                              <Text style={tabularNumsStyle} class="shrink-0 font-mono text-xs text-muted-foreground">
                                {formatBytes(t()?.bytesDownloaded ?? 0)}
                              </Text>
                            </View>

                            {/* Row 2: Status line (left) and action buttons (right) — never overlaps on mobile */}
                            <View class="flex-row items-center justify-between gap-2">
                              <Text class="min-w-0 flex-1 line-clamp-1 text-xs text-muted-foreground">
                                {statusLine()}
                              </Text>

                              <View class="shrink-0 flex-row items-center gap-1.5">
                                <If when={t()?.status === "downloading"}>
                                  <Button
                                    size="xs"
                                    pill
                                    variant="outline"
                                    onPress={() => pauseDownload(idAccessor())}
                                  >
                                    暂停
                                  </Button>
                                </If>

                                <If when={t()?.status === "paused" || t()?.status === "failed"}>
                                  <Button
                                    size="xs"
                                    pill
                                    variant="outline"
                                    onPress={() => resumeDownload(idAccessor())}
                                  >
                                    继续
                                  </Button>
                                </If>

                                <If when={t()?.status === "completed"}>
                                  <Button
                                    size="xs"
                                    pill
                                    variant="primary"
                                    icon="play"
                                    testID={`download-episode-play-${idAccessor()}`}
                                    onPress={() => {
                                      const cur = t();
                                      if (cur) {
                                        openedCollectionKey.set(null);
                                        playLocalDownload(cur);
                                      }
                                    }}
                                  >
                                    播放
                                  </Button>
                                </If>

                                <Button
                                  size="xs"
                                  pill
                                  variant="ghost"
                                  icon="trash"
                                  onPress={() => void deleteDownload(idAccessor())}
                                >
                                  删除
                                </Button>
                              </View>
                            </View>

                            <If when={t()?.status !== "completed"}>
                              <ProgressBar value={t()?.progress ?? 0} heightClass="h-1" />
                            </If>
                          </View>
                        );
                      }}
                    </Each>
                  </View>
                </Scroll>
              </View>
            );
          })()}
        </If>
      </Dialog>
    </Scroll>
  );
}
