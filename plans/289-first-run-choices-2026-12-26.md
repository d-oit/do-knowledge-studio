# Plan 289 — First-Run Start Choices + Accessible Tour (#1458)

Status: **In progress** — implementation

## Problem

The onboarding gate (`onboarding-gate.tsx`) advertised Sample/Empty/Import
choices in its i18n catalog but never rendered them — it went straight to a
5-step tour. The dialog set `aria-modal="true"` without trapping focus, so
Tab reached background controls. A global `window` keydown listener handled
arrows/Escape, conflicting with other UI.

## Fix

Split the monolithic gate into three components, all using the `Overlay`
primitive (ADR 014) for focus trap, scroll lock, Escape, and focus
restoration:

1. **`onboarding-choice.tsx`** (new): Sample / Empty / Import choice screen
   with privacy glance. Sample keeps seed data; Empty clears entities,
   claims, and chat via `importData([], [])` + `clearChat()`; Import
   navigates to Settings for the verified restore flow.
2. **`onboarding-tour.tsx`** (new): the 5-step tour extracted from the old
   gate, wrapped in `Overlay`. Arrow-key navigation removed (was a global
   `window` listener); users navigate via Back/Next buttons.
3. **`onboarding-gate.tsx`** (rewritten): thin wrapper managing phase state
   (`choice` → `tour`). Returning profiles render nothing.

## Files

| File | Change |
|------|--------|
| `src/components/studio/views/onboarding-choice.tsx` | NEW — choice screen |
| `src/components/studio/views/onboarding-tour.tsx` | NEW — tour in Overlay |
| `src/components/studio/views/onboarding-gate.tsx` | REWRITTEN — phase wrapper |

## Accessibility gains

- Focus trap: Tab/Shift+Tab cycle inside the dialog (was: escaped to background)
- Background inert: pointer and keyboard blocked (was: interactive)
- Escape: closes via Overlay (was: global window listener)
- Focus restoration: returns to trigger on close (was: lost)
- No global keydown listener (was: `window.addEventListener`)

## What this does NOT do (follow-up)

- Import routing through the full restore preview (currently navigates to Settings)
- E2E tests for keyboard/screen reader flows
- 320px/390px layout testing
- Axe checks on every step
