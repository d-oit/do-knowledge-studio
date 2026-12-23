import { memo, useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Overlay } from '@/components/studio/ui/shared-primitives';
import { translate as synthesisT } from '@/lib/i18n/messages/synthesis';
import { translate as quickCaptureT } from '@/lib/i18n/messages/quick-capture';
import { useStudioStore } from '@/lib/studio/store';
import {
  getHydrationRefusal,
  subscribeToHydrationRefusal,
} from '@/lib/studio/hydration-guard';
import type { SharePayload } from '@/lib/capture/share-target';
import {
  MAX_CAPTURE_TITLE_CHARS,
  buildCaptureBody,
  parseShareParams,
} from '@/lib/capture/share-target';

/** Props for the share confirmation screen (nothing is written until Save). */
interface QuickCaptureProps {
  readonly payload: SharePayload;
  readonly onDone: () => void;
}

/**
 * Capture confirmation (#1061): shows the sanitized shared content, lets the
 * user pick a type, then saves as an Inbox note. Discard never writes.
 */
export const QuickCapturePanel = memo(function QuickCapturePanel({ payload, onDone }: QuickCaptureProps) {
  const commitEntity = useStudioStore((s) => s.commitEntity);
  const [saving, setSaving] = useState(false);
  const body = buildCaptureBody(payload);
  const title = payload.title === '' ? quickCaptureT('quickCapture.sharedTitle') : payload.title;

  const handleSave = useCallback(() => {
    setSaving(true);
    try {
      const now = new Date().toISOString();
      commitEntity({
        id: crypto.randomUUID(),
        name: title.slice(0, MAX_CAPTURE_TITLE_CHARS),
        type: 'note',
        description: '',
        content: body,
        tags: ['inbox'],
        links: [],
        sourceUrl: payload.url !== '' ? payload.url : undefined,
        createdAt: now,
        updatedAt: now,
      });
      toast.success(synthesisT('synthesis.inbox.saved'));
      onDone();
    } catch (error) {
      console.error('Quick capture save failed', error);
    } finally {
      setSaving(false);
    }
  }, [commitEntity, body, onDone, payload.url, title]);

  return (
    <Overlay
      open
      onClose={onDone}
      // A stray backdrop click must not throw away content the user still holds
      // in the source app; Escape and the explicit buttons are the only exits.
      closeOnBackdrop={false}
      aria-label={quickCaptureT('quickCapture.title')}
    >
      <section className="w-[460px] max-w-[92vw] rounded-xl border border-border bg-popover p-6 shadow-2xl">
        <h2 className="font-serif text-h3">{quickCaptureT('quickCapture.title')}</h2>
        <p className="mt-1 text-caption text-ink-mute">
          {quickCaptureT('quickCapture.untrustedNote')}
        </p>
        <p className="mt-2 font-medium text-body">{title}</p>
        <blockquote className="mt-2 whitespace-pre-wrap rounded-md bg-muted p-3 text-body text-ink">
          {body}
        </blockquote>
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="min-h-touch rounded-md bg-saffron px-4 py-2 text-body font-medium text-white disabled:opacity-50"
          >
            {quickCaptureT('quickCapture.save')}
          </button>
          <button
            type="button"
            onClick={onDone}
            className="min-h-touch rounded-md border border-border px-4 py-2 text-body"
          >
            {quickCaptureT('quickCapture.discard')}
          </button>
        </div>
      </section>
    </Overlay>
  );
});

/**
 * Mount point for the share_target / bookmarklet entry (#1061).
 *
 * PWA share_target and the bookmarklet both land on
 * `/?share=1&title=…&text=…&url=…`; this parses that URL on mount and shows the
 * capture screen once the store can actually persist a save: hydration is
 * async (IndexedDB), and a commit landing before the persisted envelope merges
 * is clobbered by it. A live hydration refusal blocks writes for the page
 * lifetime (ADR 028), so the capture is withheld rather than dropping the note
 * while toasting success.
 */
export const QuickCaptureGate = memo(function QuickCaptureGate() {
  const [payload, setPayload] = useState<SharePayload | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    // Parsed in the client only: the server render has no location, and the
    // effect keeps the first client pass identical to the SSR markup.
    setPayload(parseShareParams(window.location.search));
    const persist = useStudioStore.persist;
    const evaluate = (): void => {
      if (getHydrationRefusal() !== null) return;
      if (!persist.hasHydrated?.()) return;
      setReady(true);
    };
    evaluate();
    const unsubscribe = persist.onFinishHydration?.(evaluate);
    // A refusal can also land after the panel opened (a late manual
    // rehydrate): writes are then blocked for the rest of the page, so the
    // capture screen must not promise a save it cannot make. The params are
    // deliberately kept so a reload that hydrates cleanly re-offers it.
    const unsubscribeRefusal = subscribeToHydrationRefusal(() => {
      if (getHydrationRefusal() === null) return;
      setReady(false);
      setPayload(null);
    });
    return () => {
      unsubscribe?.();
      unsubscribeRefusal();
    };
  }, []);

  const handleDone = useCallback(() => {
    // Clear the launch params so a reload does not reopen the capture screen
    // for content already saved or discarded. The hash is preserved so view
    // deep links survive the close.
    window.history.replaceState(null, '', window.location.pathname + window.location.hash);
    setPayload(null);
  }, []);

  if (payload === null || !ready) return null;
  return <QuickCapturePanel payload={payload} onDone={handleDone} />;
});
