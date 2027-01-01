import { execFileSync } from 'node:child_process';
import { runInNewContext } from 'node:vm';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const root = process.cwd();
const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('PWA install and service worker build', () => {
  it('ships a standalone manifest whose icons exist and are linked from index.html', () => {
    const manifest = JSON.parse(readFileSync(join(root, 'public/manifest.webmanifest'), 'utf8'));
    expect(manifest.name).toContain('Tandem');
    expect(manifest.short_name).toBe('Tandem');
    expect(manifest.id).toBe('/');
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.theme_color).toBe('#101612');
    expect(manifest.orientation).toBe('any');
    expect(Array.isArray(manifest.icons)).toBe(true);
    const sizes = manifest.icons.map((icon: { sizes: string }) => icon.sizes);
    expect(sizes).toEqual(expect.arrayContaining(['192x192', '512x512']));
    for (const icon of manifest.icons) {
      expect(icon.src.startsWith('/')).toBe(true);
      expect(existsSync(join(root, 'public', icon.src.slice(1)))).toBe(true);
    }
    // Android adaptive icons need a dedicated maskable icon with a safe zone.
    const maskable = manifest.icons.find(
      (icon: { purpose?: string }) => icon.purpose === 'maskable',
    );
    expect(maskable).toMatchObject({ src: '/icon-maskable-512.png', sizes: '512x512' });
    expect(existsSync(join(root, 'public/icon-maskable-512.png'))).toBe(true);

    const html = readFileSync(join(root, 'index.html'), 'utf8');
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    expect(html).toContain('<link rel="apple-touch-icon" href="/icon-180.png" />');
    expect(html).toContain('name="apple-mobile-web-app-capable" content="yes"');
    expect(html).toContain('name="mobile-web-app-capable" content="yes"');
    expect(html).toContain('name="theme-color"');
    expect(existsSync(join(root, 'public/icon-180.png'))).toBe(true);
    expect(existsSync(join(root, 'public/favicon.svg'))).toBe(true);
  });

  it('chains the service-worker generator after the production build', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    expect(pkg.scripts.build).toContain('vite build');
    expect(pkg.scripts.build).toContain('scripts/build-service-worker.mjs');
  });

  it('deploys the production build to Cloudflare Workers Static Assets at the domain root', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    expect(pkg.scripts.deploy).toContain('npm run build');
    expect(pkg.scripts.deploy).toContain('wrangler deploy');

    const jsonc = readFileSync(join(root, 'wrangler.jsonc'), 'utf8');
    const config = JSON.parse(jsonc.replace(/\/\*[\s\S]*?\*\//g, ''));
    // Must match the Cloudflare Worker linked to this repository for Workers Builds.
    expect(config.name).toBe('tandem');
    expect(config.previews).toEqual({});
    expect(config.assets.directory).toBe('./dist');
    expect(config.assets.not_found_handling).toBe('single-page-application');
    expect(readFileSync(join(root, '.nvmrc'), 'utf8').trim()).toBe('24');

    // `_headers` is consumed by the host; the worker must stay revalidated so
    // installed PWAs pick up new deploys.
    const headers = readFileSync(join(root, 'public/_headers'), 'utf8');
    expect(headers).toMatch(/^\/sw\.js\s*$/m);
    expect(headers).toMatch(/Cache-Control:\s*no-cache/);
  });

  it('ships a content security policy and baseline security headers, including for the iOS wrapper', () => {
    const html = readFileSync(join(root, 'index.html'), 'utf8');
    const metaCsp = html.match(/http-equiv="Content-Security-Policy"[\s\S]*?content="([^"]+)"/)?.[1] ?? '';
    expect(metaCsp).toContain("default-src 'self'");
    expect(metaCsp).toContain("script-src 'self'");
    expect(metaCsp).toContain("style-src 'self' 'unsafe-inline'");
    expect(metaCsp).toContain("worker-src 'self'");
    expect(metaCsp).toContain("object-src 'none'");
    expect(metaCsp).toContain("base-uri 'self'");
    const headers = readFileSync(join(root, 'public/_headers'), 'utf8');
    expect(headers).toMatch(/^\/\*\s*$/m);
    const csp = headers.match(/Content-Security-Policy:\s*(.+)/)?.[1] ?? '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
    expect(csp).toContain("font-src 'self'");
    expect(csp).toContain("worker-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(headers).toMatch(/X-Content-Type-Options:\s*nosniff/i);
    expect(headers).toMatch(/X-Frame-Options:\s*DENY/i);
    expect(headers).toMatch(/Referrer-Policy:\s*strict-origin-when-cross-origin/i);
    expect(headers).toMatch(/Permissions-Policy:.*midi=\(self\)/i);
    expect(headers).toMatch(/Strict-Transport-Security:\s*max-age=/i);
  });

  it('keeps CI, lint and a licence alongside the project', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    expect(pkg.license).toBe('MIT');
    expect(pkg.scripts.lint).toContain('oxlint');
    expect(pkg.devDependencies).toHaveProperty('oxlint');
    const ci = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8');
    expect(ci).toContain('npm ci');
    expect(ci).toContain('npm run lint');
    expect(ci).toContain('npm run typecheck');
    expect(ci).toContain('npm run check:cycles');
    expect(ci).toContain('npm run test:coverage');
    expect(ci).toContain('npm run build');
    expect(ci).toMatch(/deploy:[\s\S]*needs: \[security, check, e2e, ios-simulator\]/);
    expect(pkg.devDependencies).toHaveProperty('@vitest/coverage-v8');
    expect(readFileSync(join(root, 'LICENSE'), 'utf8')).toMatch(/^MIT License/);
    const tsconfig = JSON.parse(readFileSync(join(root, 'tsconfig.app.json'), 'utf8'));
    expect(tsconfig.include).toEqual(expect.arrayContaining(['src', 'tests']));
  });

  it('generates a versioned precache worker that keeps navigation network-first', () => {
    const dist = mkdtempSync(join(tmpdir(), 'tandem-sw-'));
    tempDirs.push(dist);
    mkdirSync(join(dist, 'assets'));
    writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Tandem</title>');
    writeFileSync(join(dist, 'manifest.webmanifest'), '{}');
    writeFileSync(join(dist, '_headers'), '/sw.js\n  Cache-Control: no-cache\n');
    writeFileSync(join(dist, 'assets/index-abc123.js'), 'console.log("tandem");');
    writeFileSync(join(dist, 'assets/index-def456.css'), 'body{}');

    execFileSync(process.execPath, [join(root, 'scripts/build-service-worker.mjs')], {
      cwd: root,
      env: { ...process.env, TANDEM_DIST_DIR: dist },
    });

    const sw = readFileSync(join(dist, 'sw.js'), 'utf8');
    expect(sw).toMatch(/const VERSION = "[0-9a-f]{12}"/);
    expect(sw).toMatch(/const CACHE_NAME = "tandem-precache-[0-9a-f]{12}"/);
    expect(sw).toContain('"/index.html"');
    expect(sw).toContain('"/assets/index-abc123.js"');
    expect(sw).toContain('"/assets/index-def456.css"');
    expect(sw).toContain('"/manifest.webmanifest"');
    // Host configuration files are not served as assets, so they must not be precached.
    expect(sw).not.toContain('"/_headers"');
    // Install precaches, activate removes old caches, and navigations fall back offline.
    expect(sw).toContain("addEventListener('install'");
    expect(sw).toContain('cache.addAll(PRECACHE_URLS)');
    // A failed precache must reject install so the old working worker stays active.
    expect(sw).not.toMatch(/addAll\(PRECACHE_URLS\)\s*\.catch/);
    expect(sw).toContain("addEventListener('activate'");
    expect(sw).toContain('const PRECACHE_PREFIX =');
    expect(sw).toContain('key !== CACHE_NAME');
    expect(sw).toContain('KEEP_PREVIOUS_CACHES');
    expect(sw).toContain('isCacheableAsset');
    expect(sw).toContain('ignoreVary: true');
    expect(sw).toContain("type.includes('text/html')");
    expect(sw).toContain("addEventListener('fetch'");
    expect(sw).toContain("request.mode === 'navigate'");
    expect(sw).toContain('matchCurrent(INDEX_URL)');
    expect(sw).toContain('matchPreviousHashedAsset');
    expect(sw).not.toContain('caches.match(');
    expect(sw).toContain('NAVIGATION_TIMEOUT_MS');
    expect(sw).toContain('fetchNavigationWithTimeout');
    expect(sw).not.toContain('cache.put(INDEX_URL');
    // Cache busts when a file changes.
    writeFileSync(join(dist, 'assets/index-abc123.js'), 'console.log("changed");');
    execFileSync(process.execPath, [join(root, 'scripts/build-service-worker.mjs')], {
      cwd: root,
      env: { ...process.env, TANDEM_DIST_DIR: dist },
    });
    const sw2 = readFileSync(join(dist, 'sw.js'), 'utf8');
    expect(sw2).not.toBe(sw);
  });

  it('keeps one previous cache on activate and never caches HTML fallback as an asset', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'tandem-sw-behaviour-'));
    tempDirs.push(dist);
    mkdirSync(join(dist, 'assets'));
    writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Tandem</title>');
    writeFileSync(join(dist, 'assets/index-abc123.js'), 'console.log("tandem");');
    execFileSync(process.execPath, [join(root, 'scripts/build-service-worker.mjs')], {
      cwd: root,
      env: { ...process.env, TANDEM_DIST_DIR: dist },
    });
    const sw = readFileSync(join(dist, 'sw.js'), 'utf8');

    // Minimal service-worker environment backed by in-memory cache maps.
    const cacheStore = new Map<string, Map<string, { url: string; type: string }>>();
    const listeners = new Map<string, (event: unknown) => void>();
    let claimed = false;
    const responseFor = (body: string, type: string) => ({
      ok: true,
      url: 'https://tandem.test/',
      headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? type : null) },
      clone: () => responseFor(body, type),
      body,
    });
    const cacheApi = {
      keys: async () => [...cacheStore.keys()],
      delete: async (key: string) => cacheStore.delete(key),
      open: async (key: string) => {
        if (!cacheStore.has(key)) cacheStore.set(key, new Map());
        const entries = cacheStore.get(key) as Map<string, { url: string; type: string }>;
        return {
          addAll: async (urls: string[]) => {
            for (const url of urls) entries.set(url, { url, type: 'text/html' });
          },
          put: async (request: { url: string }, response: { url: string; type: string }) => {
            entries.set(new URL(request.url).pathname, response);
          },
          match: async (request: string | { url: string }) => {
            const path =
              typeof request === 'string'
                ? new URL(request, 'https://tandem.test').pathname
                : new URL(request.url).pathname;
            return entries.get(path);
          },
        };
      },
      match: async (request: { url: string }) => {
        const path = new URL(request.url).pathname;
        for (const entries of cacheStore.values()) {
          const hit = entries.get(path);
          if (hit) return hit;
        }
        return undefined;
      },
    };
    let fetchResponse = responseFor('<html>fallback</html>', 'text/html');
    const sandbox = {
      self: {
        addEventListener: (type: string, fn: (event: unknown) => void) => listeners.set(type, fn),
        clients: { claim: async () => { claimed = true; } },
        skipWaiting: () => undefined,
        location: { origin: 'https://tandem.test' },
      },
      caches: cacheApi,
      fetch: async () => fetchResponse,
      Response: { error: () => ({ ok: false }) },
      URL,
      Promise,
      console,
    };
    runInNewContext(sw, sandbox);

    // Seed caches: an older release, the previous release, and the current one.
    for (const name of ['tandem-precache-000000000000', 'tandem-precache-111111111111']) {
      cacheStore.set(name, new Map([['/assets/old-chunk.js', { url: '/assets/old-chunk.js', type: 'text/javascript' }]]));
    }
    const currentName = /const CACHE_NAME = "([^"]+)"/.exec(sw)?.[1] as string;
    cacheStore.set(currentName, new Map());

    let activation: Promise<void> | undefined;
    listeners.get('activate')?.({ waitUntil: (promise: Promise<void>) => { activation = promise; } });
    await activation;
    expect(claimed).toBe(true);
    expect(cacheStore.has('tandem-precache-000000000000')).toBe(false);
    expect(cacheStore.has('tandem-precache-111111111111')).toBe(true);
    expect(cacheStore.has(currentName)).toBe(true);

    // A missing hashed chunk that falls back to the SPA HTML must not be cached.
    const fetchEvent: {
      request: { method: string; url: string; mode: string; destination: string };
      respondWith: (promise: Promise<unknown>) => void;
      response?: Promise<unknown>;
    } = {
      request: { method: 'GET', url: 'https://tandem.test/assets/missing-999.js', mode: 'cors', destination: 'script' },
      respondWith: (promise: Promise<unknown>) => { fetchEvent.response = promise; },
    };
    listeners.get('fetch')?.(fetchEvent);
    await fetchEvent.response;
    expect(cacheStore.get(currentName)?.has('/assets/missing-999.js')).toBe(false);

    // A genuine JS asset is cached.
    fetchResponse = responseFor('export {};', 'text/javascript');
    fetchEvent.request = { ...fetchEvent.request, url: 'https://tandem.test/assets/new-chunk.js' };
    fetchEvent.response = undefined;
    listeners.get('fetch')?.(fetchEvent);
    await fetchEvent.response;
    await Promise.resolve();
    expect(cacheStore.get(currentName)?.has('/assets/new-chunk.js')).toBe(true);
  });

  it('resolves the shell and un-hashed files from the current cache while serving old hashed chunks from the previous cache', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'tandem-sw-scope-'));
    tempDirs.push(dist);
    mkdirSync(join(dist, 'assets'));
    writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Tandem</title>');
    writeFileSync(join(dist, 'assets/index-new.js'), 'console.log("new");');
    execFileSync(process.execPath, [join(root, 'scripts/build-service-worker.mjs')], {
      cwd: root,
      env: { ...process.env, TANDEM_DIST_DIR: dist },
    });
    const sw = readFileSync(join(dist, 'sw.js'), 'utf8');
    const currentName = /const CACHE_NAME = "([^"]+)"/.exec(sw)?.[1] as string;
    const previousName = 'tandem-precache-111111111111';

    const response = (body: string, type: string) => ({
      body,
      ok: true,
      headers: {
        get: (name: string) => (name.toLowerCase() === 'content-type' ? type : null),
      },
      clone: () => response(body, type),
    });
    const cacheStore = new Map<string, Map<string, ReturnType<typeof response>>>([
      [
        previousName,
        new Map([
          ['/index.html', response('old shell', 'text/html')],
          ['/assets/old-chunk.js', response('old chunk', 'text/javascript')],
          ['/legacy-unhashed.txt', response('old un-hashed', 'text/plain')],
        ]),
      ],
      [
        currentName,
        new Map([
          ['/index.html', response('new shell', 'text/html')],
          ['/assets/index-new.js', response('new chunk', 'text/javascript')],
        ]),
      ],
    ]);
    const listeners = new Map<string, (event: unknown) => void>();
    const sandbox = {
      self: {
        addEventListener: (type: string, fn: (event: unknown) => void) => listeners.set(type, fn),
        clients: { claim: async () => undefined },
        skipWaiting: () => undefined,
        location: { origin: 'https://tandem.test' },
      },
      caches: {
        keys: async () => [...cacheStore.keys()],
        delete: async (key: string) => cacheStore.delete(key),
        open: async (key: string) => {
          const entries = cacheStore.get(key) ?? new Map();
          return {
            addAll: async (urls: string[]) => {
              for (const url of urls) entries.set(url, response(url, 'application/octet-stream'));
            },
            put: async (request: { url: string }, value: ReturnType<typeof response>) => {
              entries.set(new URL(request.url).pathname, value);
            },
            match: async (request: string | { url: string }) => {
              const path =
                typeof request === 'string'
                  ? new URL(request, 'https://tandem.test').pathname
                  : new URL(request.url).pathname;
              return entries.get(path);
            },
          };
        },
      },
      fetch: async () => {
        throw new Error('offline');
      },
      Response: { error: () => ({ ok: false, body: 'error' }) },
      URL,
      Promise,
      console,
      setTimeout,
      clearTimeout,
    };
    runInNewContext(sw, sandbox);

    const sendFetch = (url: string, mode: string, destination: string) => {
      const event: {
        request: { method: string; url: string; mode: string; destination: string };
        respondWith: (promise: Promise<unknown>) => void;
        response?: Promise<unknown>;
      } = {
        request: { method: 'GET', url, mode, destination },
        respondWith: (promise: Promise<unknown>) => {
          event.response = promise;
        },
      };
      listeners.get('fetch')?.(event);
      return event.response as Promise<{ body?: string; ok?: boolean }>;
    };

    // Offline navigation uses the current release shell, never the previous one.
    const shell = await sendFetch('https://tandem.test/deep-link', 'navigate', 'document');
    expect(shell.body).toBe('new shell');

    // An old tab can still load a hashed chunk that only the previous cache holds.
    const oldChunk = await sendFetch('https://tandem.test/assets/old-chunk.js', 'cors', 'script');
    expect(oldChunk.body).toBe('old chunk');

    // Un-hashed files are not served from the previous cache; offline they fail
    // rather than mixing an old release into the current shell.
    const staleUnhashed = await sendFetch(
      'https://tandem.test/legacy-unhashed.txt',
      'cors',
      'script',
    );
    expect(staleUnhashed.body).toBe('error');
  });

  it('falls back to the precached shell when a navigation stalls and never overwrites it', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'tandem-sw-timeout-'));
    tempDirs.push(dist);
    mkdirSync(join(dist, 'assets'));
    writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Tandem</title>');
    execFileSync(process.execPath, [join(root, 'scripts/build-service-worker.mjs')], {
      cwd: root,
      env: { ...process.env, TANDEM_DIST_DIR: dist },
    });
    const sw = readFileSync(join(dist, 'sw.js'), 'utf8');
    const currentName = /const CACHE_NAME = "([^"]+)"/.exec(sw)?.[1] as string;

    const cachedIndex = {
      body: 'precached shell',
      ok: true,
      headers: { get: () => 'text/html' },
      clone() {
        return cachedIndex;
      },
    };
    const entries = new Map<string, unknown>([['/index.html', cachedIndex]]);
    const puts: string[] = [];
    const listeners = new Map<string, (event: unknown) => void>();
    const timers: Array<{ id: number; fn: () => void }> = [];
    let nextTimer = 1;
    const sandbox = {
      self: {
        addEventListener: (type: string, fn: (event: unknown) => void) => listeners.set(type, fn),
        clients: { claim: async () => undefined },
        skipWaiting: () => undefined,
        location: { origin: 'https://tandem.test' },
      },
      caches: {
        keys: async () => [currentName],
        open: async () => ({
          addAll: async () => undefined,
          put: async (request: { url: string }) => {
            puts.push(new URL(request.url).pathname);
          },
          match: async (request: string) => entries.get(request),
        }),
        match: async (request: string) => entries.get(request),
      },
      fetch: () => new Promise(() => undefined),
      Response: { error: () => ({ ok: false, body: 'error' }) },
      URL,
      Promise,
      console,
      setTimeout: (fn: () => void) => {
        const id = nextTimer;
        nextTimer += 1;
        timers.push({ id, fn });
        return id;
      },
      clearTimeout: (id: number) => {
        const index = timers.findIndex((timer) => timer.id === id);
        if (index >= 0) timers.splice(index, 1);
      },
    };
    runInNewContext(sw, sandbox);

    const fetchEvent: {
      request: { method: string; url: string; mode: string; destination: string };
      respondWith: (promise: Promise<unknown>) => void;
      response?: Promise<unknown>;
    } = {
      request: {
        method: 'GET',
        url: 'https://tandem.test/some/deep-link',
        mode: 'navigate',
        destination: 'document',
      },
      respondWith: (promise: Promise<unknown>) => {
        fetchEvent.response = promise;
      },
    };
    listeners.get('fetch')?.(fetchEvent);
    await Promise.resolve();
    expect(puts).toEqual([]);
    expect(timers).toHaveLength(1);

    timers[0].fn();
    const response = (await fetchEvent.response) as { body: string };
    expect(response.body).toBe('precached shell');
    expect(puts).toEqual([]);
    expect(entries.get('/index.html')).toBe(cachedIndex);
  });

  it('registers only in a secure browser production context and supports update reload', () => {
    const source = readFileSync(join(root, 'src/pwa.ts'), 'utf8');
    expect(source).toContain('isNativeIos()');
    expect(source).toContain('window.isSecureContext');
    expect(source).toContain("'serviceWorker' in navigator");
    expect(source).toContain('import.meta.env.PROD');
    expect(source).toContain("register('/sw.js')");
    expect(source).toContain("postMessage({ type: 'SKIP_WAITING' })");
    expect(source).toContain("'controllerchange'");
  });

  it('records a service-worker error category when registration rejects', async () => {
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const storage = new Map<string, string>();
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: {
        isSecureContext: true,
        localStorage: {
          getItem: (key: string) => storage.get(key) ?? null,
          setItem: (key: string, value: string) => storage.set(key, String(value)),
          removeItem: (key: string) => storage.delete(key),
        },
      },
    });
    const register = vi.fn(async () => {
      throw new Error('SW blocked');
    });
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: { serviceWorker: { register, controller: null, addEventListener: vi.fn() } },
    });
    vi.stubEnv('PROD', true);
    try {
      const { registerServiceWorker } = await import('../src/pwa');
      const remove = registerServiceWorker();
      await Promise.resolve();
      await Promise.resolve();
      expect(register).toHaveBeenCalledWith('/sw.js');
      expect(storage.get('tandem.error-log.v1')).toContain('service-worker');
      remove();
    } finally {
      vi.unstubAllEnvs();
      if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
      else delete (globalThis as { window?: unknown }).window;
      if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
      else delete (globalThis as { navigator?: unknown }).navigator;
    }
  });
});

describe('chunk load recovery', () => {
  it('reloads once on vite:preloadError and then honours the cooldown', async () => {
    const listeners = new Map<string, (event: { preventDefault: () => void }) => void>();
    const session = new Map<string, string>();
    let reloads = 0;
    const fakeWindow = {
      addEventListener: (type: string, fn: (event: { preventDefault: () => void }) => void) => listeners.set(type, fn),
      removeEventListener: (type: string) => listeners.delete(type),
      sessionStorage: {
        getItem: (key: string) => session.get(key) ?? null,
        setItem: (key: string, value: string) => session.set(key, value),
      },
      location: { reload: () => { reloads += 1; } },
    };
    (globalThis as unknown as { window: unknown }).window = fakeWindow;
    const { installChunkLoadRecovery } = await import('../src/pwa');
    const remove = installChunkLoadRecovery();
    let prevented = false;
    listeners.get('vite:preloadError')?.({ preventDefault: () => { prevented = true; } });
    expect(prevented).toBe(true);
    expect(reloads).toBe(1);
    // Second failure inside the cooldown does not loop.
    listeners.get('vite:preloadError')?.({ preventDefault: () => undefined });
    expect(reloads).toBe(1);
    remove();
    expect(listeners.has('vite:preloadError')).toBe(false);
    delete (globalThis as { window?: unknown }).window;
  });
});
