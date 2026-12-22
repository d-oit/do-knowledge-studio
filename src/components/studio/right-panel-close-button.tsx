import { X } from 'lucide-react'
import { translate as panelT } from '@/lib/i18n/messages/panel'

export const PanelCloseButton = ({
  onClose,
}: {
  onClose: () => void
}) => (
  <button
    onClick={onClose}
    className="flex min-h-touch min-w-touch items-center justify-center text-ink-faint transition-colors hover:text-ink focus-ring"
    title={panelT('panel.close')}
    aria-label={panelT('panel.close')}
  >
    <X className="h-4 w-4" />
  </button>
)
