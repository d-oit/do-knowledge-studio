# Plan 232 — at-rest post-merge security pass (2026-11-30)

**Source**: PR #1243 (`7f813c12`), follow-up to Wave-11 sign-off hold.
**Scope**: offline review of `src/lib/studio/at-rest-*`, no code changes.

## Verdict: PASS with P3 notes (no P1/P2)

### What holds
- AES-256-GCM, random 12B IV per envelope, PBKDF2-HMAC-SHA256 600k iterations.
- Header fields bound as AAD; iteration count enforced (`!==` refuses), version refused.
- Keys non-extractable (`deriveKey(..., false, ...)`), module-memory only, never persisted/logged.
- Decrypt returns `ok:false`, never throws for bad input; callers fail closed.
- Enable verifies write-read-decrypt + fingerprint before deleting plaintext + setting flag.
- Revisions migrate in one atomic transaction with in-memory restore on failure.
- Cross-tab: exclusive Web Lock for migrations, shared lock for writes, owner token + `markersMatch`.
- `isAtRestMigrationActive` fail-open on unreadable storage preserves honest fail-closed refusal (`preserved:false`).
- Min passphrase 16 + confirmation match; empty passphrase refused on unlock.
- Lock clears store corpus + search cache + semantic cache; JS zeroization limits documented.

### P3 notes (no action required)
1. `endAtRestMigration` clear path uses `=== token` while owner check uses `markersMatch` — same-origin, no remote oracle, not exploitable. Leave.
2. `markersMatch` early-returns on length mismatch — same rationale. Leave.
3. No unlock rate-limiting — offline device attacker can brute-force; PBKDF2 600k is the mitigation. Future: OS keychain / backoff (needs ADR, out of scope).
4. Passphrase lingers as JS string — immutable, cannot zeroize; documented in `at-rest-memory.ts`. Leave.

## Falsifiable exit
- [x] No key material in localStorage/IDB/logs (grep `sessionKey` writes: only memory).
- [x] No plaintext fallback on decrypt failure (all `!outcome.ok` refuse).
- [x] Quality Gate + E2E green on #1243 (9/9 at-rest+durability, 102 unit).
