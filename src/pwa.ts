import { recordErrorCategory } from './lib/errorLog';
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
      // Offline support is optional; the app keeps working without it, but
      // record the failure so diagnostics can show registration is broken.
      recordErrorCategory('service-worker');
    });

  return () => {
    cancelled = true;
  };
}

const CHUNK_RELOAD_KEY = 'tandem.chunk-reload-at';
const CHUNK_RELOAD_COOLDOWN_MS = 10_000;

/**
 * Recover from a lazy chunk that failed to download (for example after a
 * deploy removed an old build). Reloads once; a short cooldown prevents a
 * reload loop when the network is genuinely down — the view error boundary
 * then offers a manual retry.
 */
export function installChunkLoadRecovery(reload: () => void = () => window.location.reload()): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const onPreloadError = (event: Event) => {
    event.preventDefault();
    recordErrorCategory('chunk');
    const now = Date.now();
    let last = 0;
    try {
      last = Number(window.sessionStorage.getItem(CHUNK_RELOAD_KEY) ?? '0');
    } catch {
      // Storage may be blocked; the reload still works.
    }
    if (Number.isFinite(last) && now - last < CHUNK_RELOAD_COOLDOWN_MS) return;
    try {
      window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
    } catch {
      // Ignore: the cooldown is best effort.
    }
    reload();
  };
  window.addEventListener('vite:preloadError', onPreloadError);
  return () => window.removeEventListener('vite:preloadError', onPreloadError);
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
