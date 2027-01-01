import { beforeEach, describe, expect, it } from 'vitest';
import {
  buildDiagnosticReport,
  diagnosticFilename,
  type DiagnosticSources,
} from '../src/lib/diagnostics';
import {
  clearErrorCategoryLog,
  errorCategoryLog,
  recordErrorCategory,
} from '../src/lib/errorLog';
import { appBuildVersion } from '../src/lib/appVersion';

beforeEach(() => {
  clearErrorCategoryLog();
});

describe('local diagnostics export', () => {
  it('builds a report from injected subsystem state', async () => {
    const sources: DiagnosticSources = {
      now: new Date('2026-12-29T12:00:00.000Z'),
      version: '1.2.3',
      production: true,
      environment: {
        userAgent: 'TestBrowser/1.0',
        language: 'en-GB',
        online: false,
        nativeIos: false,
      },
      storageAvailable: true,
      midi: { phase: 'no-device', connectedDevices: 0 },
      audioState: 'suspended',
      serviceWorker: {
        supported: true,
        controller: true,
        cacheNames: ['tandem-precache-abcdef123456'],
      },
      errorCategories: [
        { category: 'storage', at: 1 },
        { category: 'import', at: 2 },
      ],
    };
    const report = await buildDiagnosticReport(sources);
    expect(report).toEqual({
      schema: 1,
      generatedAt: '2026-12-29T12:00:00.000Z',
      app: { version: '1.2.3', mode: 'production' },
      environment: {
        userAgent: 'TestBrowser/1.0',
        language: 'en-GB',
        online: false,
        nativeIos: false,
      },
      storage: { available: true },
      midi: { phase: 'no-device', connectedDevices: 0 },
      audio: { contextState: 'suspended' },
      serviceWorker: {
        supported: true,
        controller: true,
        cacheNames: ['tandem-precache-abcdef123456'],
      },
      errorCategories: [
        { category: 'storage', at: 1 },
        { category: 'import', at: 2 },
      ],
    });
  });

  it('contains no practise data, imported music or user content by default', async () => {
    const report = await buildDiagnosticReport();
    const text = JSON.stringify(report);
    // Only metadata categories and timestamps are present.
    expect(Object.keys(report).sort()).toEqual([
      'app',
      'audio',
      'environment',
      'errorCategories',
      'generatedAt',
      'midi',
      'schema',
      'serviceWorker',
      'storage',
    ]);
    expect(text).not.toMatch(/sessions|exercises|imports|title|notes|progress/i);
    expect(report.app.version).toMatch(/^(\d+\.\d+\.\d+|unknown)$/);
    expect(report.errorCategories).toEqual([]);
  });

  it('represents missing browser APIs safely', async () => {
    const report = await buildDiagnosticReport({
      midi: { phase: 'unsupported', connectedDevices: null },
      audioState: null,
      storageAvailable: false,
      serviceWorker: { supported: false, controller: false, cacheNames: [], error: 'unavailable' },
    });
    expect(report.storage.available).toBe(false);
    expect(report.midi).toEqual({ phase: 'unsupported', connectedDevices: null });
    expect(report.audio.contextState).toBeNull();
    // JSON serialisation keeps the optional error field only when set.
    expect(JSON.parse(JSON.stringify(report)).serviceWorker.error).toBe('unavailable');
  });

  it('keeps a bounded, category-only error log', () => {
    for (let index = 0; index < 25; index += 1) recordErrorCategory('import', index);
    const log = errorCategoryLog();
    expect(log).toHaveLength(20);
    expect(log[0]).toEqual({ category: 'import', at: 5, build: appBuildVersion() });
    expect(log[19]).toEqual({ category: 'import', at: 24, build: appBuildVersion() });
    clearErrorCategoryLog();
    expect(errorCategoryLog()).toEqual([]);
  });

  it('names the download from the report timestamp', () => {
    expect(diagnosticFilename(new Date('2026-12-29T12:34:56.789Z'))).toBe(
      'tandem-diagnostics-2026-12-29T12-34-56-789Z.json',
    );
  });
});
