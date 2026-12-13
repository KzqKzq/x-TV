import { effect, signal, Scroll, Text, View } from "nsh";
import {
  applyUpdateAndRestart,
  applyUpdateOnQuit,
  availableUpdate,
  cancelUpdateDownload,
  updateDownloadedBytes,
  downloadAvailableUpdate,
  getAppVersion,
  openUpdateReleasePage,
  skipThisUpdateVersion,
  updateDownloadProgress,
  updateDownloading,
  updateError,
  updateModalOpen,
  updateReadyToInstall,
  updateSavedFilePath,
} from "../services/updater";
import { Button, Dialog, ProgressBar } from "../ui";

function formatSize(bytes: number): string {
  if (bytes <= 0) return "";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function UpdateModal() {
  const expanded = signal(false);
  const close = () => updateModalOpen.set(false);
  effect(() => {
    if (!updateModalOpen()) expanded.set(false);
  });

  return (
    <Dialog
      solid
      open={updateModalOpen() && Boolean(availableUpdate())}
      onClose={() => { if (!updateDownloading()) close(); }}
      dismissible={!updateDownloading()}
      widthClass="w-[440px]"
      testID="update-modal"
      title={updateReadyToInstall() ? "可以安装了" : updateSavedFilePath() ? "已保存安装包" : updateDownloading() ? "正在下载" : "发现新版本"}
      subtitle={[
        `x-TV ${availableUpdate()?.tagName ?? ""}`,
        availableUpdate()?.prerelease ? "测试版" : "",
        formatSize(availableUpdate()?.assetSize ?? 0),
      ].filter(Boolean).join("  ·  ")}
    >
      <If when={availableUpdate()}>
        {(upd) => (
          <View class="gap-4">
            <If when={updateDownloading()}>
              <View class="flex-row items-center gap-3">
                <ProgressBar class="flex-1" value={updateDownloadProgress()} indeterminate={!updateDownloadProgress()} />
                <If when={updateDownloadedBytes() > 0}>
                  <Text class="text-xs text-muted-foreground">
                    {updateDownloadProgress() > 0 ? `${updateDownloadProgress()}%` : formatSize(updateDownloadedBytes())}
                  </Text>
                </If>
                <If when={upd().mode === "github-release"}>
                  <Button pill size="sm" onPress={cancelUpdateDownload}>取消</Button>
                </If>
              </View>
            </If>
            <If when={updateError()}>
              {(err) => <Text class="text-xs text-destructive">{err()}</Text>}
            </If>
            <If when={!updateDownloading()}>
              <If when={expanded()}>
                <Scroll class="max-h-44">
                  <View class="gap-2">
                    <Text class="text-sm leading-relaxed text-foreground">{upd().notes}</Text>
                    <Text class="text-xs text-muted-foreground">{`当前版本 v${getAppVersion().version}`}</Text>
                    <If when={upd().assetName}>
                      {(name) => <Text class="text-xs text-muted-foreground">{name()}</Text>}
                    </If>
                  </View>
                </Scroll>
                <View class="flex-row gap-2">
                  <Button size="sm" pill variant="ghost" icon="externalLink" onPress={() => void openUpdateReleasePage()}>发布页</Button>
                  <If when={!updateReadyToInstall() && !updateSavedFilePath()}>
                    <Button size="sm" pill variant="ghost" testID="update-skip-btn" onPress={skipThisUpdateVersion}>跳过此版本</Button>
                  </If>
                </View>
              </If>
              <If when={!updateReadyToInstall() && updateSavedFilePath()}>
                <Text class="text-xs text-muted-foreground">{updateSavedFilePath()}</Text>
              </If>
              <View class="flex-row items-center justify-between gap-2">
                <Button size="sm" pill variant="ghost" testID="update-details" onPress={() => expanded.set(!expanded())}>
                  {expanded() ? "收起" : "详情"}
                </Button>
                <View class="flex-row items-center gap-2">
                  <If when={updateReadyToInstall()}>
                    <Button pill onPress={() => void applyUpdateOnQuit()}>退出时安装</Button>
                    <Button pill variant="primary" onPress={() => void applyUpdateAndRestart()}>安装并重启</Button>
                  </If>
                  <If when={!updateReadyToInstall() && Boolean(updateSavedFilePath())}>
                    <Button pill variant="primary" onPress={close}>完成</Button>
                  </If>
                  <If when={!updateReadyToInstall() && !updateSavedFilePath()}>
                    <Button pill onPress={close}>稍后</Button>
                    <Button pill variant="primary" testID="update-download-btn"
                      onPress={() => { expanded.set(false); void downloadAvailableUpdate(); }}>
                      {upd().canInstallInPlace ? "下载更新" : "下载安装包"}
                    </Button>
                  </If>
                </View>
              </View>
            </If>
          </View>
        )}
      </If>
    </Dialog>
  );
}
