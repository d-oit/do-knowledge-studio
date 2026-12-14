# Plan 253 — Resumed new-note draft wiped by the editor's mount flush (2026-12-14)

**Source**: `e2e/home.spec.ts:82` ("unfinished draft appears on Home, resumes
into the editor, and discards with confirmation", landed with #1353) failed
consistently on CI chromium — recorded as a follow-up in
[Plan 252](252-wave11-security-review-2026-12-13.md) after triage showed it
failing on #1353's own head, independent of the at-rest work. It blocks
`main`'s CI (E2E Tests job → auto-release).
**Classification**: real defect — reproduced in isolation on a clean
environment (stale `:3000` dev server and orphaned `:4444` signaling server
from an earlier session killed first, per e2e-environment-hygiene).

## Root cause

`useEditorDraft`'s dependency-free unmount flush writes
`buildDraft(draftIdRef, latestRef.editing, latestRef.values)` whenever
`latestRef.values` diverge from `savedBaselineRef`. On resume
(`adoptResumeDraft`), the baseline and the store fields are set to the
adopted values — but `latestRef` still holds the pre-adoption values, and it
is only refreshed by the no-deps effect *after the next render*. Under
`reactStrictMode: true` (dev server, which is what the E2E suite drives),
React immediately unmounts and remounts the effects: the flush runs in that
window with stale (blank) `latestRef` values against the adopted baseline,
divergence is (wrongly) detected, and the draft record is rewritten
**empty** — `name: ""`, `content: ""`. The draft still lists its storage id,
but the section's label rendering and the empty-name record make the flow
unusable and the spec times out waiting for the row.

Evidence (instrumented flush, isolated chromium run): immediately after
clicking Resume the stored record flipped to `{"name":"","content":""}` with
the original id; the spec then failed at the Discard step.

## Fix

`adoptResumeDraft` now syncs `latestRef.current` to the adopted values at
adoption time, so any flush — StrictMode's immediate unmount, or any flush
before the next render — sees equality and writes nothing. Production
(un-instrumented, no double-mount) is unaffected either way: the flush saw
equality through the normal render cycle.

## Test evidence (LESSON-041)

- The failing e2e spec itself (`home.spec.ts:82`) is the fail-first artifact:
  observed failing in CI (twice + retry, on #1353's head and on `main` after
  #1356) and locally in isolation before the fix; 11/11 home specs pass after
  it.
- New unit regression in `use-editor-draft.test.tsx`
  ("a StrictMode resume does not let the mount flush wipe the adopted
  record"): mounts the hook in StrictMode with store-faithful state-backed
  setters (mocked no-op setters would hide the wipe, because `latestRef` is
  refreshed from props) and asserts the stored record survives the
  StrictMode remount flush. Observed failing with the `latestRef` sync
  removed, then passing with the fix.

## Note on the debugging method

The first unit-test attempt failed even with the fix in place; tracing the
three `saveDraft` call sites (flush / debounce / adoption-outgoing) with
temporary instrumentation, first in the unit environment and then through the
real browser flow (console capture in a throwaway spec), located the wipe in
the StrictMode flush and confirmed the fix end-to-end. Instrumentation and
the debug spec were removed before landing; no production code carries traces.
