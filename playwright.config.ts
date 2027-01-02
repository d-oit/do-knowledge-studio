import { defineConfig, devices } from '@playwright/test';
import { previewBypassValue } from './e2e/helpers/preview';

/**
 * Preview mode: run the suite against a deployed URL (e.g. a Vercel preview)
 * instead of a local server.
 *
 * - `PREVIEW_URL=https://<deployment>.vercel.app` switches `baseURL` to the
 *   remote deployment and treats the run as a production build (offline specs
 *   included), because previews serve `next start` output.
 * - Vercel Deployment Protection is satisfied with the
 *   `x-vercel-protection-bypass` header. The secret is never committed: pass
 *   it via `VERCEL_PROTECTION_BYPASS`, or pass a file path via
 *   `VERCEL_BYPASS_FILE` (e.g. `/tmp/.vpb` written with `vercel api`), which
 *   the config reads at load time.
 * - The Next app `webServer` entry is skipped in preview mode; only the local
 *   y-webrtc signaling service is still spawned for the independent-peer specs.
 */
const previewUrl = process.env.PREVIEW_URL?.trim() || '';
const isPreviewRun = previewUrl.length > 0;

// TLA is safe here: Playwright loads the TS config as ESM (`"type": "module"`).
const previewBypass = isPreviewRun ? await previewBypassValue() : '';

/**
 * Production mode: serve the built app instead of `next dev`.
 *
 * A development server chunks the app differently on every request, so its
 * asset URLs can never match the committed precache manifest. Any test that
 * asserts real offline behavior therefore needs `pnpm run build` output and
 * `pnpm run start`, gated behind an explicit env flag so the default
 * `pnpm run test:e2e` keeps its fast development loop.
 */
const isProductionRun = process.env.PLAYWRIGHT_PRODUCTION === '1' || isPreviewRun;

/**
 * Specs that only make sense against a production build.
 *
 * Excluded from the default (development) run and from every non-Chromium
 * project — the offline navigation contract is asserted through Chromium's
 * CDP cache control and browser-context offline mode, which WebKit and the
 * emulated mobile devices do not provide. Stated plainly, because an earlier
 * version of this comment claimed otherwise: the production offline suite
 * runs the `chromium` (desktop-viewport) project only, so mobile-viewport
 * behavior of the offline views is NOT covered there — the dev-server
 * `mobile` project exercises the views, but never the offline contract.
 */
const PRODUCTION_ONLY_SPECS = ['**/offline-views.spec.ts', '**/pwa-upgrade.spec.ts'];

/**
 * Specs that cannot run against a remote preview deployment.
 *
 * - `multi-device-sync` points two contexts at `localhost:3000` and
 *   `127.0.0.1:3000`: distinct origins are the whole point (no shared
 *   BroadcastChannel), and preview mode starts no local app server.
 * - `offline-views` waits for service-worker control, which never resolves
 *   on the remote deployment in this harness; the offline contract stays a
 *   local production-build concern (`PLAYWRIGHT_PRODUCTION=1`).
 * - `pwa-upgrade` proxies a local production server through its own loopback
 *   origin to switch between two deployment generations, so it needs the app
 *   server preview mode does not start.
 */
const PREVIEW_INCOMPATIBLE_SPECS = [
  '**/multi-device-sync.spec.ts',
  '**/offline-views.spec.ts',
  '**/pwa-upgrade.spec.ts',
];

/**
 * Frame-timeline perf spec: Chromium desktop only.
 *
 * The measurement is a frame cadence, which is a property of one rendering
 * engine on one viewport — repeating it under WebKit or a phone viewport would
 * produce four numbers describing four different machines' worth of emulation
 * and quadruple the suite's slowest test for no additional signal. The
 * thresholds also only mean anything against the configuration the baseline in
 * `plans/perf-baselines.md` was recorded on.
 */
const FRAME_TIMELINE_SPECS = ['**/graph-frame-timeline.spec.ts'];

/**
 * Local y-webrtc signaling service for the independent-peer sync specs.
 *
 * The public signaling endpoints are shared infrastructure and make the suite
 * depend on network reachability and unrelated room traffic. The installed
 * y-webrtc package ships its own signaling server; serving it on loopback keeps
 * peer discovery deterministic. `getSignalingServers` deliberately accepts
 * plaintext `ws://` only for loopback hosts.
 */
const SIGNALING_PORT = 4444;
const SIGNALING_URL = `ws://127.0.0.1:${SIGNALING_PORT}`;

export default defineConfig({
  testDir: './e2e',
  testIgnore: isPreviewRun ? PREVIEW_INCOMPATIBLE_SPECS : isProductionRun ? [] : PRODUCTION_ONLY_SPECS,
  timeout: 30000,
  retries: 1,
  // `list` is the console summary. CI additionally writes the HTML report the
  // workflow uploads, because the list reporter alone creates no
  // `playwright-report/` directory for that step to pick up (plans/153).
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: isPreviewRun ? previewUrl : 'http://localhost:3000',
    trace: 'on-first-retry',
    ...(previewBypass ? { extraHTTPHeaders: { 'x-vercel-protection-bypass': previewBypass } } : {}),
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'mobile',
      use: { ...devices['iPhone 13'] },
      testIgnore: [...PRODUCTION_ONLY_SPECS, ...FRAME_TIMELINE_SPECS],
    },
    {
      name: 'tablet',
      use: { ...devices['iPad Pro 11'] },
      testIgnore: [...PRODUCTION_ONLY_SPECS, ...FRAME_TIMELINE_SPECS],
    },
    {
      name: 'desktop-xl',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1920, height: 1080 },
      },
      testIgnore: [...PRODUCTION_ONLY_SPECS, ...FRAME_TIMELINE_SPECS],
    },
  ],
  webServer: isPreviewRun
    ? [
        {
          command: 'node node_modules/y-webrtc/bin/server.js',
          url: `http://127.0.0.1:${SIGNALING_PORT}`,
          env: { PORT: String(SIGNALING_PORT) },
          timeout: 15000,
          reuseExistingServer: !process.env.CI,
          stdout: 'pipe',
          stderr: 'pipe',
        },
      ]
    : [
    {
      command: 'node node_modules/y-webrtc/bin/server.js',
      url: `http://127.0.0.1:${SIGNALING_PORT}`,
      env: { PORT: String(SIGNALING_PORT) },
      timeout: 15000,
      reuseExistingServer: !process.env.CI,
      stdout: 'pipe',
      stderr: 'pipe',
    },
    {
      command: isProductionRun ? 'pnpm run start' : 'pnpm run dev',
      // Readiness is a real HTTP response, not a bound port: `port` is satisfied as
      // soon as `next dev` binds, while it is still compiling. On 2026-09-24 a PR run
      // started 149 tests against a server that could not serve yet and 140 failed on
      // their readiness waits (plans/153). `url` also turns a server that never
      // becomes healthy into one clear timeout instead of a wall of test failures.
      url: 'http://localhost:3000',
      timeout: 120000,
      // Production runs must never adopt a stray server on the port: a dev server
      // there serves different chunks than the ones the precache manifest lists.
      reuseExistingServer: !isProductionRun && !process.env.CI,
      // Point the browser bundle at the local signaling service. Development
      // reads this at server start; the production offline suite does not join
      // a sync room, so its build-time fallback is irrelevant there.
      env: {
        ...process.env,
        NEXT_PUBLIC_YJS_SIGNALING_SERVERS: SIGNALING_URL,
      },
      // Pipe the dev server's own output into the job log: with the default the
      // server is invisible, which is what made that failure undiagnosable.
      stdout: 'pipe',
      stderr: 'pipe',
    },
  ],
});
