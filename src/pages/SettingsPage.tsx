import { Scroll, Text, View, effect, signal } from "nsh";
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
import {
  checkForAppUpdates,
  getAppVersion,
  openUpdateReleasePage,
  updateChecking,
} from "../services/updater";
import { createPageMotion } from "../motion";
import {
  Badge,
  Button,
  Dialog,
  Input,
  Select,
  Surface,
  Switch,
  showToast,
} from "../ui";

/** Settings, Dual Connection Mode (Local + Optional LibreTV Server Sync), and VOD Source Health Manager. */
export function SettingsPage() {
  const pageMotion = createPageMotion();
  const subUrlInput = signal("");
  const subJsonInput = signal("");
  const importingSub = signal(false);

  const addSourceOpen = signal(false);
  const newSrcName = signal("");
  const newSrcUrl = signal("");

  const backupModalMode = signal<"export" | "import" | null>(null);
  const backupText = signal("");
  const testingServer = signal(false);

  effect(() => {
    void pageMotion.play("fadeInUp", { duration: 220 });
  });

  const handleImportUrl = async () => {
    if (!subUrlInput().trim()) return;
    importingSub.set(true);
    try {
      const msg = await importSubscriptionByUrl(subUrlInput());
      subUrlInput.set("");
      showToast(msg, { tone: "success" });
    } catch (err) {
      showToast(err instanceof Error ? err.message : "订阅拉取失败", { tone: "error" });
    } finally {
      importingSub.set(false);
    }
  };

  const handleImportText = () => {
    if (!subJsonInput().trim()) return;
    try {
      const msg = importSubscriptionByText(subJsonInput());
      subJsonInput.set("");
      showToast(msg, { tone: "success" });
    } catch (err) {
      showToast(err instanceof Error ? err.message : "JSON 解析失败", { tone: "error" });
    }
  };

  const handleTestServer = async () => {
    testingServer.set(true);
    try {
      const res = await testLibreTvServer(serverSync());
      showToast(res.message, { tone: res.ok ? "success" : "error" });
    } finally {
      testingServer.set(false);
    }
  };

  return (
    <Scroll class="flex-1 w-full" style={pageMotion.style}>
      <View class="mx-auto w-full max-w-6xl gap-6 px-8 pb-12 pt-24">
        <Text class="text-xl font-bold tracking-tight text-foreground">设置与片源管理</Text>

        {/* Preferences + Dual Server Sync */}
        <View class="flex-row flex-wrap gap-4">
          <Surface class="flex-1 min-w-80 gap-4">
            <Text class="text-sm font-semibold text-foreground">外观、播放与网络</Text>

            <View class="flex-row items-center justify-between gap-4">
              <Text class="text-xs text-muted-foreground">界面主题模式</Text>
              <Select
                class="w-48"
                value={settings().themeMode}
                items={[
                  { value: "system", title: "跟随 Windows 系统" },
                  { value: "dark", title: "深色黑白灰" },
                  { value: "light", title: "浅色极简白" },
                ]}
                onChange={(val) => {
                  if (val === "system" || val === "light" || val === "dark") {
                    updateSettings({ themeMode: val });
                  }
                }}
              />
            </View>

            <Switch
              checked={settings().adFilterEnabled}
              label="HLS 流媒体自动剔除插播广告分片"
              onChange={(checked) => updateSettings({ adFilterEnabled: checked })}
            />

            <Switch
              checked={settings().autoSkipIntroOutro}
              label="自动跳过记录的片头/片尾时间点"
              onChange={(checked) => updateSettings({ autoSkipIntroOutro: checked })}
            />

            <Switch
              checked={settings().autoSwitchFastestSource}
              label="优先选择测速响应最快的线路"
              onChange={(checked) => updateSettings({ autoSwitchFastestSource: checked })}
            />

            <Switch
              checked={settings().autoCheckUpdates !== false}
              label="启动时自动检查版本更新"
              onChange={(checked) => updateSettings({ autoCheckUpdates: checked })}
            />

            <View class="flex-row items-center justify-between gap-2 pt-1">
              <Text class="font-mono text-xs text-muted-foreground">
                {`当前版本 v${getAppVersion().version} · NSH ${getAppVersion().nshVersion}`}
              </Text>
              <View class="flex-row items-center gap-1.5">
                <Button
                  size="xs"
                  pill
                  variant="ghost"
                  icon="externalLink"
                  onPress={() => void openUpdateReleasePage()}
                >
                  发布页
                </Button>
                <Button
                  size="xs"
                  pill
                  variant="outline"
                  icon="refresh"
                  loading={updateChecking()}
                  testID="settings-check-update-btn"
                  onPress={() => void checkForAppUpdates({ quiet: false })}
                >
                  检查更新
                </Button>
              </View>
            </View>

            <View class="gap-1.5 pt-1">
              <Text class="text-xs text-muted-foreground">出网 HTTP / SOCKS5 代理（可选）</Text>
              <Input
                value={settings().upstreamProxy}
                onChange={(v) => updateSettings({ upstreamProxy: v })}
                placeholder="例如 http://127.0.0.1:7890 或 socks5://127.0.0.1:1080"
                clearable
              />
            </View>
          </Surface>

          {/* Optional LibreTV Server Sync */}
          <Surface class="flex-1 min-w-80 gap-4">
            <View class="flex-row items-center justify-between">
              <Text class="text-sm font-semibold text-foreground">连接模式与服务端同步</Text>
              <Badge
                variant={serverSync().enabled ? "primary" : "neutral"}
                label={serverSync().enabled ? "双模同步" : "纯本地直连"}
              />
            </View>

            <Switch
              checked={serverSync().enabled}
              label="启用自建 LibreTV 服务端同步（可选）"
              onChange={(checked) => updateServerSync({ enabled: checked })}
            />

            <Input
              value={serverSync().serverUrl}
              onChange={(v) => updateServerSync({ serverUrl: v })}
              placeholder="自建 LibreTV 地址，如 https://tv.example.com"
              disabled={!serverSync().enabled}
            />

            <Input
              value={serverSync().authPassword}
              onChange={(v) => updateServerSync({ authPassword: v })}
              placeholder="访问密码（若服务端配置了 PASSWORD）"
              masked
              disabled={!serverSync().enabled}
            />

            <View class="flex-row items-center gap-2">
              <Button
                size="sm"
                pill
                variant="outline"
                loading={testingServer()}
                disabled={!serverSync().enabled}
                onPress={() => void handleTestServer()}
              >
                测试连接
              </Button>
              <Button
                size="sm"
                pill
                variant="primary"
                disabled={!serverSync().enabled}
                onPress={() => void triggerServerSync()}
              >
                立即同步数据
              </Button>
            </View>
          </Surface>
        </View>

        {/* Subscription Import (LibreTV / TVBox / Catalog) */}
        <Surface class="gap-3.5">
          <Text class="text-sm font-semibold text-foreground">导入点播/直播订阅配置</Text>
          <View class="flex-row items-center gap-2.5">
            <Input
              value={subUrlInput()}
              onChange={(v) => subUrlInput.set(v)}
              placeholder="粘贴 LibreTV / TVBox / source-catalog 订阅 JSON URL..."
              clearable
              class="flex-1"
            />
            <Button
              variant="primary"
              pill
              loading={importingSub()}
              onPress={() => void handleImportUrl()}
            >
              拉取并导入
            </Button>
          </View>

          <Input
            value={subJsonInput()}
            onChange={(v) => subJsonInput.set(v)}
            placeholder="或直接粘贴 JSON 文本内容（支持 api_site / sites / lives 格式）..."
            multiline
          />
          <View class="flex-row items-center justify-between">
            <Button size="sm" pill variant="outline" onPress={handleImportText}>
              解析粘贴的 JSON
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
                导出本地备份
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

        {/* VOD Sources Table */}
        <Surface class="gap-4">
          <View class="flex-row flex-wrap items-center justify-between gap-3">
            <View class="flex-row items-center gap-2.5">
              <Text class="text-sm font-semibold text-foreground">
                {`点播片源列表 (${sources().length})`}
              </Text>
            </View>

            <View class="flex-row items-center gap-2">
              <Button
                size="sm"
                pill
                variant="outline"
                icon="activity"
                loading={isProbingSources()}
                testID="settings-probe-sources"
                onPress={() => void probeAllSources()}
              >
                批量探活测速
              </Button>
              <Button
                size="sm"
                pill
                variant="ghost"
                icon="refresh"
                onPress={resetAllSourcesHealth}
              >
                恢复冷却节点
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

          <View class="gap-2">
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
                  class="flex-row items-center justify-between gap-3 rounded-(--radius) border border-border bg-background px-3.5 py-2.5"
                >
                  <View class="flex-1 flex-row items-center gap-3">
                    <Switch
                      checked={src.enabled}
                      accessibilityLabel={`启用 ${src.name}`}
                      onChange={(checked) => toggleSourceEnabled(src.id, checked)}
                    />
                    <View class="flex-1 gap-0.5">
                      <Text class="text-xs font-semibold text-foreground">{src.name}</Text>
                      <Text class="line-clamp-1 font-mono text-xs text-muted-foreground">
                        {src.baseUrl}
                      </Text>
                    </View>
                  </View>

                  <View class="flex-row items-center gap-2">
                    <Badge
                      variant={
                        src.health === "healthy"
                          ? "success"
                          : src.health === "unknown"
                            ? "neutral"
                            : "warning"
                      }
                      label={healthLabel}
                    />
                    <Button
                      size="xs"
                      pill
                      variant="ghost"
                      icon="trash"
                      onPress={() => removeVodSource(src.id)}
                    >
                      移除
                    </Button>
                  </View>
                </View>
              );
            })}
          </View>
        </Surface>
      </View>

      {/* Add Custom Source Modal */}
      <Dialog
        open={addSourceOpen()}
        onClose={() => addSourceOpen.set(false)}
        title="添加 Apple CMS 点播源"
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
            placeholder="名称（如：量子备用线路）"
          />
          <Input
            value={newSrcUrl()}
            onChange={(v) => newSrcUrl.set(v)}
            placeholder="CMS 接口 URL（如：https://example.com/api.php/provide/vod）"
          />
        </View>
      </Dialog>

      {/* Export / Import Backup Modal */}
      <Dialog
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
