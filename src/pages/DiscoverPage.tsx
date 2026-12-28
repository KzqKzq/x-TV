import { Image, Scroll, Text, View, cleanup, colorScheme, computed, createMotion, effect, signal } from "nsh";
import { Button as BaseButton } from "nsh/base";
import type { DiscoverCard, DiscoverCategory, RecommendationSource } from "../types";
import {
  activeDiscoverCategory,
  activeDiscoverFeed,
  discoverItems,
  discoverLoading,
  discoverFeedStatus,
  discoverUpdatedAt,
  heroIndex,
  history,
  loadDiscoverFeed,
  openDetailFromCard,
  performSearch,
  playHistoryRecord,
  playerSession,
  navigate,
  settings,
  toggleQuickTheme,
} from "../store";
import { isMobileLayout, pageBottomInset, pageTopInset } from "../platform";
import { MOTION_CLASS, createPageMotion, playStaggerEntrance, springTransformStyle, updatePageScroll } from "../motion";
import { Badge, Button, Empty, Icon, IconButton, ProgressBar, Skeleton, Tab, Tabs } from "../ui";
import { cardPressedStyle, continuousCorners, tabularNumsStyle } from "../ui/glass";
import { buildProxiedImageUrl } from "../services/nativeBridge";
import { PosterImage } from "../components/PosterImage";
import { formatTimecode } from "../components/PlayerViewport";
import { DISCOVER_REFRESH_MS } from "../services/recommend";

const FEEDS: Array<{ id: RecommendationSource; label: string }> = [
  { id: "douban", label: "豆瓣推荐" },
  { id: "bangumi", label: "Bangumi 新番" },
  { id: "hotlist", label: "影视榜单" },
];

const CATEGORIES: Array<{ id: DiscoverCategory; label: string }> = [
  { id: "all", label: "全部" },
  { id: "movie", label: "电影" },
  { id: "tv", label: "剧集" },
  { id: "anime", label: "动漫" },
  { id: "variety", label: "综艺" },
];

/** Immersive borderless Discover page with monochrome Liquid Glass Hero, Continue Watching, and staggered poster grid. */
export function DiscoverPage() {
  if (discoverUpdatedAt() && Date.now() - discoverUpdatedAt() >= DISCOVER_REFRESH_MS && !discoverLoading()) {
    void loadDiscoverFeed(undefined, undefined, true);
  }
  // Refresh only while Discover is mounted; clear timers on navigation.
  const refreshTimer = setInterval(() => {
    if (!discoverLoading()) void loadDiscoverFeed(undefined, undefined, true);
  }, DISCOVER_REFRESH_MS);
  const heroTimer = setInterval(() => {
    const count = Math.min(4, discoverItems().length);
    if (count > 1 && !discoverLoading()) heroIndex.set((heroIndex() + 1) % count);
  }, 8000);
  cleanup(() => { clearInterval(refreshTimer); clearInterval(heroTimer); });
  const pageMotion = createPageMotion();
  const cardMotions = Array.from({ length: 12 }, () =>
    createMotion({ initial: { opacity: 0, translateY: 14 } }),
  );
  const heroBgStage = signal<"hd-backdrop" | "hd-poster" | "std-poster" | "failed">("hd-backdrop");

  const heroPool = computed(() => discoverItems().slice(0, 4));
  const activeHero = computed<DiscoverCard | undefined>(
    () => heroPool()[heroIndex()] ?? heroPool()[0],
  );

  effect(() => {
    void pageMotion.play("fadeInUp", { duration: 240 });
  });

  effect(() => {
    heroIndex();
    heroBgStage.set("hd-backdrop");
  });

  effect(() => {
    const items = discoverItems();
    heroBgStage.set("hd-backdrop");
    const activeHandles = cardMotions.slice(0, Math.min(items.length, cardMotions.length));
    playStaggerEntrance(activeHandles, 36);
  });

  return (
    <Scroll class="flex-1 w-full" style={pageMotion.style} onScroll={(e) => updatePageScroll(e.offset.y)}>
      <View style={{ paddingBottom: pageBottomInset() }}>
        {/* Full-bleed borderless Hero Banner */}
        <If when={activeHero()}>
          {(hero) => (
            <View class={`relative ${isMobileLayout() ? "h-76" : "h-88"} w-full overflow-hidden bg-muted`}>
              <If when={Boolean(hero().backdrop || hero().poster) && heroBgStage() !== "failed"}>
                <Image
                  src={buildProxiedImageUrl(
                    heroBgStage() === "hd-backdrop"
                      ? hero().backdrop || hero().poster
                      : hero().poster || hero().backdrop,
                    { hd: heroBgStage() !== "std-poster" },
                  )!}
                  onError={() => {
                    const st = heroBgStage();
                    if (st === "hd-backdrop" && hero().backdrop && hero().poster && hero().backdrop !== hero().poster) {
                      heroBgStage.set("hd-poster");
                    } else if (st === "hd-backdrop" || st === "hd-poster") {
                      heroBgStage.set("std-poster");
                    } else {
                      heroBgStage.set("failed");
                    }
                  }}
                  style={{ objectPosition: "center 22%" }}
                  class="absolute inset-0 size-full object-cover"
                />
              </If>
              {/* Two-layer Apple TV cinematic scrim: keeps upper-right HD artwork vivid while protecting bottom blend & left text */}
              <View class="absolute inset-0 bg-gradient-to-t from-background via-background/30 to-transparent" />
              <View class="absolute inset-0 bg-gradient-to-r from-background/85 via-background/30 to-transparent" />

              <View
                class={`relative z-10 mx-auto h-full w-full max-w-[1400px] justify-between ${isMobileLayout() ? "px-4 pb-5" : "justify-end px-8 pb-6 pt-24"}`}
                style={isMobileLayout() ? { paddingTop: pageTopInset() } : undefined}
              >
                <If when={isMobileLayout()}>
                  <View class="flex-row items-center justify-between gap-2">
                    <Text class="text-sm font-bold tracking-tight text-foreground">x-TV</Text>
                    <View class="flex-row items-center gap-1.5">
                      <If when={Boolean(playerSession())}>
                        <Button size="xs" pill variant="glass" icon="play" testID="mobile-now-playing-btn" onPress={() => navigate("player")}>
                          正在播放
                        </Button>
                      </If>
                      <IconButton icon="history" variant="glass" size="sm" pill testID="mobile-history-btn" accessibilityLabel="观看历史" onPress={() => navigate("history")} />
                      <IconButton
                        icon={
                          settings().themeMode === "dark" ||
                          (settings().themeMode === "system" && colorScheme() === "dark")
                            ? "moon"
                            : "sun"
                        }
                        variant="glass"
                        size="sm"
                        pill
                        testID="mobile-theme-btn"
                        accessibilityLabel="切换主题"
                        onPress={toggleQuickTheme}
                      />
                    </View>
                  </View>
                </If>
                <View class="flex-row items-end justify-between gap-6">
                  <View class={`${isMobileLayout() ? "flex-1" : "max-w-xl"} gap-2`}>
                    <View class="flex-row items-center gap-2">
                      <Badge variant="primary" label={`★ ${hero().rating}`} />
                      <Text class="text-xs font-medium text-muted-foreground">
                        {hero().subtitle}
                      </Text>
                      <If when={hero().remarks}>
                        {(r) => <Badge label={r()} />}
                      </If>
                    </View>

                    <Text style={{ letterSpacing: -0.5 }} class="text-3xl font-bold text-foreground">
                      {hero().title}
                    </Text>

                    <If when={hero().overview}>
                      {(ov) => (
                        <Text class="line-clamp-2 text-sm leading-relaxed text-foreground/80">
                          {ov()}
                        </Text>
                      )}
                    </If>

                    <View class="flex-row items-center gap-2.5 pt-1">
                      <Button
                        variant="primary"
                        pill
                        size="lg"
                        icon="play"
                        testID="hero-play-btn"
                        onPress={() => void openDetailFromCard(hero())}
                      >
                        立即播放
                      </Button>
                      <Button
                        variant="glass"
                        pill
                        size="lg"
                        icon="search"
                        onPress={() => {
                          navigate("search");
                          void performSearch(hero().title.split(" · ")[0]);
                        }}
                      >
                        搜片源
                      </Button>
                    </View>
                  </View>

                  {/* Compact spotlight switcher thumbnails (desktop/tablet) */}
                  <If when={!isMobileLayout()}>
                  <View class="flex-row items-center gap-2">
                    {heroPool().map((item, idx) => {
                      const active = () => heroIndex() === idx;
                      return (
                        <BaseButton
                          accessibilityLabel={`切换精选海报 ${item.title}`}
                          onPress={() => heroIndex.set(idx)}
                          style={{ ...continuousCorners, ...springTransformStyle() }}
                          activeStyle={cardPressedStyle(0.95)}
                          class={`overflow-hidden rounded-(--radius) border-2 ${
                            active()
                              ? "border-primary scale-105"
                              : "border-border opacity-65 hover:opacity-100"
                          } ${MOTION_CLASS.controlPress}`}
                        >
                          <PosterImage src={item.poster} title={item.title} class="h-14 w-24" />
                        </BaseButton>
                      );
                    })}
                  </View>
                  </If>
                </View>
              </View>
            </View>
          )}
        </If>

        <View class={`mx-auto w-full max-w-[1400px] ${isMobileLayout() ? "gap-5 px-4" : "gap-8 px-8"} pt-2`}>
          {/* Continue Watching Strip */}
          <If when={history().length > 0}>
            <View class="gap-3">
              <View class="flex-row items-center justify-between">
                <Text class="text-sm font-semibold text-foreground">继续观看</Text>
                <Button variant="ghost" pill size="xs" onPress={() => navigate("history")}>
                  全部记录
                </Button>
              </View>

              <Scroll horizontal scrollbar={false} class="w-full">
                <View class="flex-row gap-3 pb-1">
                  {history().slice(0, 8).map((rec) => {
                    const pct =
                      rec.durationSec > 0
                        ? Math.min(100, Math.round((rec.positionSec / rec.durationSec) * 100))
                        : 0;
                    return (
                      <BaseButton
                        testID={`continue-card-${rec.id}`}
                        onPress={() => playHistoryRecord(rec)}
                        style={{ ...continuousCorners, ...springTransformStyle() }}
                        activeStyle={cardPressedStyle(0.98)}
                        class={`w-64 overflow-hidden rounded-(--radius-lg) border border-border bg-card hover:border-foreground/30 ${MOTION_CLASS.cardHover}`}
                      >
                        <View class="p-3 gap-2">
                          <View class="flex-row items-center justify-between gap-2">
                            <Text class="line-clamp-1 flex-1 text-sm font-semibold text-foreground">
                              {rec.title}
                            </Text>
                            <Icon name="play" size={13} color="muted-foreground" />
                          </View>
                          <Text style={tabularNumsStyle} class="line-clamp-1 text-xs text-muted-foreground">
                            {`${rec.episodeTitle} · ${formatTimecode(rec.positionSec)}`}
                          </Text>
                          <ProgressBar value={pct} heightClass="h-1" />
                        </View>
                      </BaseButton>
                    );
                  })}
                </View>
              </Scroll>
            </View>
          </If>

          {/* Feed & Category Filter Row */}
          <View class="gap-4">
            <View class="flex-row items-center justify-between gap-3">
              <Text class="text-xs text-muted-foreground" testID="discover-feed-status">
                {discoverFeedStatus() === "fallback"
                  ? "离线精选"
                  : discoverFeedStatus() === "cached" ? "上次推荐" : "今日推荐"}
              </Text>
              <Button variant="glass" pill icon="refresh" loading={discoverLoading()} testID="discover-refresh" onPress={() => void loadDiscoverFeed(undefined, undefined, true)}>换一批</Button>
            </View>
            <View class="flex-row flex-wrap items-center justify-between gap-3">
              <Tabs variant="pill" accessibilityLabel="推荐数据源">
                {FEEDS.map((f) => (
                  <Tab
                    selected={activeDiscoverFeed() === f.id}
                    testID={`feed-tab-${f.id}`}
                    onPress={() => void loadDiscoverFeed(f.id, activeDiscoverCategory())}
                  >
                    {f.label}
                  </Tab>
                ))}
              </Tabs>

              <If when={activeDiscoverFeed() !== "bangumi"}>
              <View class="flex-row flex-wrap items-center gap-1.5">
                {CATEGORIES.map((cat) => (
                  <Button
                    pill
                    size="sm"
                    variant={activeDiscoverCategory() === cat.id ? "primary" : "ghost"}
                    testID={`cat-btn-${cat.id}`}
                    onPress={() => void loadDiscoverFeed(activeDiscoverFeed(), cat.id)}
                  >
                    {cat.label}
                  </Button>
                ))}
              </View>
              </If>
            </View>

            {/* Poster Grid with staggered entrance */}
            <If
              when={!discoverLoading()}
              else={
                <View
                  class={`grid w-full ${isMobileLayout() ? "gap-3" : "gap-4"}`}
                  style={{ gridTemplateColumns: isMobileLayout() ? "repeat(auto-fill, minmax(106px, 1fr))" : "repeat(auto-fill, minmax(160px, 1fr))" }}
                >
                  {[0, 1, 2, 3, 4, 5].map(() => (
                    <View class="w-full min-w-0 gap-2">
                      <Skeleton class="aspect-[5/7] w-full rounded-(--radius-lg)" />
                      <Skeleton class="h-4 w-3/4" />
                    </View>
                  ))}
                </View>
              }
            >
              <If
                when={discoverItems().length > 0}
                else={<Empty icon="film" title="该分类暂无条目" description="请切换其他分类或榜单数据源。" />}
              >
                <View
                  testID="discover-poster-grid"
                  class={`grid w-full ${isMobileLayout() ? "gap-3" : "gap-4"}`}
                  style={{ gridTemplateColumns: isMobileLayout() ? "repeat(auto-fill, minmax(106px, 1fr))" : "repeat(auto-fill, minmax(160px, 1fr))" }}
                >
                  {discoverItems().map((card, idx) => {
                    const m = cardMotions[idx];
                    return (
                      <BaseButton
                        testID={`discover-card-${card.id}`}
                        onPress={() => void openDetailFromCard(card)}
                        style={{ ...springTransformStyle(), ...(m ? m.style : undefined) }}
                        activeStyle={cardPressedStyle(0.975)}
                        class={`group w-full min-w-0 gap-2 text-left ${MOTION_CLASS.cardHover}`}
                      >
                        <View style={continuousCorners} class="relative aspect-[5/7] w-full overflow-hidden rounded-(--radius-lg) border border-border bg-card group-hover:border-foreground/35">
                          <PosterImage src={card.poster} title={card.title} class="size-full" />
                          <View class="absolute right-2 top-2 rounded-full bg-background/85 px-2 py-0.5 border border-border">
                            <Text style={tabularNumsStyle} class="font-mono text-xs font-semibold text-foreground">
                              {card.rating}
                            </Text>
                          </View>
                        </View>
                        <View class="gap-0.5 px-0.5">
                          <Text class="line-clamp-1 text-xs font-semibold text-foreground">
                            {card.title}
                          </Text>
                          <Text class="line-clamp-1 text-xs text-muted-foreground">
                            {card.subtitle}
                          </Text>
                        </View>
                      </BaseButton>
                    );
                  })}
                </View>
              </If>
            </If>
          </View>
        </View>
      </View>
    </Scroll>
  );
}
