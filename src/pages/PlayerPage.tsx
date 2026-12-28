import { Scroll, Text, View, cleanup, computed, effect, safeArea, signal, windowSize } from "nsh";
import { currentWindow } from "nsh/desktop";
import { isMobileLayout } from "../platform";
import {
  enqueueDownload,
  failoverPlayerSource,
  navigate,
  playerSession,
  playerSidebarOpen,
  playerSidebarTab,
  recordPlaybackProgress,
  recordStreamSourceSuccess,
  saveSkipMarkers,
  selectPlayerEpisode,
  settings,
  skipMarkersByShow,
  switchPlayerSource,
  updateSettings,
} from "../store";
import { buildPlayableStreamUrl } from "../services/nativeBridge";
import { measureStreamSpeed } from "../services/cms";
import { createPageMotion, layoutSpring } from "../motion";
import {
  Badge,
  Button,
  Empty,
  GlassSurface,
  Icon,
  IconButton,
  Slider,
  Surface,
  Switch,
  Tab,
  Tabs,
  showToast,
} from "../ui";
import { tabularNumsStyle } from "../ui/glass";
import {
  PlayerViewport,
  formatTimecode,
  type PlayerBridgeEvent,
  type PlayerBridgeHandle,
} from "../components/PlayerViewport";

const SPEED_RATES = [0.75, 1.0, 1.25, 1.5, 2.0];
const MOBILE_CYCLE_RATES = [1.0, 1.25, 1.5, 2.0, 0.75];

/**
 * Cinema Theater Player page following Windows WebView2 HWND Z-order rules:
 * Video stage is bordered by native HUD bar at bottom and docked right sidebar (no floating overlay clipping WebView2).
 */
export function PlayerPage(props: { fullscreen: boolean; onToggleFullscreen: () => void; onExitFullscreen: () => void }) {
  const win = currentWindow();
  const pageMotion = createPageMotion();
  const isPlaying = signal(true);
  const isMuted = signal(false);
  const currentSec = signal(0);
  const durationSec = signal(0);
  const resolutionLabel = signal<string>("");
  const playbackRate = signal(settings().defaultPlaybackRate);
  const volume = signal(settings().defaultVolume);
  const boostPct = signal(settings().volumeBoostPercent);
  const speedMap = signal<Record<string, number>>({});
  const testingSpeeds = signal(false);

  let bridge: PlayerBridgeHandle | null = null;
  let skippedIntroOnce = false;
  let failoverScopeKey = "";
  let triedSourceIds = new Set<string>();
  let failoverInFlight = false;
  let loadWatchdogTimer: ReturnType<typeof setTimeout> | null = null;

  const clearLoadWatchdog = () => {
    if (loadWatchdogTimer) {
      clearTimeout(loadWatchdogTimer);
      loadWatchdogTimer = null;
    }
  };

  cleanup(clearLoadWatchdog);

  const attemptAutoFailover = (fallbackErrorMsg: string) => {
    clearLoadWatchdog();
    const sess = playerSession();
    if (!sess || sess.localFilePath) {
      showToast(fallbackErrorMsg, { tone: "error" });
      return;
    }
    if (failoverInFlight) return;
    failoverInFlight = true;
    triedSourceIds.add(sess.sourceId);
    void failoverPlayerSource(sess.sourceId, triedSourceIds, currentSec())
      .then((res) => {
        if (res.switched && res.toName) {
          showToast(`「${res.fromName}」线路不可用，已自动切换至「${res.toName}」`, { tone: "info" });
        } else {
          showToast(fallbackErrorMsg, { tone: "error" });
        }
      })
      .catch(() => {
        showToast(fallbackErrorMsg, { tone: "error" });
      })
      .finally(() => {
        failoverInFlight = false;
      });
  };

  effect(() => {
    void pageMotion.play("fadeInUp", { duration: 220 });
  });

  const currentEpisode = computed(() => {
    const sess = playerSession();
    if (!sess) return null;
    return sess.episodes[sess.episodeIndex] ?? null;
  });

  const playableUrl = computed(() => {
    const sess = playerSession();
    const ep = currentEpisode();
    if (!sess) return "";
    const localPath = ep?.localPath ?? sess.localFilePath;
    if (localPath) {
      return buildPlayableStreamUrl(ep?.url ?? "", {
        stripAds: false,
        localFilePath: localPath,
      });
    }
    if (!ep?.url) return "";
    return buildPlayableStreamUrl(ep.url, { stripAds: settings().adFilterEnabled });
  });

  // Reset per-episode display state cleanly whenever the active stream changes.
  effect(() => {
    const url = playableUrl();
    clearLoadWatchdog();
    if (!url) return;
    const sess = playerSession();
    const nextScope = sess ? `${sess.title}::${sess.episodeIndex}` : "";
    if (nextScope !== failoverScopeKey) {
      failoverScopeKey = nextScope;
      triedSourceIds = new Set<string>();
      failoverInFlight = false;
    }
    currentSec.set(sess?.resumePositionSec ?? 0);
    durationSec.set(0);
    resolutionLabel.set("");
    skippedIntroOnce = false;

    // If a remote stream hangs at 00:00 without loading metadata, auto-failover to a backup source.
    if (sess && !sess.localFilePath) {
      const expectedSourceId = sess.sourceId;
      loadWatchdogTimer = setTimeout(() => {
        const cur = playerSession();
        if (cur && cur.sourceId === expectedSourceId && durationSec() <= 0) {
          attemptAutoFailover("当前线路连接超时，请切换线路重试");
        }
      }, 12_000);
    }
  });

  const currentMarkers = computed(() => {
    const sess = playerSession();
    if (!sess) return { introStartSec: 0, introEndSec: 90, outroStartSec: 2400, autoSkip: true };
    return (
      skipMarkersByShow()[sess.title] ?? {
        introStartSec: 0,
        introEndSec: 90,
        outroStartSec: 2400,
        autoSkip: settings().autoSkipIntroOutro,
      }
    );
  });

  const handleBridgeEvent = (ev: PlayerBridgeEvent) => {
    if (ev.type === "fullscreen") {
      props.onToggleFullscreen();
    } else if (ev.type === "exitFullscreen") {
      props.onExitFullscreen();
    } else if (ev.type === "audio") {
      isMuted.set(Boolean(ev.muted));
      if (ev.volume !== undefined) volume.set(ev.volume);
      if (ev.needsTapToUnmute) {
        showToast("请点按视频画面中的「点按开启声音」解锁音效", { tone: "info" });
      }
    } else if (ev.type === "loaded") {
      clearLoadWatchdog();
      if (ev.duration && ev.duration > 0) durationSec.set(ev.duration);
      if (ev.width && ev.height) resolutionLabel.set(`${ev.height}P`);
      skippedIntroOnce = false;
      const sess = playerSession();
      if (sess?.sourceId) recordStreamSourceSuccess(sess.sourceId);
    } else if (ev.type === "timeupdate") {
      clearLoadWatchdog();
      const pos = ev.currentTime ?? 0;
      const dur = ev.duration || durationSec();
      currentSec.set(pos);
      if (dur > 0) durationSec.set(dur);
      isPlaying.set(!ev.paused);
      recordPlaybackProgress(pos, dur);

      const m = currentMarkers();
      if (m.autoSkip && !skippedIntroOnce && pos > 1 && pos < m.introEndSec - 4) {
        skippedIntroOnce = true;
        bridge?.seek(m.introEndSec);
        showToast(`已自动跳过片头 (${formatTimecode(m.introEndSec)})`, { tone: "info" });
      }
      if (m.autoSkip && m.outroStartSec > 60 && pos >= m.outroStartSec) {
        const sess = playerSession();
        if (sess && sess.episodeIndex + 1 < sess.episodes.length) {
          selectPlayerEpisode(sess.episodeIndex + 1);
        }
      }
    } else if (ev.type === "state") {
      isPlaying.set(!ev.paused);
    } else if (ev.type === "resolution" && ev.height) {
      resolutionLabel.set(`${ev.height}P`);
    } else if (ev.type === "ended") {
      const sess = playerSession();
      if (sess && sess.episodeIndex + 1 < sess.episodes.length) {
        selectPlayerEpisode(sess.episodeIndex + 1);
      }
    } else if (ev.type === "error" && ev.message) {
      attemptAutoFailover(ev.message);
    }
  };

  const runCrossSourceSpeedTest = async () => {
    const sess = playerSession();
    if (!sess || testingSpeeds()) return;
    testingSpeeds.set(true);
    try {
      const entries = await Promise.all(
        sess.alternatives.map(async (alt) => {
          const ep = alt.episodes[sess.episodeIndex] ?? alt.episodes[0];
          if (!ep?.url) return [alt.sourceId, -1] as const;
          try {
            const ms = await measureStreamSpeed(ep.url);
            return [alt.sourceId, ms] as const;
          } catch {
            return [alt.sourceId, -1] as const;
          }
        }),
      );
      speedMap.set(Object.fromEntries(entries));
      showToast("各备用片源节点测速完成", { tone: "success" });
    } finally {
      testingSpeeds.set(false);
    }
  };

  return (
    <View testID="player-shell" class={`flex-1 w-full bg-background ${playerSession() ? "" : "pt-20"}`}>
      <If
        when={playerSession()}
        else={
          <View class="flex-1 items-center justify-center p-8">
            <Empty
              icon="play"
              title="暂无播放"
              actionLabel="去探索"
              onAction={() => navigate("discover")}
            />
          </View>
        }
      >
        {(sess) => (
          <View class={`flex-1 ${isMobileLayout() ? "flex-col" : "flex-row"} overflow-hidden`}>
            {/* Left / Top Stage + Native Transport HUD Bar */}
            <View class={`${isMobileLayout() && playerSidebarOpen() && !props.fullscreen ? "shrink-0" : "flex-1"} flex-col bg-stage`}>
              {/* Header meta bar above WebView */}
              <View
                desktop={{ windowDrag: true }}
                class="min-h-14 flex-row items-center justify-between gap-2 border-b border-border/30 bg-stage px-3"
                style={{
                  display: props.fullscreen ? "none" : "flex",
                  paddingTop: isMobileLayout() ? Math.max(8, safeArea().top) : 0,
                  paddingRight: isMobileLayout() ? 12 : win.titleBar().right + 12,
                }}
              >
                <View class="min-w-0 flex-1 flex-row items-center gap-2">
                  <IconButton icon="chevronLeft" variant="glass" pill size="md" accessibilityLabel="返回探索" testID="player-back" onPress={() => navigate("discover")} />
                  <Text class="min-w-0 flex-1 line-clamp-1 text-sm font-semibold text-stage-foreground">
                    {sess().title}
                  </Text>
                  <Badge variant="neutral" label={currentEpisode()?.title ?? "正片"} testID="player-episode-badge" class="shrink-0" />
                  <If when={!isMobileLayout()}>
                    <Badge variant="neutral" label={sess().sourceName} class="shrink-0" />
                  </If>
                  <If when={resolutionLabel()}>
                    {(res) => <Badge variant="primary" label={res()} class="shrink-0" />}
                  </If>
                  <If when={settings().adFilterEnabled && !isMobileLayout()}>
                    <Badge variant="success" label="去广告" class="shrink-0" />
                  </If>
                </View>

                <View class="shrink-0 flex-row items-center gap-1.5">
                  <If when={!isMobileLayout()}>
                    <IconButton icon="maximize" variant="glass" pill accessibilityLabel="全屏播放 (F11)" testID="player-header-fullscreen" onPress={props.onToggleFullscreen} />
                  </If>
                  <Button
                    size={isMobileLayout() ? "sm" : "md"}
                    pill
                    variant="glass"
                    icon="panelLeft"
                    testID="player-toggle-sidebar"
                    onPress={() => {
                      layoutSpring();
                      playerSidebarOpen.set(!playerSidebarOpen());
                    }}
                  >
                    {playerSidebarOpen() ? "收起" : isMobileLayout() ? "选集" : "选集与片源"}
                  </Button>
                  <If when={!isMobileLayout() && win.titleBar().right === 0}>
                    <View class="ml-2 flex-row items-center gap-1 border-l border-border/50 pl-2">
                      <IconButton icon="minus" size="md" testID="player-window-minimize" accessibilityLabel="最小化窗口" onPress={() => win.minimize()} />
                      <IconButton icon="maximize" size="md" accessibilityLabel="最大化或还原窗口" onPress={() => win.setMode(win.state()?.mode === "maximized" ? "normal" : "maximized")} />
                      <IconButton icon="x" size="md" accessibilityLabel="关闭窗口" onPress={() => win.close()} />
                    </View>
                  </If>
                </View>
              </View>

              {/* Dedicated WebView Stage */}
              <PlayerViewport
                streamUrl={playableUrl()}
                startSec={sess().resumePositionSec}
                rate={playbackRate()}
                volume={volume()}
                boostPercent={boostPct()}
                muted={isMuted()}
                fullscreen={props.fullscreen}
                onReadyHandle={(h) => {
                  bridge = h;
                }}
                onEvent={handleBridgeEvent}
                testID="cinema-player-viewport"
                class={isMobileLayout() && playerSidebarOpen() && !props.fullscreen ? "w-full shrink-0" : "flex-1 w-full"}
                style={
                  isMobileLayout() && playerSidebarOpen() && !props.fullscreen
                    ? { height: Math.max(210, Math.round((windowSize().width * 9) / 16)) }
                    : undefined
                }
              />

              {/* Native Transport Controls Strip docked below stage */}
              <View
                class="w-full flex-row justify-center px-3 py-2"
                style={{
                  display: props.fullscreen ? "none" : "flex",
                  paddingBottom: isMobileLayout() && !playerSidebarOpen() ? Math.max(12, safeArea().bottom + 8) : 8,
                }}
              >
                <If
                  when={!isMobileLayout()}
                  else={
                    /* Clean minimalist single-row mobile player controls */
                    <View
                      testID="player-transport"
                      class="w-full gap-2 rounded-2xl border border-border/50 bg-card/85 px-3.5 py-2.5"
                    >
                      {/* Scrubber row */}
                      <View class="flex-row items-center gap-2.5">
                        <Text style={tabularNumsStyle} class="w-12 font-mono text-xs text-muted-foreground">
                          {formatTimecode(currentSec())}
                        </Text>
                        <Slider
                          value={currentSec()}
                          min={0}
                          max={Math.max(10, durationSec())}
                          step={1}
                          accessibilityLabel="播放进度"
                          testID="player-seek-slider"
                          onChange={(val) => {
                            currentSec.set(val);
                          }}
                          onChangeEnd={(val) => {
                            bridge?.seek(val);
                          }}
                          class="flex-1"
                        />
                        <Text style={tabularNumsStyle} class="w-14 text-right font-mono text-xs text-muted-foreground">
                          {durationSec() > 0 ? formatTimecode(durationSec()) : "--:--"}
                        </Text>
                      </View>

                      {/* Minimal single-row actions: Play/Pause + (Next Ep) left; Mute, Speed cycle, Fullscreen right */}
                      <View class="flex-row items-center justify-between gap-2">
                        <View class="flex-row items-center gap-2.5">
                          <IconButton
                            icon={isPlaying() ? "pause" : "play"}
                            variant="primary"
                            pill
                            size="md"
                            testID="player-play-pause"
                            accessibilityLabel={isPlaying() ? "暂停" : "播放"}
                            onPress={() => {
                              bridge?.toggle();
                              isPlaying.set(!isPlaying());
                            }}
                          />
                          <If when={sess().episodes.length > 1}>
                            <IconButton
                              icon="skipForward"
                              variant="ghost"
                              size="sm"
                              pill
                              disabled={sess().episodeIndex + 1 >= sess().episodes.length}
                              accessibilityLabel="下一集"
                              onPress={() => selectPlayerEpisode(sess().episodeIndex + 1)}
                            />
                          </If>
                        </View>

                        <View class="flex-row items-center gap-2.5">
                          <IconButton
                            icon={isMuted() ? "volumeMute" : "volume"}
                            variant="ghost"
                            size="sm"
                            pill
                            testID="player-mobile-mute"
                            accessibilityLabel="静音切换"
                            onPress={() => isMuted.set(!isMuted())}
                          />
                          <Button
                            size="xs"
                            pill
                            variant="outline"
                            testID="player-mobile-speed"
                            onPress={() => {
                              const idx = MOBILE_CYCLE_RATES.indexOf(playbackRate());
                              const next = MOBILE_CYCLE_RATES[(idx + 1) % MOBILE_CYCLE_RATES.length];
                              playbackRate.set(next);
                              updateSettings({ defaultPlaybackRate: next });
                            }}
                          >
                            {`${playbackRate()}x`}
                          </Button>
                          <IconButton
                            icon="maximize"
                            variant="glass"
                            size="md"
                            pill
                            accessibilityLabel="全屏播放"
                            testID="player-fullscreen"
                            onPress={props.onToggleFullscreen}
                          />
                        </View>
                      </View>
                    </View>
                  }
                >
                  <GlassSurface strength="clear" testID="player-transport" class="w-full max-w-4xl gap-2.5 px-4 py-3">
                    {/* Seek Scrubber */}
                    <View class="flex-row items-center gap-3">
                      <Text style={tabularNumsStyle} class="w-16 font-mono text-xs text-muted-foreground">
                        {formatTimecode(currentSec())}
                      </Text>
                      <Slider
                        value={currentSec()}
                        min={0}
                        max={Math.max(10, durationSec())}
                        step={1}
                        accessibilityLabel="播放进度"
                        testID="player-seek-slider"
                        onChange={(val) => {
                          currentSec.set(val);
                        }}
                        onChangeEnd={(val) => {
                          bridge?.seek(val);
                        }}
                        class="flex-1"
                      />
                      <Text style={tabularNumsStyle} class="w-16 text-right font-mono text-xs text-muted-foreground">
                        {durationSec() > 0 ? formatTimecode(durationSec()) : "--:--"}
                      </Text>
                    </View>

                    {/* Controls row */}
                    <View class="flex-row flex-wrap items-center justify-between gap-2">
                      <View class="flex-row flex-wrap items-center gap-1.5">
                        <IconButton
                          icon={isPlaying() ? "pause" : "play"}
                          variant="primary"
                          pill
                          size="md"
                          testID="player-play-pause"
                          accessibilityLabel={isPlaying() ? "暂停" : "播放"}
                          onPress={() => {
                            bridge?.toggle();
                            isPlaying.set(!isPlaying());
                          }}
                        />
                        <IconButton
                          icon="skipBack"
                          variant="ghost"
                          pill
                          size="sm"
                          accessibilityLabel="后退 15 秒"
                          onPress={() => {
                            const target = Math.max(0, currentSec() - 15);
                            currentSec.set(target);
                            bridge?.seek(target);
                          }}
                        />
                        <IconButton
                          icon="skipForward"
                          variant="ghost"
                          pill
                          size="sm"
                          accessibilityLabel="前进 15 秒"
                          onPress={() => {
                            const target = Math.min(durationSec(), currentSec() + 15);
                            currentSec.set(target);
                            bridge?.seek(target);
                          }}
                        />

                        <Button
                          size="xs"
                          pill
                          variant="outline"
                          onPress={() => {
                            const m = currentMarkers();
                            currentSec.set(m.introEndSec);
                            bridge?.seek(m.introEndSec);
                          }}
                        >
                          跳过片头
                        </Button>

                        <If when={sess().episodes.length > 1}>
                          <Button
                            size="xs"
                            pill
                            variant="secondary"
                            disabled={sess().episodeIndex + 1 >= sess().episodes.length}
                            onPress={() => selectPlayerEpisode(sess().episodeIndex + 1)}
                          >
                            下一集
                          </Button>
                        </If>
                      </View>

                      {/* Right Audio Boost + Speed + PiP */}
                      <View class="flex-row flex-wrap items-center gap-2">
                        <View class="flex-row items-center gap-1.5">
                          <IconButton
                            icon={isMuted() ? "volumeMute" : "volume"}
                            variant="ghost"
                            size="xs"
                            pill
                            accessibilityLabel="静音切换"
                            onPress={() => isMuted.set(!isMuted())}
                          />
                          <Slider
                            value={boostPct()}
                            min={50}
                            max={300}
                            step={10}
                            accessibilityLabel="人声增益放大"
                            onChange={(v) => {
                              boostPct.set(v);
                              updateSettings({ volumeBoostPercent: v });
                            }}
                            class="w-24"
                          />
                          <Text style={tabularNumsStyle} class="w-10 font-mono text-xs text-muted-foreground">
                            {`${boostPct()}%`}
                          </Text>
                        </View>

                        <View class="flex-row items-center gap-1 rounded-full bg-muted p-0.5">
                          {SPEED_RATES.map((r) => (
                            <Button
                              size="xs"
                              pill
                              variant={playbackRate() === r ? "primary" : "ghost"}
                              onPress={() => {
                                playbackRate.set(r);
                                updateSettings({ defaultPlaybackRate: r });
                              }}
                            >
                              {`${r}x`}
                            </Button>
                          ))}
                        </View>

                        <IconButton
                          icon="externalLink"
                          variant="outline"
                          size="sm"
                          pill
                          accessibilityLabel="画中画"
                          onPress={() => bridge?.pip()}
                        />
                        <IconButton icon="maximize" variant="glass" size="md" pill accessibilityLabel="全屏播放 (F11)" testID="player-fullscreen" onPress={props.onToggleFullscreen} />
                      </View>
                    </View>
                  </GlassSurface>
                </If>
              </View>
            </View>

            {/* Right / Bottom Docked Control Drawer (never overlaps WebView) */}
            <If when={playerSidebarOpen() && !props.fullscreen}>
              <GlassSurface
                class={isMobileLayout() ? "flex-1 w-full border-t border-border" : "w-80 border-l border-border"}
                style={isMobileLayout() ? { paddingBottom: Math.max(8, safeArea().bottom) } : undefined}
                strength="strong"
                testID="player-sidebar"
              >
                <View class="border-b border-border p-3">
                  <Tabs variant="pill" class="w-full justify-between">
                    <Tab
                      selected={playerSidebarTab() === "episodes"}
                      onPress={() => playerSidebarTab.set("episodes")}
                    >
                      选集
                    </Tab>
                    <Tab
                      selected={playerSidebarTab() === "sources"}
                      onPress={() => playerSidebarTab.set("sources")}
                    >
                      换源测速
                    </Tab>
                    <Tab
                      selected={playerSidebarTab() === "skip"}
                      onPress={() => playerSidebarTab.set("skip")}
                    >
                      跳过点
                    </Tab>
                  </Tabs>
                </View>

                <Scroll class="flex-1 p-4">
                  {/* Tab 1: Episodes */}
                  <If when={playerSidebarTab() === "episodes"}>
                    <View class="gap-3">
                      <View class="flex-row items-center justify-between">
                        <Text class="text-xs font-semibold text-foreground">
                          {`共 ${sess().episodes.length} 集`}
                        </Text>
                        <If when={!sess().localFilePath}>
                          <Button
                            size="xs"
                            pill
                            variant="outline"
                            icon="download"
                            onPress={() => {
                              const activeAlt =
                                sess().alternatives.find((a) => a.sourceId === sess().sourceId) ??
                                sess().alternatives[0];
                              if (activeAlt) enqueueDownload(activeAlt, sess().episodeIndex, sess().alternatives);
                            }}
                          >
                            缓存当前集
                          </Button>
                        </If>
                      </View>

                      <View class="flex-row flex-wrap gap-2">
                        {sess().episodes.map((ep, idx) => {
                          const isCurrent = () => sess().episodeIndex === idx;
                          return (
                            <Button
                              size="sm"
                              variant={isCurrent() ? "primary" : "outline"}
                              class="min-w-20"
                              onPress={() => selectPlayerEpisode(idx)}
                            >
                              {ep.title}
                            </Button>
                          );
                        })}
                      </View>
                    </View>
                  </If>

                  {/* Tab 2: Cross-Source Switching & Live Speed Test */}
                  <If when={playerSidebarTab() === "sources"}>
                    <View class="gap-3">
                      <Button
                        variant="outline"
                        pill
                        size="sm"
                        icon="activity"
                        loading={testingSpeeds()}
                        onPress={() => void runCrossSourceSpeedTest()}
                      >
                        片源测速
                      </Button>

                      <View class="gap-2">
                        {sess().alternatives.map((alt) => {
                          const isCurrent = () => alt.sourceId === sess().sourceId;
                          const ms = () => speedMap()[alt.sourceId] ?? alt.latencyMs;
                          return (
                            <Surface class="p-3 gap-2">
                              <View class="flex-row items-center justify-between">
                                <Text class="text-xs font-semibold text-foreground">
                                  {alt.sourceName}
                                </Text>
                                <Badge
                                  variant={isCurrent() ? "primary" : "neutral"}
                                  label={
                                    isCurrent()
                                      ? "当前"
                                      : ms() !== undefined
                                        ? ms()! < 0
                                          ? "超时"
                                          : `${ms()} ms`
                                        : `${alt.episodes.length} 集`
                                  }
                                />
                              </View>
                              <Button
                                size="xs"
                                pill
                                variant={isCurrent() ? "secondary" : "primary"}
                                disabled={isCurrent()}
                                onPress={() => void switchPlayerSource(alt, currentSec())}
                              >
                                {isCurrent() ? "播放中" : "切换"}
                              </Button>
                            </Surface>
                          );
                        })}
                      </View>
                    </View>
                  </If>

                  {/* Tab 3: Intro / Outro Skip Settings */}
                  <If when={playerSidebarTab() === "skip"}>
                    <View class="gap-4">
                      <Switch
                        checked={currentMarkers().autoSkip}
                        label="自动跳过片头片尾"
                        onChange={(checked) => saveSkipMarkers(sess().title, { autoSkip: checked })}
                      />

                      <Surface class="gap-3 p-3">
                        <View class="flex-row items-center justify-between">
                          <Text class="text-xs font-medium text-foreground">片头结束点</Text>
                          <Text class="font-mono text-xs text-muted-foreground">
                            {formatTimecode(currentMarkers().introEndSec)}
                          </Text>
                        </View>
                        <Slider
                          value={currentMarkers().introEndSec}
                          min={0}
                          max={300}
                          step={5}
                          onChange={(val) => saveSkipMarkers(sess().title, { introEndSec: val })}
                        />
                        <Button
                          size="xs"
                          pill
                          variant="outline"
                          onPress={() => {
                            saveSkipMarkers(sess().title, {
                              introEndSec: Math.round(currentSec()),
                            });
                            showToast("已将当前时间设为片头结束点", { tone: "success" });
                          }}
                        >
                          使用当前进度
                        </Button>
                      </Surface>

                      <Surface class="gap-3 p-3">
                        <View class="flex-row items-center justify-between">
                          <Text class="text-xs font-medium text-foreground">片尾跳过点</Text>
                          <Text class="font-mono text-xs text-muted-foreground">
                            {formatTimecode(currentMarkers().outroStartSec)}
                          </Text>
                        </View>
                        <Slider
                          value={currentMarkers().outroStartSec}
                          min={300}
                          max={Math.max(600, durationSec())}
                          step={10}
                          onChange={(val) => saveSkipMarkers(sess().title, { outroStartSec: val })}
                        />
                        <Button
                          size="xs"
                          pill
                          variant="outline"
                          onPress={() => {
                            saveSkipMarkers(sess().title, {
                              outroStartSec: Math.round(currentSec()),
                            });
                            showToast("已将当前时间设为片尾跳过点", { tone: "success" });
                          }}
                        >
                          使用当前进度
                        </Button>
                      </Surface>
                    </View>
                  </If>
                </Scroll>
              </GlassSurface>
            </If>
          </View>
        )}
      </If>
    </View>
  );
}
