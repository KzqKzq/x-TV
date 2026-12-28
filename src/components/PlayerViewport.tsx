import { Text, View, WebView, effect, signal, type StyleProp, type ViewStyle, type WebViewRef } from "nsh";
import { buildCinemaPlayerHtml } from "../services/playerHtml";
import { ensureProxyOrigin } from "../services/nativeBridge";
import { Icon, ProgressBar } from "../ui";

export interface PlayerBridgeEvent {
  type: "loaded" | "timeupdate" | "state" | "ended" | "resolution" | "error" | "fullscreen" | "exitFullscreen" | "audio";
  currentTime?: number;
  duration?: number;
  paused?: boolean;
  muted?: boolean;
  needsTapToUnmute?: boolean;
  volume?: number;
  width?: number;
  height?: number;
  message?: string;
}

export interface PlayerBridgeHandle {
  play: () => void;
  pause: () => void;
  toggle: () => void;
  seek: (sec: number) => void;
  setRate: (rate: number) => void;
  setVolume: (vol: number) => void;
  setBoost: (pct: number) => void;
  setMuted: (muted: boolean) => void;
  pip: () => void;
}

const PLAYER_HTML = buildCinemaPlayerHtml();

/** Formats seconds as `mm:ss` or `hh:mm:ss`. */
export function formatTimecode(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

/**
 * Chromeless Windows WebView2 video stage. All controls remain in native NSH TSX outside
 * this HWND so Windows Z-order never clips side drawers or floating HUDs.
 */
export function PlayerViewport(props: {
  streamUrl: string;
  startSec?: number;
  isLive?: boolean;
  rate?: number;
  volume?: number;
  boostPercent?: number;
  muted?: boolean;
  fullscreen?: boolean;
  emptyLabel?: string;
  onEvent?: (ev: PlayerBridgeEvent) => void;
  onReadyHandle?: (handle: PlayerBridgeHandle) => void;
  testID?: string;
  class?: string;
  style?: StyleProp<ViewStyle>;
}) {
  let webRef: WebViewRef | null = null;
  const ready = signal(false);
  const initializationError = signal(false);
  let lastLoadedUrl = "";
  let lastReportedMuted: boolean | null = null;

  const runCmd = (js: string) => {
    try {
      webRef?.injectJavaScript(js);
    } catch {
      // Safe no-op in headless unit tests where WebView HWND isn't instantiated
    }
  };

  const loadCurrent = () => {
    const url = props.streamUrl;
    if (!url || !ready()) return;
    lastLoadedUrl = url;
    runCmd(`window.__libretv&&window.__libretv.setFullscreen(${Boolean(props.fullscreen)});`);
    runCmd(
      `window.__libretv&&window.__libretv.load(${JSON.stringify(url)},${props.startSec ?? 0},${Boolean(
        props.isLive,
      )});`,
    );
    if (props.rate !== undefined) runCmd(`window.__libretv&&window.__libretv.setRate(${props.rate});`);
    if (props.volume !== undefined) runCmd(`window.__libretv&&window.__libretv.setVolume(${props.volume});`);
    if (props.boostPercent !== undefined) {
      runCmd(`window.__libretv&&window.__libretv.setBoost(${props.boostPercent});`);
    }
    if (props.muted !== undefined) {
      runCmd(`window.__libretv&&window.__libretv.setMuted(${Boolean(props.muted)});`);
    }
  };

  const handle: PlayerBridgeHandle = {
    play: () => runCmd("window.__libretv&&window.__libretv.play();"),
    pause: () => runCmd("window.__libretv&&window.__libretv.pause();"),
    toggle: () => runCmd("window.__libretv&&window.__libretv.toggle();"),
    seek: (sec) => runCmd(`window.__libretv&&window.__libretv.seek(${sec});`),
    setRate: (rate) => runCmd(`window.__libretv&&window.__libretv.setRate(${rate});`),
    setVolume: (vol) => runCmd(`window.__libretv&&window.__libretv.setVolume(${vol});`),
    setBoost: (pct) => runCmd(`window.__libretv&&window.__libretv.setBoost(${pct});`),
    setMuted: (m) => runCmd(`window.__libretv&&window.__libretv.setMuted(${Boolean(m)});`),
    pip: () => runCmd("window.__libretv&&window.__libretv.pip();"),
  };

  effect(() => {
    const url = props.streamUrl;
    if (ready() && url && url !== lastLoadedUrl) {
      loadCurrent();
    }
  });

  effect(() => {
    if (ready() && props.rate !== undefined) handle.setRate(props.rate);
  });
  effect(() => {
    if (ready() && props.volume !== undefined) handle.setVolume(props.volume);
  });
  effect(() => {
    if (ready() && props.boostPercent !== undefined) handle.setBoost(props.boostPercent);
  });
  effect(() => {
    if (ready() && props.muted !== undefined) {
      if (lastReportedMuted !== null && lastReportedMuted === props.muted) {
        lastReportedMuted = null;
        return;
      }
      handle.setMuted(props.muted);
    }
  });
  effect(() => {
    if (ready()) runCmd(`window.__libretv&&window.__libretv.setFullscreen(${Boolean(props.fullscreen)});`);
  });

  return (
    <View testID={props.testID} style={props.style} class={`relative overflow-hidden bg-stage ${props.class ?? ""}`}>
      <If
        when={Boolean(props.streamUrl)}
        else={
          <View class="size-full items-center justify-center gap-2 bg-stage">
            <Icon name="film" size={28} color="muted-foreground" />
            <Text class="text-xs text-muted-foreground">
              {props.emptyLabel ?? "请选择影片或直播频道开始播映"}
            </Text>
          </View>
        }
      >
        <WebView
          ref={(el) => {
            webRef = el;
          }}
          html={PLAYER_HTML}
          baseUrl={ensureProxyOrigin() ?? "http://127.0.0.1/"}
          class="size-full bg-stage"
          onLoad={() => {
            initializationError.set(false);
            ready.set(true);
            props.onReadyHandle?.(handle);
            loadCurrent();
          }}
          onError={() => {
            // Android WebView fires onError for subresource/segment aborts (e.g. seeking cancels an in-flight TS chunk).
            // Once the player page has initialized, never blank out live playback with an init-failure curtain.
            if (ready()) return;
            initializationError.set(true);
          }}
          onMessage={(e) => {
            if (!e?.data) return;
            if (!ready()) {
              initializationError.set(false);
              ready.set(true);
              props.onReadyHandle?.(handle);
            }
            try {
              const ev = JSON.parse(e.data) as PlayerBridgeEvent;
              if (ev.type === "audio" && ev.muted !== undefined) {
                lastReportedMuted = Boolean(ev.muted);
              }
              props.onEvent?.(ev);
            } catch {
              // Ignore malformed postMessage payloads
            }
          }}
        />
        <If when={!ready()}>
          <View class="absolute inset-0 z-10 items-center justify-center gap-3 bg-stage" style={{ pointerEvents: "none" }}>
            <Text class="text-sm text-stage-foreground/75">
              {initializationError() ? "播放器初始化失败，请重启应用后重试" : "正在准备播放…"}
            </Text>
            <If when={!initializationError()}>
              <ProgressBar indeterminate value={0} class="w-24" heightClass="h-0.5" />
            </If>
          </View>
        </If>
      </If>
    </View>
  );
}
