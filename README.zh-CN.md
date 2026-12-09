# x-TV (LibreTV Windows 桌面客户端)

[English](README.md) | **简体中文**

基于 [Longbridge NSH (Native Shell)](https://nsh.dev/) 与 Rust 构建的 Windows 桌面端影视客户端，兼容 [LibreSpark/LibreTV](https://github.com/LibreSpark/LibreTV) 生态接口与订阅格式。

> [!NOTE]
> - **开发状态**：本项目目前处于早期测试阶段，尚未完成全部功能的完整验证，可能存在不稳定或未完善之处，欢迎提 Issue 交流反馈。
> - **平台支持**：当前仅支持 **Windows**，后续计划适配并支持 **macOS**。
> - **使用说明**：本项目仅用于技术学习与开源交流，客户端本身不内置、不存储任何影视或直播片源，所有订阅与接口均需用户自行配置并遵守当地法律法规。

---

## 界面预览

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/discover.jpg" alt="探索发现页" />
      <br />
      <sub><b>探索发现</b> · 高清 Hero 海报、继续观看与推荐片库</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/search.jpg" alt="全网片源聚合搜索" />
      <br />
      <sub><b>聚合搜索</b> · 多源 CMS 并发检索、自动去重与片源聚合</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/history.png" alt="观看历史" />
      <br />
      <sub><b>观看历史</b> · 秒级断点续播记录与快捷筛选</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/settings.jpg" alt="设置与片源管理" />
      <br />
      <sub><b>设置与片源管理</b> · 主题切换、广告过滤、订阅导入与批量探活</sub>
    </td>
  </tr>
</table>

---

## 功能特性

- **探索发现（Discover）**：集成豆瓣实时推荐、Bangumi 新番与影视榜单，自动将海报升级为高清原图并通过本地 Rust 代理转发（绕过防盗链），内置断点继续观看条。
- **多源聚合搜索（Search）**：并发检索所有已启用的 Apple CMS v10 / LibreTV JSON 站点，按片名与年份自动聚合并去重，一键对比片源与选集。
- **影院播放器（Player）**：基于 Windows WebView2 + `hls.js` 构建，支持 HLS `#EXT-X-DISCONTINUITY` 插播广告自动剔除、跨片源测速带进度无缝切换、片头/片尾跳过时间点记录、倍速播映、Web Audio 人声增益放大（50%–300%）、画中画与全屏自动隐藏控制栏（`Esc` / `F11`）。
- **电视直播（Live IPTV）**：支持导入标准 `.m3u` / `.m3u8` 订阅与 XMLTV EPG 节目单，显示实时节目进度、频道分组筛选、收藏置顶、快捷换台与 `.m3u` 导出。
- **观看历史与杂志合集离线缓存（History & Downloads）**：本地秒级断点持久化；支持 M3U8 分段增量落盘下载、暂停/继续与故障切源、本地 Range (`206`) 流畅回放，并按剧集聚合成可点击展开的杂志册离线合集支持多集连播。
- **片源健康度、双模同步与软件内更新（Settings）**：支持片源批量探活测速、异常梯度冷却与一键恢复，兼容导入 LibreTV JSON (`api_site`) / TVBox (`sites`/`lives`) / 接口目录配置，支持纯本地直连或可选绑定自建 LibreTV 服务端同步、JSON 导入导出备份，以及软件内自动版本检查与更新弹窗（对接 GitHub Releases 与 `latest.json`）。

---

## 快捷键

| 快捷键 | 功能 |
| :--- | :--- |
| `Ctrl + K` | 快速跳转至全网聚合搜索 |
| `↑` / `↓` | 直播页切换上一台 / 下一台 |
| `Backspace` | 直播页快速切回上一个观看频道 |
| `F11` / `Esc` | 切换 / 退出播放器全屏 |

---

## 架构与目录结构

项目采用 NSH `mixed` 架构：TSX 负责声明式 UI 与业务逻辑，Rust `libretv-native` 扩展负责本地 HTTP CORS 代理、M3U8 广告过滤、分片落盘下载与 IPTV 解析。

```text
.
├── App.tsx                     # 应用入口（挂载桌面根组件）
├── App.test.tsx                # Headless UI 与核心服务集成测试（nsh test）
├── nsh.json                    # NSH 应用配置、无边框窗口、自更新配置与权限声明
├── theme.json                  # 黑白灰浅/深色语义 Design Tokens
├── rust-toolchain.toml         # 锁定 Rust 1.97.1 工具链以匹配 nsh-core 0.8.1
├── src/
│   ├── App.tsx                 # 根视图容器、路由切换、启动检查更新与全局快捷键
│   ├── store.ts                # 响应式全局状态与本地持久化存储
│   ├── types.ts                # 点播、直播、下载、设置与订阅类型定义
│   ├── motion.ts               # UI 线程动效预设与交错入场编排
│   ├── ui/                     # 基于 nsh/base 封装的组件库与 WGSL LiquidGlass 材质
│   ├── components/             # FloatingNav、DetailSheet、PlayerViewport、UpdateModal、PosterImage
│   ├── pages/                  # Discover / Search / Player / Live / History / Downloads / Settings
│   └── services/               # CMS 搜索、推荐榜单、直播 EPG、订阅导入、离线下载、自动更新、本地代理桥接
└── ext/libretv-native/         # Rust 原生扩展模块 (libretv-native)
    ├── Cargo.toml
    └── src/
        ├── lib.rs              # #[native_module("libretv-native")] 导出接口
        ├── proxy.rs            # 本地回环 CORS/图床/Range 206 代理与流式文件下载
        └── m3u8.rs             # HLS 不连续广告分片剔除、URI 重写与 M3U 列表解析
```

---

## 下载与安装（Windows）

前往 [GitHub Releases](https://github.com/KzqKzq/x-TV/releases) 下载最新的 `x-TV-*-windows-x86_64.zip`（便携版）或 `*-setup.exe`（安装版），运行 `LibreTV.exe` 即可（无需安装 Node.js 或 Rust，仅依赖 Windows 10/11 自带的 WebView2 Runtime）。

### 发布新版本（GitHub Actions 自动构建）

仓库已配置 `.github/workflows/release.yml`，推送任意 `v*` 标签（如 `v0.2.0-beta.1`）或在 Actions 页面手动触发即可自动完成检查、打包并发布 Windows 安装压缩包、`SHA256SUMS.txt` 与软件内更新清单 `latest.json`。

---

## 环境要求与快速开始

### 前置依赖
- **Windows 10 / 11**（已自带 Edge WebView2 Runtime）
- **NSH CLI (`>= 0.8.1`)**：
  ```powershell
  irm https://nsh.dev/install.ps1 | iex
  ```
- **Rust 工具链 (`1.97.1`)** 与 MSVC 构建工具（仓库已通过 `rust-toolchain.toml` 自动声明）：
  ```powershell
  rustup toolchain install 1.97.1
  ```

### 常用开发命令

```powershell
# 1. 类型检查与 Rust 原生模块编译校验
nsh check

# 2. 运行全部单元测试与 Headless UI 测试（Rust + TSX）
nsh test

# 3. 启动 Windows 开发桌面端（支持热重载）
nsh run

# 4. 构建发布产物 / 打包 Windows 客户端
nsh build
nsh package
```

---

## 致谢

- [LibreSpark/LibreTV](https://github.com/LibreSpark/LibreTV) — 开源影视站协议与生态灵感
- [Longbridge NSH](https://nsh.dev/) — 跨平台原生 UI 框架与 WGSL 着色器运行时
