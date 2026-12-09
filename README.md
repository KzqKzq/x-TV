# x-TV (LibreTV Windows Desktop Client)

**English** | [简体中文](README.zh-CN.md)

A native Windows desktop streaming & media client built with [Longbridge NSH (Native Shell)](https://nsh.dev/) and Rust, compatible with the [LibreSpark/LibreTV](https://github.com/LibreSpark/LibreTV) API ecosystem and subscription formats.

> [!NOTE]
> - **Development Status**: This project is currently an early beta release; not all features have been exhaustively verified, and rough edges may exist. Issues and feedback are welcome.
> - **Platform Support**: Currently supports **Windows** only. **macOS** support is planned for the future.
> - **Disclaimer**: For technical learning and open-source exchange only. This client bundles and hosts zero video or live streams—users configure their own sources/subscriptions in compliance with local laws.

---

## Screenshots

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/discover.jpg" alt="Discover Page" />
      <br />
      <sub><b>Discover</b> · High-res Hero posters, Continue Watching & curated catalogs</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/search.jpg" alt="Multi-Source Search" />
      <br />
      <sub><b>Aggregated Search</b> · Concurrent CMS search, deduplication & source grouping</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/history.png" alt="Watch History" />
      <br />
      <sub><b>Watch History</b> · Second-level resume tracking & quick filters</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/settings.jpg" alt="Settings & Sources" />
      <br />
      <sub><b>Settings & Sources</b> · Theme toggle, ad filter, subscription import & health checks</sub>
    </td>
  </tr>
</table>

---

## Key Features

- **Discover**: Integrates Douban recommendations, Bangumi seasonal anime, and curated charts with automatic high-res poster resolution, local Rust image/CORS proxy caching, and a "Continue Watching" row.
- **Multi-Source Search**: Queries all enabled Apple CMS v10 / LibreTV JSON sources concurrently, automatically grouping and deduplicating results by title and year for instant source/episode comparison.
- **Cinema Player**: Powered by Windows WebView2 + `hls.js` with `#EXT-X-DISCONTINUITY` HLS ad-segment filtering, seamless cross-source switching preserving playback progress, intro/outro skip markers, playback speed control, Web Audio vocal boost (50%–300%), Picture-in-Picture, and an auto-hiding fullscreen HUD (`Esc` / `F11`).
- **Live IPTV**: Imports `.m3u` / `.m3u8` playlists and XMLTV EPG program guides with live program progress, category filtering, pinned favorites, quick channel zapping, and `.m3u` export.
- **History & Offline Magazine Booklets**: Persistent playback resume tracking; concurrent M3U8 incremental disk downloading (pause/resume/source failover), local HTTP Range (`206`) playback, and series grouped into clickable **magazine-style offline booklets** for multi-episode continuous offline playback.
- **Source Health, Sync & Auto-Updater**: Batch source latency probing with cooldown recovery, LibreTV (`api_site`) / TVBox (`sites`/`lives`) / catalog JSON import, optional self-hosted LibreTV server sync, JSON backup export/import, and **in-app automatic update popup** (checks GitHub Releases / `latest.json`).

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl + K` | Jump to global multi-source search |
| `↑` / `↓` | Switch to previous / next live IPTV channel |
| `Backspace` | Jump back to the previous live channel |
| `F11` / `Esc` | Toggle / exit player fullscreen |

---

## Architecture & Project Layout

Built on the NSH `mixed` architecture: TSX drives declarative UI and state management, while the Rust `libretv-native` module powers the local loopback HTTP/CORS proxy, HLS ad-segment stripping, incremental downloads, and IPTV parsing.

```text
.
├── App.tsx                     # Application entry point
├── App.test.tsx                # Headless UI & service integration suite (nsh test)
├── nsh.json                    # NSH manifest, frameless window options, updater & capabilities
├── theme.json                  # Monochrome Light/Dark semantic Design Tokens
├── rust-toolchain.toml         # Pinned Rust 1.97.1 toolchain matching nsh-core 0.8.1
├── src/
│   ├── App.tsx                 # Root view, routing, startup update check & shortcuts
│   ├── store.ts                # Reactive global state & local persistence
│   ├── types.ts                # VOD, Live, Download, Update & Subscription types
│   ├── motion.ts               # Native UI-thread animations & staggered entrances
│   ├── ui/                     # Reusable primitives & WGSL LiquidGlass shader backdrop
│   ├── components/             # FloatingNav, DetailSheet, PlayerViewport, UpdateModal, PosterImage
│   ├── pages/                  # Discover / Search / Player / Live / History / Downloads / Settings
│   └── services/               # CMS search, recommendations, IPTV EPG, downloader, updater, proxy bridge
└── ext/libretv-native/         # Rust native module (libretv-native)
    ├── Cargo.toml
    └── src/
        ├── lib.rs              # #[native_module("libretv-native")] exports
        ├── proxy.rs            # Loopback CORS/image/range-206 proxy & streaming disk downloader
        └── m3u8.rs             # HLS discontinuity ad-block filter, URI rewriter & M3U parser
```

---

## Download & Installation (Windows)

Head to [GitHub Releases](https://github.com/KzqKzq/x-TV/releases), download the latest `x-TV-*-windows-x86_64.zip` (portable) or `*-setup.exe` (installer), and run `LibreTV.exe`. No Node.js or Rust installation is required—only Windows 10/11 with the built-in Edge WebView2 Runtime.

### Automated GitHub Releases

`.github/workflows/release.yml` automatically builds, tests, packages `.zip` / `-setup.exe`, computes `SHA256SUMS.txt`, and generates `latest.json` for in-app updates whenever a `v*` tag is pushed or triggered via workflow dispatch.

---

## Development Quick Start

### Prerequisites
- **Windows 10 / 11** (with Edge WebView2 Runtime)
- **NSH CLI (`>= 0.8.1`)**:
  ```powershell
  irm https://nsh.dev/install.ps1 | iex
  ```
- **Rust Toolchain (`1.97.1`)** & MSVC build tools (auto-selected via `rust-toolchain.toml`):
  ```powershell
  rustup toolchain install 1.97.1
  ```

### Common Commands

```powershell
# 1. Type-check TSX and verify Rust native crate
nsh check

# 2. Run Rust unit tests & headless NSH UI suite
nsh test

# 3. Launch the Windows desktop client in dev mode
nsh run

# 4. Build / package release artifacts
nsh build
nsh package
```

---

## Acknowledgments

- [LibreSpark/LibreTV](https://github.com/LibreSpark/LibreTV) — Open-source protocol & ecosystem inspiration
- [Longbridge NSH](https://nsh.dev/) — Cross-platform native UI framework & WGSL shader runtime
