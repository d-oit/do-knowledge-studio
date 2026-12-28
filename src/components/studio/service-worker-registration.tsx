"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { logger } from "@/lib/logging/logger";
import { UpdateAvailableNotice } from "@/components/studio/update-available-notice";

/** Subsystem tag for PWA service-worker lifecycle logs. */
const log = logger.child({ area: "pwa" });

/** Path of the shipped service worker. */
const SW_URL = "/sw.js";

/** Message posted to a waiting worker so it activates (sw.js message handler). */
const SKIP_WAITING_MESSAGE = { type: "SKIP_WAITING" } as const;

/**
 * Handle for the periodic update check. `window.setInterval` returns a
 * number, which is the only timer type this component ever holds.
 */
type UpdateTimer = number;

/**
 * Interval between opportunistic update checks while the tab is open. The
 * spec's implicit throttle is 24h, which is far too coarse for a local-first
 * app whose users reload often; one check per hour keeps the worker fresh
 * without hammering the network.
 */
const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;

/**
 * Registers the service worker for offline caching and lets the user choose
 * when an update takes over (#1457, Plan 288 increment 2).
 *
 * Hardening over the naive `register()` call:
 * - `updateViaCache: "none"` — without it the HTTP cache can serve a stale
 *   script and the worker never activates, which is the classic "my PWA
 *   updates but the old code keeps running" bug.
 * - `updateViaCache` plus a `visibilitychange`/`online` re-check so returning
 *   to a backgrounded tab or coming back online picks up a new deploy
 *   immediately instead of after a reload.
 * - Update timing is user-controlled: sw.js no longer auto-activates a new
 *   worker on install. When an update reaches the "waiting" state this component
 *   shows an "Update available" notice; only when the user activates it does the
 *   worker skipWaiting() and a single controllerchange reload the page. A normal
 *   reload preserves IndexedDB and drafts.
 * - Every listener is removed on unmount, the interval is cleared, and the
 *   `disposed` flag stops any in-flight or late-resolving update from
 *   scheduling more work. The update request itself is not cancellable.
 */
export function ServiceWorkerRegistration() {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  /** The waiting worker to notify when the user applies the update. */
  const waitingWorkerRef = useRef<ServiceWorker | null>(null);
  /**
   * Mirror of `updateAvailable` for the long-lived controllerchange listener,
   * which is registered once and so cannot read render-scoped state directly.
   */
  const updatePendingRef = useRef(false);
  /** Loop guard: controllerchange reloads at most once per page session. */
  const reloadingRef = useRef(false);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) {
      return;
    }

    let disposed = false;
    let updateTimer: UpdateTimer | undefined;

    // update() is idempotent and safe to call concurrently; a shared promise
    // collapses bursts of visibility/online events into one request.
    let inFlightUpdate: Promise<void> | null = null;

    // Kept so every listener added below can be removed again on unmount.
    let registrationRef: ServiceWorkerRegistration | null = null;
    let removeStateChangeListener: (() => void) | null = null;

    const markUpdatePending = (worker: ServiceWorker | null) => {
      if (disposed) return;
      waitingWorkerRef.current = worker;
      updatePendingRef.current = true;
      setUpdateAvailable(true);
    };

    const checkForUpdate = (registration: ServiceWorkerRegistration) => {
      if (disposed) return;
      inFlightUpdate ??= registration
        .update()
        .then(() => undefined)
        .catch((error) => {
          log.error("Service worker update check failed", { error });
        })
        .finally(() => {
          inFlightUpdate = null;
        });
    };

    const startUpdateChecks = (registration: ServiceWorkerRegistration) => {
      checkForUpdate(registration);
      if (updateTimer !== undefined) return;
      updateTimer = window.setInterval(() => {
        checkForUpdate(registration);
      }, UPDATE_CHECK_INTERVAL_MS);
    };

    const onServiceWorkerReady = () => {
      void navigator.serviceWorker.ready.then((registration) => {
        if (!disposed) startUpdateChecks(registration);
      });
    };

    const onVisibilityChange = () => {
      if (document.visibilityState !== "visible") return;
      onServiceWorkerReady();
    };

    // Reload once the waiting worker takes over. Gated on an update actually
    // being pending: the FIRST install also fires controllerchange (activate
    // calls clients.claim()), and reloading then would disrupt a first-time
    // visitor. The reloading flag separately prevents a reload loop if
    // controllerchange were to fire more than once for one activation.
    const onControllerChange = () => {
      if (reloadingRef.current || !updatePendingRef.current) return;
      reloadingRef.current = true;
      window.location.reload();
    };

    const onUpdateFound = () => {
      const registration = registrationRef;
      const installing = registration?.installing;
      if (!registration || !installing) return;
      const onStateChange = () => {
        if (installing.state !== "installed") return;
        // "installed" while a controller exists means this is an UPDATE
        // replacing a live worker, not a first install — surface it to the user.
        if (navigator.serviceWorker.controller) {
          markUpdatePending(registration.waiting ?? installing);
        }
      };
      installing.addEventListener("statechange", onStateChange);
      removeStateChangeListener = () => {
        installing.removeEventListener("statechange", onStateChange);
      };
    };

    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);

    navigator.serviceWorker
      .register(SW_URL, {
        scope: "/",
        updateViaCache: "none",
      })
      // The DOM types model register() as always resolving with a
      // registration, but browsers can resolve `undefined` when registration
      // is blocked (observed under Playwright's blocked contexts); widen the
      // handler's parameter so the guard below is a real condition, since
      // calling update() on nothing would throw into this chain's own catch
      // and log a misleading "registration failed".
      .then((registration: ServiceWorkerRegistration | undefined) => {
        if (disposed || !registration) return;
        registrationRef = registration;
        // Cache lifecycle deliberately lives in sw.js's `activate` handler,
        // which prunes old precache cache generations (keeping a rollback
        // window) rather than being driven from here. Doing it
        // here instead was wrong on two counts: `installed` fires before
        // `activate` and before any `fetch` can repopulate, and the new
        // worker's own caches are named `dks-*`, so the filter deleted the
        // precache the worker had just written — taking the offline shell
        // with it on every deploy. See plans/158 §P0-2.
        startUpdateChecks(registration);
        // A worker may already be waiting (e.g. returning to a tab that was
        // backgrounded while the update installed).
        if (registration.waiting && navigator.serviceWorker.controller) {
          markUpdatePending(registration.waiting);
        }
        registration.addEventListener("updatefound", onUpdateFound);
      })
      .catch((error) => {
        log.error("Service worker registration failed", { error });
      });

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("online", onServiceWorkerReady);

    return () => {
      disposed = true;
      // clearInterval no-ops on undefined, so no guard is needed here.
      clearInterval(updateTimer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("online", onServiceWorkerReady);
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
      registrationRef?.removeEventListener("updatefound", onUpdateFound);
      removeStateChangeListener?.();
    };
  }, []);

  // The user chose to apply the update: ask the waiting worker to activate.
  // The resulting controllerchange reloads the page exactly once (see above).
  const triggerUpdate = useCallback(() => {
    waitingWorkerRef.current?.postMessage(SKIP_WAITING_MESSAGE);
  }, []);

  return updateAvailable ? <UpdateAvailableNotice onReload={triggerUpdate} /> : null;
}
