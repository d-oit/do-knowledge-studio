# Plan 284 — Writer lease UI banner (#1453, PR 4)

Status: **Done** — implementation complete, pending PR

## Problem

The writer lease gate (Plan 283) refuses writes from secondary tabs, but the
user gets no visible explanation. Edits appear to save (the store updates in
memory) but silently fail to persist — the user has no way to know why.

## Fix

- **`writer-lease-session.ts`**: added `subscribeToWriterLeaseStatus()` —
  a listener set notified whenever the status changes (via a `setStatus()`
  helper that replaces all direct `currentStatus` assignments).
- **`writer-lease-banner.tsx`** (new): fixed bottom banner that shows when
  the lease status is `denied` (read-only, `role="alert"`) or `degraded`
  (Web Locks unavailable, `role="status"`). Hidden for `held`, `acquiring`,
  and `not-required`. Subscribes to status changes via
  `subscribeToWriterLeaseStatus()`.
- **`storage-status.ts`** (i18n): added `writerLease.readOnlyBanner` and
  `writerLease.degradedBanner` message keys.
- **`app/layout.tsx`**: renders `<WriterLeaseBanner />` alongside
  `<OfflineIndicator />` inside the `Announcer` provider.

## Banner states

| Status | Banner | Role | Message |
|--------|--------|------|---------|
| `denied` | Shown | `alert` | "Read-only: another tab is editing this encrypted workspace..." |
| `degraded` | Shown | `status` | "Warning: this browser cannot coordinate tabs..." |
| `held` | Hidden | — | — |
| `acquiring` | Hidden | — | — |
| `not-required` | Hidden | — | — |

## Tests

7 banner tests: hidden for not-required/held/acquiring; shown for denied
(alert role) and degraded (status role); updates via subscription; unsubscribes
on unmount. All 40 lease-related tests pass (banner + session + lease + guards).

## Files

| File | Change |
|------|--------|
| `src/lib/studio/writer-lease-session.ts` | Added `subscribeToWriterLeaseStatus()` + `setStatus()` helper |
| `src/components/studio/writer-lease-banner.tsx` | NEW — banner component |
| `src/components/studio/writer-lease-banner.test.tsx` | NEW — 7 tests |
| `src/lib/i18n/messages/storage-status.ts` | 2 new message keys |
| `src/app/layout.tsx` | Render `<WriterLeaseBanner />` |

## Remaining #1453

- PR 5: real-browser two-tab canary tests with a real corpus
