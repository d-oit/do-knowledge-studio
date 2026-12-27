'use client'

import { memo, useCallback, useEffect, useState } from 'react';
import { useStudioStore } from '@/lib/studio/store';
import {
  completeOnboarding,
  isOnboardingComplete,
} from '@/lib/onboarding/tour';
import { OnboardingChoice } from './onboarding-choice';
import { OnboardingTour } from './onboarding-tour';

/** Onboarding phase: choose starting data, then optionally tour. */
type Phase = 'choice' | 'tour';

/**
 * First-run gate (#1064, #1458 Plan 289).
 *
 * Two phases: a start-choice screen (Sample / Empty / Import) followed by an
 * optional five-step tour. Both phases use the `Overlay` primitive for focus
 * trapping, scroll lock, and Escape handling (ADR 014) — the old gate set
 * `aria-modal="true"` without trapping focus, letting Tab reach background
 * controls (issue #1458).
 *
 * Returning profiles render nothing. The choice is persisted via
 * `completeOnboarding()` so the gate never reappears.
 */
export const OnboardingGate = memo(function OnboardingGate() {
  const [visible, setVisible] = useState(false);
  const [phase, setPhase] = useState<Phase>('choice');
  const navigateToView = useStudioStore((s) => s.navigateToView);

  useEffect(() => {
    let cancelled = false;
    const timer = requestAnimationFrame(() => {
      if (!cancelled && !isOnboardingComplete()) setVisible(true);
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(timer);
    };
  }, []);

  const finish = useCallback((): void => {
    completeOnboarding();
    setVisible(false);
  }, []);

  const handleChoiceMade = useCallback((): void => {
    setPhase('tour');
  }, []);

  const handleImportSelected = useCallback((): void => {
    // Import lives in Settings — navigate there and mark onboarding done.
    // The verified restore flow handles the rest.
    completeOnboarding();
    setVisible(false);
    navigateToView('settings');
  }, [navigateToView]);

  if (!visible) return null;

  if (phase === 'choice') {
    return (
      <OnboardingChoice
        onChoiceMade={handleChoiceMade}
        onImportSelected={handleImportSelected}
        onDismiss={finish}
      />
    );
  }

  return <OnboardingTour onDone={finish} />;
});
