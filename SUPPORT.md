# Support

## Documentation & Troubleshooting

- [README.md](README.md) — Quick start, 1-click Windows launcher (`Start-PrismView.bat`), Tailscale/ADB setup, and architecture overview
- [docs/UPSTREAM_PROVENANCE.md](docs/UPSTREAM_PROVENANCE.md) — Shared native primitives synced from `sankofa-visual-template-library`
- [CONTRIBUTING.md](CONTRIBUTING.md) — Development guardrails and verification commands

## Common Checks
1. **Port already in use (`3131`)**: PrismView automatically detects an existing instance via `/api/health` or steps to the next available port.
2. **Slow mobile image grid**: Ensure you are streaming through `server.js` (so `.NET` thumbnails are served via `/api/thumb` and cached in `.prismview_thumbs/`).
3. **Verify everything locally**: Run `npm test` (requires Node 20+ and Chrome/Edge for the mobile E2E suite).

## Filing Issues
- [Bug Report](.github/ISSUE_TEMPLATE/bug_report.md)
- [Feature Request](.github/ISSUE_TEMPLATE/feature_request.md)
- Security & maintainer contact: **security@sankofadigital.co.za**
