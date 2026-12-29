import { audioEngine } from '../audio/audioEngine';
import { getMidiInput } from '../midi';
import { isNativeIos } from '../platform';
import { errorCategoryLog, type ErrorLogEntry } from './errorLog';

/**
 * Builds an optional, privacy-preserving diagnostic report for troubleshooting.
 * It contains versions, capability flags, subsystem state and failure
 * categories only — never progress, sessions, settings, imported music or
 * other user content.
 */

export interface DiagnosticReport {
  schema: 1;
  generatedAt: string;
  app: {
    version: string;
    mode: 'production' | 'development';
  };
  environment: {
    userAgent: string | null;
    language: string | null;
    online: boolean | null;
    nativeIos: boolean;
  };
  storage: {
    available: boolean;
  };
  midi: {
    phase: string;
    connectedDevices: number | null;
  };
  audio: {
    contextState: string | null;
  };
  serviceWorker: {
    supported: boolean;
    controller: boolean;
    cacheNames: string[];
    error?: string;
  };
  errorCategories: ErrorLogEntry[];
}

/** Injectable inputs so tests can build a deterministic report. */
export interface DiagnosticSources {
  now?: Date;
  version?: string;
  production?: boolean;
  midi?: { phase: string; connectedDevices: number | null };
  audioState?: string | null;
  storageAvailable?: boolean;
  serviceWorker?: DiagnosticReport['serviceWorker'];
  environment?: DiagnosticReport['environment'];
  errorCategories?: ErrorLogEntry[];
}

function detectVersion(): string {
  try {
    return typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'unknown';
  } catch {
    return 'unknown';
  }
}

function detectEnvironment(): DiagnosticReport['environment'] {
  if (typeof navigator === 'undefined') {
    return { userAgent: null, language: null, online: null, nativeIos: false };
  }
  return {
    userAgent: typeof navigator.userAgent === 'string' ? navigator.userAgent : null,
    language: typeof navigator.language === 'string' ? navigator.language : null,
    online: typeof navigator.onLine === 'boolean' ? navigator.onLine : null,
    nativeIos: isNativeIos(),
  };
}

function detectStorage(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const probe = 'tandem.diagnostics.probe';
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    return true;
  } catch {
    return false;
  }
}

function detectMidi(): DiagnosticReport['midi'] {
  try {
    const snapshot = getMidiInput().getSnapshot();
    return {
      phase: snapshot.phase,
      connectedDevices: snapshot.inputs.filter((input) => input.connected).length,
    };
  } catch {
    return { phase: 'unknown', connectedDevices: null };
  }
}

function detectAudioState(): string | null {
  try {
    return audioEngine.ctx?.state ?? null;
  } catch {
    return null;
  }
}

async function detectServiceWorker(): Promise<DiagnosticReport['serviceWorker']> {
  const supported =
    typeof navigator !== 'undefined' && typeof navigator === 'object' && 'serviceWorker' in navigator;
  const controller = supported && navigator.serviceWorker.controller !== null;
  let cacheNames: string[] = [];
  let error: string | undefined;
  try {
    if (typeof caches !== 'undefined') {
      cacheNames = (await caches.keys()).filter((name) => name.startsWith('tandem-')).sort();
    }
  } catch {
    error = 'unavailable';
  }
  return {
    supported,
    controller,
    cacheNames,
    ...(error !== undefined ? { error } : {}),
  };
}

export async function buildDiagnosticReport(sources: DiagnosticSources = {}): Promise<DiagnosticReport> {
  const generatedAt = (sources.now ?? new Date()).toISOString();
  const serviceWorker = sources.serviceWorker ?? (await detectServiceWorker());
  return {
    schema: 1,
    generatedAt,
    app: {
      version: sources.version ?? detectVersion(),
      mode: (sources.production ?? Boolean(import.meta.env.PROD)) ? 'production' : 'development',
    },
    environment: sources.environment ?? detectEnvironment(),
    storage: { available: sources.storageAvailable ?? detectStorage() },
    midi: sources.midi ?? detectMidi(),
    audio: { contextState: sources.audioState ?? detectAudioState() },
    serviceWorker,
    errorCategories: (sources.errorCategories ?? errorCategoryLog()).map((entry) => ({ ...entry })),
  };
}

export function diagnosticFilename(now: Date = new Date()): string {
  return `tandem-diagnostics-${now.toISOString().replace(/[:.]/g, '-')}.json`;
}
