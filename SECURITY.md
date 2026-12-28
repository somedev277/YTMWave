# Security Policy

## Supported Versions

Only the latest release / `main` branch of **YTMWave** receives security fixes.

## Reporting a Vulnerability

If you discover a security issue (for example, cookie/session handling, local proxy exposure, command injection, or updater/packaging issues), please **do not** open a public issue with exploit details.

Instead, report it privately via **GitHub Security Advisories** ("Report a vulnerability" in the repository's **Security** tab), including:

- A clear description of the vulnerability and its potential impact
- Steps to reproduce or a minimal proof of concept
- Affected version or commit hash

You can expect an acknowledgment as soon as possible and updates as the issue is investigated and patched.

## Security Architecture Notes

- The local HTTP audio proxy binds strictly to `127.0.0.1` on an ephemeral port.
- Video IDs are strictly validated against an ASCII allowlist before evaluation or subprocess execution.
- User credentials (`auth.json`) are stored locally inside the OS application data directory (`%APPDATA%\app.ytmwave.desktop\`).
