# Plan 295: Test console suppression follow-ups

**Date:** 2027-01-01
**Status:** Open
**Origin:** PR silencing test output noise (console suppression in `src/test/setup.ts` + undici ExperimentalWarning filter)

## Context

PR "test: silence console noise in vitest output" suppresses all console output
(`debug`/`info`/`warn`/`error`/`log`) in `src/test/setup.ts` via
`Object.defineProperty`, and preloads a filter for undici's
`ExperimentalWarning: DecompressInterceptor` via `NODE_OPTIONS` in
`vitest.config.ts`. Test output went from ~600 noise lines to zero.

The suppression is intentionally broad, which **hides** several pre-existing
issues rather than fixing them. Per AGENTS.md ("never ignore pre-existing
issues — fix or file them as plans/ follow-ups"), this plan records them.

## Follow-up items

### F1: React `act()` warnings in component tests

Many component tests trigger "A suspended resource finished loading inside a
test, but the event was not wrapped in act(...)." — previously visible as
`stderr |` lines, now silenced by the console suppression.

- **Affected:** `src/components/studio/views/editor-view.test.tsx`,
  `editor-view-coverage.test.tsx`, and likely other component tests using
  async data loading.
- **Fix:** Wrap async state updates in `act()` or use `waitFor` from
  `@testing-library/react`. The root cause is components fetching data
  (revisions, entities) in `useEffect` without the test awaiting the update.
- **Acceptance:** Re-enable `console.error` temporarily, run component tests,
  zero act() warnings appear.

### F2: Missing `fake-idb` imports in component tests

`src/test/fake-idb.ts` provides a file-isolated fake IndexedDB but is designed
for **per-file import** (importing it globally would reintroduce cross-file DB
contamination — see the module's docstring). Component tests that render
components touching IndexedDB (e.g. `EntityRevisionsPanel` →
`listEntityRevisions`) don't import it, causing "Failed to load entity
revisions Error: IndexedDB is not available" — previously visible, now silenced.

- **Affected:** `src/components/studio/views/editor-view.test.tsx`,
  `editor-view-coverage.test.tsx`, and others rendering revision/storage UI.
- **Fix:** Add `import '@/test/fake-idb'` to each affected test file. The
  per-file isolation model is correct; the imports were simply never added.
- **Acceptance:** Re-enable `console.error`, run affected tests, zero
  "IndexedDB is not available" errors.

### F3: Broad `console.error` suppression may hide real failures

The setup.ts suppression silences `console.error` globally. If a test fails
silently due to a swallowed error, the failure mode is invisible in output.
Vitest still reports assertion failures, but diagnostic context is lost.

- **Mitigation:** Tests that assert on console output use `vi.spyOn` (wraps
  the no-op, still tracks calls). The logger's ring-buffer sink
  (`readLogEntries()`) is unaffected.
- **Possible refinement:** Suppress only `debug`/`info`/`warn`/`log` and leave
  `error` visible, then fix F1/F2 to eliminate the error-level noise at its
  root. This trades short-term noise for long-term diagnosability.
- **Acceptance:** Team decision recorded; either keep broad suppression (with
  F1/F2 fixing the root causes) or narrow to non-error levels after F1/F2 land.

## Close criteria

- [ ] F1: Zero React act() warnings with console.error re-enabled
- [ ] F2: Zero "IndexedDB is not available" errors with console.error re-enabled
- [ ] F3: Decision recorded on suppression breadth
