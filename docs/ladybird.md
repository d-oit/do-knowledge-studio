# Ladybird compatibility assessment (experimental, #1204)

Opt-in only. Not a CI gate, not a browser-support promise, not a release
blocker. Ladybird is alpha (macOS/Linux, rolling channel) and makes no
security promises — so this exercise never touches production data, never
uses a persistent profile, and never weakens an existing guarantee.

## How to run

```bash
# 1. Install the alpha (Flatpak is the recommended Linux path) or build it.
# 2a. Against a running service:
LADYBIRD_SMOKE=1 LADYBIRD_WEBDRIVER_URL=http://127.0.0.1:8000 node scripts/ladybird-smoke.mjs --app-url http://localhost:3000
# 2b. Or let the script spawn your build:
LADYBIRD_SMOKE=1 LADYBIRD_WEBDRIVER_BIN=Build/release/bin/WebDriver node scripts/ladybird-smoke.mjs --app-url http://localhost:3000
# 3. Playwright wrapper (skips unless LADYBIRD_SMOKE=1 and a service URL is set):
LADYBIRD_SMOKE=1 LADYBIRD_WEBDRIVER_URL=http://127.0.0.1:8000 pnpm exec playwright test e2e/ladybird-smoke.spec.ts --project=chromium
```

With nothing configured both entry points skip with exit 0 and a reason —
`node scripts/ladybird-smoke.mjs` prints `{ "status": "skipped", ... }`.

## API map (official docs, checked 2026-11-30)

| Capability | Ladybird state | Source |
|---|---|---|
| WebDriver (launch, navigate, `execute`, screenshot, `--resource-map`) | Shipped; `--headless --listen-address 127.0.0.1 --port <n>`; session `{"ladybird:headless": true}` | `Documentation/WebDriver.md` |
| IndexedDB | Implemented; Rust port landed Oct 2026 — test it, not a known hole | Oct 2026 newsletter; triage in Plan 226 |
| Service workers | Incomplete (`navigator.serviceWorker.startMessages` fails in the wild) | Simon Willison 2026-11-23 write-up |
| WebRTC / data channels | `WebRTCClient` exists; no measured data-channel behaviour | Triage in Plan 226 |
| Platforms | macOS (Apple silicon, 14.4+) + Linux x86-64/ARM64; no Windows in alpha | Alpha post 2026-11-23 |
| Security | "No promises about security today" — at-rest encryption verdicts stay out | Alpha post; triage scope cut |

Flatpak entry when the binary is not on PATH:

```bash
flatpak run --command=WebDriver org.ladybird.Ladybird --headless --port 8000
```

## First-pass scope (triage-narrowed)

Workspace create → reload persistence → search → graph render → OKF export.
Out: at-rest encryption (no security promises) and sync/WebRTC (no baseline).

## Failure taxonomy

`pass` | `unsupported-api` (gap, e.g. missing service-worker method) |
`alpha-instability` (gap: stale session, timeout, connection refused) |
`app-unreachable` (environment problem, not an engine verdict) |
`engine-defect` (API present but wrong) | `app-defect` (our assertion failed).
Gaps are recorded, not fixed in the app — no shims solely to pass this suite.

## Recommendation (initial)

**No-go for CI, support, or release blocking — keep as an opt-in experiment.**
Revisit only if a repeatable failure lands on a capability the local-first
contract depends on (IndexedDB round-trip, worker messaging, SVG render).
