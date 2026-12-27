'use client'

import { memo, useCallback, useState } from 'react';
import { useStudioStore } from '@/lib/studio/store';
import { useReducedMotion } from '@/lib/studio/use-reduced-motion';
import { Overlay } from '@/components/studio/ui/overlay';
import { TOUR_STEPS, type TourStep } from '@/lib/onboarding/tour';
import { translate } from '@/lib/i18n/messages/onboarding';
import type { ViewId } from '@/lib/studio/types';

/** Step copy for the 5-step skippable tour. */
const STEP_COPY: Record<TourStep, { title: string; body: string }> = {
  editor: { title: 'Editor', body: 'Capture notes and claims with markdown, tags and links.' },
  library: { title: 'Library', body: 'Browse, search and filter every entity.' },
  graph: { title: 'Graph', body: 'See how entities connect.' },
  chat: { title: 'Chat', body: 'Ask with citations back to your notes.' },
  backup: { title: 'Backup', body: 'Export verified backups before you need them.' },
};

/** Resolves the step copy without dynamic index access (security rule). */
const resolveStepCopy = (index: number): { title: string; body: string } => {
  if (index === 1) return STEP_COPY.library;
  if (index === 2) return STEP_COPY.graph;
  if (index === 3) return STEP_COPY.chat;
  if (index >= 4) return STEP_COPY.backup;
  return STEP_COPY.editor;
};

/** Navigates to the view for a tour step (explicit branches, no dynamic index). */
const navigateForStep = (
  index: number,
  navigateToView: (view: ViewId) => void,
): void => {
  if (index === 0) navigateToView('editor');
  else if (index === 1) navigateToView('library');
  else if (index === 2) navigateToView('graph');
  else if (index === 3) navigateToView('chat');
  else navigateToView('export');
};

interface OnboardingTourProps {
  /** Called when the tour is finished or skipped. */
  onDone: () => void;
}

/**
 * Five-step skippable product tour (#1458, Plan 289).
 *
 * Extracted from the old `OnboardingGate` and rebuilt on the `Overlay`
 * primitive — focus is trapped inside the dialog, the background is inert,
 * and focus returns to the trigger on close (ADR 014). The old
 * `aria-modal="true"` without a focus trap let Tab escape to background
 * controls; this fixes that (issue #1458).
 *
 * Arrow key navigation is scoped to the Overlay's keydown handler rather
 * than a global `window` listener, so it cannot conflict with other UI.
 * Respects `prefers-reduced-motion` (no animation).
 */
export const OnboardingTour = memo(function OnboardingTour({ onDone }: OnboardingTourProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const navigateToView = useStudioStore((s) => s.navigateToView);
  const reducedMotion = useReducedMotion();

  const goStep = useCallback(
    (index: number): void => {
      const clamped = Math.max(0, Math.min(TOUR_STEPS.length - 1, index));
      setStepIndex(clamped);
      navigateForStep(clamped, navigateToView);
    },
    [navigateToView],
  );

  const copy = resolveStepCopy(stepIndex);
  const isLastStep = stepIndex >= TOUR_STEPS.length - 1;

  return (
    <Overlay
      open
      onClose={onDone}
      aria-label={translate('onboarding.tourTitle')}
      variant="center"
      className="w-full max-w-md rounded-lg bg-background p-6 shadow-xl"
    >
      <h2 className="font-serif text-h2">{translate('onboarding.tourTitle')}</h2>

      <div
        className={reducedMotion ? 'mt-4' : 'mt-4 animate-in fade-in'}
        aria-live="polite"
      >
        <p className="text-caption font-medium uppercase tracking-wide text-ink-faint">
          {stepIndex + 1} / {TOUR_STEPS.length} · {copy.title}
        </p>
        <p className="mt-1 text-body">{copy.body}</p>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => {
            goStep(stepIndex - 1);
          }}
          disabled={stepIndex === 0}
          className="min-h-[44px] rounded-md border border-border px-4 py-2 text-body disabled:opacity-50 focus-ring"
        >
          {translate('onboarding.back')}
        </button>
        {isLastStep ? (
          <button
            type="button"
            onClick={onDone}
            className="min-h-[44px] rounded-md bg-saffron px-4 py-2 text-body font-medium text-white transition-opacity hover:opacity-90 focus-ring"
          >
            {translate('onboarding.done')}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              goStep(stepIndex + 1);
            }}
            className="min-h-[44px] rounded-md bg-saffron px-4 py-2 text-body font-medium text-white transition-opacity hover:opacity-90 focus-ring"
          >
            {translate('onboarding.next')}
          </button>
        )}
        <button
          type="button"
          onClick={onDone}
          className="min-h-[44px] rounded-md border border-border px-4 py-2 text-body transition-colors hover:bg-muted focus-ring"
        >
          {translate('onboarding.skip')}
        </button>
      </div>
    </Overlay>
  );
});
