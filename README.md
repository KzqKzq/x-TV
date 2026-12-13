# x-TV

**English** · [简体中文](README.zh-CN.md) · [Download for Windows](https://github.com/KzqKzq/x-TV/releases) · [Report an issue](https://github.com/KzqKzq/x-TV/issues)

A Windows player for movies, series and live TV. Search multiple sources at once, keep your place when switching streams and save episodes for offline viewing.

![Discover with daily picks, categories and posters](docs/screenshots/discover.png)

## Get started

x-TV is in beta for Windows 10 and 11 (x64) and requires the Edge WebView2 Runtime.

1. Download the portable `.zip` from [Releases](https://github.com/KzqKzq/x-TV/releases), extract it and run `LibreTV.exe`. You can also use the `-setup.exe` installer when available.
2. Enable or add sources under **Settings → Sources**, or import a LibreTV or TVBox subscription under **Import & Backup**.
3. Press `Ctrl + K` to search by title. For live TV, import an M3U or M3U8 playlist under **Live → Add subscription**.

| General settings · Light | Sources · Dark |
| --- | --- |
| ![Theme, playback and update preferences](docs/screenshots/settings.png) | ![Source switches and speed tests](docs/screenshots/sources.png) |

## Watching and managing media

- **On demand** — Browse Douban picks and new anime on Bangumi. Choose an episode, change playback speed or skip intros and credits. Press `F11` to toggle fullscreen or `Esc` to exit.
- **Live TV** — Import an XMLTV guide and save favorite channels. Use `↑` / `↓` to change channels and `Backspace` to return to the last one.
- **Library** — Resume from history, organize downloads by series, export JSON backups or sync with a self-hosted LibreTV server.

x-TV does not host video content. Only use sources and subscriptions you have permission to access.

<details>
<summary>Development and releases</summary>

Install the MSVC build tools, [NSH CLI](https://nsh.dev/) 0.8.1 and Rust 1.97.1 on Windows. Run these commands from the repository root.

```powershell
nsh run                       # Start the development window
nsh check                     # Check types
nsh test                      # Run Rust and UI tests
nsh package --target windows  # Build a portable ZIP and an installer (requires Inno Setup 6)
```

The UI and app logic live in [src](src). The [Rust extension](ext/libretv-native) handles the local proxy, downloads and playlist parsing.

Push a `v*` tag or run [Release](.github/workflows/release.yml) manually to publish packages, `SHA256SUMS.txt` and `latest.json`. Run type checks and regression tests locally if needed. The release workflow skips them.

</details>

Thanks to [LibreTV](https://github.com/LibreSpark/LibreTV) · [Longbridge NSH](https://nsh.dev/) · [Liquid Glass](https://github.com/bilalgursen/liquid-glass)
