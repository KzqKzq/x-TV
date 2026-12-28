import { sceneWgsl, searchSceneVisible } from "./ui/glassScene";
import { Shader, shadersAvailable, platform, reduceMotion, View, cleanup, colorScheme, computed, effect, keymap, signal } from "nsh";
import { currentWindow, type WindowMode } from "nsh/desktop";
import { BackHandler } from "nsh/mobile";
import { checkForAppUpdates } from "./services/updater";
import {
  activeRoute,
  searchGroups,
  searchLoading,
  searchHistory,
  applyThemePreference,
  initStore,
  jumpPreviousLiveChannel,
  navigate,
  playerSession,
  settings,
  stepLiveChannel,
} from "./store";
import { FloatingNav } from "./components/FloatingNav";
import { MobileTabBar } from "./components/MobileTabBar";
import { isMobile, isMobileLayout } from "./platform";
import { pageScrollY, resetPageScroll, springTransformStyle } from "./motion";
import { DetailSheet } from "./components/DetailSheet";
import { DiscoverPage } from "./pages/DiscoverPage";
import { SearchPage } from "./pages/SearchPage";
import { PlayerPage } from "./pages/PlayerPage";
import { LivePage } from "./pages/LivePage";
import { HistoryPage } from "./pages/HistoryPage";
import { DownloadsPage } from "./pages/DownloadsPage";
import { SettingsPage, mobileSettingsSubpage, popMobileSettingsSubpage } from "./pages/SettingsPage";
import { Toaster } from "./ui";
import { dismissTopDialog } from "./ui/Dialog";
import { UpdateModal } from "./components/UpdateModal";

/** Root desktop view rendered inside Window; reusable directly in headless `nsh test` suites. */
export function LibreTvRoot() {
  void initStore();
  effect(() => applyThemePreference(settings().themeMode));
  const showSearchCanvas = computed(() => activeRoute() === "search" && colorScheme() === "light" && shadersAvailable() && !reduceMotion() && platform.os !== "android");
  // Scrollable results and posters need the live captured window behind them.
  effect(() => searchSceneVisible.set(showSearchCanvas() && !searchLoading() && !searchGroups().length && !searchHistory().length));
  const win = currentWindow();
  const mobileFullscreen = signal(false);
  const fullscreen = computed(() => (isMobile ? mobileFullscreen() : win.state()?.mode === "fullScreen"));
  effect(() => {
    const route = activeRoute();
    resetPageScroll();
    if (isMobile) mobileFullscreen.set(false);
    if (route !== "settings") mobileSettingsSubpage.set(null);
  });
  let previousMode: WindowMode = "normal";
  // Track non-fullscreen window mode reactively so native F11 entry also restores accurately on Esc.
  effect(() => {
    if (isMobile) return;
    const mode = win.state()?.mode;
    if (mode === "normal" || mode === "maximized") {
      previousMode = mode;
    }
  });
  const toggleFullscreen = () => {
    if (isMobile) {
      mobileFullscreen.set(!mobileFullscreen());
      return;
    }
    if (fullscreen()) win.setMode(previousMode);
    else {
      previousMode = win.state()?.mode === "maximized" ? "maximized" : "normal";
      win.setMode("fullScreen");
    }
  };
  const exitFullscreen = () => {
    if (isMobile) {
      if (mobileFullscreen()) mobileFullscreen.set(false);
      return;
    }
    if (fullscreen()) win.setMode(previousMode);
  };
  // NSH reserves F11 for its native fullscreen action; binding it throws on Windows.
  const unbindEscape = keymap.bind("Escape", () => {
    if (dismissTopDialog()) return;
    exitFullscreen();
  });

  // Android hardware / gesture back button support
  const unbindAndroidBack = isMobile
    ? BackHandler.on("press", () => {
        if (dismissTopDialog()) return true;
        if (fullscreen()) {
          exitFullscreen();
          return true;
        }
        if (activeRoute() === "settings" && popMobileSettingsSubpage()) {
          return true;
        }
        if (activeRoute() !== "discover") {
          navigate("discover");
          return true;
        }
        return false;
      })
    : () => {};

  // Global keyboard shortcuts matching LibreTV Windows UX specification
  const unbindSearch = keymap.bind("Mod+k", () => navigate("search"));
  const unbindPrevCh = keymap.bind("Up", () => {
    if (activeRoute() === "live") stepLiveChannel(-1);
  });
  const unbindNextCh = keymap.bind("Down", () => {
    if (activeRoute() === "live") stepLiveChannel(1);
  });
  const unbindBackCh = keymap.bind("Backspace", () => {
    if (activeRoute() === "live") jumpPreviousLiveChannel();
  });

  const updateTimer = setTimeout(() => {
    if (settings().autoCheckUpdates !== false) {
      void checkForAppUpdates({ quiet: true });
    }
  }, 1500);

  cleanup(() => {
    clearTimeout(updateTimer);
    unbindSearch();
    unbindPrevCh();
    unbindNextCh();
    unbindBackCh();
    unbindEscape();
    unbindAndroidBack();
  });

  return (
    <View class="relative flex-1 bg-background">
      {/* Ambient monochrome light pools: give the glass something to bend even over empty canvas. */}
      <View
        class="absolute inset-0"
        style={{
          pointerEvents: "none",
          backgroundImage:
            activeRoute() === "settings" ? undefined : colorScheme() === "dark"
              ? "radial-gradient(circle at 22% 0%, rgba(255,255,255,0.10), transparent 42%), radial-gradient(circle at 80% 8%, rgba(255,255,255,0.07), transparent 38%)"
              : "radial-gradient(ellipse at 12% 2%, rgba(147,181,215,0.46), transparent 54%), radial-gradient(ellipse at 90% 20%, rgba(178,168,205,0.34), transparent 48%), linear-gradient(124deg, transparent 22%, rgba(110,162,206,0.34) 30%, rgba(91,139,184,0.66) 31%, rgba(241,251,255,0.98) 31.3%, rgba(177,210,232,0.55) 36%, transparent 45%, rgba(162,151,195,0.44) 62%, rgba(246,241,255,0.94) 62.4%, transparent 74%)",
        }}
      />
      <If when={showSearchCanvas()}>
        <Shader class="absolute inset-0" style={{ pointerEvents: "none" }} source={sceneWgsl + "fn shade(uv: vec2f) -> vec4f { return vec4f(scene(uv),1.0); }"} />
      </If>
      {/* Main active route view (fills entire borderless canvas) */}
      <View class="flex-1">
        <If when={activeRoute() === "discover"}>
          <DiscoverPage />
        </If>
        <If when={activeRoute() === "search"}>
          <SearchPage />
        </If>
        <If when={activeRoute() === "player"}>
          <PlayerPage fullscreen={fullscreen()} onToggleFullscreen={toggleFullscreen} onExitFullscreen={exitFullscreen} />
        </If>
        <If when={activeRoute() === "live"}>
          <LivePage fullscreen={fullscreen()} onToggleFullscreen={toggleFullscreen} onExitFullscreen={exitFullscreen} />
        </If>
        <If when={activeRoute() === "history"}>
          <HistoryPage />
        </If>
        <If when={activeRoute() === "downloads"}>
          <DownloadsPage />
        </If>
        <If when={activeRoute() === "settings"}>
          <SettingsPage />
        </If>
      </View>

      {/* Top floating Apple Liquid Glass navigation capsule on desktop */}
      <If when={!isMobileLayout()}>
        <View class="absolute inset-x-0 top-0 z-30" style={{ display: fullscreen() || (activeRoute() === "player" && Boolean(playerSession())) ? "none" : "flex" }}>
          <View
            class="absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-background/85 via-background/35 to-transparent"
            style={{
              pointerEvents: "none",
              opacity: Math.min(1, pageScrollY() / 48),
              ...springTransformStyle(380, 38),
            }}
          />
          <FloatingNav />
        </View>
      </If>

      {/* Bottom native iOS TabBar / mobile dock */}
      <If when={isMobileLayout() && !fullscreen() && !(activeRoute() === "player" && Boolean(playerSession()))}>
        <View class="absolute inset-x-0 bottom-0 z-30">
          <MobileTabBar />
        </View>
      </If>

      {/* Floating Detail Sheet, Update Popup & Global Toasts */}
      <DetailSheet />
      <UpdateModal />
      <Toaster />
    </View>
  );
}

/** Windows Desktop entry configured by nsh.json `window` settings. */
export default function App() {
  return <LibreTvRoot />;
}
