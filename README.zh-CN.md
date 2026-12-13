# x-TV

**简体中文** · [English](README.md) · [下载 Windows 版](https://github.com/KzqKzq/x-TV/releases) · [反馈问题](https://github.com/KzqKzq/x-TV/issues)

适用于 Windows 的影视与直播客户端。一次搜索多个片源，切换线路时保留进度，也可以缓存剧集离线观看。

![探索页上的今日推荐、影片分类与海报](docs/screenshots/discover.png)

## 快速开始

支持 Windows 10 / 11 x64，需要 Edge WebView2 Runtime。项目仍在测试阶段。

1. 从 [Releases](https://github.com/KzqKzq/x-TV/releases) 下载便携版 `.zip`，解压后运行 `LibreTV.exe`。如有 `-setup.exe`，也可直接安装。
2. 在 **设置 → 片源** 启用或添加片源，也可在 **导入与备份** 导入 LibreTV 或 TVBox 订阅。
3. 按 `Ctrl + K` 搜索片名。看直播时，在 **直播 → 添加订阅** 导入 M3U 或 M3U8 播放列表。

| 通用设置 · 浅色 | 片源管理 · 深色 |
| --- | --- |
| ![主题、播放偏好与更新设置](docs/screenshots/settings.png) | ![启用片源、测速与管理](docs/screenshots/sources.png) |

## 观看与管理

- **点播**　浏览豆瓣推荐和 Bangumi 新番，选集、倍速播放或自动跳过片头片尾。按 `F11` 切换全屏，`Esc` 退出。
- **直播**　导入 XMLTV 节目单，收藏常看频道。按 `↑` / `↓` 换台，`Backspace` 切回上一个频道。
- **记录**　从历史记录续播，按剧集管理缓存。支持 JSON 备份和自建 LibreTV 服务端同步。

x-TV 不托管视频内容。请仅使用有权访问的片源和订阅。

<details>
<summary>本地开发与发布</summary>

在 Windows 上准备 MSVC 构建工具、[NSH CLI](https://nsh.dev/) 0.8.1 和 Rust 1.97.1。在仓库根目录运行以下命令。

```powershell
nsh run                       # 启动开发窗口
nsh check                     # 类型检查
nsh test                      # Rust 与界面测试
nsh package --target windows  # 生成 Windows 安装包和便携版（安装包需 Inno Setup 6）
```

界面和业务逻辑位于 [src](src)，原生代理、下载和播放列表解析位于 [ext/libretv-native](ext/libretv-native)。

推送 `v*` 标签或手动运行 [Release](.github/workflows/release.yml) 即可打包发布。流程会生成 `SHA256SUMS.txt` 和 `latest.json`，不自动运行类型检查和回归测试。

</details>

致谢　[LibreTV](https://github.com/LibreSpark/LibreTV) · [Longbridge NSH](https://nsh.dev/) · [Liquid Glass](https://github.com/bilalgursen/liquid-glass)
