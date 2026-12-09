import { View, cleanup, colorScheme, computed, effect, keymap } from "nsh";
import { currentWindow, type WindowMode } from "nsh/desktop";
import { checkForAppUpdates } from "./services/updater";
import {
  activeRoute,
  applyThemePreference,
  initStore,
  jumpPreviousLiveChannel,
  navigate,
  playerSession,
  settings,
  stepLiveChannel,
} from "./store";
import { FloatingNav } from "./components/FloatingNav";
import { DetailSheet } from "./components/DetailSheet";
import { DiscoverPage } from "./pages/DiscoverPage";
import { SearchPage } from "./pages/SearchPage";
import { PlayerPage } from "./pages/PlayerPage";
import { LivePage } from "./pages/LivePage";
import { HistoryPage } from "./pages/HistoryPage";
import { DownloadsPage } from "./pages/DownloadsPage";
import { SettingsPage } from "./pages/SettingsPage";
import { Toaster } from "./ui";
import { UpdateModal } from "./components/UpdateModal";

/** Root desktop view rendered inside Window; reusable directly in headless `nsh test` suites. */
export function LibreTvRoot() {
  void initStore();
  effect(() => applyThemePreference(settings().themeMode));
  const win = currentWindow();
  const fullscreen = computed(() => win.state()?.mode === "fullScreen");
  let previousMode: WindowMode = "normal";
  // Track non-fullscreen window mode reactively so native F11 entry also restores accurately on Esc.
  effect(() => {
    const mode = win.state()?.mode;
    if (mode === "normal" || mode === "maximized") {
      previousMode = mode;
    }
  });
  const toggleFullscreen = () => {
    if (fullscreen()) win.setMode(previousMode);
    else {
      previousMode = win.state()?.mode === "maximized" ? "maximized" : "normal";
      win.setMode("fullScreen");
    }
  };
  const exitFullscreen = () => {
    if (fullscreen()) win.setMode(previousMode);
  };
  // NSH reserves F11 for its native fullscreen action; binding it throws on Windows.
  const unbindEscape = keymap.bind("Escape", exitFullscreen);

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
  });

  return (
    <View class="relative flex-1 bg-background">
      {/* Ambient monochrome light pools: give the glass something to bend even over empty canvas. */}
      <View
        class="absolute inset-0"
        style={{
          pointerEvents: "none",
          backgroundImage:
            colorScheme() === "dark"
              ? "radial-gradient(circle at 22% 0%, rgba(255,255,255,0.10), transparent 42%), radial-gradient(circle at 80% 8%, rgba(255,255,255,0.07), transparent 38%)"
              : "radial-gradient(circle at 22% 0%, rgba(0,0,0,0.07), transparent 42%), radial-gradient(circle at 80% 8%, rgba(0,0,0,0.05), transparent 38%)",
        }}
      />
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

      {/* Top floating Apple Liquid Glass navigation capsule */}
      <View class="absolute inset-x-0 top-0 z-30" style={{ display: fullscreen() || (activeRoute() === "player" && Boolean(playerSession())) ? "none" : "flex" }}>
        <FloatingNav />
      </View>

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
