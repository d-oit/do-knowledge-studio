# PWA Cache Storage Inventory & Policy

## Overview
DO Knowledge Studio uses a Progressive Web App (PWA) Service Worker (`public/sw.js`) to provide offline support for the static application shell and embedding-model assets.

As a privacy-first, local-first knowledge workspace, the application strictly prevents authenticated, personalized, AI provider, or non-idempotent network responses from being stored in shared `CacheStorage`.

---

## Active Cache Storage Inventory

| Cache Key | Scope & Strategy | Contents | Lifecycle / Purge Trigger |
| :--- | :--- | :--- | :--- |
| `dks-static-<generation>` | App Shell (Cache-First) | JS/CSS bundles, HTML entry point, fonts, static icons, and the URLs listed in `/precache-manifest.json`. `<generation>` is the build epoch-ms stamped into that manifest. | Retained across active sessions. `activate` keeps the `ROLLBACK_GENERATIONS` (2) newest generations and deletes older ones, so a deploy that goes bad can be rolled back without re-downloading the shell ([ADR 063](../plans/ADRs/063-pwa-generation-cache-rollback.md)). Cache names whose suffix is not a number (legacy fixed names, `fallback`) are never auto-deleted. |
| `dks-model-v1` | Embedding Model Assets (Cache-First) | Model weights and tokenizer files from the Hugging Face CDN | Retained across shell deploys; evicted oldest-first when it exceeds its byte budget, or on user cache clear. |

---

## Cacheability & Privacy Rules

### 1. HTTP Methods
- **Allowed**: `GET`, `HEAD`
- **Blocked**: `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`
- Non-idempotent requests are passed directly to the network via `fetch(request)` and are **never** stored or replayed by the service worker.

### 2. Request Header Exclusions
A request is bypassed and **never cached** if it carries any of the following:
- `Authorization` header
- `Cookie` header
- `Cache-Control` header containing `no-store` or `no-cache`
- `Pragma` header containing `no-cache`

### 3. Response Header Exclusions
A response is rejected and **never written to CacheStorage** if:
- HTTP status is not successful (`200-299`)
- `Cache-Control` header contains `private` or `no-store`

### 4. Same-Origin API Requests
The app ships no same-origin API routes, so no API responses are cached. Any
same-origin request that is not a navigation or static asset is passed straight
to the network without caching. AI provider calls (OpenRouter, Ollama, local
models), web research proxies, and WebRTC signaling traffic are therefore never
stored in `CacheStorage`.

---

## Readiness Privacy Inventory

Readiness is the work the app does before it can run offline: installing the
service worker and filling `dks-static-<generation>` from the precache manifest.
The inventory below states what that work may touch, and two tests enforce it:

- `src/lib/studio/pwa-privacy-inventory.test.ts` audits the committed manifest
  and `public/sw.js` statically: same-origin root-relative paths only, no query
  or fragment, only allowlisted asset extensions, no corpus/AI/provider path
  fragment, fixed shell files plus `/_next/static/**` only, no remote
  `importScripts`, no `eval`/`new Function`.
- `e2e/pwa-upgrade.spec.ts` audits the installed shell in a real browser: every
  cache entry is same-origin, no `/api` entry exists, and no note text created
  through the UI appears in any cached response body.

| Question | Answer |
| :--- | :--- |
| Is user corpus precached? | **No.** Readiness downloads build output and shell files only; canonical data lives in IndexedDB and is never fetched by the worker. |
| Are AI prompts or provider responses precached? | **No.** No `/api` route exists, AI calls are cross-origin and uncacheable by policy (§3), and the worker's fetch handler passes unknown paths straight to the network. |
| Does readiness require a remote service? | **No.** Every precache URL is same-origin and served by the app's own host. Embedding-model weights are a separate, user-initiated download into `dks-model-v1`. |
| Are credentials stored? | **No.** `Authorization`/`Cookie` requests are bypassed (§2), and no URL carrying a query or fragment may enter the manifest. |
| Does an update download before the user agrees? | It may precache the waiting generation (fail-closed, read-back verified), but the running page keeps its own generation until the user accepts the update notice; both generations remain cached ([ADR 063](../plans/ADRs/063-pwa-generation-cache-rollback.md)). |

---

## User-Visible Cache Management
Users can manually clear all PWA cache storage containers at any time via the UI:
1. Navigate to **Export / Backup** view (`ExportView`).
2. Click **Clear offline cache**.
3. Confirm in the modal dialog. All `CacheStorage` instances are purged via `clearAppCaches()`.
