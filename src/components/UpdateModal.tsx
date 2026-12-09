import { Scroll, Text, View } from "nsh";
import {
  applyUpdateAndRestart,
  applyUpdateOnQuit,
  availableUpdate,
  downloadAvailableUpdate,
  getAppVersion,
  openUpdateReleasePage,
  skipThisUpdateVersion,
  updateDownloadProgress,
  updateDownloadedBytes,
  updateDownloading,
  updateError,
  updateModalOpen,
  updateReadyToInstall,
  updateSavedFilePath,
  updateTotalBytes,
} from "../services/updater";
import { Badge, Button, Dialog, Icon, ProgressBar, Surface } from "../ui";

function formatSize(bytes: number): string {
  if (bytes <= 0) return "";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Automatic Apple Liquid Glass in-app software update dialog. */
export function UpdateModal() {
  const currentVersion = () => getAppVersion().version;

  return (
    <Dialog
      open={updateModalOpen() && Boolean(availableUpdate())}
      onClose={() => {
        if (!updateDownloading()) updateModalOpen.set(false);
      }}
      widthClass="w-[560px]"
      testID="update-modal"
      title="发现新版本"
      subtitle={`v${currentVersion()} → ${availableUpdate()?.tagName ?? ""}`}
    >
      <If when={availableUpdate()}>
        {(upd) => (
          <View class="gap-4">
            <View class="flex-row flex-wrap items-center gap-2">
              <Badge variant="primary" label={`最新版本 ${upd().tagName}`} />
              <Badge
                variant={upd().prerelease ? "warning" : "success"}
                label={upd().prerelease ? "测试版" : "正式版"}
              />
              <If when={upd().assetName}>
                {(name) => <Badge label={name()} />}
              </If>
              <If when={upd().assetSize}>
                {(sz) => <Badge label={formatSize(sz())} />}
              </If>
            </View>

            {/* Release changelog */}
            <Surface class="p-3.5 gap-2">
              <View class="flex-row items-center gap-1.5">
                <Icon name="activity" size={14} color="muted-foreground" />
                <Text class="text-xs font-semibold text-foreground">更新说明</Text>
              </View>
              <Scroll class="max-h-44">
                <Text class="text-xs leading-relaxed text-foreground/85">{upd().notes}</Text>
              </Scroll>
            </Surface>

            {/* Live download progress */}
            <If when={updateDownloading() || updateReadyToInstall() || Boolean(updateSavedFilePath())}>
              <View class="gap-1.5">
                <View class="flex-row items-center justify-between">
                  <Text class="text-xs text-muted-foreground">
                    {updateReadyToInstall()
                      ? "更新包已完成校验，可随时安装重启"
                      : updateSavedFilePath()
                        ? `已保存更新包：${updateSavedFilePath()}`
                        : `正在下载更新... ${updateDownloadProgress()}%`}
                  </Text>
                  <If when={updateTotalBytes() > 0 || updateDownloadedBytes() > 0}>
                    <Text class="font-mono text-xs text-muted-foreground">
                      {updateTotalBytes() > 0
                        ? `${formatSize(updateDownloadedBytes())} / ${formatSize(updateTotalBytes())}`
                        : formatSize(updateDownloadedBytes())}
                    </Text>
                  </If>
                </View>
                <ProgressBar
                  value={updateDownloadProgress()}
                  indeterminate={updateDownloading() && updateDownloadProgress() === 0}
                  heightClass="h-1.5"
                />
              </View>
            </If>

            <If when={updateError()}>
              {(err) => (
                <Text class="text-xs text-destructive">{err()}</Text>
              )}
            </If>

            {/* Actions */}
            <View class="flex-row flex-wrap items-center justify-between gap-2 pt-1">
              <View class="flex-row items-center gap-2">
                <Button
                  size="sm"
                  pill
                  variant="ghost"
                  disabled={updateDownloading()}
                  testID="update-skip-btn"
                  onPress={skipThisUpdateVersion}
                >
                  跳过此版本
                </Button>
                <Button
                  size="sm"
                  pill
                  variant="ghost"
                  disabled={updateDownloading()}
                  onPress={() => updateModalOpen.set(false)}
                >
                  稍后提醒
                </Button>
              </View>

              <View class="flex-row items-center gap-2">
                <If when={updateReadyToInstall()}>
                  <Button
                    size="sm"
                    pill
                    variant="outline"
                    onPress={() => void applyUpdateOnQuit()}
                  >
                    退出时安装
                  </Button>
                  <Button
                    size="sm"
                    pill
                    variant="primary"
                    icon="refresh"
                    onPress={() => void applyUpdateAndRestart()}
                  >
                    立即安装并重启
                  </Button>
                </If>

                <If when={!updateReadyToInstall() && Boolean(updateSavedFilePath())}>
                  <Button
                    size="sm"
                    pill
                    variant="outline"
                    icon="externalLink"
                    onPress={() => void openUpdateReleasePage()}
                  >
                    打开 Release 页面
                  </Button>
                  <Button
                    size="sm"
                    pill
                    variant="primary"
                    onPress={() => updateModalOpen.set(false)}
                  >
                    完成
                  </Button>
                </If>

                <If when={!updateReadyToInstall() && !updateSavedFilePath()}>
                  <Button
                    size="sm"
                    pill
                    variant="outline"
                    icon="externalLink"
                    onPress={() => void openUpdateReleasePage()}
                  >
                    发布页
                  </Button>
                  <Button
                    size="sm"
                    pill
                    variant="primary"
                    icon="download"
                    loading={updateDownloading()}
                    testID="update-download-btn"
                    onPress={() => void downloadAvailableUpdate()}
                  >
                    {upd().canInstallInPlace ? "立即下载并更新" : "下载安装包"}
                  </Button>
                </If>
              </View>
            </View>
          </View>
        )}
      </If>
    </Dialog>
  );
}
