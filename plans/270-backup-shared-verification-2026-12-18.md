# Plan 270 — Shared backup archive verification across Studio and dks-core (#1394) (2026-12-18)

**Source**: issue #1394 — plan 264 finding 3. PR #1382 aligned optional
searches and authenticated headers, but `packages/dks-core/src/backup.ts` and
`src/lib/backup/archive.ts` still enforce parallel format rules: two
hand-maintained copies of the encryption-header shape, ciphertext integrity,
decrypt flow, path inventory, and digest checks. Core's own
`backup-crypto.ts` documented the hazard ("the format constants must move in
lockstep with the studio's `archive-format.ts`").

## Fix

- **New `packages/dks-core/src/backup-checks.ts`** — the single, dependency-
  free implementation of the shared checks: encryption-header shape (pinned
  algorithm/KDF, 100k–10M iterations, hex-64 digest — constraints previously
  mirrored in the studio's `EncryptionHeaderSchema`), base64 + ciphertext
  digest verification before any key derivation, the PBKDF2/AES-256-GCM
  decrypt + inner manifest/files shape flow, manifest structural shape, path
  inventory (required/optional/unknown), and per-file digests. Payload files
  live in a `Map` (commit 3f544c6), so own-property-safe lookups keep a
  manifest entry named `toString`, `constructor`, or `__proto__` from
  reaching the prototype chain (the studio reader previously indexed
  `files[entry.path]` directly).
- **dks-core `backup.ts`** (480 → ~330 lines) consumes the shared checks and
  re-exports the moved constants/types — the package's public surface is
  unchanged; it also re-exports `REQUIRED`/`OPTIONAL_BACKUP_FILE_PATHS` from
  the public index now.
- **Studio `archive.ts`** delegates decryption checks
  (`decodeAndVerifyCiphertext` + `decryptArchiveInner`), path inventory, and
  digest checks to core; its typed `ManifestSchema`/`EnvelopeSchema` parse,
  payload validation (ExportPayload/SavedGraphViews/SavedSearches schemas,
  references, counts), and public error contracts stay exactly as they were
  (message strings kept where they were studio-specific, e.g.
  "enter its passphrase").
- **Studio `archive-format.ts`** imports the format/KDF/path constants from
  `dks-core` instead of duplicating them — the AAD binding on the encryption
  side now moves in lockstep by construction, closing the documented
  one-sided-bump hazard. Crypto params only the encryptor uses
  (`KDF_SALT_BYTES`, `AES_IV_BYTES`, `AES_TAG_BITS`) stay local.

## Verification (LESSON-041 fail-first)

- New `src/lib/backup/archive-parity.test.ts`: both readers run against the
  same fixtures — plain / encrypted × with / without saved collections (25
  tests) — accepting all four and rejecting, with **identical codes on both
  readers**: missing `encryption` field, KDF iterations below the floor,
  unsupported algorithm, non-hex ciphertext digest, ciphertext-digest
  mismatch, wrong passphrase, tampered payload file, missing required path,
  unknown path. Payload-level tampering
  is proven on plain archives (an encrypted envelope carries its files inside
  the ciphertext, so envelope-level edits there are no-ops by construction).
- Fail-first 1: the old prototype-indexing digest read re-injected into the
  studio reader → `treats a prototype-named manifest path as a missing file`
  failed ("payload checksum mismatch: toString" instead of "missing payload
  file: toString"); restored → green.
- Fail-first 3 (PR #1409 review): `verifyEncryptionHeaderShape` treating
  `undefined` as unencrypted → the four "rejects an envelope missing the
  encryption field" parity tests failed (core returned `ok: true` on plain,
  `payload` on encrypted; studio returned `format`); restored → green.
- Fail-first 2: core's iteration floor relaxed to 1_000 → the two
  "rejects KDF iterations below the floor" parity tests failed (readers
  disagreed: `format` vs `decrypt-failed`); restored → green.
- Suites: dks-core 125 ✓ (build clean), dks-cli 200 ✓, dks-mcp 22 ✓,
  studio `src/lib/backup/` 64 ✓.

## Close criteria

- [x] Shared manifest, path, digest and decryption checks live in core; Studio keeps its payload validation and error contracts (code + messages unchanged, proven by the untouched studio suite).
- [x] Both readers accept the same plain/encrypted fixtures with and without searches and reject tampered headers, unknown/missing paths, wrong passwords and bad hashes with the same codes (parity suite).
- [x] Fail-first evidence recorded for both injected defects.

## Outcome

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Shared check module + both readers delegating, parity-proven | Done | 25 parity + 20 studio + 125 core + 200 CLI + 22 MCP tests green; three fail-first proofs recorded |
