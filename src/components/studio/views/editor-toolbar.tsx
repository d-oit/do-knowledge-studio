import {
  Bold,
  Italic,
  Heading1,
  Heading2,
  List,
  ListOrdered,
  Quote as QuoteIcon,
  Code,
  Link2,
  ChevronDown,
} from 'lucide-react'
import { translate as editorT } from '@/lib/i18n/messages/editor'
import { Divider } from '../ui/shared-primitives'
import { VoiceInput } from '../voice-input'

/** Single icon-only toolbar button with an accessible label. */
function ToolbarButton({
  icon: Icon,
  label,
  onClick,
}: {
  icon: typeof Bold
  label: string
  onClick?: () => void
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className="flex size-touch items-center justify-center rounded text-ink-mute transition-colors hover:bg-muted hover:text-ink focus-ring"
    >
      <Icon className="h-4 w-4" />
    </button>
  )
}

/** Rich-text formatting toolbar with bold, italic, headings, lists, and voice input. */
export function EditorToolbar({
  showAdvanced,
  onToggleAdvanced,
  onFormat,
  onVoiceTranscript,
}: {
  showAdvanced: boolean
  onToggleAdvanced: () => void
  onFormat?: (command: string) => void
  onVoiceTranscript?: (text: string) => void
}) {
  const handleFormat = (command: string) => {
    onFormat?.(command)
  }
  return (
    <div className="sticky top-0 z-10 -mx-6 mb-3 border-y border-border bg-background px-6 py-2 lg:-mx-10 lg:px-10">
      <div className="flex flex-wrap items-center gap-0.5" role="toolbar" aria-label={editorT('editor.toolbar.formatting')}>
        <ToolbarButton icon={Bold} label={editorT('editor.toolbar.bold')} onClick={() => { handleFormat('bold') }} />
        <ToolbarButton icon={Italic} label={editorT('editor.toolbar.italic')} onClick={() => { handleFormat('italic') }} />
        <Divider />
        <ToolbarButton icon={Heading1} label={editorT('editor.toolbar.heading1')} onClick={() => { handleFormat('h1') }} />
        <ToolbarButton icon={Heading2} label={editorT('editor.toolbar.heading2')} onClick={() => { handleFormat('h2') }} />
        <Divider />
        <ToolbarButton icon={List} label={editorT('editor.toolbar.bulletList')} onClick={() => { handleFormat('bullet') }} />
        <ToolbarButton icon={ListOrdered} label={editorT('editor.toolbar.numberedList')} onClick={() => { handleFormat('ordered') }} />
        <ToolbarButton icon={QuoteIcon} label={editorT('editor.toolbar.quote')} onClick={() => { handleFormat('quote') }} />
        <ToolbarButton icon={Code} label={editorT('editor.toolbar.code')} onClick={() => { handleFormat('code') }} />
        <Divider />
        <ToolbarButton icon={Link2} label={editorT('editor.toolbar.insertLink')} onClick={() => { handleFormat('link') }} />
        {onVoiceTranscript && <Divider />}
        {onVoiceTranscript && <VoiceInput onTranscript={onVoiceTranscript} />}
        <div className="flex-1" />
        <button
          type="button"
          onClick={onToggleAdvanced}
          aria-expanded={showAdvanced}
          aria-controls={showAdvanced ? 'editor-advanced-fields' : undefined}
          className={`flex min-h-touch items-center gap-1 rounded-md px-2 py-1 text-label font-medium transition-colors hover:bg-muted focus-ring ${
            showAdvanced ? 'text-ink' : 'text-ink-mute'
          }`}
        >
          {editorT('editor.toolbar.advanced')}
          {!showAdvanced && (
            <span className="ml-1.5 text-caption text-ink-faint">{editorT('editor.toolbar.advancedHint')}</span>
          )}
          <ChevronDown className={`h-3 w-3 transition-transform ${showAdvanced ? 'rotate-180' : ''}`} />
        </button>
      </div>
    </div>
  )
}
