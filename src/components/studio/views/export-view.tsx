'use client'

import { useRef, useState } from 'react'
import { RotateCcw, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useStudioStore } from '@/lib/studio/store'
import type { ImportPreview } from './export-types'
import { useExportHandlers } from './use-export-handlers'
import { ExportFormatGrid } from './export-format-grid'
import { ExportScopePanel } from './export-scope-panel'
import { ImportDropzone } from './import-dropzone'
import { BackupTips } from './backup-tips'
import { BackupPanel } from './backup-panel'
import { RecoveryPanel } from './recovery-panel'
import { EncryptExportDialog } from './encrypt-export-dialog'
import {
  ConfirmDialog,
  VIEW_CONTAINER_CLASS,
} from '@/components/studio/ui/shared-primitives'
import { ImportPreviewDialog } from './import-preview-dialog'
import { translate } from '@/lib/i18n/messages/export'
import { useAnnouncer } from '@/lib/a11y/announcer'
import { clearAppCaches } from '@/lib/studio/pwa-cache'
import { cn } from '@/lib/utils'

/** Export and import view with format grid, dropzone, backup tips, and dialogs. */
export const ExportView = () => {
  const entities = useStudioStore((s) => s.entities)
  const claims = useStudioStore((s) => s.claims)
  const graph = useStudioStore((s) => s.graph)
  const mindMap = useStudioStore((s) => s.mindMap)
  const links = useStudioStore((s) => s.links)
  const tags = useStudioStore((s) => s.tags)
  const graphViews = useStudioStore((s) => s.graphViews)
  const customEntityTypes = useStudioStore((s) => s.customEntityTypes)
  const savedSearches = useStudioStore((s) => s.savedSearches)
  const importWithRollback = useStudioStore((s) => s.importWithRollback)
  const resetStore = useStudioStore((s) => s.resetStore)
  const setView = useStudioStore((s) => s.setView)

  const [showResetConfirm, setShowResetConfirm] = useState(false)
  const [showCacheClearConfirm, setShowCacheClearConfirm] = useState(false)
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const announce = useAnnouncer()

  const {
    handleExport,
    exportingFormat,
    handleImportClick,
    handleFileChange,
    handleConfirmImport,
    handleReset,
    showPassword,
    setShowPassword,
    password,
    setPassword,
    confirm,
    setConfirm,
    showPass,
    setShowPass,
    scopeChoice,
    setScopeChoice,
    policy,
    setPolicy,
    plan,
    unsupportedFacets,
  } = useExportHandlers({
    entities,
    claims,
    graph,
    mindMap,
    links,
    tags,
    savedSearches,
    importWithRollback,
    resetStore,
    importPreview,
    setImportPreview,
    fileInputRef,
  })

  const handleClearCache = async () => {
    try {
      const deleted = await clearAppCaches()
      announce('Offline cache storage cleared')
      toast.success(translate('export.cache.cleared'), {
        description: deleted.length > 0
          ? translate('export.cache.clearedBody', String(deleted.length))
          : translate('export.cache.clearedEmpty'),
      })
    } catch {
      toast.error(translate('export.cache.clearFailed'))
    } finally {
      setShowCacheClearConfirm(false)
    }
  }

  return (
    <div className={cn(VIEW_CONTAINER_CLASS, 'max-w-5xl')}>
      {/* Scope precedes the format grid on purpose: the choice has to be made
          before a card can start building bytes from it. With nothing in the
          library there is nothing to scope, and the grid shows its empty state. */}
      {entities.length > 0 && (
        <ExportScopePanel
          entities={entities}
          savedSearches={savedSearches}
          choice={scopeChoice}
          onChoiceChange={setScopeChoice}
          policy={policy}
          onPolicyChange={setPolicy}
          plan={plan}
          unsupportedFacets={unsupportedFacets}
        />
      )}

      <ExportFormatGrid
        entities={entities}
        setView={setView}
        setShowPassword={setShowPassword}
        handleExport={handleExport}
        exportingFormat={exportingFormat}
      />

      <ImportDropzone
        handleImportClick={handleImportClick}
        handleFileChange={handleFileChange}
        fileInputRef={fileInputRef}
      />

      <BackupPanel
        entities={entities}
        claims={claims}
        graph={graph}
        mindMap={mindMap}
        links={links}
        tags={tags}
        graphViews={graphViews}
        customEntityTypes={customEntityTypes}
        savedSearches={savedSearches}
        importWithRollback={importWithRollback}
      />

      <RecoveryPanel />

      <BackupTips />

      <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-t border-border pt-4">
        <p className="text-label text-ink-faint">
          {translate('export.view.counts', String(entities.length), String(claims.length))}
        </p>
        <div className="flex items-center gap-2">
          <button
            onClick={() => { setShowCacheClearConfirm(true) }}
            className="flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-label-lg font-medium text-ink-soft transition-colors hover:border-amber-300 hover:text-amber-600 focus-ring"
            title={translate('export.cache.clearButtonTitle')}
          >
            <Trash2 className="h-3.5 w-3.5" />
            {translate('export.cache.clearButton')}
          </button>
          <button
            onClick={() => { setShowResetConfirm(true) }}
            className="flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-label-lg font-medium text-ink-soft transition-colors hover:border-red-300 hover:text-red-600 focus-ring"
            title={translate('export.view.resetTitle')}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {translate('export.view.resetButton')}
          </button>
        </div>
      </div>

      <EncryptExportDialog
        state={{ showPassword, password, confirm, showPass }}
        actions={{ setShowPassword, setPassword, setConfirm, setShowPass, handleExport }}
        exporting={exportingFormat === 'encrypted'}
      />

      <ConfirmDialog
        open={showCacheClearConfirm}
        onConfirm={handleClearCache}
        onCancel={() => { setShowCacheClearConfirm(false) }}
        title={translate('export.cache.clearConfirmTitle')}
        body={translate('export.cache.clearConfirmBody')}
        confirmLabel={translate('export.cache.clearButton')}
        cancelLabel="Cancel"
      />

      <ConfirmDialog
        open={showResetConfirm}
        onConfirm={() => {
          handleReset()
          setShowResetConfirm(false)
        }}
        onCancel={() => { setShowResetConfirm(false) }}
        title={translate('export.reset.title')}
        body={translate('export.reset.body')}
        confirmLabel={translate('export.reset.confirm')}
        cancelLabel={translate('export.reset.cancel')}
        destructive
      />

      <ImportPreviewDialog
        state={{ preview: importPreview }}
        actions={{ close: setImportPreview, confirm: handleConfirmImport }}
      />
    </div>
  )
}
