import { Scroll, Text, View, computed, effect, signal } from "nsh";
import {
  clearWatchHistory,
  history,
  navigate,
  playHistoryRecord,
} from "../store";
import { createPageMotion, updatePageScroll } from "../motion";
import { isMobileLayout, pageBottomInset, pageTopInset } from "../platform";
import {
  Badge,
  Button,
  Empty,
  Input,
  ProgressBar,
  Surface,
  Tab,
  Tabs,
  confirmAction,
  showToast,
} from "../ui";
import { tabularNumsStyle } from "../ui/glass";
import { PosterImage } from "../components/PosterImage";
import { formatTimecode } from "../components/PlayerViewport";

/** Watch history page with resume playback, completion filtering, and safe batch clearing. */
export function HistoryPage() {
  const pageMotion = createPageMotion();
  const filterMode = signal<"all" | "unfinished">("all");
  const query = signal("");

  effect(() => {
    void pageMotion.play("fadeInUp", { duration: 220 });
  });

  const visibleRecords = computed(() => {
    const q = query().trim().toLowerCase();
    return history().filter((rec) => {
      if (filterMode() === "unfinished" && rec.durationSec > 0 && rec.positionSec >= rec.durationSec * 0.92) {
        return false;
      }
      if (q && !rec.title.toLowerCase().includes(q) && !rec.sourceName.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  });

  const handleClearAll = async () => {
    const ok = await confirmAction({
      title: "清空全部观看历史？",
      description: "清空后将移除本地保存的播放进度记录。",
      confirmLabel: "清空",
      destructive: true,
    });
    if (ok) {
      clearWatchHistory();
      showToast("已清空观看历史", { tone: "info" });
    }
  };

  return (
    <Scroll class="flex-1 w-full" style={pageMotion.style} onScroll={(e) => updatePageScroll(e.offset.y)}>
      <View
        class={`mx-auto w-full max-w-6xl ${isMobileLayout() ? "gap-4 px-4" : "gap-6 px-8"}`}
        style={{ paddingTop: pageTopInset(), paddingBottom: pageBottomInset() }}
      >
        <View class="flex-row flex-wrap items-center justify-between gap-3">
          <View class="flex-row items-center gap-3">
            <Text class="text-xl font-bold tracking-tight text-foreground">观看历史</Text>
            <Badge label={`${history().length} 条`} />
          </View>

          <View class="flex-row flex-wrap items-center gap-2">
            <Tabs variant="pill">
              <Tab selected={filterMode() === "all"} onPress={() => filterMode.set("all")}>
                全部
              </Tab>
              <Tab
                selected={filterMode() === "unfinished"}
                onPress={() => filterMode.set("unfinished")}
              >
                未看完
              </Tab>
            </Tabs>

            <Input
              value={query()}
              onChange={(v) => query.set(v)}
              placeholder="搜索历史..."
              leadingIcon="search"
              clearable
              pill
              class={isMobileLayout() ? "w-44" : "w-56"}
            />

            <Button
              variant="outline"
              pill
              size="sm"
              icon="trash"
              disabled={history().length === 0}
              testID="history-clear-btn"
              onPress={() => void handleClearAll()}
            >
              清空
            </Button>
          </View>
        </View>

        <If
          when={visibleRecords().length > 0}
          else={
            <Empty
              icon="history"
              title="暂无观看记录"
              actionLabel="去发现好片"
              onAction={() => navigate("discover")}
            />
          }
        >
          <View
            class="grid w-full gap-4"
            style={{ gridTemplateColumns: isMobileLayout() ? "repeat(auto-fill, minmax(280px, 1fr))" : "repeat(auto-fill, minmax(380px, 1fr))" }}
          >
            {visibleRecords().map((rec) => {
              const pct =
                rec.durationSec > 0
                  ? Math.min(100, Math.round((rec.positionSec / rec.durationSec) * 100))
                  : 0;
              return (
                <Surface class="w-full min-w-0 gap-3">
                  <View class="flex-row items-center gap-3.5">
                    <PosterImage
                      src={rec.poster}
                      title={rec.title}
                      class={`${isMobileLayout() ? "h-16 w-22" : "h-20 w-32"} rounded-(--radius) border border-border shrink-0`}
                    />
                    <View class="flex-1 gap-1.5">
                      <Text class="line-clamp-1 text-sm font-semibold text-foreground">
                        {rec.title}
                      </Text>
                      <Text style={tabularNumsStyle} class="line-clamp-1 text-xs text-muted-foreground">
                        {rec.durationSec > 0
                          ? `${rec.episodeTitle} · ${formatTimecode(rec.positionSec)} / ${formatTimecode(rec.durationSec)}`
                          : `${rec.episodeTitle} · ${formatTimecode(rec.positionSec)}`}
                      </Text>
                      <Text class="line-clamp-1 text-xs text-muted-foreground">
                        {rec.sourceName}
                      </Text>
                    </View>
                    <Button
                      variant="primary"
                      pill
                      size="sm"
                      icon="play"
                      testID={`history-resume-${rec.id}`}
                      onPress={() => playHistoryRecord(rec)}
                    >
                      续播
                    </Button>
                  </View>
                  <ProgressBar value={pct} heightClass="h-1" />
                </Surface>
              );
            })}
          </View>
        </If>
      </View>
    </Scroll>
  );
}
