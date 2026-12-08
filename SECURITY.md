# Security Policy

## Supported Branches

| Branch / Version | Supported |
| --- | :---: |
| `main` | :white_check_mark: |
| `dev` | :white_check_mark: |

## Privacy & Security Architecture

- **Private Repository Only**: Public GitHub Pages is disabled. PrismView is designed for local device browsing or private mesh VPN streaming (e.g., Tailscale).
- **Strict Path Confinement**: `server.js` and `src/serverHelpers.js` validate all requested paths against the configured media root to block directory traversal, null-byte injection, and sibling-prefix escapes.
- **Strict Content-Security-Policy**: `index.html` disallows inline scripts, `object-src`, and arbitrary third-party network connections.
- **Salted SHA-256 Vault Lock**: Privacy Vault PINs are hashed client-side with a random salt via Web Crypto (`src/vault.js`) and never stored in plaintext.

## Reporting a Vulnerability

If you discover a path traversal bug, CSP bypass, XSS vector, or privacy leak:

1. **Do not open a public GitHub issue.**
2. Report privately via GitHub Security Advisories or email **security@sankofadigital.co.za**.
3. Include reproduction steps, affected files, and security impact.

### Response SLA
- **Initial Acknowledgement**: Within 24 hours.
- **Triage & Assessment**: Within 72 hours.
- **Remediation**: Verified with automated regression tests in `tests/server.test.js` and `tests/integrity.test.js`.
