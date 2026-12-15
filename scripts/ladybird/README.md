# Ladybird compatibility smoke (opt-in, Issue #1204)

Exploratory, opt-in smoke suite for the Ladybird browser engine. It is **not**
a required CI gate, **not** a supported-browser promise, and **not** a
Chromium replacement — Playwright keeps driving Chromium/WebKit/Firefox for
e2e. Assessment + report: `plans/259-ladybird-compatibility-2026-12-14.md`.

## What it checks

| Check | Surface |
| --- | --- |
| `boot+navigate+screenshot` | session create, navigate to the app, `[data-app-ready]`, PNG screenshot |
| `storage-apis` | `localStorage` / `indexedDB` / `Worker` presence + localStorage round-trip |
| `entity-persistence` | create one entity through the editor UI, confirm the `dks-canonical` write, reload, see it in the library |
| `library-search` | type a seed entity name into "Search library", results shrink but do not empty |
| `graph-svg` | graph view renders an SVG element |
| `export-json` | JSON export button exists, click produces no console/runtime errors (partial: WebDriver cannot intercept the download payload) |

Every check records the exact commands it ran, response previews, console and
runtime errors captured in the page, and a classification: `PASS`,
`APP-DEFECT`, `UNSUPPORTED-API`, `ENGINE-DEFECT`, or `ALPHA-UNSTABLE`.

## Run the driver

Ladybird's WebDriver is built from source; no prebuilt Linux driver binaries
are documented for the 2026.50.x alpha [research — verify against the current
alpha docs]:

1. Install or build the Ladybird alpha (macOS or Linux only).
2. Build the WebDriver target from a source checkout:

   ```bash
   cmake -B Build/release -DCMAKE_BUILD_TYPE=Release
   cmake --build Build/release --target WebDriver
   # equivalently: cd Build/release && ninja WebDriver
   ```

3. Run it on loopback:

   ```bash
   Build/release/bin/ladybird-driver --headless --listen-address 127.0.0.1 --port 9779
   ```

## Run the suite

```bash
pnpm run dev                     # terminal 1 — the app (seed workspace only)
Build/release/bin/ladybird-driver --headless --listen-address 127.0.0.1 --port 9779   # terminal 2
pnpm test:ladybird               # terminal 3
# equivalent: LADYBIRD_DRIVER_URL=http://127.0.0.1:9779 node scripts/ladybird/smoke.mjs
```

| Variable | Default | Meaning |
| --- | --- | --- |
| `LADYBIRD_DRIVER_URL` | unset | Driver base URL. **Unset → the suite prints one skip line and exits 0.** |
| `LADYBIRD_APP_URL` | `http://127.0.0.1:3000` | App base URL the driver navigates to |

Exit codes: `0` when every check is `PASS` or `UNSUPPORTED-API` (a gap is
recorded, not failed); `1` on any `APP-DEFECT`, `ENGINE-DEFECT`,
`ALPHA-UNSTABLE`, or an invalid env value. Artifacts land in
`test-results/ladybird/` (`results.json`, `first-boot.png`).

## Data safety

- The driver session is deleted at the end (`DELETE /session`), so the browser
  profile is disposable; never pass `--profile-path`.
- The suite only drives the dev server's seed workspace — never real user
  data.
- The only direct page writes are one dedicated `__ladybird_probe` key in
  `localStorage` (removed immediately) and entity creation through the app's
  own editor UI inside that disposable session.
- Both URLs must stay on loopback; the runner refuses anything else.
