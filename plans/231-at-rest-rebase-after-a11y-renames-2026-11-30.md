# Plan 231 — at-rest WIP rebase over the axe 4.14 / WCAG 2.5.3 renames (2026-11-30)

**Source**: uncommitted at-rest encryption WIP on `main` (Plan 214, ADR 048)
rebasing onto `main @ 374153ff`, which now contains the axe-core 4.14
Label-in-Name fixes.
**Renames**: `src/components/studio/sidebar.tsx`,
`src/components/studio/topbar.tsx`, `src/lib/i18n/messages/mobile-drawer.ts`
(release-link accessible names), command-palette result buttons
(content-derived names + sr-only context), `src/components/studio/views/graph-elements.tsx`
(nodes announce the rendered label). Locator updates in
`e2e/accessibility.spec.ts`, `e2e/graph-queries.spec.ts`.

## Why this follow-up exists

The WIP was restored via `git stash pop` onto the post-merge `main`
(`git status`: `e2e/at-rest-encryption.spec.ts`, Plan 214, ADR 048,
`app-shell.tsx`, `workspace-encryption-panel.tsx`,
`workspace-lock-gate.tsx`, `settings.ts`, `at-rest-*`, `canonical-storage-*`,
`cross-tab.*`, `hydration-quarantine.ts`, `recovery-helpers.ts`,
`revision-storage.ts`, `sync/doc.ts` — plus new `at-rest-memory.ts`,
`at-rest-migration.ts`, `at-rest-unlock*.ts`).

The WIP's own E2E diff does **not** directly reference the renamed buttons
(its touched locators are the Settings passphrase guidance text, the lock
gate, and the marker note). The risk is indirect, not a merge conflict:

- The WIP renders Settings, the lock gate, and the app shell — the same
  surfaces whose accessible names changed underneath it.
- `workspace-lock-gate.tsx` and `workspace-encryption-panel.tsx` are both
  WIP-modified *and* adjacent to the renamed surfaces; locator text copied
  from pre-rename main (e.g. bare "Search", release-link names, graph node
  names) will fail under the new axe rule or miss entirely.

## Falsifiable exit criteria (run at rebase time)

1. Rebase the WIP onto current `main` and resolve cleanly — no conflict is
   expected in the renamed files, but `git diff --stat` must show the WIP
   files only.
2. `pnpm run lint && pnpm run typecheck` green on the rebased tree.
3. Targeted real-browser check per the delivery lifecycle (data-loss-adjacent
   WIP: persistence/hydration changes need a real corpus in a real browser):
   `e2e/at-rest-encryption.spec.ts` on `chromium` — the lock-through-reload
   spec is the minimum that exercises gate + Settings + corpus together.
4. If any at-rest locator relied on a pre-rename accessible name, update it
   to the content-derived name (same pattern as the
   `accessibility.spec.ts` / `graph-queries.spec.ts` updates) rather than
   reverting the rename.

## Scope guard

This is a rebase checklist, not wave 11. Independent security-review sign-off
(Plan 214, wave 11) remains the only acceptance criterion without sign-off
and is unaffected by the renames.

## Rebase result (2026-11-30, main @ 374153ff)

All four exit criteria passed:

1. `git diff --stat` shows the 26 WIP files only — zero overlap with the
   renamed files, so no conflict was possible.
2. `pnpm run lint` exit 0; `pnpm run typecheck` exit 0.
3. `npx playwright test e2e/at-rest-encryption.spec.ts --project=chromium`:
   5 passed (33.8s), including the lock-through-reload spec and the new
   cross-tab migration spec.
4. Grep of the WIP diff locators found no pre-rename accessible names
   (no bare "Search", no release-link names, no graph node names);
   `getByLabel('Search library')` is the stable label. No locator changes
   needed.

Bonus: `npx vitest run` on the at-rest / cross-tab / doc-rejoin suites —
7 files, 75 tests, all passed. The WIP is clear to proceed to a branch + PR.
