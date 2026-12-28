import { Text, View, safeArea } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { TabBar, type TabBarItem } from "nsh/mobile";
import type { NavRoute } from "../types";
import { activeRoute, downloads, navigate } from "../store";
import { hapticSelection, isIOS } from "../platform";
import { GlassSurface, Icon, type IconName } from "../ui";

const MOBILE_TABS: Array<{ route: NavRoute; label: string; icon: IconName; sfSymbol: string }> = [
  { route: "discover", label: "探索", icon: "home", sfSymbol: "house" },
  { route: "search", label: "搜索", icon: "search", sfSymbol: "magnifyingglass" },
  { route: "live", label: "直播", icon: "tv", sfSymbol: "tv" },
  { route: "downloads", label: "缓存", icon: "download", sfSymbol: "arrow.down.circle" },
  { route: "settings", label: "设置", icon: "settings", sfSymbol: "gearshape" },
];

/**
 * Mobile bottom navigation bar:
 * - On iOS/Android: uses NSH's native `TabBar` (`UITabBar` with Liquid Glass on iOS 26 + SF Symbols).
 * - On desktop narrow preview (<768px): renders a floating Liquid Glass bottom dock with the same 5 tabs.
 */
export function MobileTabBar() {
  const activeDownloads = () =>
    downloads().filter((d) => d.status === "downloading" || d.status === "queued").length;

  const selectedIndex = () => {
    const cur = activeRoute();
    const idx = MOBILE_TABS.findIndex((t) => t.route === cur);
    if (idx >= 0) return idx;
    // History & Player keep Discover highlighted when reached from Discover/History
    return cur === "history" ? 0 : MOBILE_TABS.length;
  };

  const selectTab = (index: number) => {
    const tab = MOBILE_TABS[index];
    if (!tab) return;
    hapticSelection();
    navigate(tab.route);
  };

  const nativeItems = (): TabBarItem[] =>
    MOBILE_TABS.map((t) => ({
      title: t.label,
      icon: t.sfSymbol,
      badge: t.route === "downloads" && activeDownloads() > 0 ? String(activeDownloads()) : null,
    }));

  if (isIOS) {
    return (
      <View
        testID="mobile-tab-bar"
        class="w-full"
        style={{ paddingBottom: Math.max(0, safeArea().bottom > 0 ? 0 : 4) }}
      >
        <TabBar
          items={nativeItems()}
          selectedIndex={selectedIndex()}
          onChange={(e) => selectTab(e.index)}
          testID="ios-native-tabbar"
        />
      </View>
    );
  }

  return (
    <View
      testID="mobile-tab-bar"
      class="w-full px-3 pt-1"
      style={{ paddingBottom: Math.max(10, safeArea().bottom + 6) }}
    >
      <GlassSurface pill strength="strong" class="h-14 w-full flex-row items-center justify-around px-2">
        {MOBILE_TABS.map((tab, idx) => {
          const active = () => selectedIndex() === idx;
          return (
            <BaseButton
              testID={`mobile-tab-${tab.route}`}
              accessibilityLabel={tab.label}
              onPress={() => selectTab(idx)}
              class={`h-11 flex-1 flex-col items-center justify-center gap-0.5 rounded-full ${
                active() ? "bg-foreground/12" : ""
              }`}
            >
              <View class="relative items-center justify-center">
                <Icon name={tab.icon} size={18} color={active() ? "foreground" : "muted-foreground"} />
                <If when={tab.route === "downloads" && activeDownloads() > 0}>
                  <View class="absolute -right-2.5 -top-1 min-w-4 items-center justify-center rounded-full bg-primary px-1">
                    <Text class="text-[9px] font-bold text-primary-foreground">
                      {String(activeDownloads())}
                    </Text>
                  </View>
                </If>
              </View>
              <Text class={`text-[10px] ${active() ? "font-semibold text-foreground" : "text-muted-foreground"}`}>
                {tab.label}
              </Text>
            </BaseButton>
          );
        })}
      </GlassSurface>
    </View>
  );
}
