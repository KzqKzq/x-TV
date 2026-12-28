import type { JSX } from "nsh";
import { Clipboard, Scroll, Text, View, effect, signal } from "nsh";
import { Button as BaseButton } from "nsh/base";
import {
  addCustomVodSource,
  exportUserBackupJson,
  importSubscriptionByText,
  importSubscriptionByUrl,
  importUserBackupJson,
  isProbingSources,
  probeAllSources,
  removeVodSource,
  resetAllSourcesHealth,
  serverSync,
  settings,
  sources,
  toggleSourceEnabled,
  triggerServerSync,
  updateServerSync,
  updateSettings,
} from "../store";
import { testLibreTvServer } from "../services/serverSync";
import { normalizeSubscriptionUrl } from "../services/subscription";
import {
  PROJECT_HOMEPAGE,
  checkForAppUpdates,
  getAppVersion,
  lastUpdateStatusText,
  openProjectHomepage,
  openUpdateReleasePage,
  openUpstreamHomepage,
  updateChecking,
} from "../services/updater";
import { createPageMotion, layoutEase, updatePageScroll } from "../motion";
import { hapticSelection, isMobileLayout, pageBottomInset, pageTopInset } from "../platform";
import {
  Badge,
  Button,
  Dialog,
  Icon,
  IconButton,
  Input,
  Select,
  Surface,
  Switch,
  Tab,
  Tabs,
  showToast,
  type IconName,
} from "../ui";

const sections = [
  ["general", "通用", "sliders"],
  ["sources", "片源", "layers"],
  ["network", "网络与同步", "server"],
  ["data", "导入与备份", "folderOpen"],
  ["about", "关于", "activity"],
] as const;

export type SettingsSectionId = typeof sections[number][0];

/** Active drill-down subpage on mobile Android/iOS Settings (`null` = native grouped Settings home list). */
export const mobileSettingsSubpage = signal<SettingsSectionId | null>(null);

/** Pops mobile Settings subpage back to root list; returns true if handled (used by Android BackHandler). */
export function popMobileSettingsSubpage(): boolean {
  if (mobileSettingsSubpage() !== null) {
    layoutEase();
    mobileSettingsSubpage.set(null);
    return true;
  }
  return false;
}

const MOBILE_SECTION_TITLES: Record<SettingsSectionId, string> = {
  general: "通用与播放",
  sources: "点播片源管理",
  network: "网络与同步",
  data: "导入与备份",
  about: "关于与更新",
};

function SettingRow(props: { label: string; last?: boolean; children: JSX.Element }) {
  return (
    <View class={`min-h-14 flex-row items-center justify-between gap-4 ${props.last ? "" : "border-b border-border"}`}>
      <Text class="text-sm text-foreground">{props.label}</Text>
      {props.children}
    </View>
  );
}

function MobileSettingsCategoryRow(props: {
  id: SettingsSectionId;
  title: string;
  subtitle: string;
  icon: IconName;
  last?: boolean;
  onPress: () => void;
}) {
  return (
    <BaseButton
      testID={`settings-tab-${props.id}`}
      accessibilityLabel={props.title}
      onPress={props.onPress}
      class={`w-full flex-row items-center gap-3.5 px-4 py-3.5 text-left active:bg-muted/70 ${
        props.last ? "" : "border-b border-border/60"
      }`}
    >
      <View class="size-9 shrink-0 items-center justify-center rounded-full bg-muted">
        <Icon name={props.icon} size={18} color="foreground" />
      </View>
      <View class="min-w-0 flex-1 gap-0.5">
        <Text class="text-sm font-semibold text-foreground">{props.title}</Text>
        <Text class="line-clamp-1 text-xs text-muted-foreground">{props.subtitle}</Text>
      </View>
      <Icon name="chevronRight" size={16} color="muted-foreground" />
    </BaseButton>
  );
}

/** Settings, Dual Connection Mode (Local + Optional LibreTV Server Sync), and VOD Source Health Manager. */
export function SettingsPage() {
  const section = signal<typeof sections[number][0]>("general");
  const pageMotion = createPageMotion();
  const subUrlInput = signal("");
  const subJsonInput = signal("");
  const importingSub = signal(false);

  const managingSources = signal(false);
  const addSourceOpen = signal(false);
  const newSrcName = signal("");
  const newSrcUrl = signal("");

  const backupModalMode = signal<"export" | "import" | null>(null);
  const backupText = signal("");
  const testingServer = signal(false);

  effect(() => {
    void pageMotion.play("fadeInUp", { duration: 220 });
  });

  const importSmartPayload = async (preferred: "url" | "json") => {
    const urlRaw = subUrlInput().trim();
    const jsonRaw = subJsonInput().trim();
    const chosen = preferred === "url" ? (urlRaw || jsonRaw) : (jsonRaw || urlRaw);
    const fromUrlBox = preferred === "url" ? Boolean(urlRaw) : !jsonRaw && Boolean(urlRaw);

    if (!chosen) {
      showToast("请先输入订阅地址或粘贴 JSON 内容", { tone: "warning" });
      return;
    }

    const detectedUrl = normalizeSubscriptionUrl(chosen);
    if (detectedUrl) {
      importingSub.set(true);
      try {
        const msg = await importSubscriptionByUrl(detectedUrl);
        if (fromUrlBox) subUrlInput.set("");
        else subJsonInput.set("");
        showToast(msg, { tone: "success" });
      } catch (err) {
        showToast(err instanceof Error ? err.message : "订阅拉取失败", { tone: "error" });
      } finally {
        importingSub.set(false);
      }
      return;
    }

    try {
      const msg = importSubscriptionByText(chosen);
      if (fromUrlBox) subUrlInput.set("");
      else subJsonInput.set("");
      showToast(msg, { tone: "success" });
    } catch (err) {
      showToast(err instanceof Error ? err.message : "JSON 解析失败", { tone: "error" });
    }
  };

  const handleImportUrl = () => importSmartPayload("url");
  const handleImportText = () => importSmartPayload("json");

  const handleTestServer = async () => {
    testingServer.set(true);
    try {
      const res = await testLibreTvServer(serverSync());
      showToast(res.message, { tone: res.ok ? "success" : "error" });
    } finally {
      testingServer.set(false);
    }
  };

  const openMobileSection = (id: SettingsSectionId) => {
    hapticSelection();
    layoutEase();
    section.set(id);
    mobileSettingsSubpage.set(id);
  };

  const activeSection = (): SettingsSectionId | null =>
    isMobileLayout() ? mobileSettingsSubpage() : section();

  const themeLabel = () => {
    const mode = settings().themeMode;
    return mode === "dark" ? "深色主题" : mode === "light" ? "浅色主题" : "跟随系统";
  };

  const enabledSourceCount = () => sources().filter((s) => s.enabled).length;

  return (
    <Scroll class="flex-1 w-full" style={pageMotion.style} onScroll={(e) => updatePageScroll(e.offset.y)}>
      <View
        class={`mx-auto w-full max-w-5xl ${isMobileLayout() ? "px-4 gap-5" : "px-8 gap-6"}`}
        style={{ paddingTop: pageTopInset(), paddingBottom: pageBottomInset() }}
      >
        {/* Header: Desktop title OR Mobile Android Material 3 Top App Bar */}
        <If
          when={isMobileLayout() && mobileSettingsSubpage() !== null}
          else={
            <Text style={{ letterSpacing: -0.3 }} class={`${isMobileLayout() ? "text-2xl font-bold" : "text-xl font-semibold"} text-foreground`}>
              设置
            </Text>
          }
        >
          <View class="flex-row items-center gap-2">
            <IconButton
              icon="chevronLeft"
              variant="ghost"
              pill
              size="md"
              testID="settings-mobile-back"
              accessibilityLabel="返回设置列表"
              onPress={() => popMobileSettingsSubpage()}
            />
            <Text style={{ letterSpacing: -0.2 }} class="text-lg font-semibold text-foreground">
              {MOBILE_SECTION_TITLES[mobileSettingsSubpage() ?? "general"]}
            </Text>
          </View>
        </If>

        {/* Mobile Android Native Grouped Settings Home List (replaces clipped horizontal tabs) */}
        <If when={isMobileLayout() && mobileSettingsSubpage() === null}>
          <View testID="settings-mobile-home" class="gap-5">
            <View class="gap-2">
              <Text class="px-1 text-xs font-medium text-muted-foreground">播放与片源</Text>
              <View class="overflow-hidden rounded-2xl border border-border/80 bg-card">
                <MobileSettingsCategoryRow
                  id="general"
                  title="通用与播放"
                  subtitle={`${themeLabel()} · ${settings().adFilterEnabled ? "去广告已开" : "去广告已关"}`}
                  icon="sliders"
                  onPress={() => openMobileSection("general")}
                />
                <MobileSettingsCategoryRow
                  id="sources"
                  title="点播片源管理"
                  subtitle={`已启用 ${enabledSourceCount()} / ${sources().length} 个片源 · 测速与添加`}
                  icon="layers"
                  last
                  onPress={() => openMobileSection("sources")}
                />
              </View>
            </View>

            <View class="gap-2">
              <Text class="px-1 text-xs font-medium text-muted-foreground">连接与数据</Text>
              <View class="overflow-hidden rounded-2xl border border-border/80 bg-card">
                <MobileSettingsCategoryRow
                  id="network"
                  title="网络代理与同步"
                  subtitle={`${settings().upstreamProxy.trim() ? "已配置代理" : "直连模式"} · ${serverSync().enabled ? "云同步已开" : "同步未启用"}`}
                  icon="server"
                  onPress={() => openMobileSection("network")}
                />
                <MobileSettingsCategoryRow
                  id="data"
                  title="导入订阅与备份"
                  subtitle="TVBox / LibreTV 订阅导入、JSON 导出与恢复"
                  icon="folderOpen"
                  last
                  onPress={() => openMobileSection("data")}
                />
              </View>
            </View>

            <View class="gap-2">
              <Text class="px-1 text-xs font-medium text-muted-foreground">应用</Text>
              <View class="overflow-hidden rounded-2xl border border-border/80 bg-card">
                <MobileSettingsCategoryRow
                  id="about"
                  title="关于与检查更新"
                  subtitle={`x-TV v${getAppVersion().version} (Build ${getAppVersion().build})`}
                  icon="activity"
                  last
                  onPress={() => openMobileSection("about")}
                />
              </View>
            </View>
          </View>
        </If>

        <If when={!isMobileLayout() || mobileSettingsSubpage() !== null}>
        <View class={isMobileLayout() ? "flex-col gap-5" : "flex-row items-start gap-10"}>
          <If when={!isMobileLayout()}>
            <Tabs
              orientation="vertical"
              variant="glass"
              accessibilityLabel="设置分区"
              class="w-44"
            >
              {sections.map(([id, title, icon]) => (
                <Tab
                  icon={icon}
                  iconSize={16}
                  tone="glass"
                  testID={`settings-tab-${id}`}
                  selected={section() === id}
                  onPress={() => section.set(id)}
                  class="h-10 w-full justify-start gap-3 px-4 rounded-full"
                >
                  <Text class={section() === id ? "text-sm font-semibold text-foreground" : "text-sm text-muted-foreground"}>{title}</Text>
                </Tab>
              ))}
            </Tabs>
          </If>
          <View class="flex-1 min-w-0 gap-5">
            <If when={activeSection() === "general"}>
              <View class={isMobileLayout() ? "rounded-2xl border border-border/80 bg-card px-4 py-1" : "gap-1"}>
                <SettingRow label="主题">
                  <Select
                    class="w-36"
                    value={settings().themeMode}
                    items={[
                      { value: "system", title: "跟随系统" },
                      { value: "dark", title: "深色" },
                      { value: "light", title: "浅色" },
                    ]}
                    onChange={(val) => {
                      if (val === "system" || val === "light" || val === "dark") {
                        updateSettings({ themeMode: val });
                      }
                    }}
                  />
                </SettingRow>
                <SettingRow label="过滤 HLS 广告">
                  <Switch accessibilityLabel="过滤 HLS 广告" checked={settings().adFilterEnabled}
                    onChange={(checked) => updateSettings({ adFilterEnabled: checked })} />
                </SettingRow>
                <SettingRow label="自动跳过片头片尾">
                  <Switch accessibilityLabel="自动跳过片头片尾" checked={settings().autoSkipIntroOutro}
                    onChange={(checked) => updateSettings({ autoSkipIntroOutro: checked })} />
                </SettingRow>
                <SettingRow label="优先使用最快片源">
                  <Switch accessibilityLabel="优先使用最快片源" checked={settings().autoSwitchFastestSource}
                    onChange={(checked) => updateSettings({ autoSwitchFastestSource: checked })} />
                </SettingRow>
                <SettingRow label="启动时检查更新" last={isMobileLayout()}>
                  <Switch accessibilityLabel="启动时检查更新" checked={settings().autoCheckUpdates !== false}
                    onChange={(checked) => updateSettings({ autoCheckUpdates: checked })} />
                </SettingRow>
              </View>
            </If>
            <If when={activeSection() === "network"}>
              <View class="gap-4">
                <Text class="text-sm font-semibold text-foreground">网络代理</Text>
                <Input value={settings().upstreamProxy} onChange={(v) => updateSettings({ upstreamProxy: v })}
                  placeholder="HTTP / SOCKS5 地址，留空直连" clearable />
                <SettingRow label="同步到 LibreTV">
                  <Switch testID="settings-sync" accessibilityLabel="同步到 LibreTV" checked={serverSync().enabled}
                    onChange={(enabled) => updateServerSync({ enabled })} />
                </SettingRow>
                <If when={serverSync().enabled}>
                  <Input
                    value={serverSync().serverUrl}
                    onChange={(v) => updateServerSync({ serverUrl: v })}
                    placeholder="服务器地址"
                  />

                  <Input
                    value={serverSync().authPassword}
                    onChange={(v) => updateServerSync({ authPassword: v })}
                    placeholder="访问密码（选填）"
                    masked
                  />

                  <View class="flex-row items-center gap-2">
                    <Button
                      size="sm"
                      pill
                      variant="outline"
                      loading={testingServer()}
                      onPress={() => void handleTestServer()}
                    >
                      测试连接
                    </Button>
                    <Button
                      size="sm"
                      pill
                      variant="primary"
                      onPress={() => void triggerServerSync()}
                    >
                      立即同步
                    </Button>
                  </View>
                </If>
              </View>
            </If>
            <If when={activeSection() === "about"}>
              <View testID="settings-about-card" class="gap-4">
                <View class="flex-row items-center justify-between">
                  <View class="gap-1">
                    <Text class="text-xl font-semibold text-foreground">x-TV</Text>
                    <Text class="text-xs text-muted-foreground">{`v${getAppVersion().version} (Build ${getAppVersion().build})`}</Text>
                  </View>
                  <Button pill variant="primary" loading={updateChecking()} testID="settings-check-update-btn"
                    onPress={() => void checkForAppUpdates({ quiet: false })}>检查更新</Button>
                </View>
                <If when={lastUpdateStatusText()}>
                  {(status) => <Text class="text-xs text-muted-foreground">{status()}</Text>}
                </If>
                <If when={settings().skippedUpdateVersion}>
                  {(version) => (
                    <SettingRow label={`已跳过 v${version()}`}>
                      <Button pill size="sm" onPress={() => updateSettings({ skippedUpdateVersion: undefined })}>恢复提醒</Button>
                    </SettingRow>
                  )}
                </If>
                <View class="flex-row flex-wrap gap-2">
                  <Button pill size="sm" onPress={() => void openUpdateReleasePage()}>版本记录</Button>
                  <Button pill size="sm" testID="settings-open-repo-btn" onPress={() => void openProjectHomepage()}>项目主页</Button>
                  <Button pill size="sm" onPress={async () => {
                    await Clipboard.writeText(PROJECT_HOMEPAGE);
                    showToast("已复制项目地址", { tone: "success" });
                  }}>复制地址</Button>
                  <Button pill size="sm" onPress={() => void openUpstreamHomepage()}>致谢 LibreTV</Button>
                </View>
              </View>
            </If>
            <If when={activeSection() === "data"}>
              <Surface plain class="gap-3.5">
                <Text class="text-sm font-semibold text-foreground">导入订阅</Text>
                <View class="flex-row items-center gap-2.5">
                  <Input
                    value={subUrlInput()}
                    onChange={(v) => subUrlInput.set(v)}
                    placeholder="订阅地址（LibreTV / TVBox / Catalog）"
                    clearable
                    class="flex-1"
                  />
                  <Button
                    variant="primary"
                    pill
                    loading={importingSub()}
                    onPress={() => void handleImportUrl()}
                  >
                    导入
                  </Button>
                </View>

                <Input
                  value={subJsonInput()}
                  onChange={(v) => subJsonInput.set(v)}
                  placeholder="或粘贴订阅 JSON"
                  multiline
                />
                <View class="flex-row flex-wrap items-center justify-between gap-2">
                  <Button size="sm" pill variant="outline" loading={importingSub()} onPress={() => void handleImportText()}>
                    导入 JSON
                  </Button>
                  <View class="flex-row items-center gap-2">
                    <Button
                      size="sm"
                      pill
                      variant="outline"
                      icon="copy"
                      onPress={() => {
                        backupText.set(exportUserBackupJson());
                        backupModalMode.set("export");
                      }}
                    >
                      导出备份
                    </Button>
                    <Button
                      size="sm"
                      pill
                      variant="outline"
                      onPress={() => {
                        backupText.set("");
                        backupModalMode.set("import");
                      }}
                    >
                      恢复备份
                    </Button>
                  </View>
                </View>
              </Surface>
            </If>
            <If when={activeSection() === "sources"}>
              <Surface plain class="gap-4">
                <View class="flex-row flex-wrap items-center justify-between gap-3">
                  <View class="flex-row items-center gap-2.5">
                    <Text class="text-sm font-semibold text-foreground">
                      {`点播片源 (${sources().length})`}
                    </Text>
                  </View>

                  <View class="flex-row flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      pill
                      variant="outline"
                      icon="activity"
                      loading={isProbingSources()}
                      testID="settings-probe-sources"
                      onPress={() => void probeAllSources()}
                    >
                      全部测速
                    </Button>
                    <If when={managingSources()}>
                      <Button size="sm" pill variant="ghost" onPress={resetAllSourcesHealth}>重置状态</Button>
                    </If>
                    <Button size="sm" pill testID="settings-manage" onPress={() => managingSources.set(!managingSources())}>
                      {managingSources() ? "完成" : "管理"}
                    </Button>
                    <Button
                      size="sm"
                      pill
                      variant="primary"
                      icon="plus"
                      testID="settings-add-source-btn"
                      onPress={() => addSourceOpen.set(true)}
                    >
                      添加片源
                    </Button>
                  </View>
                </View>

                <View testID="settings-sources-container" class="w-full">
                  <Scroll class={isMobileLayout() ? "w-full" : "max-h-[420px] w-full"}>
                    <View class="gap-2 pr-1">
                      {sources().map((src) => {
                        const healthLabel =
                          src.health === "healthy"
                            ? `${src.latencyMs ?? 0} ms`
                            : src.health === "degraded"
                              ? "异常冷却"
                              : src.health === "disabled"
                                ? "连续超时"
                                : "未测";

                        return (
                          <View
                            class="flex-row items-center justify-between gap-3 border-b border-border py-2.5"
                          >
                            <View class="flex-1 flex-row items-center gap-3">
                              <Switch
                                checked={src.enabled}
                                accessibilityLabel={`启用 ${src.name}`}
                                onChange={(checked) => toggleSourceEnabled(src.id, checked)}
                              />
                              <View class="flex-1 gap-0.5">
                                <Text class="text-sm text-foreground">{src.name}</Text>
                                <If when={managingSources()}>
                                  <Text class="line-clamp-1 font-mono text-xs text-muted-foreground">
                                    {src.baseUrl}
                                  </Text>
                                </If>
                              </View>
                            </View>

                            <View class="flex-row items-center gap-2">
                              <If when={src.health !== "unknown"}>
                                <Badge variant={src.health === "healthy" ? "success" : "warning"} label={healthLabel} />
                              </If>
                              <If when={managingSources()}>
                                <Button
                                  size="xs"
                                  pill
                                  variant="ghost"
                                  icon="trash"
                                  onPress={() => removeVodSource(src.id)}
                                >
                                  移除
                                </Button>
                              </If>
                            </View>
                          </View>
                        );
                      })}
                    </View>
                  </Scroll>
                </View>
              </Surface>
            </If>
          </View>
        </View>
        </If>
      </View>

      {/* Add Custom Source Modal */}
      <Dialog solid
        open={addSourceOpen()}
        onClose={() => addSourceOpen.set(false)}
        title="添加片源"
        footer={
          <View class="flex-row gap-2">
            <Button variant="ghost" pill onPress={() => addSourceOpen.set(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              pill
              onPress={() => {
                try {
                  addCustomVodSource(newSrcName(), newSrcUrl());
                  newSrcName.set("");
                  newSrcUrl.set("");
                  addSourceOpen.set(false);
                  showToast("已添加自定义点播源", { tone: "success" });
                } catch (err) {
                  showToast(err instanceof Error ? err.message : "添加失败", { tone: "error" });
                }
              }}
            >
              添加
            </Button>
          </View>
        }
      >
        <View class="gap-3">
          <Input
            value={newSrcName()}
            onChange={(v) => newSrcName.set(v)}
            placeholder="片源名称"
          />
          <Input
            value={newSrcUrl()}
            onChange={(v) => newSrcUrl.set(v)}
            placeholder="Apple CMS 接口地址"
          />
        </View>
      </Dialog>

      {/* Export / Import Backup Modal */}
      <Dialog solid
        open={backupModalMode() !== null}
        onClose={() => backupModalMode.set(null)}
        title={backupModalMode() === "export" ? "导出本地数据备份" : "从 JSON 恢复本地数据"}
        footer={
          <If when={backupModalMode() === "import"}>
            <Button
              variant="primary"
              pill
              onPress={() => {
                try {
                  importUserBackupJson(backupText());
                  backupModalMode.set(null);
                  showToast("已恢复本地备份数据", { tone: "success" });
                } catch {
                  showToast("JSON 格式不正确，无法导入", { tone: "error" });
                }
              }}
            >
              确认恢复
            </Button>
          </If>
        }
      >
        <Input
          value={backupText()}
          onChange={(v) => backupText.set(v)}
          multiline
          placeholder="粘贴导出的 JSON 配置备份..."
        />
      </Dialog>
    </Scroll>
  );
}
