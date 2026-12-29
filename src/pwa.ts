import { isNativeIos } from './platform';

/**
 * Dependency-free PWA registration. Enabled only in production, in a secure
 * browser context (HTTPS or localhost), and never inside the native iPad
 * wrapper where the app is already bundled offline.
 */

let waitingWorker: ServiceWorker | null = null;
let reloading = false;

export interface PwaRegistrationOptions {
  onUpdateReady?: () => void;
}

export function registerServiceWorker(options: PwaRegistrationOptions = {}): () => void {
  if (isNativeIos()) return () => undefined;
  if (typeof window === 'undefined' || !window.isSecureContext) return () => undefined;
  if (!('serviceWorker' in navigator)) return () => undefined;
  if (!import.meta.env.PROD) return () => undefined;

  let cancelled = false;

  const announceWaiting = (registration: ServiceWorkerRegistration) => {
    if (cancelled || !registration.waiting) return;
    if (!navigator.serviceWorker.controller) return;
    waitingWorker = registration.waiting;
    options.onUpdateReady?.();
  };

  navigator.serviceWorker
    .register('/sw.js')
    .then((registration) => {
      if (cancelled) return;
      announceWaiting(registration);
      registration.addEventListener('updatefound', () => {
        const installing = registration.installing;
        if (!installing) return;
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed') announceWaiting(registration);
        });
      });
    })
    .catch(() => {
      // Offline support is optional; the app keeps working without it.
    });

  return () => {
    cancelled = true;
  };
}

/** Ask the waiting worker to activate, then reload once it takes control. */
export function reloadForUpdate(): void {
  if (waitingWorker) {
    if (!reloading) {
      reloading = true;
      navigator.serviceWorker.addEventListener(
        'controllerchange',
        () => window.location.reload(),
        { once: true },
      );
    }
    waitingWorker.postMessage({ type: 'SKIP_WAITING' });
    return;
  }
  window.location.reload();
}
