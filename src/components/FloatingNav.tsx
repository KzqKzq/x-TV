import { glassHover, glassPressed, tabularNumsStyle } from "../ui/glass";
import { createTravelLens } from "../ui/travelLens";
import { Text, View, colorScheme, signal, windowSize } from "nsh";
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
import { MOTION_CLASS, springTransformStyle } from "../motion";
import { isMobile } from "../platform";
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
  const lens = createTravelLens(activeRoute, key => { const item = NAV_ITEMS.find(i => i.route === key); if(item) navigate(item.route); });
  const win = currentWindow();
  const compact = () => windowSize().width < 1100;
  const closeHovered = signal(false);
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
          lens={lens}
          variant="glass"
          accessibilityLabel="主导航"
        >
        {NAV_ITEMS.map((item) => {
          const selected = () => activeRoute() === item.route;
          return (
            <Tab
              onMeasure={bounds => lens.measure(item.route, bounds)}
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
                      style={tabularNumsStyle}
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
        style={{ minWidth: (compact() ? 192 : 244) + win.titleBar().right, paddingRight: win.titleBar().right }}
      >
        <View class="shrink-0 flex-row items-center gap-2">
          <BaseButton
            accessibilityLabel="全局搜索 Ctrl+K"
            style={springTransformStyle()}
            hoverStyle={glassHover}
            activeStyle={glassPressed}
            testID="nav-quick-search"
            onPress={() => {
              navigate("search");
              props.onFocusSearch?.();
            }}
            class={`relative h-9 flex-row items-center rounded-full ${compact() ? "w-9 justify-center" : "gap-1.5 px-3"} ${MOTION_CLASS.controlPress}`}
          >
            <LiquidGlassBackdrop pill />
            <Icon name="search" size={compact() ? 16 : 13} color="foreground" />
            <If when={!compact()}>
              <Text class="font-mono text-xs text-foreground/80">Ctrl+K</Text>
            </If>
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

          <If when={!isMobile && win.titleBar().left === 0 && win.titleBar().right === 0}>
          <GlassSurface pill class="h-9 flex-row items-center gap-0.5 px-1">
            <View
              style={springTransformStyle()}
              hoverStyle={glassHover}
              activeStyle={glassPressed}
              desktop={{ windowControl: "minimize" }}
              testID="window-control-minimize"
              accessibilityLabel="最小化窗口"
              class="size-7 items-center justify-center rounded-full hover:bg-foreground/15 active:bg-foreground/25"
            >
              <Icon name="minus" size={13} color="foreground" />
            </View>
            <View
              style={springTransformStyle()}
              hoverStyle={glassHover}
              activeStyle={glassPressed}
              desktop={{ windowControl: "maximize" }}
              testID="window-control-maximize"
              accessibilityLabel="最大化或还原窗口"
              class="size-7 items-center justify-center rounded-full hover:bg-foreground/15 active:bg-foreground/25"
            >
              <Icon
                name={win.state()?.mode === "maximized" ? "minimize" : "maximize"}
                size={11}
                color="foreground"
              />
            </View>
            <View
              style={springTransformStyle()}
              hoverStyle={glassHover}
              activeStyle={glassPressed}
              desktop={{ windowControl: "close" }}
              testID="window-control-close"
              accessibilityLabel="关闭窗口"
              onMouseEnter={() => closeHovered.set(true)}
              onMouseLeave={() => closeHovered.set(false)}
              class="size-7 items-center justify-center rounded-full hover:bg-destructive active:bg-destructive/80"
            >
              <Icon
                name="x"
                size={13}
                color={closeHovered() ? "destructive-foreground" : "foreground"}
              />
            </View>
          </GlassSurface>
          </If>
        </View>
      </View>
    </View>
  );
}
