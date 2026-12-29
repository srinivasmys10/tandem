import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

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
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/');
    expect(manifest.theme_color).toBe('#101612');
    expect(Array.isArray(manifest.icons)).toBe(true);
    const sizes = manifest.icons.map((icon: { sizes: string }) => icon.sizes);
    expect(sizes).toEqual(expect.arrayContaining(['192x192', '512x512']));
    for (const icon of manifest.icons) {
      expect(icon.src.startsWith('/')).toBe(true);
      expect(existsSync(join(root, 'public', icon.src.slice(1)))).toBe(true);
    }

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

  it('generates a versioned precache worker that keeps navigation network-first', () => {
    const dist = mkdtempSync(join(tmpdir(), 'tandem-sw-'));
    tempDirs.push(dist);
    mkdirSync(join(dist, 'assets'));
    writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Tandem</title>');
    writeFileSync(join(dist, 'manifest.webmanifest'), '{}');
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
    // Install precaches, activate removes old caches, and navigations fall back offline.
    expect(sw).toContain("addEventListener('install'");
    expect(sw).toContain('cache.addAll(PRECACHE_URLS)');
    expect(sw).toContain("addEventListener('activate'");
    expect(sw).toContain("key.startsWith('tandem-precache-') && key !== CACHE_NAME");
    expect(sw).toContain("addEventListener('fetch'");
    expect(sw).toContain("request.mode === 'navigate'");
    expect(sw).toContain('caches.match(INDEX_URL)');
    // Cache busts when a file changes.
    writeFileSync(join(dist, 'assets/index-abc123.js'), 'console.log("changed");');
    execFileSync(process.execPath, [join(root, 'scripts/build-service-worker.mjs')], {
      cwd: root,
      env: { ...process.env, TANDEM_DIST_DIR: dist },
    });
    const sw2 = readFileSync(join(dist, 'sw.js'), 'utf8');
    expect(sw2).not.toBe(sw);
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
});
