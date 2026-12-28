# YTMWave

<p align="center">
  <img src="src-tauri/icons/icon.png" alt="YTMWave icon" width="96" height="96" />
</p>

<p align="center">
  A fast, lightweight native Windows desktop client for YouTube Music featuring reactive vocal glow, a One UI-inspired wave seekbar, and synced karaoke lyrics.
</p>

<p align="center">
  <img alt="Platform" src="https://img.shields.io/badge/platform-Windows%2010%20%2F%2011-0ea5e9" />
  <img alt="Built with Tauri" src="https://img.shields.io/badge/built%20with-Tauri%202%20%2B%20Rust-5b6cff" />
  <img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-a855f7" />
</p>

---

## Features

- **Native & lightweight** — Built with Tauri 2, Rust, and React for instant startup and a fraction of the RAM usage of Electron-based players.
- **Mica / Acrylic Windows styling** — Translucent frameless window with seamless frosted header, adaptive album-art accent colors, and custom window controls.
- **Reactive vocal glow** — Real-time stereo Mid/Side + spectral-flatness vocal detection via a lightweight WASAPI Loopback helper (`ytmwave-voice-meter.cs`, compiled automatically from source during build).
- **One UI-inspired wave seekbar** — Layered animated canvas ribbons reacting smoothly to playback state, track transitions, and live vocal energy.
- **Synced karaoke lyrics** — Word-by-word animated progression fetched from [LRCLIB](https://lrclib.net) with automatic instrumental gap indicators and click-to-seek.
- **Native context menus & playlists** — Right-click any track to play next, add to queue, start radio, like, copy link, or save to local/account playlists.
- **System tray & Windows autostart** — Minimizes cleanly to the tray with quick playback controls and an optional launch-at-login toggle (`HKCU\...\Run`).
- **Multi-language interface (EN / ES)** — Defaults to English globally with a built-in language switcher (`EN` / `ES`) in the app menu that also updates the system tray and API locale.
- **Dual-path playback** — Plays directly through an isolated local loopback player proxy, with automatic fallback resolution for tracks with restricted embedding.

---

## Screenshots

<p align="center">
  <img src="docs/screenshots/demo.gif" alt="YTMWave live demo — reactive vocal glow, wave seekbar, and synced lyrics" width="100%" />
</p>

<p align="center">
  <sub>Prefer higher quality? View or download the <a href="docs/screenshots/demo.mp4">30 fps MP4 demo</a>.</sub>
</p>

| Home Feed | Now Playing | Synced Lyrics |
| :---: | :---: | :---: |
| ![YTMWave Home Feed](docs/screenshots/home.png) | ![YTMWave Now Playing](docs/screenshots/now-playing.png) | ![YTMWave Synced Lyrics](docs/screenshots/lyrics.png) |

---

## Prerequisites

To build **YTMWave** from source on Windows 10/11:

- [Node.js](https://nodejs.org/) (v20 LTS or newer)
- [Rust](https://www.rust-lang.org/tools/install) (stable MSVC toolchain)
- **Visual Studio C++ Build Tools** (with the "Desktop development with C++" workload)
- **Microsoft Edge WebView2 Runtime** (preinstalled on Windows 11 and most Windows 10 machines)
- **.NET Framework 4.x `csc.exe`** (preinstalled on Windows at `%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe`) — used automatically by `src-tauri/build.rs` to compile `src-tauri/src/ytmwave-voice-meter.cs` from source

### Optional runtime fallback tools

Most tracks play directly without any extra tools. For tracks whose embedded playback is restricted by the uploader, YTMWave supports an optional fallback stream resolver if these tools are available on your `PATH` (or installed via WinGet):

- [`yt-dlp`](https://github.com/yt-dlp/yt-dlp)
- [`deno`](https://deno.com/) (optional JS runtime for `yt-dlp`)
- [`ffmpeg`](https://ffmpeg.org/) (optional media muxer/helper)

---

## Build from Source

```bash
# 1. Clone the repository
git clone https://github.com/somedev277/YTMWave.git
cd YTMWave

# 2. Install frontend dependencies
npm ci

# 3. Verify frontend TypeScript + Vite build
npm run build

# 4. Run in development mode
npm run tauri dev

# 5. Build release binary (without installers)
npx tauri build --no-bundle

# 6. Build Windows installers (.exe NSIS & .msi)
npx tauri build
```

During the Cargo build step, `src-tauri/build.rs` compiles `src-tauri/src/ytmwave-voice-meter.cs` into `src-tauri/bin/ytmwave-voice-meter.exe`. No precompiled helper executables are committed to the repository.

---

## Privacy & Security

- **Zero telemetry** — YTMWave does not include analytics, crash reporters, or third-party tracking SDKs.
- **Local-only credentials** — If you choose to sign in, session cookies are obtained inside an embedded login window and saved solely on your device in `%APPDATA%\app.ytmwave.desktop\auth.json` (never transmitted anywhere other than Google's official API endpoints).
- **Local audio cache** — Optional fallback audio streams are cached temporarily under `%TEMP%\ytmwave-cache` and pruned automatically.
- **Clean sign-out** — Signing out deletes your local `auth.json` and clears Google cookies from the app's WebView.

For security disclosures, see [SECURITY.md](SECURITY.md).

---

## Project Structure

```text
ytmwave/
├── docs/screenshots/         # README demo GIF/MP4 & screenshots
├── src/                      # React + TypeScript frontend
│   ├── components/           # UI views, WaveSeekBar, VocalGlow, LyricsView
│   ├── lib/                  # Tauri IPC wrappers, i18n (EN/ES) & album color extraction
│   └── styles/ytmwave.css    # Theme, glass surfaces & animations
└── src-tauri/                # Rust / Tauri 2 backend
    ├── build.rs              # Compiles the WASAPI vocal meter from C# source
    ├── icons/                # Original YTMWave multi-size icon assets
    └── src/
        ├── audio.rs          # Local loopback proxy & optional fallback resolver
        ├── innertube.rs      # API client, session handling & feed parsing
        ├── lib.rs            # Tauri commands, tray icon, autostart & windows
        ├── lyrics.rs         # LRCLIB synced lyrics client
        ├── voice.rs          # Process bridge for ytmwave-voice-meter.exe
        └── ytmwave-voice-meter.cs  # Stereo Mid/Side WASAPI Loopback DSP helper
```

---

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

---

## License

Licensed under the [MIT License](LICENSE).

---

## Trademark & Legal Disclaimer

**YTMWave** is an unofficial, independent open-source project and is **not** affiliated with, endorsed by, sponsored by, or connected to Google LLC, YouTube, or YouTube Music. All trademarks, service marks, and brand names belong to their respective owners. Users are responsible for complying with the terms of service of any external services they access with this application.
