# Plans Index

**Updated**: 2027-01-01
**Method**: GOAP (Goal-Oriented Action Planning) with ADRs

Plan records are filed as `plans/NNN-slug.md`, where `NNN` is the plan number used
below; accepted decision records are in `plans/ADRs/NNN-slug.md`. Work still in
flight or just landed is kept wave-by-wave below; every landed plan is one row.
SHA citations name the commit that is reachable from `main`: a pull request that
merged as a squash is cited by its squash commit, because the branch commits it
carried no longer exist.

## Active work

### Plan 298 — MCP proposal batches import into the offline review inbox (2027-01-01)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | One shared `dks.proposal-batch` envelope in `dks-core` | Done | `schemaVersion: "1"`, bounded items/fields, content-addressed ids, per-item validation that reports `invalidItems` instead of dropping them; no verification field, no URL, no fetch |
| 2 | `dks-mcp` results are importable batch files | Done | `propose_entity`/`propose_claim`/`propose_link` return a complete batch plus the legacy trio, with bundle id/digest and per-concept revision; tools stay gated behind the bridge flag |
| 3 | Studio preview → explicit add | Done | Preview shows provenance and an add/skip/refuse reason per item (absent/ambiguous concept, self-link, duplicate link, existing claim/entity, revision differs, cycle risk, duplicate item); Cancel and Close write nothing |
| 4 | Canonical accept through the existing actions | Done | Claim accept creates an `unverified` claim with `web:`/`mcp:` provenance; link accept is one `commitEntity` (undoable); reject keeps the audit status without creating |
| 5 | Idempotent re-import | Done | `addProposals` never replaces a stored record, so Accept/Reject decisions survive a second import of the same file |
| 6 | Browser coverage + verification | Done | `e2e/mcp-proposal-import.spec.ts` (preview/cancel/reload/accept/reject/duplicate re-import); 13 injected defects observed failing; lint, typecheck, typecheck:test, typecheck:e2e, dks-core 179, dks-mcp 29 and 291 targeted unit tests green |

See [Plan 298](298-mcp-proposal-import-2027-01-01.md). Issue #1466.

### Plan 303 — Static-analysis hotspots need a local guard (2027-01-01)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Catch the three Codacy-only shapes before a push | Done | `scripts/check-static-analysis-hotspots.mjs`: settle-callback arrow shorthand, `Object.entries`-derived computed key writes, request-derived URLs into HTTP clients |
| 2 | Make the detectors themselves testable | Done | `--self-test` runs first in the gate: each rule must flag its sample and ignore a benign one, so a broken regex fails instead of passing everything |
| 3 | Scope to changed lines, like Codacy | Done | Working-tree diff against the base (staged changes included); the commit-only diff was vacuous |
| 4 | Wire into gate + docs | Done | `scripts/lib/language-checks.sh`; `agents-docs/GIT-WORKFLOW.md` links the check; LESSON-071 records the credential diagnosis |
| F1 | Clear the 5 pre-existing `wire-derived-object-key` hits | Open | `logger.ts`, `custom-types.ts`, `causality.ts` ×2, `tombstones.ts`; then gate `--all` |
| F2 | Write-scoped Codacy token | Open | Stored credentials are read-only: every ignore/reanalyze write 404s, so a genuine FP cannot be suppressed |
| F3 | Fast node test for the deploy fixture | Open | Its only consumer needs a production build + browser, which is why a proxy rewrite took two slow runs |

See [Plan 303](303-static-analysis-hotspot-guard-2027-01-01.md).

### Plan 299 — Property filters and custom timeline dates (2027-01-01)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Typed predicates over the Plan 244 field registry | Done | `property-predicates.ts`: exact/contains/empty/notEmpty, numeric equality + comparisons, date equals/before/after/between at local calendar-day granularity; impossible days rejected; reconciles unsupportable predicates with a named reason |
| 2 | One filter pipeline for every entity list | Done | `entity-filter-pipeline.ts` composes tag/description/property facets for the Library list, the active-filter badge, saved-collection counts and the Timeline |
| 3 | Persisted predicates, reconciled on type/field change | Done | `propertyPredicates` is an additive, tolerant envelope key (a corrupt filter degrades to "no predicate" rather than quarantining the corpus); `setTypeFilter`, `removeCustomTypeField`, `removeCustomEntityType` reconcile and report |
| 4 | Saved views round-trip property predicates | Done | Optional versioned `propertyFilter`; pre-299 records validate and re-serialize byte-identically; unknown version/type/field refuse with named reasons |
| 5 | Timeline date source + undated recovery | Done | Created/Updated/date-property sources, "Without selected date" group, claim timestamps kept distinct, switching never mutates entity data |
| F1 | Real-browser coverage (keyboard, mobile, property rows) | Open | No Playwright spec in this change; the issue's E2E criterion is unmet |
| F2 | Backup/import round trip for `propertyFilter` | Open | Rides the envelope schema (covered by schema tests), not exercised through the import path |
| F3 | `store-persist.test.ts` flake under full parallel load | Open | Reproduced on `main` at `f8eae884`; passes isolated and at `--maxWorkers=2` |

See [Plan 299](299-property-filters-timeline-2027-01-01.md). Issue #1461.

### Plan 301 — File-bundle share boundary follows the sync scope (2027-01-01)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | One scope-selection composition point for shares | Done | `selectRecordsForShare` in `src/lib/sync/scope.ts` reuses the room path's `filterEntitiesByScope`/`filterClaimsByScope` and returns excluded counts |
| 2 | File bundle exports only scoped records | Done | `SyncFilePanel` subscribes to `syncScope`, exports the selection, and refuses `local-only`/empty selections instead of writing an empty or full bundle |
| 3 | Visible included/excluded counts before export | Done | Summary + excluded lines; the room path already had them, the file path did not |
| F1 | Define scope on **import** (reception policy) | Open | Import merges regardless of the active scope today; needs a decision |
| F2 | Real-browser bundle-download case | Open | Component test asserts the download payload; a browser run would also cover the download event |
| F3 | Persisted scope manifest (#1448 criterion 6) | Open | Scope is still session-only, so counts reset to `all` on reload |

See [Plan 301](301-sync-file-bundle-scope-2027-01-01.md). Issue #1448.

### Plan 297 — Ten sources sit inside the file-size warning band (2027-01-01)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | `src/lib/studio/cross-tab.ts` (499 LOC) split before its next edit | Open | One line from the enforced 500 limit; split channel transport from payload validation |
| 2–5 | `bridge.ts`, `editor-claims-panel.tsx`, `use-ai-harness-chat.ts`, `graph-view.tsx` | Open | See seam table in the plan |
| 6–10 | `library-entities.tsx`, `sync-helpers.tsx`, `providers.ts`, `at-rest-workspace.ts`, `mention.ts` | Open | Pure moves, one PR each |

See [Plan 297](297-file-size-warning-band-2027-01-01.md).

### Plan 296 — Two-generation PWA upgrade E2E, multi-tab coordination, privacy inventory (2027-01-01)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Switchable two-generation deployment fixture over the real worker + real build | Done | `e2e/helpers/generation-deploy.ts`: serves real `public/sw.js` per generation, real manifest shape, proxies the production build; ephemeral origin per test |
| 2 | Two-generation upgrade spec (waiting generation, rollback window, bounded pruning) | Done | Both generations cached after an accepted upgrade; third generation prunes the oldest. Fails when `ROLLBACK_GENERATIONS` drops to 1 |
| 3 | Multi-tab coordination spec | Done | Every controlled tab reloads exactly once (no loop); note created in the second tab survives. Corrected a wrong first-draft assumption (see plan) |
| 4 | Failed/redundant install truthfulness + recovery | Done | Install reaches `redundant`, no affordance shown, no reload, cache unchanged; repaired deploy succeeds |
| 5 | Readiness privacy inventory (static + browser) | Done | `pwa-privacy-inventory.test.ts` audits manifest + worker; browser spec asserts same-origin shell and no corpus text. `docs/CACHE_INVENTORY.md` corrected |
| F1 | Gate the coordinated reload on an explicit unsaved-work guard | Open | Needs #1451's persisted draft; unsaved overlay text is still lost by the reload |
| F2 | `ROLLBACK_GENERATIONS` counts generations, not time | Open | Two fast deploys can outrun a user's rollback budget (ADR 063) |

See [Plan 296](296-pwa-upgrade-e2e-privacy-inventory-2027-01-01.md). Issue #1493.

### Plan 295 — Test console suppression follow-ups (2027-01-01)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| F1 | Fix React act() warnings in component tests (wrap async updates in act/waitFor) | Open | Hidden by console suppression in setup.ts; filed from test-noise PR |
| F2 | Add missing `@/test/fake-idb` imports to component tests touching IndexedDB | Open | Hidden by console suppression; per-file import model is correct, imports were never added |
| F3 | Decide suppression breadth: keep broad (all levels) or narrow to non-error after F1/F2 | Open | Tradeoff: noise vs diagnosability of swallowed errors |

See [Plan 295](295-test-console-suppression-followups-2027-01-01.md).

### Plan 294 — Authenticate WebRTC peers and align room privacy (2026-12-30)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 0 | Re-audit + ADR 065 | Done (re-audit) | Issue stale (audited at `8ab3fe1e`); current code already has 128-bit room ids + versioned invites; real gaps confirmed (blank-password gating, self-asserted presence, no trust states) |
| 1–6 | Gating, presence labeling, device keys/fingerprints/trust states, membership events, capability entropy + legacy mode, tests | Open | See [Plan 294](294-peer-authentication-2026-12-30.md). Issue #1456. |

### Plan 292 — Sync-scope review follow-ups (2026-12-30)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| F1 | Merge-input filter default-clock fix (P2-1, pre-existing) | Open | Filed from PR #1509 post-merge review |
| F2 | Guard `getDeviceId()` throws in reconciliation/subscribe paths + isolate recovery listeners (P2-4 + P3) | Open | Filed from PR #1509 post-merge review |
| F3 | Fail-closed scope resolution on store-access error (P2-3 catch) | Open | Filed from PR #1509 post-merge review |
| F4 | Threat-model doc for forgeable tombstones (P2-6, pre-existing) | Open | Documentation only; cross-ref #1456 |
| F5 | Tighten E2E header wording (P2-5) | Open | Comment-only |

Declined as documented design (recorded in Plan 290 / ADR 064, not re-litigated):
P2-2 `__syncOrigin` auth (→ #1456), P2-3 session-only/`all` default, P2-5 room-wide
hide propagation. See [Plan 292](292-sync-scope-review-followups-2026-12-30.md).

### Plan 260 — Verified-only graph filter toolbar toggle (2026-12-14)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1–3 | GOAL.md spec-optional item: verified-only composition helpers in `graph-query.ts`, a labeled toolbar toggle composing over facet and query results, session-level local state (not persisted), unit/component/e2e tests | Done | See [Plan 260](260-verified-only-graph-filter-2026-12-14.md) |
| 4 | Verification | Done | Lint, typecheck, typecheck:test, 4107+ tests, build, and quality gate green; LESSON-041 re-injections recorded in the plan; targeted e2e 3/3 on chromium |

### Plan 262 — Ladybird compatibility assessment: opt-in smoke suite + report (2026-12-14)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Opt-in WebDriver smoke suite (Issue #1204) | Done | `scripts/ladybird/smoke.mjs` + `probes.mjs`: six classified checks; clean skip without `LADYBIRD_DRIVER_URL`, classified failure on a bogus driver URL; supersedes the plan-235 binary-spawn runner |
| 2 | Compatibility report | Done | API matrix ([research] / [verified-in-suite]), precise service-worker break list, gaps, go/no-go: keep as opt-in experiment, no CI gate or support promise |
| 3 | Verification | Done | Lint, typecheck, typecheck:test, tests, build, quality gate green; skip + bogus-URL + LESSON-041 guard-inversion recorded in the plan |

See [Plan 262](262-ladybird-compatibility-2026-12-14.md).

### Plan 263 — Remove the Gemini CLI and Qwen Code agent surfaces (2026-12-15)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1–2 | Remove `.gemini/`, `.qwen/`, `GEMINI.md`, `QWEN.md` plus their manifest/config/script/labeler/docs wiring (jules already removed in Plan 261) | Done | Only Claude, OpenCode, Cursor, and Windsurf surfaces remain |
| 3 | Validate (setup/validate-skills, doc-consistency, syntax checks) | Done | All green |

See [Plan 263](263-remove-qwen-gemini-surfaces-2026-12-15.md).

### Plan 257 — Library multi-select and reversible bulk tagging (2026-12-14)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Pure planning + store | Done | `bulk-tagging.ts` planner; `applyBulkTagChange` commits one batch (or nothing); ephemeral selection state on the ui slice |
| 2 | Library surface | Done | Selection toggle, per-row checkboxes (grid/tables), bulk action bar with scope choice and preview |
| 3 | Verification | Done | New unit/component/e2e suites; LESSON-041 re-injections; gates green |
| 4 | Post-merge review + remediation (#1364) | Done | `#` normalization, id-indexed preview, selection cleanup on reset/import/delete/merge; 10 new unit/component tests; e2e undo/redo + no-op path |

Feature merged as `b1aa0a95` (#1363). Review remediation merged as `8441fe72` (#1364).

See [Plan 257](257-library-bulk-tagging-2026-12-14.md).

### Plan 258 — Filterable claims list with exact-claim navigation (2026-12-14)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1–3 | Issue #1343: claims-list session state in the ui-slice, the library claims list surface, and Home/timeline/review entry points that hand off an exact claim through `openClaimsList` | Done | See [Plan 258](258-claims-list-navigation-2026-12-14.md) |
| 4 | Verification | Done | New unit suites with LESSON-041 re-injections recorded in the plan; lint, typecheck, typecheck:test, tests (4071), build, quality gate, and 31/31 targeted e2e green |

### Plan 261 — Skill catalog cleanup: jules apparatus, skills-optional, retired aliases (2026-12-15)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Inventory usage of every skill dir (canonical, optional, retired) | Done | 8 skills-optional skills and 3 retired aliases fully unreferenced by tooling; jules referenced only by its own workflow/manifest entry |
| 2 | Remove + update every reference; regenerate surfaces | Done | 11 skills + 1 workflow removed; manifest/rules/catalogs/surfaces consistent at 50 skills |
| 3 | Validate (setup/validate-skills, doc-consistency, quality gate) | Done | All green on the cleaned tree |

See [Plan 261](261-skill-catalog-cleanup-2026-12-15.md).

### Plan 259 — Docs-only main pushes produce no CI run, so auto-release always fails on them (2026-12-15)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Diagnose the auto-release failure on the docs-only merge `24df9ebc` | Done | Zero CI runs exist for the SHA; `on.push.paths-ignore` suppressed the workflow, breaking the green-run invariant auto-release's fail-closed gate requires |
| 2 | Restore the invariant | Done | `paths-ignore` removed from the push trigger; `changes` already scopes code jobs, so docs-only pushes conclude green |

See [Plan 259](259-ci-green-run-invariant-2026-12-15.md).

### Plan 256 — CI Quality Gate job timeout can't cover its own structural-E2E path (2026-12-14)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Diagnose the cancelled main CI + failed auto-release on `7869d27c` | Done | Quality Gate job cancelled at its 15 min `timeout-minutes` mid-structural-E2E; auto-release correctly refused to ship without a green CI run. Post-merge correction: recurring since 2026-12-09 (six occurrences) |
| 2 | Raise the job budget; verify under the real structural-E2E workload | Done | `timeout-minutes: 55`; verified by main runs 49325787073 (`7a5dbde8`) and 49370549517 (`b17e1180`) completing the gate incl. structural E2E green in ~35 min |

See [Plan 256](256-ci-quality-gate-e2e-timeout-2026-12-14.md).

### Plan 255 — Saved-searches integration (2026-12-13)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1–3 | Issues #1341/ADR 060: canonical envelope + store actions, Library strip, `data/searches.json` backup payload, restore/merge carriage, v2 signature, recovery snapshot | Done | See [Plan 255](255-saved-searches-integration-2026-12-13.md) |
| 4 | Verification | Done | New unit/component suites; LESSON-041 re-injections; lint, typecheck, tests, build, quality gate, and targeted e2e green |

### Plan 253 — Resumed new-note draft wiped by the editor's mount flush (2026-12-14)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Triage the consistently failing `home.spec.ts:82` (recorded in Plan 252) | Done | Real defect: StrictMode's post-adopt flush rewrote the resumed draft record empty (`latestRef` held pre-adoption blanks) |
| 2 | Fix + regression evidence | Done | `adoptResumeDraft` syncs `latestRef` at adoption; unit regression observed failing with the sync removed; 11/11 home e2e specs green |

See [Plan 253](253-resume-draft-wipe-strictmode-2026-12-14.md).

### Plan 254 — Auto-backup unlock spec's 1 s waitFor budget too tight under CI load (2026-12-14)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Triage the Plan 252 follow-up from the CI log | Done | Real CI failure located (run 49142869074): default 1000 ms `waitFor` timeout at `use-auto-backup.test.tsx:247` with the write completing ~1.1–1.4 s under load |
| 2 | Determinism pass on the budget, fail-first verified | Done | `ASYNC_CHAIN_WAIT_MS = 5_000` on the unlock spec's post-unlock `waitFor`; simulated-load fail→pass cycle recorded; 6/6 clean |
| 3 | Mandatory post-merge code review + remediation | Done | P2: every completion `waitFor` on the shared runOnce chain now uses `ASYNC_CHAIN_WAIT_MS`; P2: unlock spec given an explicit 15 s per-test timeout so the named budget binds; P3 line-citation fix |

See [Plan 254](254-auto-backup-unlock-waitfor-determinism-2026-12-14.md).

### Plan 252 — Wave-11 independent security review of at-rest encryption (2026-12-13)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Independent audit of the ADR 048 module family vs ADR claims | Done | 36 claims verified; 0 Critical/High, 2 Medium, 3 Low, 3 Info |
| 2 | Remediate and disposition findings | Done | F1/F4/F5 fixed with LESSON-041 fail-first tests; F2/F3/F6/F7/F8 fixed or dispositioned (see plan) |
| 3 | Plan 214 wave-11 sign-off | Done | Security-review sign-off recorded; ADR 048 field-verified pending the user's real-corpus field run |
| 4 | Mandatory post-CI code review + remediation | Done | P1 (untested F4 unlock wiring — mutation-verified) and both P2s fixed with fail-first tests; P3 hardening applied |

See [Plan 252](252-wave11-security-review-2026-12-13.md).

### Plan 251 — WebKit `lock-survives-reload` disposition (2026-12-13)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Re-run at-rest specs on WebKit mobile/tablet against current `main` | Done | 5/5 mobile, 5/5 tablet (×3 worker configs), 9/9 both specs — green |
| 2 | Attribute the one failed attempt | Done | Self-inflicted run overlap (orphaned processes from a timed-out shell); clean rerun green |
| 3 | Disposition | Done | Test-failure half of GOAL item 7 closed as not-reproducing; Plan 214 wave-11 review stays open |

See [Plan 251](251-webkit-lock-survives-reload-disposition-2026-12-13.md).

### Plan 250 — `multi-device-sync` `waitForPeer` classification + signaling guard (2026-12-13)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Reproduce the recorded `waitForPeer` timeout | Done | Not reproducible: badges light in 3 s in a clean environment (announce alone, no ICE) |
| 2 | Classify | Done | Environment failure (two pages never share a signaling endpoint; stale adopted dev server the likely cause), not an app defect |
| 3 | Harness guard | Done | `probeSignalingExchange` precondition; exchange tests skip with the cause named; sabotage run returns false, clean run true |

See [Plan 250](250-multi-device-sync-waitforpeer-classification-2026-12-13.md).

### Plan 249 — PRODUCT.md feature-status ↔ ADR status guard (2026-12-13)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | `docs:check` cross-checks PRODUCT.md "## Feature status" against cited ADRs | Done | Unshipped-claim/shipped-claim contradictions and inline status mismatches fail; missing ADR citations fail |
| 2 | ADR register + plan-reference checks extracted to `scripts/lib/adr-consistency.mjs` | Done | `check-doc-consistency.mjs` 513 → 418 LOC (was already over the 500-LOC rule) |
| 3 | LESSON-041 verification | Done | Both injected drifts fail; clean tree green |
| 4 | GOAL.md truth: item 5 (`ws` advisory) already resolved by #1248; item 8 closed by this plan | Done | `pnpm audit --audit-level=high` green; Security Scan green on `main` |

See [Plan 249](249-product-feature-status-adr-guard-2026-12-13.md).

### Plan 248 — Canonical storage authority, verified restore, import-outcome honesty (2026-12-13)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Write path: per-write results, retry, no legacy latch on failure (#1326) | Done | Failed saves stay on IndexedDB with a persistent write-failed banner (retry/export); null adapter = `unavailable` |
| 2 | Verified async restore (#1327) | Done | Restore awaits its own write, verifies record content, keeps the snapshot on failure/mismatch/supersession |
| 3 | Snapshot completeness (#1332) | Done | graphViews + customEntityTypes travel, restore, registry re-sync; rollback restores graphViews |
| 4 | Import-outcome honesty (#1333) | Done | Shared outcome handler; backup panel warns without a recovery copy and offers a manual backup first |

See [Plan 248](248-storage-authority-verified-restore-2026-12-13.md).

### Plan 251 — Library and timeline UI fixes (2026-12-13)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1–3 | Issues #1337/#1338/#1339: search-time Relevance default with working field sorts, narrow-width property disclosure, filtered-timeline empty state | Done | See [Plan 251](251-library-timeline-ui-fixes-2026-12-13.md) |
| 4 | Verification | Done | lint/typecheck/test/build green, 46 targeted e2e tests pass, LESSON-041 re-injection recorded |

### Plan 250 — Editor commit and draft-correctness fixes (2026-12-13)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | #1335 create binding: adopt the committed id, ref-guard repeated saves, stay in the editor with or without mentions, accurate create/update announcements | Done | See [Plan 250](250-editor-draft-commit-correctness-2026-12-13.md) |
| 2 | #1336 draft lifecycle: pristine baseline, dependency-free flush, forget-before-remove, honest encrypted/quota statuses | Done | Unit + targeted e2e green; LESSON-041 re-injections recorded in the plan |

### Plan 247 — Auto-backup scheduling, rotation, and signature gates (2026-12-13)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1–5 | Issues #1328/#1329/#1330/#1331/#1334: readiness gating, rotation safety, v2 change signature, destination-aware schedule state, safe settings default | Done | See [Plan 247](247-auto-backup-scheduling-gates-2026-12-13.md) |
| 6 | Verification | Done | Unit, bench, lint, typecheck, and build green; e2e expectations updated for the new default |

### Plan 253 — Resume unfinished new-note drafts (2026-12-13)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | #1340: Home section + command palette list unfinished new-note drafts; resume adopts the original draft id; confirm-gated discard; encrypted workspaces hide everything | Done | See [Plan 253](253-resume-unfinished-drafts-2026-12-13.md) |
| 2 | Verification | Done | Unit + quality gate green; LESSON-041 re-injections recorded in the plan; targeted e2e green in production mode |

### Plan 244 — Custom type properties, Slice 2 (2026-12-08)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Data layer: CustomTypeField, Entity properties, store actions | Done | Field validation, entity properties round-trip, hydration defaults `[]`/`{}` |
| 2 | Backup carriage: customEntityTypes in data/canvas.json | Done | Build/verify round-trip with custom types + properties; dks-core verify reports customTypeCount |
| 3 | UI: settings field editor, editor values, library property table | Done | Type filter shared across library/timeline; EntityPropertyTable per fielded type; editor-view 401 LOC, library-view 484 LOC |
| Follow-ups | Per-type templates, corpusSignature, reminder hardening | Done | buildCustomTypeTemplate scaffold; signature covers type/property edits; partial-store null-safe |

See [Plan 244](244-custom-type-properties-2026-12-08.md).

### Plan 243 — Auto-release gate repository context (2026-12-07)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Stop `auto-release` failing on every main push | Done | `gate` has no checkout, so its `gh run` calls now pass `-R "$GITHUB_REPOSITORY"`. See [Plan 243](243-auto-release-gate-repo-context-2026-12-07.md) |

### Plan 242 — Product improvements and features (2026-12-05)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| Analysis | Audit live desktop/mobile workflows and unwired domain modules | Done | [Plan 242](242-product-improvements-and-features-2026-12-05.md) records observed UX defects and prioritized opportunities |
| 0 | Contain chat scrolling, fix mobile recent-work titles, improve local answers, and stop persisting plaintext semantic caches while encrypted | Done | Transcript-only scroll and one active nav item verified in the browser; title width 41–81 px → 264 px at 390 px; answers quote up to three sources; cache refuses reads/writes under encryption. Unit suites, typecheck, and lint pass |
| 1 | Daily notes/templates + claim review | Done | Today's note (get-or-create, Home + palette), four entity template presets that only fill blank fields, and a Home review queue with verify/dispute backed by optional `lastReviewedAt`/`consecutiveVerifications`. Unit, workspace, build, and 50 Playwright specs pass |
| 2 | Alias-aware search, alias editing, inspector Related, library health with duplicate merge | Done | Aliases indexed in the shared engine and semantic docs; Related is a model-free lexical scorer excluding linked entities; health panel reports broken links, orphan claims, and duplicate titles with an undoable merge. Unit/workspace suites and browser checks pass |
| 3 | Structured types or attachments | Proposed | Sequence and architecture/data-safety dependencies recorded |

### Plan 241 — Saved-searches ADR (2026-12-04)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Audit the unwired saved-searches model and record the wiring decision | Done | ADR 060 (Proposed): canonical-envelope persistence like graphViews, no schema-version bump, `data/searches.json` backup payload, Library strip with debounced counts. See [Plan 241](241-saved-searches-adr-2026-12-04.md) |
| 2–4 | Envelope + store actions, Library surface, backup payload + E2E | Done | Implemented under [Plan 255](255-saved-searches-integration-2026-12-13.md); ADR 060 accepted 2026-12-14 with Decision §1 amended to the no-default envelope pattern |

### Plan 240 — Auto-backup wiring (2026-12-04)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | ADR 059 + settings persistence + corpus signature | Done | Verified-`.dksb` archives to a user-chosen folder (FSA), metadata-only settings, default-off. See [Plan 240](240-auto-backup-wiring-2026-12-04.md) |
| 2 | Handle store + runner with fake-IDB/fake-handle tests | Done | Due + signature gated writes, rotation, retry-without-advance on failure |
| 3 | Settings panel + i18n + Settings mount | Done | Folder connect/reconnect/disconnect, cadence, keepLast, backup-now |
| 4 | App wiring + reminder banner | Done | Mount + visibility-hidden triggers; 7-day staleness banner counts manual downloads |
| 5 | E2E settings roundtrip + banner fallback | Done | chromium roundtrip; WebKit banner with stale timestamp; fresh profile banner-free |

### Plan 239 — DOMPurify advisory override and blocked service-worker registration (2026-12-04)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Patch the high DOMPurify advisory (GHSA-hrxw-jjj6-2g2j) red on main's Security Scan | Done | `dompurify@<3.5.0: ^3.5.0` override; audit clean, single 3.5.1 resolution via jspdf. See [Plan 239](239-dompurify-advisory-and-sw-blocked-registration-2026-12-04.md) |
| 2 | Stop the misleading "registration failed" errors when the browser blocks service workers | Done | `register()` resolving `undefined` is treated as a no-op; unit test proves no update call and no error log |

### Plan 238 — Mobile lock leak and onboarding dismissal race (2026-12-04)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Lock ends announcement disclosure (entity name no longer readable in the live region while locked) | Done | `clearAnnouncement()` called from `lockWorkspace`; reproduced first (mobile `toHaveCount(0)` failed with the save announcement still in the region), then fixed with unit coverage. See [Plan 238](238-mobile-lock-leak-and-onboarding-race-2026-12-04.md) |
| 2 | `waitForAppReady` stops dismissing the onboarding gate from one racy DOM sample | Done | `dismissOnboardingGate` reads `ONBOARDING_COMPLETED_KEY` and waits for the gate to appear when the flag is absent; fixes the nightly mobile/tablet tour-interception failures |

### Plan 237 — Recommendations implementation (2026-12-03)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Wire `QuickCapturePanel` into the shell for PWA share-target entry with E2E coverage | Done | `e2e/quick-capture.spec.ts` 3/3 pass; hydration-safe gate mounts the panel and clears params |
| 2 | Diagnose the isolated `multi-device-sync` Beta-propagation failure | Done | Transport blocker: sandbox Chromium gathers zero ICE candidates; suite skips transport tests with evidence; real path must run on capable host/CI |
| 3 | Enforce the 500-LOC gate in CI and resolve current offenders | Done | `check-file-size` wired into `quality_gate.sh` (packages/ covered via `HAS_SOURCES`) with a bats contract proving the wiring; offenders split (`RecoverySnapshotSchema` → schema.ts, graph canvas overlays → `graph-canvas-overlays.tsx`) |
| 4 | Clarify verified-backup scope in the backup UI | Done | Description states corpus-only scope (no chat/proposals) |
| 5 | Add the saved-searches surface in Library | Deferred | Persistence-envelope addition needs an ADR and schema-version migration; moved to follow-up |

### Plan 236 — Improvement analysis, skill distillation, feature and gap audit (2026-12-02)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| Audit | Verify the improvement/gap backlog against code and records | Done | 7 findings with evidence: `ws`/`y-webrtc` high advisory red on main, real `multi-device-sync` `waitForPeer` defect, at-rest WebKit lock-reload failures, PRODUCT.md calling shipped at-rest encryption a prototype, a docs-guard gap that hid it, a non-green default E2E suite, and the Codacy write-credential block. See [Plan 236](236-improvement-analysis-skill-distillation-2026-12-02.md) |
| Distill | Turn the two highest-evidence repeated patterns into skills | Done | `.agents/skills/plans-index-hygiene/` (Plans 222–227: SHA citations, ADR register, INDEX truth) and `.agents/skills/e2e-environment-hygiene/` (LESSON-064 + Plan 235: browsers, ports, isolated reruns), each with evals; catalogs regenerated at 53 skills, `validate-skills.sh` and `docs:check` green |
| Record | Name feature candidates vs missing implementations, file follow-ups | Done | Candidates needing ADRs: Visual Query Builder (GOAL item 3), OPFS vector index (ADR 058 Proposed), additional locales. PRODUCT.md at-rest status fixed to match ADR 048; five follow-ups filed in the record |

### Plan 228 — Actions supply-chain audit: zizmor in CI, actions.lock evaluation (2026-11-29)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Add static analysis of the workflow files to the security workflow | Done | `actions-audit` job in `.github/workflows/security-scan.yml` runs `zizmorcore/zizmor-action` (SHA-pinned, annotation output); see [Plan 228](228-actions-supply-chain-audit-2026-11-29.md) |
| 2 | Evaluate the `.github/workflows/actions.lock` preview | Recorded | Adopt at GA; the preview offers no automated refresh worth automating before GA |
| 3 | Batch dev-dependency updates to cut PR noise | Done | `dev-minor-and-patch` groups on the root and all three workspace package entries in `.github/dependabot.yml` |

### Plan 227 — Archive pointers, complete register, phantom SHAs (2026-11-27)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Make the branch-SHA map findable from the records that cite those SHAs | Done | A blockquote under the title of all 18 affected records links [Plan 226](226-branch-sha-map-and-register-backfill-2026-11-27.md); the two corrected records already cite `1f1fc50` |
| 2 | Register every decision record and drop the guard floor | Done | ADRs 001–027 plus the legacy `06` added in a new pre-reconciliation table; the register grows 29 → 57 rows, the guard keys on the file rather than the number so `06`/`006` coexist, and the floor disappears. See [Plan 227](227-register-completion-and-phantom-sha-resolution-2026-11-27.md) |
| 3 | Resolve the two SHAs that exist nowhere | Done | `6142cfeb` is a DeepSource run id, not a commit; `ff98106…` was a wrong SHA for PR #643, which merged as `c01ab3a7` and is now cited in Plan 115 |

### Plan 226 — Branch-SHA map, register backfill 029–038, #1204 triage (2026-11-27)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Name the reachable commit each orphaned branch SHA became | Done | 45 of 48 mapped by subject against GitHub and the squash bodies (36 destination commits); `1af799d` was superseded before a squash could carry it, `6142cfeb` is a DeepSource run id rather than a commit, and `ff98106…` cited the wrong SHA for PR #643 (merged as `c01ab3a7`). See [Plan 226](226-branch-sha-map-and-register-backfill-2026-11-27.md) |
| 2 | Register the decision records the index still omitted | Done | ADRs 029–033 and 035–038 added in numeric order (039 has no record); the status parser now reads the `## Status` section form, and the guard floor drops 58 → 29 so every record from 029 onward is enforced |
| 3 | Triage #1204 instead of leaving it unassessed | Done | Ladybird alpha ships WebDriver and IndexedDB but its service-worker surface is incomplete; kept open as opt-in, labelled `testing` and `priority: low`, with a narrowed first-pass scope in the thread |

### Plan 225 — Plan-file SHA audit, ADR status and plan-file guards (2026-11-27)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Check every SHA cited in every plan record | Done | 178 citations: 115 resolve, 8 are not commits (Actions run ids, a fast-check seed), 55 are hex SHAs — 7 recorded as missing by Plan 224, 48 branch commits erased by squash merges in 18 records. Plans 162 and 166 corrected to `1f1fc50`; the rest stand as written. See [Plan 225](225-plan-file-sha-audit-2026-11-27.md) |
| 2 | Make the register's status column agree with each record | Done | `docs:check` compares the leading status word, reading both `**Status**:` and `- Status:` forms; ADR 034's "Done" corrected to "Implemented" |
| 3 | Fail when an index row names a plan file that does not exist | Done | All 113 references resolve; both forms (29 links, 84 `plans/` paths) are now guarded |

### Plan 224 — ADR register guard, pre-squash SHA audit (2026-11-27)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Make a decision record that never reaches the INDEX register fail a check | Done | `scripts/check-doc-consistency.mjs` now reads the register table and fails on a missing row for any ADR numbered 058 or higher, a row pointing at a missing file, a row whose file number disagrees, and a duplicate row. Proven by adding an unregistered `058` record (fails) and a row pointing at a nonexistent path (fails). See [Plan 224](224-adr-register-guard-and-squash-sha-audit-2026-11-27.md) |
| 2 | Check every SHA the INDEX cites against git history | Done | 44 citations: 40 resolve, four do not. `e2ee5a6`, `a2dcbea`, `f7d970f`, `cdbd0f3` (and `e2f908a` in Plan 165) were commits on the PR #950 branch, which landed as one squash commit `1f1fc50`; Plan 194's `a395626` is a later Dependabot tip, not the merge. Plan 165 and Plan 194 rows corrected |
| 3 | Close #1171 once the contract it asks for exists | Done | Envelope, exit codes, `--format json`, stream split, `--quiet`/`--verbose`/`--no-color`, `--limit`, stdin and the compatibility policy are documented and pinned by `envelope.test.ts`, `exit-codes.test.ts`, `cli.test.ts` and `cli-e2e.test.ts`; issue closed with that evidence |

### Plan 223 — CLI binary end-to-end, index status audit, build diagnostics (2026-11-27)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Prove the published `dks` binary behaves as the shell sees it | Done | `packages/dks-cli/src/cli-e2e.test.ts` builds `dist/bin.js`, exports a bundle through `buildOkfBundle` (the PWA's own exporter), and spawns the binary: index, search, entity-by-printed-id with claim and relation round trip, exit 3 for an unknown id, exit 5 for an unreadable bundle. See [Plan 223](223-cli-binary-e2e-and-index-status-audit-2026-11-27.md) |
| 2 | Re-verify INDEX rows against code, git history and GitHub | Done | Plan 178's "PR #1000 held unmerged" was wrong (#1000 merged 2026-10-20 at `e5d6571`), Plan 177 was delivered by #992 and moved to the completed table, Plan 191 still called ADR 048 "Proposed", and three package-relative paths were qualified. Statuses that were still true were left alone |
| 3 | Report the compiler's own error when the MCP smoke test cannot build | Done | The `beforeAll` build is wrapped so tsc's stderr reaches the failure instead of a bare "Command failed" |

### Plan 222 — MCP stdio smoke test, ADR register backfill, at-rest WebKit evidence (2026-11-27)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Prove the published `dks-mcp` entrypoint speaks MCP on a real child-process stdio | Done | `packages/dks-mcp/src/stdio-smoke.test.ts` compiles the package, spawns `packages/dks-mcp/dist/cli.js`, and asserts the handshake, `tools/list`, a served search hit, and both fail-closed exits. Reverting argv parsing to `slice(3)` failed 2 of 3 cases; restored green (22 tests). See [Plan 222](222-mcp-stdio-smoke-and-index-reconciliation-2026-11-27.md) |
| 2 | Make `plans/INDEX.md` true again | Done | ADR register backfilled for 041–057 with the status each record states; plan 184 moved from "In review" to Done at [PR #1048](https://github.com/d-oit/do-knowledge-studio/pull/1048) (`5353cfce`), all six issues closed |
| 3 | Replace the "WebKit is environment-blocked" note with CI evidence | Done | Nightly [run 45813183285](https://github.com/d-oit/do-knowledge-studio/actions/runs/45813183285) (2026-11-26) ran both at-rest specs under `mobile` and `tablet` (WebKit), 8 instances each, all green; no CI change was needed |

### Plan 221 — CLI help pages, MCP decision record, docs reconciliation (2026-11-26)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | `dks help <command>` / `dks <command> --help` show one command's usage, access class and examples (#1169) | Done | `COMMAND_DOCS` gained `usage`/`access`/`examples`; focused text and JSON pages share one source; README documents the read-only and IndexedDB boundaries. See [Plan 221](221-cli-help-mcp-decision-2026-11-26.md) |
| 2 | MCP consumer register, supported clients, upgrade trigger and deprecation path (#1160) | Done | [ADR 057](ADRs/057-mcp-optional-adapter.md) separates verified consumers (SDK client contract test, CLI parity) from documented-only hosts and dates the deprecation review |
| 3 | Reconcile plan 214's field-check row and remove committed conflict markers from `plans/ARCHITECTURE.md` | Done | INDEX now cites the Chromium shadow/canary/durability specs while keeping wave 11 security review open; ADR table lists 048/050/056/057 without markers |

### Plan 214 — At-rest encryption for the complete local workspace (2026-11-24)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| Decide | Threat model, opt-in vs mandatory, plaintext-surface inventory | Done | [ADR 048](ADRs/048-at-rest-encryption.md) moved to **Accepted** with 12 surfaces each encrypted, excluded with a reason, or disclosed |
| Implement | Encrypt canonical corpus + revision history; fail closed on wrong key, tampering and version mismatch; verify before deleting plaintext | Done | AES-256-GCM envelopes with AAD-bound headers, in-memory-only key, locked mode that refuses reads and writes, transactional revision migration with restore |
| Lifecycle | Enable/disable/unlock/lock, settings panel and blocking lock screen | Done (unit) | Purges/suppresses the plaintext side surfaces (Yjs replica, drafts, recovery snapshots) and states the irreversible-loss warning before enabling |
| Field-check | Real-browser shadow/canary, kill-tab and quota tests, e2e unlock/refusal/reload | Done (Chromium + WebKit in CI); security review open | `e2e/at-rest-encryption.spec.ts` and `-durability.spec.ts`: 16 specs green locally on `chromium` + `desktop-xl`, and the nightly sweep runs both specs under its WebKit projects, `mobile` (iPhone 13) and `tablet` (iPad Pro 11) — 8 instances each, green on [run 45813183285](https://github.com/d-oit/do-knowledge-studio/actions/runs/45813183285) (2026-11-26). The local WebKit block is environmental only (no root; missing `libjxl`/`libbacktrace`). Wave 11 independent security review remains **Open**, and no real-profile field run has happened; see [Plan 214](214-at-rest-encryption-1162-2026-11-24.md) |

### Plan 213 — Graph keyboard navigation (2026-11-13)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| Fix | Make 5,000 graph nodes keyboard-navigable without 3,860 tab stops | Done | Roving tabindex (one tabbable node) plus arrow-key directional navigation in `graph-keyboard-nav.ts`; node keys `stopPropagation()` so they do not also pan the canvas. `graph-view.tsx` was over the 500-LOC limit, so the node element moved to `graph-elements.tsx`. 7 unit + 2 component tests, both guards seen to fail when re-injected; the 5,000-node e2e spec now asserts `tabStops === 1`. See [Plan 213](213-graph-keyboard-navigation-2026-11-13.md) |

### Plan 212 — Two falsified frame-tail hypotheses (2026-11-13)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| Attribute | Test whether node re-rendering explains the pan tail | Rejected | `React.memo` per-node element: bailout proven by a call-count test, but no frame change outside noise (baseline p95 550–1,050 ms spans the result). Reverted |
| Attribute | Test whether the per-move `getBoundingClientRect()` explains it | Rejected | Rect cached per gesture, four alternating A/B pairs: two favoured the cache, two were parity (< 3%). Reverted. See [Plan 212](212-graph-frame-tail-null-results.md) |

### Plan 211 — Decorative node-core LOD (2026-11-13)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| Attribute | Name the stalled main-thread work | Done | CDP trace: React scheduler 19.1 s of 24.7 s task time (paint 1.5 s, GC 0.65 s) |
| Fix | Cut React work per frame without losing information | Done | `shouldRenderNodeCore` gates the inner dot at the 400-node threshold: pan p50 50 → 33.3 ms, p95 ~1,030 → ~575 ms; guarded by a unit test and a DOM assertion that fails 10,000 vs 5,000 when reverted |

### Plan 210 — Graph frame-stall investigation (2026-11-13)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| Attribute | Separate a harness artifact from real app cost | Done | Size sweep + `longtask` probe: 50 nodes hold 60 fps (worst 33.4 ms), 5,000 mount ~3,860 nodes and 74.6 s of long tasks. Main-thread bound, proportional to mounted DOM; the 891 ms outlier is still unattributed |

### Plan 209 — `@types/node` tracks the runtime major (2026-11-13)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| Decide | Resolve Dependabot #1110 instead of letting it rot | Done | Refused the 22 → 26 bump: types must not outrun the Node 22 runtime that `engines`, `.nvmrc` and 13 workflows pin; Dependabot now ignores `@types/node` majors |

### Plan 208 — Typecheck the Playwright suite (2026-11-13)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| Close the gap | Make a spec type error fail a check | Done | `tsconfig.e2e.json` + `pnpm typecheck:e2e`, wired into the pre-commit gate, CI and the `feedback` sensor; verified by injecting `TS2322` and watching it fail |

### Plan 207 — Graph frame-timeline harness (2026-11-13)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| Measure | Read a real pan/zoom frame timeline at 5k nodes | Done | `e2e/graph-frame-timeline.spec.ts` samples rAF intervals during a real drag and a real wheel zoom: pan p50 50–67 ms, zoom p50 50–67 ms under software rendering |
| Guard | Make a bounded-render regression fail a check | Done | Per-phase p50/p95 floors (p50 ≤ 120 ms); verified by disabling culling, which raises pan p50 to 216.7 ms and fails |

### Plan 194 — Ordered implementation of open issues #1050–#1065 (2026-11-03)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| Audit | Inspect all 16 open issues and map dependencies | Done | Plan 194 records current gaps, prerequisite order and per-PR merge gates. |
| Delivery | Complete each issue and merge in dependency order | Done (2026-11-13) | All 16 issues #1050–#1065 are CLOSED; per-issue PRs #1084–#1101 all merged, the last (#1101) on 2026-11-09 at `b679116`. See [Plan 194](194-open-issues-1050-1065-ordered-implementation-2026-11-03.md). |

### Plan 193 — Reconcile license, version and repo-description metadata (2026-11-02)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Make README, `LICENSE` and `NOTICE` agree on MIT and the real owner | Done | README says MIT; `LICENSE`/`NOTICE` name Dominik Oswald (2026) |
| 2 | Pick one version source of truth | Done | `package.json` is canonical; `propagate-version.sh` writes `VERSION` and the derived docs |
| 3 | Remove the leftover `/api` route and its dead cache policy | Done | Route deleted; the service worker no longer keeps an API cache |
| 4 | Make the invariants fail CI | Done | `docs:check` fails on `VERSION` drift, a non-MIT README/LICENSE/NOTICE, or the template holder |

See [Plan 193](193-metadata-reconciliation-2026-11-02.md).

### Plan 192 — Real-model retrieval evaluation and CSP hardening (2026-11-01)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Score the shipped corpus with the real embedding model (#1065) | Done | The model-backed arm runs in Node on the app's own weights and saturates at recall@5 1.000 / MRR 1.000, identical to BM25 — a ceiling of eight authored labels, not a gain, so the test asserts that fusion never loses a hit instead of a score. Labels moved to `seed-queries.ts` and shared with the concept harness so the two semantic arms differ only in the retriever. |
| 2 | Make the embedder loadable outside the browser | Done | Node rejects `device: 'wasm'`; a test-only `setEmbeddingDeviceForTests('cpu')` override mirrors the existing vector-store budget override, and the harness runs under `@vitest-environment node` because onnxruntime's cross-realm `Float32Array` check fails under jsdom. |
| 3 | Remove `'unsafe-eval'` from the production CSP (#1051) | Done, partially verified | Policy is now per environment: production serves `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'`, development keeps eval for Fast Refresh. The invalid `http://[::1]:*` source was also dropped. A follow-up drive then logged a real `script-src` / `eval` violation from the embedding runtime, so the directive was restored: `wasm-unsafe-eval` permits WASM compilation only, never `eval`. The label set was also expanded to 16 paraphrases, which finally de-saturated it — BM25 0.813 recall / 0.708 MRR against embeddings 1.000 / 0.865, with fusion at 1.000 / 0.859 (fusion costs a fraction of MRR, measured and now asserted as a bounded gap). The in-page probe that had appeared to contradict the header was invalid (CDP bypasses CSP, LESSON-057). A third round then cached the model in its own service-worker cache keyed by host (`.json` is a static extension, so extension-based routing filed the tokenizer in the shell cache), and added a 24-document fixture corpus where hybrid MRR 0.938 beats both BM25 (0.755) and pure embeddings (0.919). A final round found the long-running "Service unavailable" 503 was the service worker's own synthesised response — `cache.put` shared a `try` with the fetch, so a storage rejection was reported as a network failure — fixed that, added `blob:` to `script-src` for onnxruntime's blob-imported WASM loader, and verified semantic search running end to end in a production build for the first time (hybrid outcome, both badge kinds, model in `dks-model-v1`). A fifth round closed the follow-ups: `public/sw.js` now has a harness that executes it in a fake worker scope (13 tests covering cache-write, eviction and cache-open failures, host routing and install), the shipped browser pipeline scores recall@5 1.000 / MRR 0.849 over all 16 seed labels with zero lexical fallbacks, and `vector-store.ts` was split into `semantic-docs.ts` / `semantic-budget.ts` to return under the 500-line limit. A sixth round added a Settings view reporting what the two derived stores cost (semantic index documents/bytes/budget/status, model cache files/bytes/budget) with a rebuild and a clear action, and settled the fusion-weighting question with identifier labels: three documents carrying `RFC 7231`, `ADR 048` and `TRIZ-42` plus three identifier-only labels took the large corpus to 19 labels / 27 documents, where hybrid MRR is 0.947 (lexical 0.820, embedding 0.905) and identifier recall stays 1.000 at every weight — discounting lexical costs MRR (0.947 → 0.921), not coverage, correcting round 4's two-result-cut evidence. See [Plan 192](192-real-model-eval-and-csp-hardening-2026-11-01.md). |

### Reference — Retrieval label authoring guide (2026-11-01)

| Document | Purpose |
| --- | --- |
| [Retrieval label authoring guide](retrieval-label-authoring-guide.md) | How someone independent of the retrievers writes a label set: the one rule that matters, the three query shapes a set needs, a worked example, a pre-PR checklist, how to run all three harnesses, and the limits of authored labels. Written so `#1065` can be answered by someone other than the retriever's author. |

### Plan 191 — External proposal triage (2026-10-31)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| Triage | Check eight external architecture proposals against the shipped code before acting on any of them | Done | Six of the eight target subsystems this build does not have (SQLite, FTS5, an HTTP API, a Node plugin host) or are already shipped (Yjs collaboration, local semantic search). The two survivors landed: reciprocal rank fusion now merges BM25 and semantic results and labels each hit with the retrievers that matched it (`Keyword` / `Meaning` / `Keyword + meaning` as text, never colour), an evaluation harness scores recall@k and MRR for lexical, semantic and fused ranking on one fixture corpus and asserts hybrid beats the better single mode, and `bench.yml` runs the guard suite as an advisory PR job plus real `bench()` measurements now that `fusion.bench.ts` exists. At-rest encryption was recorded as Proposed in ADR 048 and has since been accepted and implemented (Plan 214, #1162). See [Plan 191](191-proposal-triage-2026-10-31.md). |

### Plan 183 — Split oversized automation scripts and scope Markdown fixes (2026-10-22)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| Fix | Bring both automation entrypoints under the 500-line source limit, and prevent self-fix from rewriting ignored or vendored Markdown | Done | Extracted language checks into `scripts/lib/language-checks.sh` (quality gate 844 → 439 LOC; library 493), and GitHub/CI phases into `scripts/lib/self-fix-github.sh` (self-fix loop 651 → 349 LOC; library 316). The Markdown fix now uses repository-owned enumeration. Two review rounds then closed **seven** false-green / fail-open defects: Codacy `ACTION_REQUIRED` now blocks instead of exiting 0; an unreadable `gh pr checks` payload aborts (exit 5); the failure list no longer corrupts the JSON the fix phase parses (it has never remediated a real failure); a failed `git push` aborts with exit 2 instead of being retried and reported as a green loop; helper fallbacks no longer return the passing value when `python3` is unusable; and the libraries declare their caller-provided inputs, which was failing the PR's ShellCheck security scan (SC2154). Also closes the two behaviours lost with the deleted source-text test (invoking `bats tests/`, a `tests/`-only change selecting the tooling scope). Every new assertion was observed failing with the defect re-injected. Full BATS suite 177/177; workflow tests 63/63; full quality gate passed. Merged in [PR #1015](https://github.com/d-oit/do-knowledge-studio/pull/1015) at `29c3b5f`. See [Plan 183](183-oversized-automation-scripts-2026-10-22.md). |

### Plan 182 — A hung model load wedges every later semantic query (2026-10-21)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| Fix | Stop a hung model load from wedging every later semantic query | Done | The embedding runtime caches the *promise* of a model load, and a load that never settles stays cached forever — so every later query inherited that pending promise and the UI stayed on "Loading semantic model…" with no result and no error. The load itself is now bounded by `EMBEDDER_LOAD_TIMEOUT_MS`, so a hung load fails cleanly through the existing failure path and the next query starts a fresh one. Two regression tests: a hung load must fail rather than stay pending, and five superseded queries must share **one** model download. Found while chasing an unrecorded e2e flake. See [Plan 182](182-semantic-embedder-wedged-promise-2026-10-21.md). |

### Plan 181 — Quality gate Markdown enumeration asks git, not `find` (2026-10-21)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| Fix | Stop the quality gate from linting gitignored build output, without maintaining a denylist by hand | Done | The gate enumerated Markdown with `find` plus a hand-maintained exclusion list, so every ignored output directory added later was a hole — running e2e left `playwright-report/` and `test-results/` behind and the next gate run failed on Playwright's own artifacts. Enumeration now asks git (`git ls-files --cached --others --exclude-standard -- '*.md'` with the vendor directories as pathspecs), so `.gitignore` is the single source of truth, untracked work is still checked, and the list and the exclusions cannot drift. The file list for repository content is byte-identical to the old sweep (313 files). The rule was then moved to `scripts/lib/markdown-files.sh` (the gate was already over the 500-LOC limit) and made to fail closed: a failing `git ls-files` falls back to a filesystem sweep rather than returning an empty list, and the fallback asks `git check-ignore` so it excludes what the git path excludes. `tests/quality-gate-markdown-files.bats` (10 tests) pins the contract; three fail against the old implementation and the fail-closed test fails when the guard is removed. Merged in PRs #1007, #1008 and #1009. See [Plan 181](181-quality-gate-markdown-enumeration-2026-10-21.md). |

### Plan 180 — The search worker never replies (2026-10-20)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| Fix | Make the search Web Worker actually answer, and cover the bundle-level defect with a regression test | Done | The worker's listener was guarded by `typeof window === 'undefined'`, which Turbopack folds to `false` at build time — the whole block, listener included, was dropped from the emitted worker chunk. The worker booted without an error and discarded every message, so each chat reply waited out the 3 s fallback timeout. Guarded on `document` instead; reply latency went from ~3350 ms to ~330 ms in dev and production. `e2e/search-worker.spec.ts` fails on the defective build and passes on the fixed one. The defect predates the Plan 179 merges. See [Plan 180](180-search-worker-never-replies-2026-10-20.md). |

### Plan 179 — Dependabot queue drain (2026-10-20)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| Drain | Review, rebase, verify, and merge the five open Dependabot PRs (994–998) left after the weekly run | Done | #994 `f25ef40` and #996 `4db17b1` (merged by the maintainer), #997 `7f64fac`, #995 `5c62714`, #998 `3ff2a61` all squash-merged with full CI green. Two findings changed the procedure: the `Dependency Verify` downgrade guard compares against `main`, so sibling PRs bumping the same package family must merge first and the rest must rebase; and `gh pr update-branch` cannot resolve a lockfile conflict (#995 needed a rebuild from `main` with a regenerated lockfile). See [Plan 179](179-dependabot-queue-drain-2026-10-20.md). |

### Plan 178 — Open plan backlog remediation (2026-10-17)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| W0–W5 | PR #992 and the signaling/status correction in PR #1000 both merged; independent-peer canary remains open | GOAP + swarm audit/implementation. The previous provider `connected` event did not prove signaling or peers; the stale app default was corrected to installed y-webrtc 10.3.0's endpoint, and the status distinguishes room activity from reported peers. Independent-origin canary, real-corpus persistence, and NVDA/VoiceOver checks remain open. See [Plan 178](178-open-plan-backlog-remediation-2026-10-17.md), PR #992 (`887541c`) and PR #1000 (`e5d6571`). |

### Plan 176 — plans/ backlog drain (2026-10-17)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| W1–W3 | Close every recorded follow-up in plans/ (ADR 035 G1, manifest shortcuts, live-region tests, Home progress-width hydration gate, overlay focus fallback, type token, malformed tables, test-source typecheck, viewport-aware graph density, provider error taxonomy + retry/backoff, debounced settings saves, plaintext-key migration, `Set`-based edge dedup, index-rebuild memoization, `.next/cache` CI cache, `e2e/helpers/store.ts`) | Done | Merged in [PR #990](https://github.com/d-oit/do-knowledge-studio/pull/990) at `4294126`: all PR checks green (Codacy 0 issues; Chromium e2e including the production offline suite), production deployment verified live, and the review's P1/P2 (unreachable-provider copy, debounced-save race) fixed in follow-up commits. See [Plan 176](176-plans-backlog-drain-2026-10-17.md). |

### Plan 175 — Mind Map treeview tab stop (2026-10-16)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| Fix | Make the Mind Map tree keyboard-reachable and cover the treeview contract in a browser | Done | Merged in [PR #984](https://github.com/d-oit/do-knowledge-studio/pull/984) at `98d9ab0`: on first load every treeitem had `tabindex="-1"` (no tab stop — keyboard users locked out); fixed by deriving the tab stop (focused node when rendered, else the root) without touching `focusedNodeId`. New `e2e/mindmap-keyboard.spec.ts` covers the APG contract (4/4 chromium, 8/8 WebKit). Push run on `main` green, production deployment succeeded. See [Plan 175](175-mindmap-treeview-tab-stop-2026-10-16.md). |

### Plan 174 — Pan-clamp consistency across keyboard and restore paths (2026-10-16)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| Fix | Enforce the dynamic pan bound on every pan entry point | Done | Merged in [PR #982](https://github.com/d-oit/do-knowledge-studio/pull/982) at `fe0e066`: keyboard arrows clamp both axes per press to `computeMaxPan(canvas, zoom)`; restore clamps with the saved layout's canvas (`canvasForLayout`) and the clamped zoom it applies. Two review rounds addressed (saved-layout canvas, both-axes re-bounding, zoom/bound coupling). Push run on `main` green, production deployment succeeded. See [Plan 174](174-pan-clamp-consistency-2026-10-16.md). |

### Plan 173 — Red CI on main: coverage badge and WebKit gesture failures (2026-10-16)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| Fix | Restore a green push pipeline on `main` and stabilize the nightly four-project E2E sweep | Done | Merged in [PR #979](https://github.com/d-oit/do-knowledge-studio/pull/979) at `f9e2058`: restored the `json-summary` reporter (every push run had failed the badge step since a refactor dropped it), skipped the wheel test on `isMobile` (mobile WebKit cannot dispatch wheel input), and added sub-pixel tolerance to the mind-map target assertions. Dispatched four-project sweep on `main` fully green. See [Plan 173](173-ci-red-main-and-webkit-e2e-2026-10-16.md). |

### Plan 172 — Dependabot security alert remediation (2026-10-16)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| Fix | Clear the five open Dependabot alerts on the markdownlint transitive chain (smol-toml, markdown-it, katex) | Done | Merged in [PR #977](https://github.com/d-oit/do-knowledge-studio/pull/977) at `02529fa`: `markdownlint-cli` 0.48.0 → 0.49.1 plus `pnpm.overrides` for `smol-toml ^1.9.1` / `katex ^0.19.0`; resolved versions 1.9.1 / 14.3.3 / 0.19.0 clear every first-patched bound, markdownlint output byte-identical, all five alerts closed from the dependency graph. See [Plan 172](172-dependabot-security-alerts-2026-10-16.md). |

### Plan 171 — Dependabot queue drain (2026-10-16)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| Drain | Review, rebase, verify, and merge the seven open Dependabot PRs left after the Plan 168/170 merges | Done | #963 `3550168`, #962 `086b81e`, #961 `0697310`, #960 `ce9f16f`, #959 `ac39506`, #958 `146adc7`, #957 `0dd90a5` all squash-merged with full CI green; production deployments succeeded for the three app-touching bumps. See [Plan 171](171-dependabot-queue-drain-2026-10-16.md). |

### Plan 170 — Graph revision comparison overlay (2026-10-16)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| Feature | Pure diff engine and accessible comparison overlay comparing live graph against saved snapshot | Done | Merged in [PR #974](https://github.com/d-oit/do-knowledge-studio/pull/974) at `1941b2f`: pure diff engine for entities, connections, layout, viewport, focus mode, and selection; accessible comparison modal with itemized semantic diff lists. See [Plan 170](170-graph-revision-comparison-2026-10-16.md). |

### Plan 169 — F3 Touch and gesture specification (2026-10-15)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| Spec | Define pointer/touch gestures, zoom/pan invariants, clamping, and accessibility requirements | Done | Spec accepted and implemented: Graph pointer drag-pan, cursor-focal wheel zoom, and 2-finger touch pinch/zoom shipped in #968/#969 with four-project e2e (`e2e/graph-gestures.spec.ts`, `e2e/mobile-touch-gestures.spec.ts`); optional Mind Map swipe actions and §4 double-tap/long-press remain unbuilt. See [Plan 169](169-touch-gesture-specification-2026-10-15.md). |

### Plan 168 — Open PR review, repair, and ordered merge (2026-10-14)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| Sweep | Review, repair, verify, and sequentially merge open PRs | Done | #953 (`3025b0d`), #951 (`f0aead5`), #954 (`7d62fc4`), and #952 (`9ca8a10`) all verified and merged to main; production deployment succeeded. See [Plan 168](168-open-pr-review-roast-repair-and-ordered-merge-2026-10-14.md). |

### Plan 167 — Precache manifest across local and adapter builds (2026-10-13)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| Fix | Select build-specific static inventory, require a real chunk, and refresh the served adapter manifest | Done | #953 merged at `3025b0d`; candidate and production manifests contain 74 URLs, and all listed assets return HTTP 200 with expected MIME types. See [ADR 041](ADRs/041-offline-precache-scope-and-upgrade-identity.md) and [Plan 167](167-precache-manifest-without-boot-document-2026-10-13.md). |

### Plan 166 — Codebase improvement audit and followups (2026-10-13)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| Reconcile | Re-verify recorded open items against source and runtime | Done | F1 (AI request control) is implemented (#923/#926/#927; 54 harness tests pass); Plan 161's dev search-worker error and both workflow-linter warnings no longer reproduce; first-mount reduced motion is a recorded Plan 161 tradeoff (reconciled 2026-10-16 in the Plan 162 addendum); Plan 131's eager-chunk and source-error items are closed. |
| Audit | Find new improvement and missing-implementation candidates | Done | Typography classes inert (no `@tailwindcss/typography`; resolved in #951), unused `indexeddb-backup.ts` (deleted in #965), F3 gesture spec (Plan 169), Cursor/Windsurf manifest semantics aligned to relative symlink, markdownlint wired to devDependencies and gate, plan/ADR number collisions disambiguated. See [Plan 166](166-codebase-improvement-audit-2026-10-13.md). |

### Plan 165 — Backlog remediation and PR integrity guards (2026-10-13)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| W1–W4 | Close selected Plan 162 gaps | Done | Squash merge `1f1fc50` ([PR #950](https://github.com/d-oit/do-knowledge-studio/pull/950), 2026-10-13) carries canvas integrity, sync rejoin, URL hashes, and deferred heavy dependencies; the per-wave commits were on the pre-squash branch and no longer exist. See `plans/165-backlog-remediation-2026-10-13.md`. |
| W5 | Reconcile tooling and README claims | Done | Skills catalogs, agent-surface CLI, script/quality docs, and README storage/search/model-loading claims corrected. Plan 162 S3 remains open. |
| W6 | Add PR integrity guards | Done | Dependency-range and stale-base deletion CI guards with eight focused BATS cases; ADR 044; no ruleset change. |
| W7 | Reconcile records and complete delivery | PR #950 | Plan 162/163, the index, and ADRs reconciled; final local gate, browser suites, baseline shadow, and browser canary recorded in Plan 165. Five valid PR review findings fixed; remote checks, thread resolution, and merge status tracked on PR #950. |

### Plan 164 — Vercel deployment validation, and the doc-lint gate it exposed (2026-10-12)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| Vercel diagnosis | Why every deployment fails | Done | `plans/164-vercel-deployment-validation-and-doc-lint-2026-10-12.md`. The provider's own error — `api-deployments-free-per-day`, Hobby = 100 deployments per 24 h, owner-scoped (official: vercel.com/docs/limits) — explains **300+ consecutive failures since 2026-10-03**, productions included, so the live site has not advanced for nine days. One day produced 104 deployments. |
| Prevention | Reduce deployments created, in-repo | Done | `vercel.json` gains `ignoreCommand` (`scripts/vercel-ignore-build.sh`: doc/agent/CI-only pushes are skipped, `scripts/` deliberately not skippable, unknown state builds) and `git.deploymentEnabled` for `dependabot/**`. Both validated against Vercel's published schema. |
| Tests + skill | Make the behaviour regression-proof and reusable | Done | `tests/vercel-ignore-build.bats` (6 cases, incl. the scripts-only guardrail) and the `vercel-deployment` skill — diagnosis commands, the failure taxonomy, the two levers, and the push-discipline rule. `agents-docs/DEPLOYMENT.md` updated. |
| Doc-lint repair | The gate that could not fail | Done | `markdownlint.toml` was inert (`[tool.markdownlint]` is a Python convention the CLI ignores; rule ids mismatched their comments), so the pre-commit hook would have blocked doc authors while the quality gate skipped the check entirely. Rebuilt it with reasons per disabled rule; the corpus is now **clean**, after reverting a `--fix` pass that had turned 43 prose lines beginning with issue references into real headings (MD018, disabled with that reasoning recorded). |

### Plan 163 — Open-PR / open-issue sweep, roast, and land (2026-10-12)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| Inventory | 10 open PRs, 17 open issues, ruleset consequences | Done | `plans/163-open-pr-issue-sweep-2026-10-12.md`. Ruleset 15161694 has exactly one required context (`Codacy Static Code Analysis`), `strict` + linear history, and `required_review_thread_resolution`, so every merge needs an explicit `update-branch` pass and outdated threads block. |
| Verdicts | Decide what to close | Done | Only #932 closed — a fork-based duplicate of #927 (same fix for #884, divergent `useAiHarnessChat` error paths), closed with a credited explanation. Every other PR carried a behaviour change, an alert fix, or tests, and every issue reproduced. |
| Roast | 8 real defects inside the open PRs | Done | #923's timeout was dead on engines without `AbortSignal.any` and its Stop called `window.stop`; #928 shipped UI message ids to providers; #926 announced failure and abort as success; #925's clear could fail silently and its two banner e2e tests could not fail for the stated reason; #927/#923 disagreed on copy. Each fix carries a test re-injected with the defect. |
| Roast (main) | 2 defects already on `main` | Done | PR #910 had silently downgraded four dependency ranges (`next`, `react-day-picker`, `@tanstack/react-virtual`, `eslint-plugin-react-refresh`); `.gitignore`'s directory-only `node_modules/` staged worktree symlinks and `speech-coverage.test.ts` used `afterEach` without importing it. |
| Merges | Land the ready PRs | Done — 7 in `origin/main` | #920 (`6c4b20d`), #931 (`583e820`, #861), #923 (`ab26b78`, #885), #935 (`3919baf`, #865), #933 (`1e519e8`), #934 (`56428ea`), #924 (`d1ccc85`, Dependabot alert #75). |
| Issues | Implement the issue work | Landed and queued | #861 → #931 and #865 → #935 merged; #938 (#851/#852/#853/#858 touch token + type scale), #936 (#870 container constant + `ViewHeader`), #937 (#886 provider constants), #939 (#863/#856 shared `ConfirmDialog`) armed for auto-merge at session close. |
| Follow-ups | — | Open — partly closed | Plan 165 Step 6 implemented the no-downgrade and stale-base guards (ADR 044). Other follow-ups retain their dated 2026-10-12 status and are not reassessed here. |
| Verification | Evidence discipline | Done | Every fix reproduced before it was touched; every new regression test re-injected with the defect and observed to fail; per-lane unit suites, root `tsc --noEmit`, and Playwright where the change made it meaningful. |

### Plan 162 — Roadmap progress and next work (2026-10-05)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| Source audit | Preserve the 2026-10-05 findings | Historical — reconciled | Original source observations remain dated; Plan 162's 2026-10-13 addendum records later implementations. |
| Selected backlog | Close the recorded integrity and navigation gaps | Partially closed | Plan 165 resolves items #2–#4 and F2, and reconciles S1/S2/D1–D3. Plan 166 re-verified F1 as implemented (#923/#926/#927) and Plan 161's dev search-worker and workflow-linter follow-ons as resolved. The 2026-10-16 addendum closes the rest: F3 implemented (#968/#969), S3 resolved, first-mount reduced motion is a recorded Plan 161 tradeoff, and the unscheduled candidates remain unprioritized. |

### Plan 116 — Open-PR / open-issue sweep, roast, and merge order (2026-10-11)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| W1 | Inventory 9 open PRs + 19 pure issues; roast each | Done | `plans/116-pr-issue-sweep-roast-merge-order-2026-10-11.md`. No-impact close verdict: **nothing** — every PR carried behaviour, an alert fix, or tests, and all 19 issues reproduced on `main`. |
| W2 | Implement missing tasks with zero PR overlap | Done | #861 (library table rows back to native semantics + a real open button) and #873 (system theme: `enableSystem`, `defaultTheme="system"`, sidebar System button). Lint + typecheck clean, 2838 unit tests green; e2e specs updated, CI awaited (no browsers in the sandbox). |
| W3 | Merge order + follow-ups | Historical — superseded | No merges were performed under this plan; the 2026-10-12 sweep supersedes the open-work half (see Plan 163): #924 and #920 landed there among seven merges, #910 had landed with four dependency downgrades that Plan 163 restored, and the PRs still open then are tracked in Plan 163's follow-up row. Recorded order was #922 → #924 → #920 → #923 → #928 → #927 → #926 → #910 (rebase) → #925 (Codacy HIGHs first) → this branch, with follow-up drafts (no GitHub write access here) for #926 i18n, #928 optional-id note, drawer theme parity, and 12 issue owners. |

### Plan 131 — GOAP Swarm Improvement Audit (2026-08-22)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| W1 | G7 gate honesty + G1 persistence contract | Done | `plans/131-goap-swarm-improvement-audit-2026-08-22.md`. `mergeHydratedState` validates on every load (not just version mismatches), rebase-on-hydrate, `HydrationRejectedError` preserves the payload on disk, honest coverage thresholds (75/78/84/85) with test files excluded, `.githooks/` committed + `core.hooksPath` wired via `prepare`. |
| W2 | G2 undo integrity + G3 dead-code/dep pruning | Partial — closed, nothing left to prune | Undo integrity landed in Plan 157 W3; #838 removed five dead shared primitives (`src/components/studio/ui/shared-primitives.tsx` 317 → 131 lines). The ~26-dependency prune was estimated, not measured — of 63 deps only 4 have no import in `src/`, `e2e/`, or `scripts/`, and all four are required. |
| W3 | G4 bundle/startup + G5 view consolidation | Closed | Six lazy view boundaries in `app-shell.tsx` plus on-use dynamic imports for sync/export dependencies (Plan 165, `1f1fc50`); the "zero `next/dynamic` call sites" note is historical — the repo uses `React.lazy` and `await import`. The shared `ToolbarBtn` dead-export problem is closed (#838); `chat-view.tsx` fell to 126 LOC on its own while `graph-view.tsx` (494) and `mindmap-view.tsx` (490) stay just under the ceiling. |
| W4 | G6 sync bridge completion | Done | `startBidirectionalSync` is called from `app-shell.tsx:130` and returns the unsubscribe; tombstone registry extracted to `cross-tab-tombstones.ts`. |
| W5 | G8 library hardening + G9 hygiene | Closed | DOMPurify wired in `src/lib/security.ts`, `verify-deps.sh` runs in CI on lockfile changes, markdown link sanitization + `noopener noreferrer`. Source-error gating is active: `vitest.config.ts` sets `ignoreSourceErrors: false` after Plan 159 F7 cleared the legacy `*.test.ts` errors (Plan 166). |

### Plan 123 — Codacy Merge Gate Playbook (2026-08-14)

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| Reference | Document missing-check diagnosis and code-level false-positive fixes | Active reference | `plans/123-codacy-merge-gate-playbook-2026-08-14.md`. AGENTS.md and lessons updated; use for every PR sweep. |

## Completed plans

One row per landed plan: number, title and date as recorded, what it delivered, and
its file. Rows with a superseded or historical status keep that word.

| Plan | Title (date) | Outcome | Plan file |
| --- | --- | --- | --- |
| 293 | Deterministic answer/citation quality evaluation (2026-12-30) | Done — merged in [PR #1511](https://github.com/d-oit/do-knowledge-studio/pull/1511) at `3d3a4802`; new `src/lib/ai/eval/` module (versioned fixtures, pure three-stage metrics, deterministic scripted provider, end-to-end harness) + `pnpm eval:answers` (offline). 19 tests, fail-first verified (LESSON-041), existing retrieval evals unchanged. #1462. | plans/293-answer-citation-eval-2026-12-30.md |
| 290 | Sync scopes: isolate local and shared knowledge (2026-12-28) | Done — five PRs merged: #1495 `8895e7df`, #1496 `2fbdd6b4`, #1505 `5a32bf2e`, #1507 `33a09e20`, and follow-up #1509 at `8a4523d7` (application-layer scopes, populated-doc reconciliation, durable device identity). ADR 064 Accepted. Post-CI adversarial review 0 P1 / 6 P2; actionable follow-ups in Plan 292, design trade-offs declined as documented. Byte-level isolation deferred (ADR 064). #1448. | plans/290-sync-scopes-2026-12-28.md |
| 286 | Mobile graph/mind-map inspector bottom sheet (2026-12-26) | Done — merged in [PR #1483](https://github.com/d-oit/do-knowledge-studio/pull/1483) at `75b18cc3`; `InspectorContent` extracted from `right-panel.tsx` (459→77 lines) into shared component; `MobileInspectorSheet` provides floating Inspect button + Overlay sheet-bottom on narrow screens. #1460. | plans/286-mobile-graph-inspector-2026-12-26.md |
| 285 | Writer lease canary E2E (2026-12-26) | Done — merged in [PR #1481](https://github.com/d-oit/do-knowledge-studio/pull/1481) at `3d31e8e7`; two-tab real-browser canary spec proving the full #1453 enforcement chain: lease denial, write refusal, lease handoff on tab close, post-handoff write persistence. UI-based verification via lock+unlock rehydration cycles (encrypted canonical store holds ciphertext). #1453 PR 5. | plans/285-writer-lease-canary-e2e-2026-12-26.md |
| 284 | Writer lease UI banner (2026-12-26) | Done — merged in [PR #1480](https://github.com/d-oit/do-knowledge-studio/pull/1480) at `30eb4488`; fixed bottom banner for `denied` (role="alert") and `degraded` (role="status") lease states; `subscribeToWriterLeaseStatus()` added to session module. #1453 PR 4. | plans/284-writer-lease-ui-banner-2026-12-26.md |
| 283 | Writer lease write-path gate (2026-12-26) | Done — merged in [PR #1479](https://github.com/d-oit/do-knowledge-studio/pull/1479) at `d817640a`; `canonical-storage-write-guards.ts` extracted with lease gate (guards 5–6: `denied`/`acquiring` refuse writes when encrypted). #1453 PR 3. | plans/283-writer-lease-write-path-gate-2026-12-26.md |
| 282 | Writer lease session integration (2026-12-26) | Done — merged in [PR #1478](https://github.com/d-oit/do-knowledge-studio/pull/1478) at `b052780d`; `bindWriterLeaseToSession()` binds lease to at-rest session lifecycle; epoch checks prevent stale writes; initialized from `AppShell` useEffect. #1453 PR 2. | plans/282-writer-lease-session-integration-2026-12-26.md |
| 281 | Writer lease module (2026-12-26) | Done — merged in [PR #1477](https://github.com/d-oit/do-knowledge-studio/pull/1477) at `66afd68a`; `writer-lease.ts` Web Locks lease module with `acquireWriterLease`, `holdsWriterLease`, `releaseWriterLease`, generation counter, degraded mode. #1453 PR 1. | plans/281-writer-lease-module-2026-12-26.md |
| 280 | Explicit plaintext acknowledgment for at-rest backups (2026-12-26) | Done — merged in [PR #1475](https://github.com/d-oit/do-knowledge-studio/pull/1475) at `b9b48828`; `plaintextAcknowledged` setting, `requirePlaintextAck` runner gate, `AutoBackupConfidentialityNotice` sub-component with three states, "Back up now" disabled until acknowledged when at-rest is on. #1455 PR 5. | plans/280-backup-plaintext-acknowledgment-2026-12-26.md |
| 279 | Backup staged temp-file → verified promotion (2026-12-26) | Done — merged in [PR #1474](https://github.com/d-oit/do-knowledge-studio/pull/1474) at `7d3c2f15`; runner progresses staged → check → verified → promoted; unverified content never exists at a managed archive name; promoted file is read back and verified (PR Lens review). #1455 PR 4. | plans/279-backup-staged-promotion-2026-12-26.md |
| 278 | Backup directory identity via `isSameEntry()` (2026-12-26) | Done — merged in [PR #1473](https://github.com/d-oit/do-knowledge-studio/pull/1473) at `d1886df9`; last-run handle persisted in IndexedDB, `compareDirectoryIdentity()` returning true/false/null, identity-aware destination matching and rebaselining. #1455 PR 3. | plans/278-backup-directory-identity-2026-12-26.md |
| 277 | Backup read-back verification + canonical write settling (2026-12-25) | Done — merged in [PR #1471](https://github.com/d-oit/do-knowledge-studio/pull/1471) at `76c52f05` and [PR #1472](https://github.com/d-oit/do-knowledge-studio/pull/1472) at `fae1aaf3`; archives verified by read-back before success/rotation, scheduled and manual backups gated on settled canonical writes. #1455 PRs 1–2. | plans/277-backup-readback-verification-2026-12-25.md |
| 276 | AI provider attribution types + replyMeta merge (2026-12-25) | Done — merged in [PR #1469](https://github.com/d-oit/do-knowledge-studio/pull/1469) at `9d9a9749` and [PR #1470](https://github.com/d-oit/do-knowledge-studio/pull/1470) at `ce2f5cc5`; `ChatAttribution` types, provider schemas, streaming attribution capture, per-turn display. #1463 PRs 1–2. | plans/276-ai-provider-attribution-types-2026-12-25.md |
| 275 | OKF alias preservation across export/import (2026-12-25) | Done — merged in [PR #1468](https://github.com/d-oit/do-knowledge-studio/pull/1468) at `21b09226`; alias fields preserved through export/import/Studio/CLI/MCP lookup; exact ID → unique name → unique alias resolution. #1465. | plans/275-okf-alias-preservation-2026-12-25.md |
| 274 | IndexedDB transient open recovery (2026-12-23) | Done — merged in [PR #1467](https://github.com/d-oit/do-knowledge-studio/pull/1467) at `55f26142`; transient IndexedDB open failures retry with backoff; "Retry loading library" UI. #1454. | plans/274-indexeddb-transient-open-recovery-2026-12-23.md |
| 184 | Open issue remediation (2026-10-31) | Done — merged in [PR #1048](https://github.com/d-oit/do-knowledge-studio/pull/1048) at `5353cfce`; all six issues closed. Storage moved to IndexedDB with atomic legacy migration (186), semantic indexing became incremental and cache-backed (187), sync got a threat model/fingerprint/invite contract (185), a verifiable `.dksb` backup and previewed restore landed (188), independent-origin peer acceptance is covered (189), and public docs are reconciled with a source-derived consistency check (190). ADRs 045–047. | plans/184-open-issue-remediation-2026-10-31.md |
| 177 | Older-plan leftovers (2026-10-17) | Done — delivered with Plan 178 in [PR #992](https://github.com/d-oit/do-knowledge-studio/pull/992) at `887541c`; palette query pre-fill, theme and direct-export commands, export busy state, 1920×1080 graph PNG, inbound backlinks, persisted library filters, deferred ranked search, and command filtering. | plans/177-older-plan-leftovers-2026-10-17.md |
| 160 | Fix every open Codacy issue in code; delete `.mimocode/` (2026-09-30) | Done — removed the foreign `.mimocode/` tree and its inert config entries, and fixed all five live Codacy findings in code, not by suppression (2788 unit tests green). | plans/160-codacy-open-issues-and-mimocode-cleanup-2026-09-30.md |
| 159 | Rejected-library recovery visibility and fail-closed persistence (2026-09-29) | Done — a refused hydration is now visible on Home and fails closed for the page session (`hydration-guard.ts`); quarantine occupancy is decided by key existence and dismissal is non-destructive; ADR 028 §4a. | plans/159-rejected-library-recovery-visibility-and-fail-closed.md |
| 157 | Codebase gap remediation: dead features, undo integrity, PWA, live announcements (2026-09-28) | Done — mind-map density and graph snapshots made real, undo carries claims, PWA raster icons + manifest/SW re-checks, 9 announcing mutations. | plans/157-codebase-gap-and-feature-remediation.md |
| 158 | September 2026 best-practice audit (2026-09-28) | Done — source-cited four-lane swarm; 3 P0 (Vercel pnpm 6 install, the service worker deleting its own precache, silent hydration rejection) plus the P1s fixed, 3 candidates rejected by browser verification; P2-2/3/10/11 remain. | plans/158-september-2026-best-practice-audit.md |
| 156 | Dependency audit remediation: `brace-expansion` (2026-09-28) | Done — the override had pinned the vulnerable version; narrowed to `<1.1.18` → `1.1.21`, `pnpm audit` clean across 889 dependencies; two warnings recorded as follow-ups F1/F2. | plans/156-dependency-audit-brace-expansion-remediation-2026-09-28.md |
| 155 | Local CPU-first AI and settings persistence (2026-09-26) | Done — CPU-first defaults with a reachable WebGPU toggle, a per-keystroke autosave that silently discarded partial hosts fixed, bracketed IPv6 loopback allowlisted. | plans/155-cpu-first-local-ai-and-settings-persistence.md |
| 129 | React Compiler ESLint Rules (2026-08-17) | Done — five `react-hooks` compiler rules enabled (all zero findings) and the sole `purity` violation fixed in `sidebar.tsx`. | plans/129-react-compiler-eslint-rules-2026-08-17.md |
| 128 | Enable React Compiler (2026-08-17) | Done — `reactCompiler: true` plus `babel-plugin-react-compiler`, with `'use no memo'` opt-outs on the components the compiler breaks. | plans/128-react-compiler-2026-08-17.md |
| 127 | Nightly Dependabot Alert Check (2026-08-16) | Done — new nightly `dependabot-alert-check.yml` fails CI on any open alert; the diagnoser reports outdated-but-unresolved review threads (LESSON-032). | plans/127-dependabot-alert-check-2026-08-16.md |
| 126 | Transitive nanoid Security Remediation (2026-08-15) | Done — the `nanoid@3` override bumped 3.3.17 → 3.3.18 with a regenerated lockfile, no application behaviour changed. | plans/126-dependabot-nanoid-remediation-2026-08-15.md |
| 125 | Markdown Preview E2E Verification (2026-08-15) | Done — the E2E spec and ADR 033 merged via #689, GFM support via #690. | plans/125-markdown-preview-e2e-2026-08-15.md |
| 124 | Skill Script Complexity Follow-up (2026-08-15) | Done — monitor loops decomposed via #691; #692 added the shared `scripts/lib/workflow-monitor.sh`, workflow-failure propagation and BATS coverage. | plans/124-skill-script-complexity-followup-2026-08-15.md |
| 122 | Large-List Render Cost (2026-08-14) | Done — library lists capped/windowed with CSS-sourced breakpoints, tooltips, SR labels and E2E coverage across PRs #677–#683. | plans/122-virtualize-graph-lists-2026-08-14.md |
| 121 | Version Consistency Audit (2026-08-12) | Done — version references aligned to 0.1.2 and `scripts/propagate-version.sh` restored and documented. | plans/121-version-audit-2026-08-12.md |
| 120 | Open Items Resolution Session (2026-08-12) | Done — closed issue #622 (SSRF false positive), fixed the PR #663 OwlWatch finding and its merge state, re-scanned plans 100–119 as DONE, and drafted release notes (2210 tests pass). | plans/120-open-items-resolution-2026-08-12.md |
| 119 | PR Merge-State Diagnosis: Incident + Automated Diagnoser (2026-08-12) | Done — diagnosed the PR #652 BLOCKED state and shipped `pr-merge-state-diagnoser.yml` with `scripts/diagnose-merge-state.sh` and a 19-test BATS suite. | plans/119-merge-state-diagnoser-2026-08-12.md |
| 118 | PR Sweep Session Summary (2026-08-12) | Done — swept PRs #624–#649 (8 merged manually, 3 auto-merged, 2 by maintainer), cut search query time ~84%, pinned gitleaks to v2.3.9. | plans/118-pr-sweep-session-summary-2026-08-12.md |
| 110 | GOAP: Missing Implementation Remediation (2026-08-07) | Done — split `export-helpers.ts` (544 LOC) into three modules, committed the Next.js 16 `next-env.d.ts`, closed Plan 109, and opened a reviewed PR. | plans/110-goap-missing-implementation-remediation-2026-08-07.md |
| 109 | Gap Remediation, CI Fix, and PR Cleanup (2026-08-06) | Done — created the missing `plans/094-smoke-tests-shadcn-primitives.md`, fixed 4 Codacy and 1 DeepSource finding, and landed PR #614 (2115 tests). | plans/109-gap-remediation-ci-fix-2026-08-06.md |
| 108 | Complete Task 143 Progressive Disclosure, Fix PR #613 CI, Viewport E2E (2026-08-06) | Done — Task-143 disclosure items implemented, 8 DeepSource findings resolved, and the E2E viewport matrix hardened (476/476 across four projects). | plans/108-goap-task143-completion-and-ci-fix-2026-08-06.md |
| 106 | DeepSource Remediation, CI Fix, and Coverage (2026-08-05) | Done — DeepSource-style code fixes, the PR #610 store regression repaired in #611, and new store-graph, helper-component and seed-data tests (2095 tests pass). | plans/106-deepsource-remediation-and-coverage-2026-08-05.md |
| 105 | ADR 010 Full Export Schema & Plan Reconciliation (2026-08-03) | Done — implemented the ADR 010 export schema (8 Zod schemas, graph/mindMap/links/tags in JSON) with 86 new tests and reconciled stale checkboxes (PR #598). | plans/105-goap-remaining-gaps-stale-checks-and-adr010-2026-08-03.md |
| 104 | Long-Term DeepSource JS CI Fix (2026-08-03) | Done — root-caused the recurring DeepSource JS failures with `.deepsource.toml` issue-pattern suppressions and `skip_doc_coverage`. | plans/104-deepsource-longterm-2026-08-03.md |
| 103 | Resolve DeepSource JS Findings (2026-08-03) | Done — fixed the findings in code across `src/lib` and added justified suppression entries for the remaining false-positive patterns. | plans/103-deepsource-adr022-findings-2026-08-03.md |
| 102 | Fix DeepSource JS Introduced Issues (2026-08-02) | Done — cleared the patterns PR #590 introduced; merged via #591 (`0ddf626`). | plans/102-deepsource-js-fixes-2026-08-02.md |
| 101 | ADR 022 setTimeout Removal & Plan Status Reconciliation (2026-08-02) | Done — removed the `sendMessage` fake delay (synchronous BM25 per ADR 022) and reconciled `plans/ADRs/007-doc-resolver-integration.md`, `plans/084-accessibility-audit-report.md` and `plans/10-implementation-audit-v1-completed.md` (1992 tests pass). | plans/101-goap-adr022-settimeout-and-plan-statuses-2026-08-02.md |
| 100 | GOAP: ADR 007 Stale Status & Codebase Gap Analysis (2026-08-02) | Done — marked ADR 007 superseded by ADR 022 with a five-point justification and produced the gap analysis that fed Plans 101–105. | plans/100-goap-adr007-stale-status-and-codebase-gaps-2026-08-02.md |
| 099 | GOAP: Address Remaining Gaps and Create PR (2026-08-02) | Done — consolidated the outstanding codebase gaps and merged the result via PR. | plans/099-goap-remaining-gaps-and-pr-2026-08-02.md |
| 097 | CI Cache Completion and Plan 15 Reconciliation (2026-08-01) | Done — added a lockfile-keyed Playwright browser cache, verified the remaining Plan 15 CI/config criteria, and merged via PR #584 (`720df58`). | plans/097-goap-plan15-ci-cache-and-reconciliation-2026-08-01.md |
| 096 | WCAG Touch Target and E2E Learnings (2026-07-29) | Done — created `plans/096-wcag-touch-target-and-e2e-learnings-2026-07-29.md`. | plans/096-wcag-touch-target-and-e2e-learnings-2026-07-29.md |
| 095 | Fix Pre-Existing Color Contrast Violations (2026-07-29) | Done — raised the light/dark contrast tokens (6.1:1 light / 5.8:1 dark), removed the kbd opacity modifiers, fixed the react-day-picker v10 rename and extended strict axe assertions to all 10 views (PR #541, 1379 tests). | plans/095-audit-color-contrast-fixes.md |
| 094 | Smoke Tests for Remaining 9 shadcn UI Primitives (2026-07-29) | Done — shared axe helpers plus 9 primitive test files (782 additions across 14 files); merged via PR #540. | plans/094-smoke-tests-shadcn-primitives.md |
| 093 | Full Accessibility Audit E2E Suite and UI Primitive Tests (2026-07-29) | Done — fixed the ARIA radiogroup keyboard focus and 44px touch targets, added the touch-target E2E test, and cleared 5 Codacy issues; merged via PR #539 (1322 tests). | plans/093-goap-a11y-e2e-and-ui-primitive-tests-2026-07-29.md |
| 092 | GOAP: Complete Plan 091 Deferred Smoke Tests & Reconcile Stale Plan Checkboxes (2026-07-29) | Done — added the 4 deferred shadcn smoke tests (39 tests) and reconciled Plans 091, 068 and 089. | plans/092-goap-plan091-smoke-tests-and-plan-reconciliation-2026-07-29.md |
| 091 | GOAP: Address Remaining plans/ Gaps, Coverage, and ADR Cleanup (2026-07-28) | Done — reconciled four stale plan checkboxes and ADR 003, and added hook plus service-worker-registration tests (25 new tests); PR #535 green on all 20 checks. | plans/091-goap-remaining-gaps-cleanup-2026-07-28.md |
| 090 | GOAP: PWA Service Worker, AI Provider Tests, A11y Automation (2026-07-28) | Done — cache-first service worker plus offline indicator, 53 provider tests and 48 keyboard-navigation tests; PR #534 green on all 20 checks. | plans/090-goap-pwa-tests-a11y-2026-07-28.md |
| 087 | GOAP: Address Remaining ADR Implementation Gaps (2026-07-27) | Done — applied conflict resolutions, completed the bidirectional sync bridge lifecycle, persisted recovery snapshots, added import referential integrity and a manifest-driven skills setup. | plans/087-goap-remaining-adr-implementation-gaps.md |
| 084 | GOAP: Address Remaining Implementation Gaps (2026-07-26) | Done — marked `plans/ADRs/012-pdf-export-strategy.md` implemented, hardened the ADR 029 validator, and created `plans/084-accessibility-audit-report.md`. | plans/084-goap-remaining-gaps-2026-07-26.md |
| 083 | GOAP: Coverage to 55%, Plan Status Fixes, ADR 011 Cleanup (2026-07-26) | Done — corrected three plan statuses, marked `plans/ADRs/011-cli-command-extraction.md` superseded, added 9 test files (109 tests) and raised the coverage thresholds. | plans/083-goap-coverage-plan-status-adr-cleanup.md |
| 082 | GOAP: Address Missing Implementations from plans/ Analysis (2026-07-26) | Done — marked `plans/ADRs/001-sqlite-wasm.md` superseded, completed the bundle-size analysis in `plans/startup-audit.md`, and added versioned hydration migrations plus 181 tests. | plans/082-goap-missing-implementations-2026-07-26.md |
| 081 | Overlay Migration, Semantic A11y, Dead Code Removal (2026-07-26) | Done — added the Overlay variants, migrated three surfaces and the search listbox semantics, deleted the unused focus-trap hook; PR #516 with 20 checks green and 0 Codacy issues. | plans/081-overlay-migration-a11y-coverage.md |
| 080 | Gap Remediation: GOAL.md, ai-harness split, shadcn exception (2026-07-26) | Done — refreshed GOAL.md/AGENTS.md and split `ai-harness-view.tsx` 511 → 255 LOC; PR #515 green on 22 checks. | plans/080-gap-remediation-goal-harness-branches.md |
| 079 | View Test Coverage + PR (2026-07-25) | Done — added 5 view test files and set the coverage thresholds; PR #514 green on 22 checks. | plans/079-view-tests-and-pr.md |
| 078 | GOAP Gap Remediation: LOC, Architecture, Coverage, E2E CI (2026-07-25) | Done — split `export-view.tsx` 594 → 128 LOC, rewrote ARCHITECTURE.md, added the E2E CI job and 163 tests; merged via PR #512. | plans/078-goap-gap-remediation-2026-07-25.md |
| 077 | Review Findings Remediation (2026-07-25) | Done — cleared the review P1–P3 findings (dead code + ARIA, keyboard navigation, focus polish, 20 touch targets) in PR #510. | plans/077-review-findings-remediation.md |
| 076 | Accessibility Audit, Overlay Migration, and Quick-Win Remediations (2026-07-25) | Done — swarm audit (68 findings), 18 ARIA fixes, 8 focus and 12 touch-target fixes, motion gating; merged via PR #508. | plans/076-a11y-audit-overlay-quickwins.md |
| 075 | Coverage, Overlay, Claims History, and Docs Reconciliation (2026-07-25) | Done — 8 new test files (492 tests, coverage 30.87% → 31.63% lines), the shared `Overlay`, and claims version history; merged via PR #505. | plans/075-plan-075-remediation.md |
| 074 | Sync Bridge, A11y, Data Layer, and Documentation (2026-07-25) | Done — claim timestamps, 13 ADR statuses, 44px targets plus export ARIA, and the bidirectional Yjs/Zustand sync bridge (PRs #502/#503). | plans/074-goap-sync-bridge-a11y-and-data-layer.md |
| 073 | Closeout of Plan 072 Remaining Gaps (2026-07-24) | Done — import preview and rollback, product-honesty plus CI fixes, mind-map ARIA tree with roving tabindex, raised coverage thresholds and 44px touch targets. | (no plan file) |
| 072 | GOAP Remediation (2026-07-24) | Done — accepted ADRs 027/028/029 and landed Zod hydration with import validation (P0), CI fail-closed changes (P1) and the honesty fixes (P1). | plans/072-goap-plan071-remediation.md |

## ADRs before the 2026-07-25 reconciliation

| ADR | Scope (date) | Status | ADR file |
| --- | --- | --- | --- |
| 001 | SQLite over Markdown as truth (recorded 2026-04-15) | Superseded by ADR 018 | plans/ADRs/001-sqlite-wasm.md |
| 002 | XSS prevention in export paths (recorded 2026-05-26) | Implemented | plans/ADRs/002-security-export.md |
| 003 | API key isolation from `VITE_` variables (recorded 2026-05-26) | Implemented | plans/ADRs/003-vite-env-security.md |
| 004 | Database migration system for schema evolution (recorded 2026-05-26) | Superseded by ADR 028 | plans/ADRs/004-db-migration-system.md |
| 005 | Error handling architecture (recorded 2026-05-26) | Superseded by ADR 028 | plans/ADRs/005-error-handling.md |
| 006 | Shared export core for browser and CLI (recorded 2026-05-26) | Implemented (PR #220) | plans/ADRs/006-export-deduplication.md |
| 007 | do-web-doc-resolver for external ingestion (recorded 2026-05-08) | Superseded | plans/ADRs/007-doc-resolver-integration.md |
| 008 | Circular dependency resolution in Rolldown builds (recorded 2026-05-29) | Implemented | plans/ADRs/008-rolldown-circular-dep.md |
| 009 | Staged ESLint rule enforcement (recorded 2026-05-29) | Implemented | plans/ADRs/009-eslint-staged-rules.md |
| 010 | Knowledge Studio export schema v1.0 (recorded 2026-06-16) | Implemented | plans/ADRs/010-export-schema-v1.md |
| 011 | CLI command module extraction (recorded 2026-06-16) | Superseded by ADR 018 | plans/ADRs/011-cli-command-extraction.md |
| 012 | PDF export via jsPDF (recorded 2026-06-16) | Implemented (2026-07-26) | plans/ADRs/012-pdf-export-strategy.md |
| 013 | Semantic design tokens and theme coverage (recorded 2026-06-19) | Implemented | plans/ADRs/013-semantic-design-tokens.md |
| 014 | Shared overlay/modal accessibility primitive (recorded 2026-06-19) | Implemented (2026-07-26) | plans/ADRs/014-overlay-accessibility-primitive.md |
| 015 | Mobile-first responsive strategy and visualization theming (recorded 2026-06-19) | Implemented | plans/ADRs/015-responsive-and-visualization-theming.md |
| 016 | Feature-gap closure: import persistence, tags, history, search (recorded 2026-06-19) | Superseded by Plans 072/073 | plans/ADRs/016-feature-gap-closure.md |
| 017 | Chat unification strategy (2026-06-22) | Implemented (PR #520) | plans/ADRs/017-chat-unification.md |
| 018 | Next.js architecture baseline and backend decision (2026-07-09) | Implemented | plans/ADRs/018-nextjs-architecture-baseline.md |
| 019 | AI harness provider integration (2026-07-09) | Superseded by ADR 025 | plans/ADRs/019-ai-provider-integration.md |
| 020 | Markdown content and editor engine (2026-07-12) | Implemented | plans/ADRs/020-rich-text-editor-strategy.md |
| 021 | Real encrypted export with WebCrypto AES-GCM (2026-07-09) | Implemented | plans/ADRs/021-encrypted-export-webcrypto.md |
| 022 | Client-side retrieval engine for chat and search (2026-07-09) | Implemented | plans/ADRs/022-client-side-retrieval-engine.md |
| 023 | Editor draft persistence and commit lifecycle (2026-07-12) | Implemented | plans/ADRs/023-editor-draft-persistence-and-commit-lifecycle.md |
| 024 | Editor feedback and notification policy (2026-07-12) | Implemented | plans/ADRs/024-editor-feedback-and-notification-policy.md |
| 025 | AI provider consolidation: OpenRouter + Ollama (2026-07-16) | Implemented | plans/ADRs/025-ai-provider-consolidation.md |
| 026 | P2P sync architecture (2026-07-17) | Implemented | plans/ADRs/026-p2p-sync-architecture.md |
| 027 | Canonical state and P2P synchronization bridge (2026-07-19) | Implemented | plans/ADRs/027-canonical-state-and-p2p-sync-bridge.md |
| 06 | LLM provider plugin system (2026-04-23; legacy two-digit number) | Superseded by ADR 019, then ADR 025 | plans/ADRs/06-llm-provider-system.md |

## ADRs recorded since the 2026-07-25 reconciliation

| ADR | Scope (date) | Status | ADR file |
| --- | --- | --- | --- |
| 028 | Validated and recoverable local data boundaries (2026-09-29) | Implemented (§4a added) | plans/ADRs/028-validated-recoverable-local-data-boundaries.md |
| 029 | Manifest-driven agent harness and skill validation (2026-07-19) | Implemented | plans/ADRs/029-manifest-driven-agent-harness.md |
| 030 | GitHub branch protection for `main` (2026-08-01) | Implemented | plans/ADRs/030-github-branch-protection.md |
| 031 | Native OKF v0.2 bundle export and import (recorded 2026-08-08) | Implemented | plans/ADRs/031-okf-v02-export.md |
| 032 | BM25 reference cache for local search (recorded 2026-08-12) | Implemented | plans/ADRs/032-bm25-reference-cache.md |
| 033 | Markdown preview e2e verification (recorded 2026-08-15) | Implemented | plans/ADRs/033-markdown-preview-e2e-verification.md |
| 034 | Nightly Dependabot Alert Check + Resolve-Every-Thread Merge Gate (2026-08-16) | Implemented — delivered via PRs #694 and #695 | plans/ADRs/034-nightly-dependabot-alert-check.md |
| 035 | Global error handling and client-side logging (recorded 2026-08-22) | Implemented | plans/ADRs/035-global-error-handling-and-client-side-logging.md |
| 036 | E2E responsive test matrix and pyramid integrity (recorded 2026-08-22) | Partially implemented | plans/ADRs/036-e2e-responsive-test-matrix.md |
| 037 | URL-addressable view state (recorded 2026-08-22) | Implemented | plans/ADRs/037-url-addressable-view-state.md |
| 038 | Cross-tab sync session tombstones (2026-09-08) | Implemented (session-scoped) | plans/ADRs/038-cross-tab-sync-session-tombstones.md |
| 040 | CPU-first local AI inference (2026-09-26) | Implemented | plans/ADRs/040-cpu-first-local-ai.md |
| 041 | Offline precache scope and upgrade identity (2026-09-30) | Production deployment verified (2026-10-14) | plans/ADRs/041-offline-precache-scope-and-upgrade-identity.md |
| 042 | Documentation lint policy (2026-10-12) | Implemented | plans/ADRs/042-documentation-lint-policy.md |
| 043 | Canvas reference integrity (2026-10-13) | Implemented | plans/ADRs/043-canvas-reference-integrity.md |
| 044 | Pull-request integrity guards (2026-10-13) | Implemented in Plan 165, Step 6 | plans/ADRs/044-pr-integrity-guards.md |
| 045 | Sync threat model and room membership (2026-10-31) | Implemented (#1035; TURN section from #1052) | plans/ADRs/045-sync-threat-model.md |
| 046 | IndexedDB canonical persistence (2026-10-31) | Implemented (#1036) | plans/ADRs/046-indexeddb-canonical-persistence.md |
| 047 | Verifiable backup archive (2026-10-31) | Implemented (#1040) | plans/ADRs/047-verifiable-backup-archive.md |
| 048 | At-rest encryption of the local corpus (2026-11-24) | Accepted — implemented (#1162, Plan 214) | plans/ADRs/048-at-rest-encryption.md |
| 049 | Bounded property and mutation testing for sync (2026-11-03) | Accepted; tracked in Plan 194 / #1062 | plans/ADRs/049-property-mutation-testing.md |
| 050 | Read-only MCP bridge via an offline bundle server (2026-11-05) | Accepted; tracked in Plan 196 / #1056 | plans/ADRs/050-mcp-bridge.md |
| 051 | Graph queries and saved views (2026-11-05) | Accepted (#1058) | plans/ADRs/051-graph-queries-saved-views.md |
| 052 | Graph rendering scalability path (2026-11-05) | Accepted (#1053) | plans/ADRs/052-graph-rendering-scalability.md |
| 053 | Entity revision history storage (2026-11-05) | Accepted (#1060) | plans/ADRs/053-entity-revision-history.md |
| 054 | AI extraction writes proposals, never the corpus (2026-11-08) | Accepted (#1057) | plans/ADRs/054-synthesis-proposal-inbox.md |
| 055 | File-based sync bundle (2026-11-14) | Accepted | plans/ADRs/055-sync-file-bundle.md |
| 056 | Shared domain services across PWA, CLI and optional MCP (2026-11-22) | Accepted | plans/ADRs/056-shared-domain-services.md |
| 057 | MCP remains an optional adapter (2026-11-26) | Accepted | plans/ADRs/057-mcp-optional-adapter.md |
| 058 | OPFS-backed binary persistence for the vector index (2026-11-30) | Proposed — evaluation only, deferred (#1216) | plans/ADRs/058-opfs-vector-index-evaluation.md |
| 059 | Automatic rotating local backups via File System Access (2026-12-04) | Accepted (#1136) | plans/ADRs/059-auto-backup-fsa.md |
| 060 | Saved searches (smart collections) persistence and surface (2026-12-04) | Accepted (2026-12-14; #1137/#1341) | plans/ADRs/060-saved-searches.md |
| 061 | do-harness-style release automation, adapted (2026-12-07) | Proposed (Plan 243) | plans/ADRs/061-release-automation.md |
| 062 | user-defined entity types stored as constrained definitions (2026-12-07) | Accepted (Plan 242) | plans/ADRs/062-custom-entity-types.md |
| 063 | PWA app-shell generation-based cache naming with rollback window (2026-12-28) | Accepted (Plan 288, PR 2 increment 1; browser evidence in Plan 296) | plans/ADRs/063-pwa-generation-cache-rollback.md |
| 064 | Sync scopes — application-layer isolation at the Y.Doc boundary (2026-12-29; updated 2026-12-30) | Accepted (Plan 290, PRs 1–4 + follow-up PR #1509) | plans/ADRs/064-sync-scopes.md |

ADR 028 §4a makes the decision operational: a refused hydration fails closed for the
page session across the storage writer, the quarantine record, and cross-tab/Yjs
traffic; the refusal status, not the presence of a quarantine record, is the single
source of truth for "this workspace is temporary". ADR 040 makes CPU the invariant
default (WASM in-browser, `num_gpu: 0` for Ollama; GPU opt-in) and supersedes ADR 025
in part. ADR 034 documents the DEPENDABOT_TOKEN requirement and the LESSON-032
resolve-every-thread rule.

## Deferred items as recorded at the time

| Recorded under | Deferred to | Items |
| --- | --- | --- |
| Plan 074 | Plan 076 | Full accessibility audit (axe scanning, screen reader verification, 200% zoom, 400% reflow); coverage target to 50% (incremental, not one-shot). |
| Plan 073 | Plan 074 | G2: bidirectional Yjs/Zustand sync bridge (requires the G1 validation boundary); full accessibility audit (axe scanning, screen reader verification, 200% zoom). |

Resolution (verified 2026-10-16):

- **Plan 074 → 076, accessibility audit: delivered.** Plan 076 is Done (68-finding
  swarm audit, 18 ARIA fixes, motion gating; PR #508). `e2e/accessibility.spec.ts`
  asserts zero unexcused critical/serious axe violations across ten views (home,
  library, editor, chat, mind map, graph, TRIZ, export, sync, AI harness) plus ARIA
  structure checks; `e2e/zoom-reflow.spec.ts` covers WCAG 1.4.4 (200% text zoom) and
  1.4.10 (400% reflow); `e2e/contrast.spec.ts` covers contrast. The coverage target
  is exceeded — current thresholds in `vitest.config.ts` are branches 75 / functions
  78 / lines 84 / statements 85. One caveat stands: **no manual NVDA/VoiceOver session
  is recorded anywhere in the repo**, so "screen reader verification" rests on its
  automated equivalents (axe, ARIA role/name assertions, live-region announcement
  tests in `announcer-integration.test.tsx`) — a manual pass remains unrecorded, not
  unneeded.
- **Plan 073 → 074, Yjs/Zustand sync bridge: delivered.** Plan 074 is DONE (bridge in
  PRs #502/#503); ADR 027 is Implemented; `src/lib/sync/` ships bridge, conflict,
  merge, presence, cursors, and tombstones with dedicated test files, built on the
  ADR 028 validation boundary (Implemented, §4a). Plan 073's other deferred item (the
  full accessibility audit) was re-deferred to 076 and closed there.

## Session summaries

### Session Summary (2026-08-01 — 5 PRs merged)

| Area | PRs | Key Changes |
| --- | --- | --- |
| ESLint peer alignment | #583 | `@eslint/js` 10.x → 9.39.4 to match `eslint` 9 toolchain; removed pnpm peer warning (`fa205fc`) |
| CI Playwright cache | #584 | Lockfile-keyed `~/.cache/ms-playwright` cache in `ci-and-labels.yml`; Plan 15/097 completed (`720df58`) |
| Merge-state staleness audit | #585 | `plans/098` root-cause doc + AGENTS.md "GitHub merge-state staleness" guidance (`fe1e58f`) |
| Branch protection ADR | #586 | `plans/ADRs/030` records single-source `main` ruleset config (0 approvals, linear history) (`148ca71`) |
| Plan status reconciliation | #587 | Plans 097 + 15 marked DONE; INDEX date + W3 wave updated (`6614240`) |

Session notes: GitHub's mergeability cache reported stale `BLOCKED` after the legacy branch protection removal; after verified-gate diagnosis and maintainer approval, the four PRs were merged via protected `--admin` squash (documented in Plan 098 / ADR 030). Final state: 0 open PRs, 0 open issues, 0 open Dependabot alerts, quality gate green (1,992 tests).

### Session Summary (2026-07-29 — 22 PRs merged)

| Area | PRs | Key Changes |
| --- | --- | --- |
| A11y E2E suite | #539–#543 | Strict axe assertions, color-contrast fixes, graph a11y fix |
| UI smoke tests | #540 | 9 shadcn primitive tests (782 additions) |
| Plan reconciliation | #544, #547–#549 | 7 plans reconciled, Status: DONE lines added |
| Release policy | #545 | Never create release without explicit human instruction |
| Version reconciliation | #546 | VERSION file, package.json, MIGRATION.md → 0.1.0 |
| Historical annotations | #548 | 9 superseded plans annotated with Historical Notes |
| Error boundary tests | #551 | 14 new tests for ErrorBoundary + ViewErrorBoundary |
| .gitignore cleanup | #550 | Added *.tsbuildinfo, removed duplicates |
| AI Harness E2E + component tests | #555 | 13 E2E tests + 81 unit tests for 6 untested components |
| Coverage thresholds raised | #554 | Thresholds raised to 55%/48%/50%/55% |
| Session learnings & tracking | #556 | GOAL.md, INDEX.md updates, Playwright selector + test isolation learnings |
| Studio component tests | #557 | 74 unit tests for sidebar, topbar, voice-input, command-palette |
| Studio component tests R2 | #559 | 45 unit tests for theme-provider, presence-indicator, conflict-ui, shortcuts-dialog |
| Studio component tests R3 | #560 | 71 unit tests for remote-cursors, voice-capture, qr-pairing, app-shell |
| Studio component tests R4 | #561 | 51 unit tests for mobile-drawer, right-panel — **all studio components tested** |
| Branch coverage round 1 | #563 | 51 branch-coverage tests for shortcuts-dialog keyboard handler (33) and bridge.ts (18) |

**Final metrics**: 1,766 unit tests, 111 E2E tests, 0 open PRs, quality gate green, Codacy clean. Coverage: 67.8% stmts / 58.45% branches / 61.46% funcs / 68.79% lines. All 17 studio components have unit test coverage (255 tests). PR #563 discovered dead code in shortcuts-dialog (`else if (key === 'g')` branch is unreachable because 'g' ∈ G_SEQ_MAP).

### Historical Plan Reconciliation (2026-07-29)

Added `Historical Note` blockquotes to 9 superseded plans (040–078) documenting their
relationship to the retired Vite/SQLite/Orama/CLI architecture (superseded by ADR 018 —
Next.js + Zustand + localStorage). Plans retain historical context; remaining unchecked
items were completed in later plans (090–096).

| Plan | Note |
| --- | --- |
| 040, 041-ui, 042, 05, 070 | Retired architecture note |
| 041-ai-harness | Retired AI architecture (superseded by ADR 025) |
| 051 | Superseded Vercel config |
| 068 | Follow-ups completed in 090–096 |
| 078 | Implementation-plan checkboxes, all success criteria done |

### Earlier sessions (pre-2026-07-24)

| Session | PRs | Outcome |
| --- | --- | --- |
| 2026-07-18 (Phase 10: Docs & Code Hygiene) | #481 | Plan 070: docs alignment (PHASES.md, GOAP.md, INDEX.md) and LOC remediation (triz-data split, ai-harness extraction). |
| 2026-07-17 (Phase 8 + Phase 9 full) | #461–#475, #476, #478–#480 | Plans 065 (AI provider consolidation: OpenRouter + Ollama), 066 (P2P sync, voice, presence, cursors), 067 (bundle optimization — lazy-load views), 069 (PWA offline, accessibility, UX polish). |
| 2026-07-16 (Plan 065) | #461 | Plan 065: OpenRouter + Ollama CPU-only, typed adapters, BM25 context, Zod validation. |
| Earlier sessions | #289, #399, #430–#431, #437, #445–#449 | Plans 063 (real 39x39 TRIZ contradiction matrix + 40 principles), 062 (shared component primitives), 061 (CodeMirror 6 spike — keep the textarea), 060 (Playwright E2E harness, 58 tests), 059 (perf/disclosure/locale), 058 (GOAP swarm: contrast, dialog semantics, home redesign, tablet breakpoint), 053 (markdown editor), 048 (Next.js migration cleanup), 049 (AI provider integration, encrypted export, Zod schemas, BM25), 040 (complete export pipeline). |

## Key Metrics (2026-07-26)

| Metric | Before (082) | After (083) |
| --- | --- | --- |
| Unit test files | 60 | 69 |
| Unit tests | 923 | 1037 |
| E2E test files | 8 | 8 |
| E2E tests | 58 | 58 |
| Total tests | 981 | 1095 |
| CI checks | 22/22 | 22/22 passing |
| LOC violations | 0 | 0 |
| Lint warnings | 0 | 0 |
| Type errors | 0 | 0 |
| Coverage (lines) | 52.56% | 57.04% (targets met) |
| Coverage (branches) | 45.13% | 50.02% |
| Coverage (functions) | 41.46% | 45.73% |
| Coverage (statements) | 52.66% | 57.50% |

## ADR Reconciliation (2026-07-25)

| ADR | New Status | Reason |
| --- | --- | --- |
| 002 Security Export | Implemented | XSS prevention via WebCrypto AES-GCM |
| 006 Export Core Deduplication | Implemented | Shared export core between browser and CLI (PR #220; distinct from ADR 06) |
| 06 LLM Provider System | Superseded by ADR 019/025 | Retired plugin system (distinct from ADR 006) |
| 004 DB Migration | Superseded by ADR 028 | localStorage replaces SQLite |
| 005 Error Handling | Superseded by ADR 028 | Specific patterns replace generic |
| 010 Export Schema v1 | Implemented | Zod validators in schema.ts |
| 013 Design Tokens | Implemented | @theme block in globals.css |
| 015 Responsive Theming | Implemented | Mobile-first Tailwind breakpoints |
| 016 Feature Gap Closure | Superseded | By Plans 072/073 |
| 018 Next.js Architecture | Implemented | Production baseline |
| 019 AI Provider | Superseded by ADR 025 | OpenRouter + Ollama consolidation |
| 021 Encrypted Export | Implemented | WebCrypto in encrypt.ts |
| 022 Retrieval Engine | Implemented | BM25 in retrieval.ts |
| 023 Draft Persistence | Implemented | Versioned localStorage drafts |
| 024 Feedback Policy | Implemented | Inline status, no routine toasts |
| 011 CLI Extraction | Superseded by ADR 018 | CLI removed during Next.js migration |

## Disambiguation of Duplicate Plan Numbers

To preserve link stability across external discussions, commits, and PRs, files sharing an identical numeric prefix are distinguished below by their specific slug and delivered scope:

| Number | Specific File | Scope / Purpose |
|:---|:---|:---|
| **12** | `plans/12-doc-resolver-implementation-roadmap.md` | Initial doc-resolver architecture and implementation roadmap. |
| **12** | `plans/12-doc-resolver-integration.md` | Integration specification for doc-resolver runtime. |
| **041** | `plans/041-ai-harness-implementation.md` | Initial AI harness architecture (superseded by ADR 025). |
| **041** | `plans/041-goap-ui-ux-modernization-and-feature-gaps-2026-06-18.md` | UI/UX modernization track and feature gap closeout. |
| **043** | `plans/043-goap-chat-unification-2026-06-22.md` | Chat unification work. |
| **043** | `plans/043-wave3-search-improvements.md` | Wave 3 search improvements. |
| **043** | `plans/043-wave3-tags-implementation-2026-06-22.md` | Wave 3 tags implementation. |
| **059** | `plans/059-goap-p3-perf-disclosure-locale-2026-07-15.md` | P3 performance, progressive disclosure, and locale handling. |
| **059** | `plans/059-missing-task-remediation-and-docs-2026-07-15.md` | Missing task remediation and documentation polish. |
| **080** | `plans/080-gap-remediation-goal-harness-branches.md` | GOAL.md and AI harness split remediation (PR #515). |
| **080** | `plans/080-review-remediation.md` | PR review findings remediation. |
| **084** | `plans/084-accessibility-audit-report.md` | Comprehensive accessibility audit report. |
| **084** | `plans/084-goap-remaining-gaps-2026-07-26.md` | Remaining gap resolution track. |
| **111** | `plans/111-owlwatch-issues-pr624-625-2026-08-09.md` | OwlWatch issues remediation on PRs #624/#625. |
| **111** | `plans/111-pr-sweep-deepsource-config-owlwatch-2026-08-09.md` | PR sweep across DeepSource config and OwlWatch. |
| **116** | `plans/116-ci-workflow-learnings-2026-08-11.md` | CI workflow learnings summary. |
| **116** | `plans/116-pr-issue-sweep-roast-merge-order-2026-10-11.md` | PR & issue sweep, roast, and merge order. |
| **134** | `plans/134-codebase-improvements-and-best-practices.md` | Codebase improvements and best practice guidelines. |
| **134** | `plans/134-improvement-and-feature-analysis-2026-09-06.md` | Improvement and feature analysis track. |
| **135** | `plans/135-n3-editor-mentions-2026-09-08.md` | Editor mentions implementation track. |
| **135** | `plans/135-n6-offline-llm.md` | Offline LLM capability track. |
| **135** | `plans/135-n7-entity-types.md` | Entity types schema and UI track. |
| **135** | `plans/135-open-issues-n1-n7-swarm-2026-09-08.md` | Open issues swarm across N1–N7. |
| **135** | `plans/135-pr-sweep-recommendations-2026-09-08.md` | PR sweep recommendations. |
| **136** | `plans/136-open-issues-n1-n7-execution-2026-09-09.md` | Execution track for issues N1–N7. |
| **136** | `plans/136-sync-room-password.md` | Sync room password protection implementation. |
| **160** | `plans/160-codacy-open-issues-and-mimocode-cleanup-2026-09-30.md` | Codacy issue resolution and `.mimocode` removal. |
| **160** | `plans/160-ui-ux-tokens-harness-roast-2026-10-01.md` | UI/UX tokens and harness roast analysis. |
| **162** | `plans/162-open-items-review-and-roast-2026-10-02.md` | Open items review and roast analysis. |
| **162** | `plans/162-roadmap-progress-and-next-work-2026-10-05.md` | Roadmap progress and forward work track. |
| **246** | `plans/246-do-harness-lint-skill-without-sensor-warnings-2026-12-09.md` | Follow-up for 53 pre-existing `do-harness lint` `skill-without-sensor` warnings; sensor↔skill mapping plan. |
| **245** | `plans/245-vercel-preview-e2e-2026-12-09.md` | Vercel preview full-E2E harness (PREVIEW_URL mode, bypass header, preview-incompatible spec exclusions) with failure-group triage. |
| **250** | `plans/250-editor-draft-commit-correctness-2026-12-13.md` | Editor commit and draft-correctness fixes (#1335/#1336): created notes bind the editor to their committed id; baseline-based debounced drafts with a resurrection-proof flush and honest encrypted/quota statuses. |
| **251** | `plans/251-library-timeline-ui-fixes-2026-12-13.md` | Library and timeline UI fixes (#1337/#1338/#1339): explicit Relevance default with working field sorts during search, narrow-width property disclosure, filtered-timeline empty state with a shared-filter clear action. |
| **252** | `plans/252-wave11-security-review-2026-12-13.md` | Wave-11 independent security review of at-rest encryption: 36 ADR claims verified, 2 Medium (disable plaintext-before-verify, unlock rehydrate write window) and 5 Lower findings fixed or dispositioned, all with fail-first tests; Plan 214 security sign-off recorded. |
| **253** | `plans/253-resume-draft-wipe-strictmode-2026-12-14.md` | Resumed new-note draft wiped by the editor's StrictMode mount flush (`latestRef` held pre-adoption blanks); fix syncs the ref at adoption with a fail-first unit regression and 11/11 home e2e specs green. |
| **254** | `plans/254-auto-backup-unlock-waitfor-determinism-2026-12-14.md` | Auto-backup unlock spec's default 1 s `waitFor` budget expired under CI load (write landed ~1.1–1.4 s); replaced with a named 5 s `ASYNC_CHAIN_WAIT_MS`, fail-first verified with a simulated slow write. |
| **255** | `plans/255-saved-searches-integration-2026-12-13.md` | Saved-searches integration (#1341, ADR 060 accepted): envelope + store actions with a no-default `savedSearches` field, Library saved-collections strip, checksummed optional `data/searches.json` backup path with fail-closed verification, v2 corpus-signature component, recovery-snapshot carriage; community PR #1352 integrated. |
| **256** | `plans/256-ci-quality-gate-e2e-timeout-2026-12-14.md` | CI `quality-gate` job's 15 min timeout cancelled the gate mid-structural-E2E on the first main push to hit that path (PR #1352), failing auto-release; raised to 55 to match the e2e-tests job. |
| **259** | `plans/259-ci-green-run-invariant-2026-12-15.md` | Docs-only main pushes triggered no CI run (`paths-ignore`), so auto-release's fail-closed gate always failed on them; trigger filter removed — `changes` scopes code jobs and docs-only pushes now conclude green. |
| **261** | `plans/261-skill-catalog-cleanup-2026-12-15.md` | Skill catalog cleanup: removed the unused `.agents/skills-optional` tree (8 skills incl. jules/jules-implement), the jules manifest entry + `create-jules-issues.yml` workflow + jules-bot auto-merge handling, and the three retired alias skills (git-github-workflow, task-decomposition, triz-analysis) with every reference updated and surfaces re-synced at 50 skills. Renumbered from 260 (duplicate) post-merge. |
| **262** | `plans/262-ladybird-compatibility-2026-12-14.md` | Ladybird compatibility assessment: replaced the plan-235 binary-spawn runner with an opt-in WebDriver-URL smoke suite (`scripts/ladybird/smoke.mjs` + `probes.mjs`, six classified checks, clean skip without `LADYBIRD_DRIVER_URL`) and recorded the API-matrix report; go/no-go: keep as opt-in experiment, no CI gate. Renumbered from 259 (taken on main). |
| **263** | `plans/263-remove-qwen-gemini-surfaces-2026-12-15.md` | Removed the Gemini CLI and Qwen Code agent surfaces (`.gemini/`, `.qwen/`, generated `GEMINI.md`/`QWEN.md`, manifest `tools.gemini`/`tools.qwen`, config constants, script path-excludes, labeler globs, CODEOWNERS rows, live-wiring docs); surfaces now: Claude, OpenCode, Cursor, Windsurf. |
| **264** | `plans/264-codebase-improvement-sweep-2026-12-16.md` | Codebase improvement sweep: 4 parallel read-only analysis tracks over store/persistence, UI, AI/search/export, and packages/CI; 27 ranked findings recorded (P1: dks-core backup verifier rejects saved-searches archives and omits studio AAD on decrypt — both agent-reproduced; flaky `fake-indexeddb/auto` global leak in data-safety tests; overlay focus steal; mind-map Ctrl+Enter double-handling). Wave 1 executed in the same PR: core verifier accepts the studio REQUIRED/OPTIONAL payload split and binds the studio AAD, with fail-first-verified cross-package round-trip tests; merged as `3dfed037`. Wave 2: per-file `fake-indexeddb` isolation (`src/test/fake-idb.ts`) replacing the 22 scattered `/auto` imports, plus a write-queue drain in `resetCanonicalStorageForTests`; merged as `25435211`. Wave 3: overlay focus guard (`hasOpenedRef`) and mind-map modified-Enter fix, fail-first verified; merged as `e3e45780`. Wave 4 write-queue coverage (findings 18–19) in Plan 271: 5 new in-flight/rejection/reset/lock/session tests, broken-drain mutation fails 2/5, studio suite 8/8 green with zero residual failures, root-reload shadow fingerprint matched; hash-reload overwrite filed as Plan 272; wave 5 open. |
| **265** | `plans/265-agent-guard-pretooluse-exit2-2026-12-18.md` | PreToolUse denials now actually block (#1388): `scripts/agent-guard.sh` `block()` exits 2 — the hook contract's only blocking code, reason on stderr — with 0 allow and 1 unexpected-runtime-failure kept distinct via an ERR trap; the Bats suite asserts exact codes and stderr including the configured direct hook invocation, and a temporary exit-1 regression was shown to fail it in CI's gate; merged as `75e5c3af`. |
| **266** | `plans/266-dedup-autoclose-disputes-pr-protection-2026-12-18.md` | Duplicate auto-close honors disputes before closing (#1384): reactions/notices/events paginated (a page-two 👎 or a 👎 on the notice keeps the issue open), only a bot notice from the current duplicate relabel/reopen cycle may drive a close (`>=` for second-precision timestamps) so relabeling starts a fresh 3-day window, state+label are rechecked before writing, API errors leave state unchanged, and the cross-referenced-PR close loop plus its `pull-requests: write` are removed; the detect job posts a fresh notice per cycle. Extract-and-run vitest suite executes the shipped inline scripts against a mocked client; merged as `9e85648d`. |
| **267** | `plans/267-ci-squash-header-projection-2026-12-18.md` | Projected squash-header check (#1393): a new `pr-squash-header.yml` workflow (opened/edited/reopened/synchronize, deliberately no paths-ignore) projects the exact squash subject GitHub will create — PR title plus the `(#N)` suffix, honoring the no-double-append rule — and lints it with the same `@commitlint/load`+`lint` stack against the same `commitlint.config.cjs` as the main push lint, so PR-time and merge-time verdicts cannot drift; titles pass as env data (never shell-interpolated) and the check fails closed (exit 2) on missing/malformed input. Replay of #1392's 137-char header fails, 120/121 boundary incl. suffix proven, title-shortening clears without a push; 4 fail-first proofs recorded. |
| **268** | `plans/268-markdown-export-type-grammar-2026-12-18.md` | Markdown export type-name round-trip (#1398): a shared grammar module (`src/lib/export/markdown-grammar.ts`, 167 LOC) is now the single source of the format constants, a stamped format version (read only from the writer-controlled header block; unsupported versions rejected), and the type-value codec — type names written verbatim (line breaks collapsed) instead of HTML-escaped, so `Q&A` survives a round trip and a literal `&amp;` never collapses; legacy unversioned files decode exactly the old writer's five entities exactly once in the Type position only (single-pass), with case-insensitive built-in matching. HTML export escaping pinned by a new guard test; 4 mutation rounds + byte-equal legacy fixtures recorded; markdown-import e2e 8/8. |
| **269** | `plans/269-single-node-fs-adapter-2026-12-18.md` | One Node `FsPort` for both consumers (#1399): the MCP adapter's verbatim copy of the CLI's symlink-refusing `openAsBlob` port is deleted; `dks-mcp` imports the reviewed `dks-cli/fs-port` subpath (ADR 056 placement — the port is implemented solely in dks-cli) via a `workspace:*` dependency, with root build-order updates and a shared 15-test fixture suite driving both consumers (valid/missing/traversal/symlink/Windows-path cases) through one fixture set; fail-first proven with a symlink-following drift. |
| **270** | `plans/270-backup-shared-verification-2026-12-18.md` | Shared backup archive verification (#1394): a dependency-free `dks-core/backup-checks.ts` now owns the encryption-header shape, ciphertext digest, decrypt+inner-shape flow, manifest shape, path inventory and per-file digests for BOTH readers; studio keeps its typed Zod envelope/manifest parse, payload validation and error contracts; format/path constants the AAD binds are imported from core (lockstep by construction); untrusted manifest paths read own-property-safe (`toString` no longer yields a bogus checksum mismatch). New 21-test parity suite runs both readers against identical plain/encrypted fixtures with/without searches; both injected defects (prototype read, relaxed KDF floor) shown to fail it. |
| **271** | `plans/271-storage-write-queue-tests-2026-12-21.md` | Canonical write-queue coverage (#1395 / PR #1418, plan 264 findings 18–19): new 5-test `canonical-storage-write.test.ts` holds write A with deferred locks, queues B, attaches `whenCanonicalWriteSettles`, enqueues C during the drain and asserts FIFO order, no early waiter and latest durable content; covers rejection tail, reset drain, mid-flight lock and session routing at each write's turn with no sleeps. Broken-drain mutation fails 2/5 tests; studio suite 8/8 runs green (90 files, 1155 tests each, zero residual failures); production-build browser shadow matched `4f1ab9be…` on root reload; hash-reload overwrite found and filed as Plan 272. |
| **272** | `plans/272-view-hash-reload-overwrites-corpus-2026-12-21.md` | View-hash reload overwrote the IndexedDB canonical corpus with seed state (#1395 follow-up, PR #1418; fixed in PR #1419): `startViewHashSync` now waits for persist hydration before the initial `applyHash()`, so a pre-hydration `setView` no longer queues seed-state writes while `onFinishHydration` still applies ADR 037 deep links. Two stored-corpus reload tests plus a pre-hydration write test; pre-fix mutation fails 3 assertions with seed `e1`…`e8` in IndexedDB. E2E spec `e2e/view-hash-reload.spec.ts` imports a 10-entity / 4-claim corpus, reloads at `#/export` with hydration held after the storage read, and checks IndexedDB plus export fingerprint; pre-fix mutation fails with 8 seed entities, chromium passes. Studio suite 91 files / 1,158 tests, full suite green; production-browser hash/root/graph reloads kept 250 entities / 125 claims and matched fingerprint `4f1ab9be…`. |
| **273** | `plans/273-hydration-write-gate-2026-12-21.md` | Pre-hydration canonical write gate (Plan 272 follow-up): `hydration-guard.ts` owns a pending-hydration gate armed before store creation, released in `merge`/failed rehydrate and re-armed on `persist.onHydrate`; `launchCanonicalWrite` refuses writes while pending (before `setRetryEnvelope`, no status change), so no startup caller can write seed state over the stored corpus. Unit tests for `persistCanonicalEnvelope`/`retryCanonicalPersist`/legacy refusal and held-hydration store tests covering startup, manual rehydrate, v1 migration persistence and `clearStorage` cancellation; four fail-first mutations each fail their matching test. |
