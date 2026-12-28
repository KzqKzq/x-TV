import { controlGlass, glassHover } from "../ui/glass";
import { Scroll, Text, View, computed, effect, safeArea, signal, windowSize } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { isMobileLayout, pageBottomInset } from "../platform";
import {
  activeLiveChannelId,
  addAndFetchIptvSubscription,
  channels,
  currentLiveChannel,
  epgPrograms,
  jumpPreviousLiveChannel,
  refreshAllIptvSubscriptions,
  selectLiveChannel,
  stepLiveChannel,
  toggleChannelFavorite,
} from "../store";
import { exportChannelsToM3u, getChannelSchedule } from "../services/live";
import { buildPlayableStreamUrl } from "../services/nativeBridge";
import { MOTION_CLASS, createPageMotion } from "../motion";
import {
  Badge,
  Button,
  Dialog,
  Empty,
  GlassSurface,
  Icon,
  IconButton,
  Input,
  ProgressBar,
  Surface,
  showToast,
} from "../ui";
import { PlayerViewport } from "../components/PlayerViewport";

/** Live IPTV page with EPG timeline progress, group filtering, channel zapping, and M3U subscription tools. */
export function LivePage(props: { fullscreen: boolean; onToggleFullscreen: () => void; onExitFullscreen: () => void }) {
  const pageMotion = createPageMotion();
  const activeGroup = signal<string>("全部");
  const filterText = signal("");
  const isMuted = signal(false);
  const addDialogOpen = signal(false);
  const subName = signal("");
  const subM3uUrl = signal("");
  const subEpgUrl = signal("");
  const importing = signal(false);
  const exportPreview = signal<string | null>(null);

  effect(() => {
    void pageMotion.play("fadeInUp", { duration: 220 });
  });

  const groupNames = computed(() => {
    const groups = new Set<string>(["全部", "收藏"]);
    for (const ch of channels()) {
      groups.add(ch.group || "默认分组");
    }
    return Array.from(groups);
  });

  const filteredChannels = computed(() => {
    const q = filterText().trim().toLowerCase();
    const grp = activeGroup();
    return channels().filter((ch) => {
      if (grp === "收藏" && !ch.favorite) return false;
      if (grp !== "全部" && grp !== "收藏" && ch.group !== grp) return false;
      if (q && !ch.name.toLowerCase().includes(q) && !ch.group.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  });

  const schedule = computed(() => {
    const ch = currentLiveChannel();
    if (!ch) return { current: undefined, upcoming: [] };
    return getChannelSchedule(ch, epgPrograms());
  });

  const liveStreamUrl = computed(() => {
    const ch = currentLiveChannel();
    if (!ch) return "";
    return buildPlayableStreamUrl(ch.url, { stripAds: false });
  });

  const handleImportSub = async () => {
    if (!subM3uUrl().trim()) {
      showToast("请输入有效的 M3U / M3U8 订阅链接", { tone: "warning" });
      return;
    }
    importing.set(true);
    try {
      const count = await addAndFetchIptvSubscription(subName(), subM3uUrl(), subEpgUrl());
      showToast(`已导入直播源，解析到 ${count} 个频道`, { tone: "success" });
      subName.set("");
      subM3uUrl.set("");
      subEpgUrl.set("");
      addDialogOpen.set(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "导入直播源失败", { tone: "error" });
    } finally {
      importing.set(false);
    }
  };

  return (
    <View
      class={`flex-1 w-full ${isMobileLayout() ? "flex-col" : "flex-row"} bg-background ${props.fullscreen || isMobileLayout() ? "" : "pt-20"}`}
      style={isMobileLayout() && !props.fullscreen ? { paddingTop: Math.max(8, safeArea().top), paddingBottom: pageBottomInset() - 12 } : undefined}
    >
      {/* Left / Top: Live Video Stage + Native Zap Controls */}
      <View class={`${isMobileLayout() && !props.fullscreen ? "shrink-0" : "flex-1"} flex-col bg-stage`}>
        <View class={`flex-row items-center justify-between border-b border-border/30 bg-stage ${isMobileLayout() ? "px-3 py-2" : "px-5 py-2.5"}`} style={{ display: props.fullscreen ? "none" : "flex" }}>
          <View class="flex-row items-center gap-2.5">
            <Badge variant="live" label="LIVE" />
            <Text class="text-sm font-semibold text-stage-foreground">
              {currentLiveChannel()?.name ?? "未选择频道"}
            </Text>
            <If when={currentLiveChannel()?.group}>
              {(g) => <Badge label={g()} />}
            </If>
          </View>

          <If when={!isMobileLayout() && schedule().current}>
            {() => {
              const prog = schedule().current!;
              return (
                <Text class="line-clamp-1 max-w-sm text-xs text-muted-foreground">
                  {`${prog.timeRange} · ${prog.title}`}
                </Text>
              );
            }}
          </If>
        </View>

        <PlayerViewport
          streamUrl={liveStreamUrl()}
          isLive
          muted={isMuted()}
          fullscreen={props.fullscreen}
          onEvent={(ev) => {
            if (ev.type === "fullscreen") props.onToggleFullscreen();
            if (ev.type === "exitFullscreen") props.onExitFullscreen();
            if (ev.type === "audio") isMuted.set(Boolean(ev.muted));
          }}
          emptyLabel="请从频道列表选择电视直播台"
          testID="live-player-viewport"
          class={isMobileLayout() && !props.fullscreen ? "w-full shrink-0" : "flex-1 w-full"}
          style={
            isMobileLayout() && !props.fullscreen
              ? { height: Math.max(210, Math.round((windowSize().width * 9) / 16)) }
              : undefined
          }
        />

        <View class="w-full flex-row justify-center px-3 py-2" style={{ display: props.fullscreen ? "none" : "flex" }}>
          <GlassSurface strength="clear" class="w-full max-w-4xl flex-row flex-wrap items-center justify-between gap-2 px-4 py-2.5">
            <View class="flex-row items-center gap-2">
              <IconButton icon="maximize" variant="glass" pill accessibilityLabel="全屏直播 (F11)" testID="live-fullscreen" onPress={props.onToggleFullscreen} />
              <Button
                size="sm"
                pill
                variant="outline"
                icon="chevronLeft"
                testID="live-prev-channel"
                onPress={() => stepLiveChannel(-1, filteredChannels())}
              >
                上一台
              </Button>
              <Button
                size="sm"
                pill
                variant="outline"
                trailingIcon="chevronRight"
                testID="live-next-channel"
                onPress={() => stepLiveChannel(1, filteredChannels())}
              >
                下一台
              </Button>
              <Button
                size="sm"
                pill
                variant="ghost"
                testID="live-last-channel"
                onPress={jumpPreviousLiveChannel}
              >
                {isMobileLayout() ? "回看" : "切回上一台 (Backspace)"}
              </Button>
            </View>

            <View class="flex-row items-center gap-2">
              <IconButton
                icon={isMuted() ? "volumeMute" : "volume"}
                variant="outline"
                size="sm"
                pill
                accessibilityLabel="静音切换"
                onPress={() => isMuted.set(!isMuted())}
              />
              <Button
                size="sm"
                pill
                variant="ghost"
                icon="refresh"
                onPress={() => void refreshAllIptvSubscriptions()}
              >
                刷新列表
              </Button>
            </View>
          </GlassSurface>
        </View>
      </View>

      {/* Right / Bottom Docked EPG & Channel Selector */}
      <GlassSurface
        class={`${isMobileLayout() ? "flex-1 w-full border-t" : "w-88 border-l"} border-border flex-col`}
        strength="strong"
        style={{ display: props.fullscreen ? "none" : "flex" }}
      >
        <View class="gap-3 border-b border-border p-4">
          <View class="flex-row items-center justify-between">
            <Text class="text-sm font-semibold text-foreground">
              {`频道列表 (${filteredChannels().length})`}
            </Text>
            <View class="flex-row items-center gap-1.5">
              <Button
                size="xs"
                pill
                variant="primary"
                icon="plus"
                testID="live-add-sub-btn"
                onPress={() => addDialogOpen.set(true)}
              >
                添加订阅
              </Button>
              <Button
                size="xs"
                pill
                variant="outline"
                onPress={() => exportPreview.set(exportChannelsToM3u(channels()))}
              >
                导出 M3U
              </Button>
            </View>
          </View>

          <Input
            value={filterText()}
            onChange={(v) => filterText.set(v)}
            placeholder="筛选频道名称或分组..."
            leadingIcon="search"
            clearable
            pill
            testID="live-channel-search"
          />

          <Scroll horizontal scrollbar={false}>
            <View class="flex-row gap-1.5 pb-0.5">
              {groupNames().map((g) => (
                <Button
                  size="xs"
                  pill
                  variant={activeGroup() === g ? "primary" : "outline"}
                  onPress={() => activeGroup.set(g)}
                >
                  {g}
                </Button>
              ))}
            </View>
          </Scroll>
        </View>

        {/* EPG Now & Next */}
        <If when={schedule().current}>
          {(cur) => (
            <View class="border-b border-border bg-muted/40 p-3.5 gap-2">
              <View class="flex-row items-center justify-between">
                <Text class="text-xs font-semibold text-foreground">{cur().title}</Text>
                <Text class="font-mono text-xs text-muted-foreground">{cur().timeRange}</Text>
              </View>
              <ProgressBar value={cur().progressPct} heightClass="h-1" />
              <If when={schedule().upcoming.length > 0}>
                <View class="gap-0.5 pt-1">
                  {schedule().upcoming.slice(0, 2).map((u) => (
                    <Text class="line-clamp-1 text-xs text-muted-foreground">
                      {`稍后 ${u.timeRange} · ${u.title}`}
                    </Text>
                  ))}
                </View>
              </If>
            </View>
          )}
        </If>

        {/* Channel Rows */}
        <Scroll class="flex-1 p-3">
          <If
            when={filteredChannels().length > 0}
            else={<Empty icon="tv" title="暂无匹配频道" description="尝试切换分组或添加新的 M3U 订阅。" />}
          >
            <View class="gap-1.5">
              {filteredChannels().map((ch) => {
                const isSelected = () => activeLiveChannelId() === ch.id;
                return (
                  <View
                    style={controlGlass(isSelected() ? "tinted" : "clear")}
                    hoverStyle={glassHover}
                    class={`flex-row items-center justify-between rounded-(--radius) border px-3 py-2 ${
                      isSelected()
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-card hover:bg-muted/60"
                    } ${MOTION_CLASS.controlHover}`}
                  >
                    <BaseButton
                      onPress={() => selectLiveChannel(ch)}
                      testID={`live-channel-${ch.id}`}
                      class="flex-1 flex-row items-center gap-2.5 text-left"
                    >
                      <Icon
                        name="tv"
                        size={14}
                        color={isSelected() ? "primary-foreground" : "muted-foreground"}
                      />
                      <View class="flex-1">
                        <Text
                          class={`line-clamp-1 text-xs font-semibold ${
                            isSelected() ? "text-primary-foreground" : "text-foreground"
                          }`}
                        >
                          {ch.name}
                        </Text>
                        <Text
                          class={`line-clamp-1 text-xs ${
                            isSelected() ? "text-primary-foreground/75" : "text-muted-foreground"
                          }`}
                        >
                          {ch.group}
                        </Text>
                      </View>
                    </BaseButton>
                    <IconButton
                      icon={ch.favorite ? "starFilled" : "star"}
                      iconColor={isSelected() ? "primary-foreground" : ch.favorite ? "foreground" : "muted-foreground"}
                      size="xs"
                      pill
                      class={isSelected() ? "hover:bg-primary-foreground/15 active:bg-primary-foreground/25" : undefined}
                      accessibilityLabel={`收藏 ${ch.name}`}
                      onPress={() => toggleChannelFavorite(ch.id)}
                    />
                  </View>
                );
              })}
            </View>
          </If>
        </Scroll>
      </GlassSurface>

      {/* Add M3U Subscription Modal */}
      <Dialog
        open={addDialogOpen()}
        onClose={() => addDialogOpen.set(false)}
        title="添加 IPTV 直播订阅"
        subtitle="支持标准 .m3u / .m3u8 播放列表与 XMLTV 节目单地址"
        footer={
          <View class="flex-row gap-2">
            <Button variant="ghost" pill onPress={() => addDialogOpen.set(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              pill
              loading={importing()}
              onPress={() => void handleImportSub()}
            >
              导入并解析
            </Button>
          </View>
        }
      >
        <View class="gap-3">
          <Input
            value={subName()}
            onChange={(v) => subName.set(v)}
            placeholder="订阅名称（如：家庭高清 IPTV）"
          />
          <Input
            value={subM3uUrl()}
            onChange={(v) => subM3uUrl.set(v)}
            placeholder="M3U / M3U8 列表 URL（必填）"
          />
          <Input
            value={subEpgUrl()}
            onChange={(v) => subEpgUrl.set(v)}
            placeholder="XMLTV EPG 节目单 URL（可选）"
          />
        </View>
      </Dialog>

      {/* Export M3U Preview Modal */}
      <Dialog
        open={Boolean(exportPreview())}
        onClose={() => exportPreview.set(null)}
        title="导出当前直播频道 (.m3u)"
      >
        <Surface class="max-h-72">
          <Scroll>
            <Text class="select-text font-mono text-xs text-foreground">
              {exportPreview() ?? ""}
            </Text>
          </Scroll>
        </Surface>
      </Dialog>
    </View>
  );
}
