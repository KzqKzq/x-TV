import { createSearchClip } from "../ui/searchClip";
import { Scroll, Text, View, createMotion, effect } from "nsh";
import { Button as BaseButton } from "nsh/base";
import {
  clearSearchHistory,
  openDetailGroup,
  performSearch,
  playVodItem,
  searchError,
  searchGroups,
  searchHistory,
  searchKeyword,
  searchLoading,
  searchReport,
  sources,
} from "../store";
import { MOTION_CLASS, createPageMotion, playStaggerEntrance, springTransformStyle, updatePageScroll } from "../motion";
import { isMobileLayout, pageBottomInset, pageTopInset } from "../platform";
import { Badge, Button, Empty, Icon, Input, Skeleton, Surface } from "../ui";
import { cardPressedStyle } from "../ui/glass";
import { PosterImage } from "../components/PosterImage";

/** Multi-source aggregated CMS search page with grouped results & instant playback. */
export function SearchPage() {
  const historyClip = createSearchClip();
  effect(() => historyClip.expanded.set(searchHistory().length > 0 && !searchKeyword().trim()));
  const resultsClip = createSearchClip();
  effect(() => resultsClip.expanded.set(!searchLoading() && searchGroups().length > 0));
  const pageMotion = createPageMotion();
  const cardMotions = Array.from({ length: 16 }, () =>
    createMotion({ initial: { opacity: 0, translateY: 12 } }),
  );

  effect(() => {
    void pageMotion.play("fadeInUp", { duration: 220 });
  });

  effect(() => {
    const groups = searchGroups();
    const active = cardMotions.slice(0, Math.min(groups.length, cardMotions.length));
    playStaggerEntrance(active, 32);
  });

  const enabledSourceCount = () => sources().filter((s) => s.enabled).length;

  return (
    <Scroll class="flex-1 w-full" style={pageMotion.style} onScroll={(e) => updatePageScroll(e.offset.y)}>
      <View
        class={`mx-auto w-full max-w-6xl ${isMobileLayout() ? "gap-4 px-4" : "gap-6 px-8"}`}
        style={{ paddingTop: pageTopInset(), paddingBottom: pageBottomInset() }}
      >
        {/* Search header & capsule search bar */}
        <View class="gap-3">
          <View class="flex-row items-center justify-between">
            <Text class="text-xl font-bold tracking-tight text-foreground">搜索影片</Text>
            <Text class="font-mono text-xs text-muted-foreground">
              {searchReport() || `已启用 ${enabledSourceCount()} 个片源`}
            </Text>
          </View>

          <View class="flex-row items-center gap-2.5">
            <Input
              value={searchKeyword()}
              onChange={(val) => {
                searchReport.set("");
                if (!val.trim()) void performSearch(val);
                else searchKeyword.set(val);
              }}
              onSubmit={(val) => void performSearch(val)}
              placeholder="片名或关键词"
              leadingIcon="search"
              clearable
              pill
              autoFocus={!isMobileLayout()}
              testID="search-input"
              class="flex-1 h-10"
            />
            <Button
              variant="primary"
              pill
              size="lg"
              icon="search"
              loading={searchLoading()}
              testID="search-submit-btn"
              onPress={() => void performSearch(searchKeyword())}
            >
              搜索
            </Button>
          </View>

          {/* Search history chips */}
          <View class="relative w-full overflow-hidden" style={{ height: historyClip.height() }}>
          <View class="absolute inset-x-0 top-0" onLayout={e => historyClip.measured.set(e.bounds.size.height)}>
          <If when={searchHistory().length > 0}>
            <View class="flex-row flex-wrap items-center gap-1.5">
              {searchHistory().map((tag) => (
                <Button
                  size="xs"
                  pill
                  variant="outline"
                  onPress={() => void performSearch(tag)}
                >
                  {tag}
                </Button>
              ))}
              <Button size="xs" pill variant="ghost" onPress={clearSearchHistory}>
                清空历史
              </Button>
            </View>
          </If>
          </View>
          </View>
        </View>

        {/* Loading skeletons */}
        <If when={searchLoading()}>
          <View
            class="grid w-full gap-4"
            style={{ gridTemplateColumns: isMobileLayout() ? "repeat(auto-fill, minmax(280px, 1fr))" : "repeat(auto-fill, minmax(300px, 1fr))" }}
          >
            {[0, 1, 2, 3, 4, 5].map(() => (
              <Surface class="w-full min-w-0 gap-3">
                <View class="flex-row gap-3">
                  <Skeleton class="h-28 w-20 rounded-(--radius)" />
                  <View class="flex-1 gap-2">
                    <Skeleton class="h-4 w-36" />
                    <Skeleton class="h-3 w-24" />
                    <Skeleton class="h-8 w-full" />
                  </View>
                </View>
              </Surface>
            ))}
          </View>
        </If>

        {/* Error notice */}
        <If when={searchError()}>
          {(err) => (
            <Empty
              icon="alertTriangle"
              title="搜索未能完成"
              description={err()}
              actionLabel="重试"
              onAction={() => void performSearch(searchKeyword())}
            />
          )}
        </If>

        {/* Results Grid */}
        <If
          when={!searchLoading() && searchGroups().length > 0}
          else={
            <If when={!searchLoading() && !searchError()}>
              <Empty
                icon="search"
                title={searchKeyword().trim() ? "未找到匹配影视" : "搜索所有已启用的片源"}
                description={
                  searchKeyword().trim()
                    ? "换个关键词，或检查片源设置。"
                    : undefined
                }
              />
            </If>
          }
        >
          <View class="relative w-full overflow-hidden" style={{ height: resultsClip.height() }}>
          <View class="absolute inset-x-0 top-0 gap-3" onLayout={e => resultsClip.measured.set(e.bounds.size.height)}>
            <Text class="text-xs text-muted-foreground">
              {`共 ${searchGroups().length} 部`}
            </Text>

            <View
              class="grid w-full gap-4"
              style={{ gridTemplateColumns: isMobileLayout() ? "repeat(auto-fill, minmax(280px, 1fr))" : "repeat(auto-fill, minmax(300px, 1fr))" }}
            >
              {searchGroups().map((group, idx) => {
                const m = cardMotions[idx];
                const primary = group.sources[0];
                return (
                  <Surface
                    style={m ? m.style : undefined}
                    class="w-full min-w-0 gap-3 hover:border-foreground/30"
                  >
                    <BaseButton
                      testID={`search-group-${group.key}`}
                      onPress={() => openDetailGroup(group)}
                      style={springTransformStyle()}
                      activeStyle={cardPressedStyle(0.985)}
                      class={`flex-row gap-3 text-left ${MOTION_CLASS.controlPress}`}
                    >
                      <PosterImage
                        src={group.poster}
                        title={group.title}
                        class="h-32 w-24 rounded-(--radius) border border-border shrink-0"
                      />
                      <View class="flex-1 justify-between py-0.5">
                        <View class="gap-1.5">
                          <Text class="line-clamp-2 text-sm font-semibold text-foreground">
                            {group.title}
                          </Text>
                          <View class="flex-row flex-wrap items-center gap-1.5">
                            <Badge variant="primary" label={`${group.sources.length} 源`} />
                            <If when={group.year}>
                              {(y) => <Badge label={y()} />}
                            </If>
                            <If when={group.remarks}>
                              {(rm) => <Badge label={rm()} />}
                            </If>
                          </View>
                        </View>

                        <View class="flex-row items-center justify-between pt-2">
                          <Text class="line-clamp-1 text-xs text-muted-foreground">
                            {group.sources.map((s) => s.sourceName).slice(0, 2).join(" / ")}
                          </Text>
                          <View class="flex-row items-center gap-1">
                            <Icon name="chevronRight" size={14} color="muted-foreground" />
                          </View>
                        </View>
                      </View>
                    </BaseButton>

                    <View class="flex-row items-center gap-2 border-t border-border pt-2.5">
                      <Button
                        variant="primary"
                        pill
                        size="xs"
                        icon="play"
                        onPress={() => void playVodItem(primary, 0, 0, group.sources)}
                      >
                        立即播放
                      </Button>
                      <Button
                        variant="outline"
                        pill
                        size="xs"
                        onPress={() => openDetailGroup(group)}
                      >
                        选集与片源
                      </Button>
                    </View>
                  </Surface>
                );
              })}
            </View>
          </View>
          </View>
        </If>
      </View>
    </Scroll>
  );
}
