import { Scroll, Text, View, computed, effect, signal } from "nsh";
import {
  closeDetailSheet,
  detailGroup,
  detailSearching,
  enqueueDownload,
  navigate,
  performSearch,
  playVodItem,
  sources,
} from "../store";
import { MOTION_CLASS } from "../motion";
import { isMobileLayout } from "../platform";
import { Badge, Button, Dialog, Spinner, Tab, Tabs } from "../ui";
import { PosterImage } from "./PosterImage";

/**
 * Apple Liquid Glass detail drawer presenting synopsis, available CMS sources,
 * episode selector, immediate cinema playback, and offline segment caching.
 */
export function DetailSheet() {
  const selectedSourceIdx = signal(0);
  const selectedEpIdx = signal(0);

  effect(() => {
    const g = detailGroup();
    if (g) {
      selectedSourceIdx.set(0);
      selectedEpIdx.set(0);
    }
  });

  const activeItem = computed(() => {
    const g = detailGroup();
    if (!g || g.sources.length === 0) return null;
    return g.sources[Math.min(selectedSourceIdx(), g.sources.length - 1)] ?? null;
  });

  return (
    <Dialog solid
      open={Boolean(detailGroup())}
      onClose={closeDetailSheet}
      title={detailGroup()?.title ?? "影片详情"}
      subtitle={detailGroup()?.category}
      widthClass="w-[740px]"
      testID="detail-sheet"
    >
      <If when={detailGroup()}>
        {(group) => (
          <Scroll class="w-full" style={{ maxHeight: isMobileLayout() ? 520 : 540 }}>
          <View class="gap-4">
            {/* Top summary row */}
            <View class="flex-row gap-3.5">
              <PosterImage
                src={group().poster}
                title={group().title}
                class={`${isMobileLayout() ? "h-32 w-22" : "h-44 w-32"} rounded-(--radius-lg) border border-border shrink-0`}
              />
              <View class="flex-1 justify-between gap-3">
                <View class="gap-2">
                  <View class="flex-row flex-wrap items-center gap-1.5">
                    <If when={group().rating}>
                      {(r) => <Badge variant="primary" label={`★ ${r()}`} />}
                    </If>
                    <If when={group().year}>
                      {(y) => <Badge label={y()} />}
                    </If>
                    <If when={group().remarks}>
                      {(rm) => <Badge label={rm()} />}
                    </If>
                    <Badge
                      label={
                        group().sources.length > 0
                          ? `${group().sources.length} 个可用片源`
                          : detailSearching()
                            ? "检索片源中..."
                            : "暂无匹配片源"
                      }
                    />
                  </View>
                  <If when={group().description}>
                    {(desc) => (
                      <Text class="line-clamp-4 text-xs leading-relaxed text-foreground/80">
                        {desc()}
                      </Text>
                    )}
                  </If>
                </View>

                <View class="flex-row flex-wrap items-center gap-2">
                  <Button
                    variant="primary"
                    pill
                    size="md"
                    icon="play"
                    disabled={!activeItem()}
                    testID="detail-play-now"
                    onPress={() => {
                      const item = activeItem();
                      if (!item) return;
                      void playVodItem(item, selectedEpIdx(), 0, group().sources);
                    }}
                  >
                    立即播放
                  </Button>
                  <Button
                    variant="outline"
                    pill
                    size="md"
                    icon="download"
                    disabled={!activeItem() || (activeItem()?.episodes.length ?? 0) === 0}
                    testID="detail-download-ep"
                    onPress={() => {
                      const item = activeItem();
                      if (!item) return;
                      const withPoster = item.poster ? item : { ...item, poster: group().poster };
                      enqueueDownload(withPoster, selectedEpIdx(), group().sources);
                    }}
                  >
                    离线缓存本集
                  </Button>
                </View>
              </View>
            </View>

            {/* Source switcher tabs */}
            <If
              when={group().sources.length > 0}
              else={
                <View class="items-center gap-3 py-4">
                  <If
                    when={detailSearching()}
                    else={
                      <View class="items-center gap-2.5">
                        <Text class="text-xs text-muted-foreground">
                          {sources().some((s) => s.enabled)
                            ? "当前启用片源未匹配到该影片，可尝试在搜索页更换关键词或片源。"
                            : "当前无启用的点播源，请前往设置启用"}
                        </Text>
                        <Button
                          size="sm"
                          pill
                          variant="outline"
                          icon="search"
                          testID="detail-fallback-search"
                          onPress={() => {
                            const title = group().title;
                            closeDetailSheet();
                            navigate("search");
                            void performSearch(title);
                          }}
                        >
                          去搜索页查找
                        </Button>
                      </View>
                    }
                  >
                    <Spinner
                      label={
                        sources().some((s) => s.enabled)
                          ? "正在查找片源…"
                          : "当前无启用的点播源，请前往设置启用"
                      }
                    />
                  </If>
                </View>
              }
            >
              <View class="gap-3">
                <Text class="text-xs font-semibold text-foreground">选择片源</Text>

                <If
                  when={!isMobileLayout()}
                  else={
                    <View class="flex-row flex-wrap gap-1.5">
                      {group().sources.map((srcItem, idx) => (
                        <Button
                          size="xs"
                          pill
                          variant={selectedSourceIdx() === idx ? "primary" : "outline"}
                          onPress={() => {
                            selectedSourceIdx.set(idx);
                            selectedEpIdx.set(0);
                          }}
                        >
                          {`${srcItem.sourceName} (${srcItem.episodes.length || "?"})`}
                        </Button>
                      ))}
                    </View>
                  }
                >
                  <Scroll horizontal class="w-full" scrollbar={false}>
                    <Tabs variant="pill">
                      {group().sources.map((srcItem, idx) => (
                        <Tab
                          selected={selectedSourceIdx() === idx}
                          onPress={() => {
                            selectedSourceIdx.set(idx);
                            selectedEpIdx.set(0);
                          }}
                        >
                          {`${srcItem.sourceName} (${srcItem.episodes.length || "?"})`}
                        </Tab>
                      ))}
                    </Tabs>
                  </Scroll>
                </If>

                {/* Episode selection grid */}
                <If when={activeItem()}>
                  {(item) => (
                    <View class="gap-2">
                      <Text class="text-xs font-semibold text-foreground">选集</Text>
                      <If
                        when={item().episodes.length > 0}
                        else={
                          <Text class="text-xs text-muted-foreground">
                            该源尚未返回直连分集，点击“立即播放”将自动拉取详情分集。
                          </Text>
                        }
                      >
                        <Scroll class="max-h-40 w-full">
                          <View class="flex-row flex-wrap gap-1.5 pb-1">
                            {item().episodes.map((ep, epIdx) => {
                              const isSel = () => selectedEpIdx() === epIdx;
                              return (
                                <Button
                                  size="sm"
                                  variant={isSel() ? "primary" : "outline"}
                                  class={`min-w-18 ${MOTION_CLASS.controlPress}`}
                                  onPress={() => selectedEpIdx.set(epIdx)}
                                >
                                  {ep.title}
                                </Button>
                              );
                            })}
                          </View>
                        </Scroll>
                      </If>
                    </View>
                  )}
                </If>
              </View>
            </If>
          </View>
          </Scroll>
        )}
      </If>
    </Dialog>
  );
}
