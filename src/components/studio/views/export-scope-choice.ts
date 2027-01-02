/**
 * The export view's scope choice (Issue #1449).
 *
 * This is the *intent* the user expressed, not the resolved selection: a saved
 * collection is named by id and evaluated against the current corpus on every
 * export, so a click-time snapshot can never export records the collection no
 * longer matches. `@/lib/export/selection` resolves the evaluated domain.
 *
 * Lives in its own module so the hook and the panel share the type without
 * pulling either one's dependencies (and so a test can stub the download
 * helpers in `export-types` without stubbing this).
 */

/** What the user chose to export. */
export type ExportScopeChoice =
  | { kind: 'workspace' }
  | { kind: 'entities'; entityIds: readonly string[] }
  | { kind: 'tag'; tag: string }
  | { kind: 'saved-search'; savedSearchId: string }

/** Default scope: the whole workspace, exactly as the backup path always was. */
export const DEFAULT_SCOPE_CHOICE: ExportScopeChoice = { kind: 'workspace' }
