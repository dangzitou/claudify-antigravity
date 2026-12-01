# Security Policy

## Security & Privacy Model

`claudify-antigravity` is a local, zero-tampering runtime UI customization tool:

- **No network telemetry**: The CLI, daemon, and injected runtime make **zero external network requests**. All analytics and UI rendering happen strictly on localhost (`127.0.0.1`).
- **Read-only local inspection**:
  - Historical token statistics are read via Node.js `node:sqlite` opened in `readOnly: true` mode.
  - Official quota display (`5-hour limit`, `Weekly · ...`) reads the Antigravity page's existing in-memory Redux view state without mutating store actions or intercepting credentials.
  - Optional local font bridging checks standard local font directories read-only and never transmits or commits font files.
- **Local CDP port notice (`127.0.0.1:9333`)**:
  - The convenience launcher starts Antigravity with `--remote-debugging-port=9333 --remote-allow-origins=*` bound to loopback (`127.0.0.1`).
  - Only enable this on trusted single-user development machines. You can remove all debug flags, launchers, and background services at any time with:

    ```bash
    node src/cli/index.mjs uninstall
    ```

## Reporting a Vulnerability

If you discover a security or privacy issue (for example, unintended path traversal, privilege escalation in launchers, or accidental credential exposure), please avoid opening a public issue with exploit details first. Instead:

1. Open a **Private Security Advisory** on GitHub (`Security` -> `Advisories` -> `Report a vulnerability`) if enabled on the repository, or
2. Open a minimal issue asking for a private contact channel without posting sensitive details.
