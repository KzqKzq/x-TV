# 开发记录

## 2026-12-11：v0.2.1-beta.1 下载可靠性与玻璃材质

- 每个下载任务串行管理运行实例；失败线路会取消全部分片任务并等待它们结束后再换源，防止旧分片污染备用线路。
- 新增可取消的 Rust 文件下载，在连接建立、响应头或响应体停滞时也可中断。删除任务会等待传输停止再清理文件，临时文件只在完整下载后才改名为可复用资源。
- 离线 HLS 保留媒体序号、AES-128 密钥轮换和 IV、fMP4 初始化片段、字节范围及不连续标记；密钥和初始化片段缓存到本地，并通过本地代理重写其 URI。字节范围共享完整资源文件，保留原偏移。加密或字节范围清单不做会破坏隐式编号的广告裁剪；不支持的加密方式会明确报错。
- 发布流水线保留完整预发布 SemVer。首个修复版使用 `0.2.1-beta.1`，以便此前被误标为 `0.2.0` 的旧测试版也能发现更新。
- 点播与直播新增连接、缓冲、定位画面的加载环及可读错误状态；响应系统减少动效偏好。
- 播放控制条在实际视频区域中居中，窄窗口和展开侧栏时随区域收缩。顶部徽标、功能按钮、窗口操作统一垂直中心。
- 将 bilalgursen/liquid-glass 的清透/磨砂材质理念适配到 NSH：薄亮边、低模糊背景、更集中的边缘折射、细微色散和悬停高光。保留原生交互，未引入 React DOM 或 WebGL 渲染器。MIT 许可证位于 `ext/libretv-native/assets/liquid-glass-LICENSE.txt`，随原生资源打包。

### 回归验证

- `nsh check` 通过；`nsh test`：23 项通过。
- `node --test tests/player-html.test.mjs tests/offline-hls.test.mjs`：9 项通过。
- `node --experimental-vm-modules --test tests/downloads.test.mjs`：3 项通过。
- Rust 测试覆盖取消启动前的请求、取消停滞响应且清理半成品、本地密钥/初始化 URI 重写；下载回归覆盖延迟返回的旧线路、删除原生传输、快速恢复与已完成资源复用。
- 后续仍需用更多真实片源验证离线兼容性；不支持 DRM 加密缓存。

参考：https://github.com/bilalgursen/liquid-glass （MIT）。

## 2026-12-09：全屏控制、HUD 自动隐藏与海报代理稳定性修复

针对 2026-12-08 记录的三项遗留问题，已完成根因定位、代码修复与测试补齐：

1. **已聚焦 WebView2 下 Esc 退出全屏与 F11 模式还原**
   - **根因区分**：排查 NSH Windows 测试代理源码（`nsh-platform-windows-0.8.1/src/synth.rs`）确认，当焦点位于子进程 WebView2 窗口（`Chrome_WidgetWin_0`）时，自动化测试的 `press("Escape")` 走 `PostMessageW(hwnd, WM_KEYDOWN, 0x1B, 1)`，跨进程 Chromium/WebView2 会忽略此类合成消息，因此该现象属于 Windows 测试代理的按键投递限制，而非真实硬件键盘行为。
   - **应用侧加固**：
     - 将 `src/services/playerHtml.ts` 全局快捷键监听改为 `window` 捕获阶段（`capture: true`），确保焦点落在 `<video>` 或控制条内部时 `Escape`、`F11`、`Space`、`ArrowLeft/Right/Up/Down`、`M` 均可靠生效。
     - 在 `src/App.tsx` 中通过 `effect` 持续同步非全屏窗口模式（`normal` / `maximized`），即使通过 Windows 原生 `F11` 进入全屏，按 `Esc` 或点击全屏 HUD“退出全屏”按钮也能准确恢复原窗口状态。

2. **全屏控制条自动隐藏、切集状态同步与倍速/音频保持**
   - 修复 `src/services/playerHtml.ts` 中 `showHud()` 的焦点卡死 Bug：此前点击播放/暂停或拖动进度条/音量条会让 `document.activeElement` 留在 `#hud` 内，导致自动隐藏永久失效；现改为点击/拖动后自动失焦、仅在 `:hover` 或键盘 `:focus-visible` 时暂停自动隐藏，并补齐 `mouseenter` / `mouseleave` 重新计时。
   - 修复超过 1 小时影片的全屏时钟格式（支持 `hh:mm:ss`），同步放宽原生控制条时间码宽度（`w-16`）。
   - 在 `playerHtml.ts` 中记录用户设定的 `desiredRate` / `desiredVolume` / `desiredMuted` 并在 `loadedmetadata` / `MANIFEST_PARSED` 自动重放，修复切集时浏览器重置倍速回 `1.0x` 的问题；在 `PlayerPage.tsx` 切集时重置进度显示与分辨率徽章。

3. **海报代理间歇性 HTTP 502 修复与容灾**
   - 重构 `ext/libretv-native/src/proxy.rs`：
     - 复用带 HTTP keep-alive 连接池的共享 `ureq::Agent`（仅在修改出网代理配置时重建），消除原先每次请求新建 TLS 握手的开销与抖动。
     - 增加图片请求并发限流（上限 4 并发）与有界内存缓存（最多 128 条 / 24 MB，单图 ≤ 3 MB，附带 `Cache-Control: public, max-age=3600`），避免网格首屏突发并发触发上游防刷断连，并实现同图秒开复用。
     - 增加豆瓣图片 CDN 镜像与尺寸自动降级（`img3/img1/img2/img9.doubanio.com` 轮询，`/view/photo/l/public/` 失败时自动回退 `/view/photo/s_ratio_poster/public/`），补齐图片 `Accept` 请求头与 `HEAD` 支持。
   - 在 `src/pages/DiscoverPage.tsx` 中为 Hero 背景图增加 `hd -> std -> failed` 两级降级，避免单张高清图失败直接黑屏。

### 验证结果

- `nsh check`：通过（Rust 零编译告警）。
- `nsh test`：14 项测试全部通过（7 项 Rust 单元与本地代理缓存集成测试 + 7 项 NSH 无头 UI 测试）。
- `node --test tests/player-html.test.mjs`：5 项播放器 HTML 桥接测试全部通过（覆盖捕获阶段快捷键、HUD 自动隐藏、`:focus-visible` 保持、切集倍速/静音保持、`hh:mm:ss` 时长格式化）。
- Windows 实机冒烟启动（`nsh run`）：窗口正常拉起并连接，日志无海报 `HTTP 502`、无 WebView/着色器错误。

---

## 2026-12-08：影院深色主题、全屏控制与发现页定时刷新

本轮加入应用图标、点播/直播全屏入口、影院深色主题、更大的导航，以及推荐定时更新。内容面板与基础控件共用玻璃材质，字体增加中英文回退并移除文字缩放反馈。

- 影院页面始终使用深色主题，离开后恢复已保存的主题偏好；该偏好本身不会被影院模式覆盖。首次进入播放器默认收起选集侧栏。
