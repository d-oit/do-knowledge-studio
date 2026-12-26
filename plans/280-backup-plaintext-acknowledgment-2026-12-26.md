# Plan 280 — Explicit plaintext acknowledgment for at-rest backups (#1455, PR 5)

Status: **Done**

## Problem

When the workspace uses at-rest encryption, the corpus is encrypted in
IndexedDB — but folder backup archives (.dksb) are written **unencrypted**.
The panel showed only a passive warning; nothing prevented a scheduled or
manual backup from writing plaintext archives without the user's explicit
consent. Enabling library encryption could silently imply that external
copies are also encrypted.

## Fix

- **`auto-backup.ts`**: added `plaintextAcknowledged: z.boolean().optional()`
  to the settings schema (default `false`, normalized on load for legacy
  settings).
- **`auto-backup-runner.ts`**: added `'plaintext-not-approved'` skip reason
  and `requirePlaintextAck` option. When set and the settings lack
  acknowledgment, the run skips before any write — scheduled or manual.
- **`use-auto-backup.ts`**: passes `requirePlaintextAck:
  isAtRestEncryptionEnabled()`; `'plaintext-not-approved'` is an ignorable
  skip for scheduled runs (surfaced in the panel, not as an error toast).
- **`auto-backup-confidentiality-notice.tsx`** (new): extracted
  sub-component with three states — standard warning (at-rest off),
  acknowledgment required (at-rest on, not acknowledged), persistent
  reminder (at-rest on, acknowledged). Keeps the panel under the 500-LOC
  limit.
- **`auto-backup-panel.tsx`**: wires the notice, disables "Back up now"
  until acknowledged when at-rest is on, passes `requirePlaintextAck` to
  manual runs, and toasts on `'plaintext-not-approved'`.
- **i18n**: 4 new message keys for the acknowledgment flow.

## Tests (fail-first, LESSON-041)

- 3 new runner tests: skips when at-rest requires ack and not given; runs
  when acknowledged; runs when at-rest doesn't require it.
- 4 new component tests for the confidentiality notice (3 states +
  encrypted export link).
- Updated `use-auto-backup.test.tsx` seed settings with
  `plaintextAcknowledged: true` so readiness-gating tests are unaffected.
- **Re-injected the defect** (gate disabled): the skip test failed. Restored
  the fix; all 39 runner tests pass.

## Verification

- Full suite: 4489 passed, 0 failed (351 files)
- Lint: zero warnings | Typecheck: pass | Build: pass
- Panel: 449 lines (under 450 warn threshold)

## Files

| File | Change |
|------|--------|
| `src/lib/studio/auto-backup.ts` | `plaintextAcknowledged` field + default + load normalization |
| `src/lib/backup/auto-backup-runner.ts` | `'plaintext-not-approved'` reason + `requirePlaintextAck` gate |
| `src/lib/backup/auto-backup-runner.test.ts` | 3 new gate tests |
| `src/components/studio/views/use-auto-backup.ts` | Pass `requirePlaintextAck`, ignorable skip |
| `src/components/studio/views/use-auto-backup.test.tsx` | Seed `plaintextAcknowledged: true` |
| `src/components/studio/views/auto-backup-panel.tsx` | Wire notice, disable button, handle skip reason |
| `src/components/studio/views/auto-backup-confidentiality-notice.tsx` | New sub-component (3 states) |
| `src/components/studio/views/auto-backup-confidentiality-notice.test.tsx` | 4 new component tests |
| `src/lib/i18n/messages/auto-backup.ts` | 4 new message keys |

## Remaining #1455 work

- Writer coordination (#1453) — separate data-loss issue
- Encrypted `.dksb` opt-in using the session key (requires backup format
  changes to support CryptoKey-based encryption; the current format expects
  a passphrase string and the session key is non-extractable)
