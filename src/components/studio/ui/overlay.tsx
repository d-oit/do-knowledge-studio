'use client'

import { useEffect, useRef, useCallback } from 'react'
import { cn } from '@/lib/utils'

type OverlayVariant = 'center' | 'sheet-bottom' | 'sheet-left' | 'fullscreen'

interface OverlayProps {
  open: boolean
  onClose: () => void
  /** Accessible label for the dialog */
  'aria-label'?: string
  /** ID of the element that labels the dialog */
  'aria-labelledby'?: string
  'aria-describedby'?: string
  /** Visual variant */
  variant?: OverlayVariant
  /** Whether clicking the backdrop closes the dialog */
  closeOnBackdrop?: boolean
  /** Whether pressing Escape closes the dialog */
  closeOnEscape?: boolean
  /** Whether to trap focus within the dialog */
  trapFocus?: boolean
  /** Ref to the element that should receive initial focus */
  initialFocusRef?: React.RefObject<HTMLElement | null>
  className?: string
  children: React.ReactNode
}

const CENTER_CONTAINER =
  'm-auto max-h-[calc(100dvh-2rem)] w-[min(100%-2rem,32rem)] overflow-y-auto rounded-xl'
const SHEET_BOTTOM_CONTAINER =
  'mx-auto mt-auto max-h-[calc(100dvh-2rem)] w-full max-w-lg overflow-y-auto rounded-t-xl'
const SHEET_LEFT_CONTAINER = 'h-dvh w-[min(86vw,340px)] overflow-y-auto'
const FULLSCREEN_CONTAINER = 'h-full w-full overflow-y-auto'

const getBackdropClasses = (variant: OverlayVariant): string => {
  switch (variant) {
    case 'sheet-left':
    case 'fullscreen':
      return 'flex'
    case 'center':
    case 'sheet-bottom':
    default:
      return ''
  }
}

const getAnimationClasses = (variant: OverlayVariant): string => {
  switch (variant) {
    case 'center':
      return 'slide-in-from-bottom-4'
    case 'sheet-bottom':
      return 'slide-in-from-bottom-full'
    case 'sheet-left':
      return 'slide-in-from-left-full'
    case 'fullscreen':
    default:
      return ''
  }
}

const getVariantClasses = (variant: OverlayVariant): string => {
  switch (variant) {
    case 'center':
      return CENTER_CONTAINER
    case 'sheet-bottom':
      return SHEET_BOTTOM_CONTAINER
    case 'sheet-left':
      return SHEET_LEFT_CONTAINER
    case 'fullscreen':
      return FULLSCREEN_CONTAINER
    default:
      return CENTER_CONTAINER
  }
}

let scrollLockCount = 0
let savedScrollbarWidth = 0

const lockBodyScroll = () => {
  if (scrollLockCount === 0) {
    savedScrollbarWidth = window.innerWidth - document.documentElement.clientWidth
    document.body.style.overflow = 'hidden'
    document.body.style.paddingRight = `${savedScrollbarWidth}px`
  }
  scrollLockCount++
}

const unlockBodyScroll = () => {
  scrollLockCount--
  if (scrollLockCount === 0) {
    document.body.style.overflow = ''
    document.body.style.paddingRight = ''
  }
}

const useBodyScrollLock = (open: boolean) => {
  useEffect(() => {
    if (!open) return undefined
    lockBodyScroll()
    return unlockBodyScroll
  }, [open])
}

const trapFocusWithinOverlay = (event: React.KeyboardEvent, focusable: HTMLElement[]) => {
  const first = focusable.at(0)
  const last = focusable.at(-1)
  const target = event.shiftKey ? first : last
  const destination = event.shiftKey ? last : first
  if (document.activeElement !== target) return
  event.preventDefault()
  destination?.focus()
}

const cacheFocusableElements = (container: HTMLDivElement) =>
  Array.from(
    container.querySelectorAll<HTMLElement>(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    ),
  )

const focusOverlay = (
  container: HTMLDivElement,
  initialFocusRef: React.RefObject<HTMLElement | null> | undefined,
  focusableCacheRef: React.MutableRefObject<HTMLElement[]>,
) => {
  focusableCacheRef.current = cacheFocusableElements(container)
  const target = initialFocusRef?.current ?? focusableCacheRef.current.at(0)
  ;(target ?? container).focus()
}

/**
 * Focus target of last resort when the element that opened the overlay is gone.
 *
 * A dialog can be opened by a control its own action then unmounts (the
 * right-panel delete dialog is one). `HTMLElement.focus()` on a disconnected
 * node is a no-op, so the active element silently falls to the document and a
 * keyboard user loses their place. `<body>` is always connected and is made
 * programmatically focusable with `tabindex="-1"` (idempotent, adds no tab
 * stop) so focus lands there deliberately instead of being lost. The overlay
 * container is deliberately NOT used: it unmounts with the dialog and is not a
 * meaningful place to return to.
 */
const focusBodyFallback = () => {
  const { body } = document
  if (!body.hasAttribute('tabindex')) body.tabIndex = -1
  body.focus()
}

const restoreOverlayFocus = (
  previousFocusRef: React.MutableRefObject<HTMLElement | null>,
  focusableCacheRef: React.MutableRefObject<HTMLElement[]>,
) => {
  focusableCacheRef.current = []
  const previous = previousFocusRef.current
  previousFocusRef.current = null
  // When the overlay opened from page load (onboarding, #1458) there is no
  // prior focused control, so `previous` is <body>/<html>. `previous.focus()`
  // is then a no-op — <body> is not focusable without tabindex — and the
  // sequential-focus starting point stays stranded inside the unmounted
  // dialog, so the next Tab misses the top of the document (the skip link;
  // skip-nav e2e regression). Route that case through focusBodyFallback(),
  // which marks <body> focusable and focuses it, resetting the starting point
  // to the top. A real opener (a connected control) still regains focus.
  if (
    previous != null &&
    previous.isConnected &&
    previous !== document.body &&
    previous !== document.documentElement
  ) {
    previous.focus()
    return
  }
  focusBodyFallback()
}

const useOverlayFocus = (
  open: boolean,
  initialFocusRef: React.RefObject<HTMLElement | null> | undefined,
  containerRef: React.RefObject<HTMLDivElement | null>,
) => {
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const focusableCacheRef = useRef<HTMLElement[]>([])
  // Overlays are often mounted permanently closed (command palette, shortcuts
  // dialog, mobile drawer); without this guard the closed branch would run on
  // mount and `focusBodyFallback()` would yank focus from the control the user
  // is on. Only an open→closed transition of a real open cycle may restore.
  const hasOpenedRef = useRef(false)
  // Mirrors `open` for the unmount cleanup below. A ref (not state) so the
  // cleanup reads the latest value without re-running the effect.
  const isOpenRef = useRef(false)

  useEffect(() => {
    isOpenRef.current = open
    if (open) {
      hasOpenedRef.current = true
      const activeElement = document.activeElement
      previousFocusRef.current = activeElement instanceof HTMLElement ? activeElement : null
      const container = containerRef.current
      if (container) focusOverlay(container, initialFocusRef, focusableCacheRef)
      return undefined
    }
    if (!hasOpenedRef.current) return undefined
    restoreOverlayFocus(previousFocusRef, focusableCacheRef)
    return undefined
  }, [open, initialFocusRef, containerRef])

  // Restore focus when the overlay unmounts while still open. Onboarding
  // (#1458) removes the overlay from the tree (`return null`) on dismiss
  // instead of transitioning `open`→false, so the effect above never observes
  // the close and focus would be stranded inside the removed dialog — the next
  // Tab then misses the top of the document (skip-nav e2e regression). Empty
  // deps: the cleanup runs only on unmount. A clean close already set
  // isOpenRef false and nulled previousFocusRef via restoreOverlayFocus, so
  // this is a no-op for overlays that close before unmounting.
  useEffect(() => {
    return () => {
      if (isOpenRef.current) {
        isOpenRef.current = false
        restoreOverlayFocus(previousFocusRef, focusableCacheRef)
      }
    }
  }, [])

  return focusableCacheRef
}

/** Accessible modal overlay with focus trap, scroll lock, and configurable layout variant. */
export const Overlay = ({
  open,
  onClose,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  'aria-describedby': ariaDescribedBy,
  variant = 'center',
  closeOnBackdrop = true,
  closeOnEscape = true,
  trapFocus = true,
  initialFocusRef,
  className,
  children,
}: OverlayProps) => {
  const containerRef = useRef<HTMLDivElement>(null)
  useBodyScrollLock(open)
  const focusableCacheRef = useOverlayFocus(open, initialFocusRef, containerRef)

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      if (closeOnEscape && event.key === 'Escape') {
        event.stopPropagation()
        onClose()
        return
      }
      if (trapFocus && event.key === 'Tab') {
        trapFocusWithinOverlay(event, focusableCacheRef.current)
      }
    },
    [closeOnEscape, onClose, trapFocus, focusableCacheRef],
  )

  const handleBackdropClick = useCallback(
    (event: React.MouseEvent) => {
      if (closeOnBackdrop && event.target === event.currentTarget) onClose()
    },
    [closeOnBackdrop, onClose],
  )

  if (!open) return null

  return (
    <div
      onClick={handleBackdropClick}
      className={cn(
        'fixed inset-0 z-[800] bg-ink/30 backdrop-blur-sm animate-in fade-in duration-150',
        getBackdropClasses(variant),
      )}
    >
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        className={cn(
          'animate-in fade-in duration-150',
          getVariantClasses(variant),
          getAnimationClasses(variant),
          className,
        )}
      >
        {children}
      </div>
    </div>
  )
}
