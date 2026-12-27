'use client'

import { memo } from 'react';
import { useStudioStore } from '@/lib/studio/store';
import { Overlay } from '@/components/studio/ui/overlay';
import { translate } from '@/lib/i18n/messages/onboarding';

interface OnboardingChoiceProps {
  /** Called when the user picks Sample or Empty (proceeds to tour). */
  onChoiceMade: () => void;
  /** Called when the user picks Import (navigates away, onboarding complete). */
  onImportSelected: () => void;
  /** Called when the user dismisses without choosing (marks complete). */
  onDismiss: () => void;
}

/**
 * First-run start choice (#1458, Plan 289).
 *
 * Presents the three advertised starting paths — Sample, Empty, Import —
 * that the i18n catalog has always described but the old gate never rendered.
 * Built on the `Overlay` primitive so focus is trapped, the background is
 * inert, and Escape dismisses (ADR 014).
 *
 * - **Sample**: keeps the seed library, proceeds to the optional tour.
 * - **Empty**: clears entities, claims, and chat, then proceeds to the tour.
 * - **Import**: navigates to Settings where the verified restore flow lives.
 *
 * The privacy glance is shown alongside the choices so users understand the
 * local-first model before committing to a starting path.
 */
export const OnboardingChoice = memo(function OnboardingChoice({
  onChoiceMade,
  onImportSelected,
  onDismiss,
}: OnboardingChoiceProps) {
  const importData = useStudioStore((s) => s.importData);
  const clearChat = useStudioStore((s) => s.clearChat);

  const handleSample = (): void => {
    onChoiceMade();
  };

  const handleEmpty = (): void => {
    // Clear the seed corpus and chat so "empty" truly means empty.
    importData([], []);
    clearChat();
    onChoiceMade();
  };

  const handleImport = (): void => {
    onImportSelected();
  };

  return (
    <Overlay
      open
      onClose={onDismiss}
      aria-label={translate('onboarding.choiceTitle')}
      variant="center"
      className="w-full max-w-md rounded-lg bg-background p-6 shadow-xl"
    >
      <h2 className="font-serif text-h2">{translate('onboarding.choiceTitle')}</h2>
      <p className="mt-1 text-body text-ink-mute">{translate('onboarding.choiceBody')}</p>

      {/* Privacy glance — shown before any choice, not implied by it. */}
      <div className="mt-4 rounded-md border border-border bg-muted/30 p-3">
        <p className="text-caption font-semibold uppercase tracking-wide text-ink-faint">
          {translate('onboarding.privacyTitle')}
        </p>
        <p className="mt-1 text-body-sm text-ink-mute">{translate('onboarding.privacyBody')}</p>
      </div>

      <div className="mt-4 flex flex-col gap-2">
        <button
          type="button"
          onClick={handleSample}
          className="min-h-[44px] rounded-md bg-saffron px-4 py-2 text-body font-medium text-white transition-opacity hover:opacity-90 focus-ring"
        >
          {translate('onboarding.startSample')}
        </button>
        <button
          type="button"
          onClick={handleEmpty}
          className="min-h-[44px] rounded-md border border-border px-4 py-2 text-body transition-colors hover:bg-muted focus-ring"
        >
          {translate('onboarding.startEmpty')}
        </button>
        <button
          type="button"
          onClick={handleImport}
          className="min-h-[44px] rounded-md border border-border px-4 py-2 text-body transition-colors hover:bg-muted focus-ring"
        >
          {translate('onboarding.startImport')}
        </button>
      </div>
    </Overlay>
  );
});
