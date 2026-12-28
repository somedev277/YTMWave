# Contributing to YTMWave

Thank you for your interest in contributing to **YTMWave**!

## Getting Started

1. Fork the repository and create a branch from `main`.
2. Make sure you have the Windows prerequisites listed in [README.md](README.md#prerequisites) installed.
3. Run:

```bash
npm ci
npm run build
cargo check --manifest-path src-tauri/Cargo.toml
```

## Guidelines

- **Keep changes focused** — One logical fix or feature per pull request.
- **No precompiled binaries** — Always modify the source file (`src-tauri/src/ytmwave-voice-meter.cs` for the vocal meter) and let `src-tauri/build.rs` compile it.
- **Respect privacy & credentials** — Never commit `auth.json`, cookies, tokens, logs, or absolute local paths.
- **Brand safety** — Keep all branding original to YTMWave; do not copy third-party logos or imply official affiliation.
- **Code style** — Follow existing TypeScript strict mode, Rust formatting (`cargo fmt`), and keep source files free of personal notes or temporary TODOs.

## Reporting Bugs & Requesting Features

Use the issue templates under `.github/ISSUE_TEMPLATE/` and include:

- Windows version (e.g., Windows 11 24H2)
- YTMWave version or commit hash
- Clear reproduction steps and whether optional fallback tools (`yt-dlp`, `deno`, `ffmpeg`) are installed
