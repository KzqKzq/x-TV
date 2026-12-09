import { Scroll, Text, View, effect } from "nsh";
import {
  deleteDownload,
  downloads,
  navigate,
  pauseDownload,
  playLocalDownload,
  resumeDownload,
} from "../store";
import { getDownloadsRootDir } from "../services/downloader";
import { createPageMotion } from "../motion";
import { Badge, Button, Empty, Icon, ProgressBar, Surface } from "../ui";

function formatBytes(bytes: number): string {
  if (bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

/** Offline HLS / MP4 download manager and local playback queue. */
export function DownloadsPage() {
  const pageMotion = createPageMotion();

  effect(() => {
    void pageMotion.play("fadeInUp", { duration: 220 });
  });

  const completedCount = () => downloads().filter((d) => d.status === "completed").length;

  return (
    <Scroll class="flex-1 w-full" style={pageMotion.style}>
      <View class="mx-auto w-full max-w-6xl gap-6 px-8 pb-12 pt-24">
        <View class="flex-row flex-wrap items-center justify-between gap-4">
          <View class="flex-row items-center gap-3">
            <Text class="text-xl font-bold tracking-tight text-foreground">离线缓存</Text>
            <Badge label={`已完成 ${completedCount()} / ${downloads().length}`} />
          </View>
          <View class="flex-row items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5">
            <Icon name="folderOpen" size={13} color="muted-foreground" />
            <Text class="line-clamp-1 max-w-md font-mono text-xs text-muted-foreground">
              {getDownloadsRootDir()}
            </Text>
          </View>
        </View>

        <If
          when={downloads().length > 0}
          else={
            <Empty
              icon="download"
              title="缓存队列为空"
              description="在影片详情弹窗或播放器右侧选集面板点击“离线缓存”，即可后台分段下载并合并为本地可播文件。"
              actionLabel="去查找影片"
              onAction={() => navigate("search")}
            />
          }
        >
          {/* Keyed <Each> keeps each row's Surface & GPU glass shader mounted across progress ticks (zero flicker). */}
          <View class="gap-3">
            <Each of={downloads()} key={(t) => t.id}>
              {(task) => {
                const statusText = () => {
                  const t = task();
                  return t.status === "completed"
                    ? "已完成 · 本地可播"
                    : t.status === "downloading"
                      ? t.totalSegments > 0
                        ? `下载中 ${t.progress}% (${formatBytes(t.speedBytesPerSec)}/s · ${t.completedSegments}/${t.totalSegments})`
                        : "正在解析分片线路..."
                      : t.status === "paused"
                        ? `已暂停 (${t.progress}%)`
                        : t.status === "failed"
                          ? `失败：${t.error ?? "网络错误"}`
                          : "排队中";
                };

                return (
                  <Surface class="gap-3">
                    <View class="flex-row items-center justify-between gap-4">
                      <View class="flex-1 gap-1">
                        <View class="flex-row items-center gap-2">
                          <Text class="text-sm font-semibold text-foreground">
                            {`${task().title} · ${task().episodeTitle}`}
                          </Text>
                          <Badge
                            variant={
                              task().status === "completed"
                                ? "success"
                                : task().status === "failed"
                                  ? "destructive"
                                  : "neutral"
                            }
                            label={task().sourceName}
                          />
                        </View>
                        <Text class="text-xs text-muted-foreground">{statusText()}</Text>
                      </View>

                      <View class="flex-row items-center gap-2">
                        <Text class="font-mono text-xs text-muted-foreground">
                          {formatBytes(task().bytesDownloaded)}
                        </Text>

                        <If when={task().status === "downloading"}>
                          <Button
                            size="xs"
                            pill
                            variant="outline"
                            onPress={() => pauseDownload(task().id)}
                          >
                            暂停
                          </Button>
                        </If>

                        <If when={task().status === "paused" || task().status === "failed"}>
                          <Button
                            size="xs"
                            pill
                            variant="outline"
                            onPress={() => resumeDownload(task().id)}
                          >
                            继续
                          </Button>
                        </If>

                        <If when={task().status === "completed"}>
                          <Button
                            size="xs"
                            pill
                            variant="primary"
                            icon="play"
                            onPress={() => playLocalDownload(task())}
                          >
                            本地播放
                          </Button>
                        </If>

                        <Button
                          size="xs"
                          pill
                          variant="ghost"
                          icon="trash"
                          onPress={() => void deleteDownload(task().id)}
                        >
                          删除
                        </Button>
                      </View>
                    </View>

                    <ProgressBar value={task().progress} heightClass="h-1.5" />
                  </Surface>
                );
              }}
            </Each>
          </View>
        </If>
      </View>
    </Scroll>
  );
}
