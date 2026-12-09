import { Text, View, colorScheme } from "nsh";
import { currentWindow } from "nsh/desktop";
import { Button as BaseButton } from "nsh/base";
import type { NavRoute } from "../types";
import {
  activeRoute,
  downloads,
  navigate,
  playerSession,
  settings,
  toggleQuickTheme,
} from "../store";
import { MOTION_CLASS } from "../motion";
import { GlassSurface, Icon, IconButton, Tab, Tabs, type IconName } from "../ui";
import { LiquidGlassBackdrop } from "../ui/LiquidGlass";

const NAV_ITEMS: Array<{ route: NavRoute; label: string; icon: IconName }> = [
  { route: "discover", label: "探索", icon: "home" },
  { route: "search", label: "搜索", icon: "search" },
  { route: "player", label: "正在播放", icon: "play" },
  { route: "live", label: "直播", icon: "tv" },
  { route: "history", label: "历史", icon: "history" },
  { route: "downloads", label: "缓存", icon: "download" },
  { route: "settings", label: "设置", icon: "settings" },
];

/**
 * Frameless floating Apple Liquid Glass top bar with spring-sliding nav indicator,
 * global Ctrl+K shortcut capsule, theme switch, and native Windows caption controls.
 */
export function FloatingNav(props: { onFocusSearch?: () => void }) {
  const win = currentWindow();
  const isDark = () =>
    settings().themeMode === "dark" ||
    (settings().themeMode === "system" && colorScheme() === "dark");
  const activeDownloads = () =>
    downloads().filter((d) => d.status === "downloading" || d.status === "queued").length;

  return (
    <View
      desktop={{ windowDrag: true }}
      class="h-16 w-full flex-row items-center gap-3 px-3"
    >
      {/* Left flexible drag region: balances the right column so the nav capsule stays centered when space allows */}
      <View desktop={{ windowDrag: true }} class="h-full min-w-2 flex-1" />

      {/* Center floating Apple Liquid Glass navigation capsule */}
      <View testID="floating-nav-center" class="shrink-0">
        <Tabs
          variant="glass"
          accessibilityLabel="主导航"
        >
        {NAV_ITEMS.map((item) => {
          const selected = () => activeRoute() === item.route;
          return (
            <Tab
              tone="glass"
              selected={selected()}
              icon={item.icon}
              iconSize={18}
              class="h-11 px-3"
              testID={`nav-tab-${item.route}`}
              onPress={() => navigate(item.route)}
            >
              <View class="flex-row items-center gap-1.5">
                <Text
                  class={`text-sm ${
                    selected()
                      ? "font-semibold text-foreground"
                      : "font-medium text-foreground/75 group-hover:text-foreground"
                  }`}
                >
                  {item.label}
                </Text>
                <If when={item.route === "player" && Boolean(playerSession()) && !selected()}>
                  <View class="size-1.5 rounded-full bg-foreground" />
                </If>
                <If when={item.route === "downloads" && activeDownloads() > 0}>
                  <View
                    class={`rounded-full px-1.5 py-0.25 ${
                      selected() ? "bg-primary-foreground/20" : "bg-foreground/12"
                    }`}
                  >
                    <Text
                      class={`text-xs font-mono ${
                        selected() ? "text-primary-foreground" : "text-foreground"
                      }`}
                    >
                      {String(activeDownloads())}
                    </Text>
                  </View>
                </If>
              </View>
            </Tab>
          );
        })}
      </Tabs>
      </View>

      {/* Right flexible column: drag area + utility capsules + native caption inset */}
      <View
        desktop={{ windowDrag: true }}
        class="h-full flex-1 flex-row items-center justify-end"
        style={{ paddingRight: win.titleBar().right }}
      >
        <View class="shrink-0 flex-row items-center gap-2">
          <BaseButton
            accessibilityLabel="全局搜索 Ctrl+K"
            testID="nav-quick-search"
            onPress={() => {
              navigate("search");
              props.onFocusSearch?.();
            }}
            class={`relative h-9 flex-row items-center gap-1.5 rounded-full px-3 ${MOTION_CLASS.controlPress}`}
          >
            <LiquidGlassBackdrop pill />
            <Icon name="search" size={13} color="foreground" />
            <Text class="font-mono text-xs text-foreground/80">Ctrl+K</Text>
          </BaseButton>

          <IconButton
            icon={isDark() ? "moon" : "sun"}
            variant="glass"
            size="lg"
            pill
            testID="nav-theme-toggle"
            accessibilityLabel="切换浅色或深色主题"
            onPress={toggleQuickTheme}
          />

          <If when={win.titleBar().right === 0}>
          <GlassSurface pill class="h-8 flex-row items-center px-1 gap-0.5">
            <View
              desktop={{ windowControl: "minimize" }}
              accessibilityLabel="最小化窗口"
              class="size-6 items-center justify-center rounded-full hover:bg-foreground/10"
            >
              <Icon name="minus" size={12} color="muted-foreground" />
            </View>
            <View
              desktop={{ windowControl: "maximize" }}
              accessibilityLabel="最大化或还原窗口"
              class="size-6 items-center justify-center rounded-full hover:bg-foreground/10"
            >
              <Icon name="maximize" size={11} color="muted-foreground" />
            </View>
            <View
              desktop={{ windowControl: "close" }}
              accessibilityLabel="关闭窗口"
              class="size-6 items-center justify-center rounded-full hover:bg-foreground/15"
            >
              <Icon name="x" size={12} color="muted-foreground" />
            </View>
          </GlassSurface>
          </If>
        </View>
      </View>
    </View>
  );
}
