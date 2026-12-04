# Plan 241 — Saved-searches ADR (2026-12-04)

**Scope:** Documentation only: audit the built-but-unwired saved-searches
domain model (#1137, #1154) against the persistence precedents and record the
wiring decision as ADR 060. No app code changes.

## Waves

| Wave | Work | Status |
| ---- | ---- | ------ |
| 1 | Audit `src/lib/studio/saved-searches.ts` (unwired since #1154), the graphViews/proposals envelope precedents, and the migration machinery; record ADR 060 (Proposed): envelope persistence, no version bump, `data/searches.json` backup payload, Library strip with debounced counts | Done |
| 2 | Envelope field + store actions (save/apply/rename/delete with cap toast) | Pending approval |
| 3 | Library surface: saved-searches strip, debounced counts, save-current-search action | Pending approval |
| 4 | Backup `data/searches.json` payload + restore tolerance + E2E | Pending approval |

## Notes

- ADR 060 supersedes Plan 237 wave 5's "schema-version migration" assumption:
  graphViews (#1058) and proposals (#1057) prove additive optional+default
  envelope fields hydrate without one, and migrations here are per-record
  backfills.
- Implementation (waves 2–4) starts once the ADR is accepted.
