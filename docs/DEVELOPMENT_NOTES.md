# 开发记录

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
