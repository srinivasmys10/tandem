import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');

interface Releases {
  base: string;
  a: string;
  b: string;
  aAsset: string;
  bAsset: string;
  aCache: string;
  bCache: string;
}

function walkJsonFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walkJsonFiles(full));
    else if (/\.(?:html|js|css|json|webmanifest|svg)$/.test(entry.name)) files.push(full);
  }
  return files;
}

function cacheNameFor(dir: string): string {
  const sw = readFileSync(join(dir, 'sw.js'), 'utf8');
  const match = /const CACHE_NAME = "([^"]+)"/.exec(sw);
  if (!match) throw new Error('Generated service worker has no CACHE_NAME');
  return match[1];
}

/**
 * Prepare two real production releases with distinct hashed lazy chunks and
 * freshly generated service workers. Release B is the current dist; release A
 * differs by one renamed lazy chunk plus a build marker, so an old tab can
 * request an asset that only release A's cache contains.
 */
function prepareReleases(): Releases {
  const base = mkdtempSync(join(tmpdir(), 'tandem-sw-releases-'));
  const a = join(base, 'a');
  const b = join(base, 'b');
  cpSync(dist, a, { recursive: true });
  cpSync(dist, b, { recursive: true });

  const practiceA = readdirSync(join(a, 'assets')).find(
    (name) => name.startsWith('PracticeView-') && name.endsWith('.js'),
  );
  const practiceB = readdirSync(join(b, 'assets')).find(
    (name) => name.startsWith('PracticeView-') && name.endsWith('.js'),
  );
  if (!practiceA || !practiceB) throw new Error('Built dist has no PracticeView lazy chunk');

  const oldAsset = `assets/${practiceA}`;
  const oldName = practiceA;
  const newName = 'PracticeView-releaseA.js';
  const newAsset = `assets/${newName}`;
  const bAsset = `assets/${practiceB}`;

  // Rename A's lazy chunk and update every reference (entry import + preload map).
  renameSync(join(a, oldAsset), join(a, newAsset));
  for (const file of walkJsonFiles(a)) {
    const source = readFileSync(file, 'utf8');
    if (source.includes(oldName)) {
      writeFileSync(file, source.split(oldName).join(newName));
    }
  }
  writeFileSync(
    join(a, newAsset),
    `${readFileSync(join(a, newAsset), 'utf8')}\n;globalThis.__TANDEM_RELEASE_CHUNK__ = "A";\n`,
  );
  writeFileSync(
    join(b, bAsset),
    `${readFileSync(join(b, bAsset), 'utf8')}\n;globalThis.__TANDEM_RELEASE_CHUNK__ = "B";\n`,
  );

  for (const [dir, marker] of [
    [a, 'A'],
    [b, 'B'],
  ] as const) {
    const htmlPath = join(dir, 'index.html');
    const html = readFileSync(htmlPath, 'utf8');
    writeFileSync(
      htmlPath,
      html.replace(
        '<meta charset="UTF-8" />',
        `<meta charset="UTF-8" />\n    <meta name="tandem-release" content="${marker}" />`,
      ),
    );
    execFileSync(process.execPath, [join(root, 'scripts/build-service-worker.mjs')], {
      cwd: root,
      env: { ...process.env, TANDEM_DIST_DIR: dir },
    });
  }

  return {
    base,
    a,
    b,
    aAsset: newAsset,
    bAsset,
    aCache: cacheNameFor(a),
    bCache: cacheNameFor(b),
  };
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

function startReleaseServer(current: () => string): Promise<{ server: Server; origin: string }> {
  const server = createServer((req, res) => {
    const rootDir = current();
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    let pathname = decodeURIComponent(url.pathname);
    if (pathname === '/') pathname = '/index.html';
    const candidate = resolve(rootDir, `.${pathname}`);
    const inside = candidate === rootDir || candidate.startsWith(`${rootDir}${sep}`);
    try {
      if (!inside) throw new Error('outside root');
      const body = readFileSync(candidate);
      res.writeHead(200, {
        'content-type': MIME[extname(candidate)] ?? 'application/octet-stream',
        'cache-control': pathname === '/sw.js' ? 'no-store' : 'no-cache',
      });
      res.end(body);
    } catch {
      // Match the SPA host: unknown paths, including missing old chunks, get
      // index.html with a 200 so the service worker must handle cache scoping.
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-cache',
      });
      res.end(readFileSync(join(rootDir, 'index.html')));
    }
  });
  return new Promise((resolveListen) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolveListen({ server, origin: `http://127.0.0.1:${port}` });
    });
  });
}

test('serves build B offline to a new tab while an open build A tab resolves its old hashed chunk', async ({
  context,
  page,
}) => {
  const releases = prepareReleases();
  let activeDir = releases.a;
  const { server, origin } = await startReleaseServer(() => activeDir);
  try {
    await page.goto(`${origin}/`);
    await expect(page.locator('#hero-title')).toBeVisible();
    await expect(page.locator('meta[name="tandem-release"]')).toHaveAttribute('content', 'A');
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await expect
      .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
      .toBe(true);
    await expect(page.locator('meta[name="tandem-release"]')).toHaveAttribute('content', 'A');
    await expect.poll(() => page.evaluate(() => caches.keys())).toContain(releases.aCache);
    expect(await page.evaluate(() => caches.keys())).not.toContain(releases.bCache);

    // Deploy release B and let its worker activate without reloading the old tab.
    activeDir = releases.b;
    await page.evaluate(async (bCache) => {
      const registration = await navigator.serviceWorker.ready;
      await registration.update();
      const sleep = (ms: number) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
      const deadline = Date.now() + 20_000;
      while (!registration.waiting && Date.now() < deadline) {
        if (registration.installing) {
          const installing = registration.installing;
          if (installing.state !== 'installed' && installing.state !== 'activated') {
            await new Promise<void>((resolveState) => {
              const done = () => {
                if (['installed', 'activated', 'redundant'].includes(installing.state)) {
                  installing.removeEventListener('statechange', done);
                  resolveState();
                }
              };
              installing.addEventListener('statechange', done);
              done();
            });
          }
        } else {
          await sleep(50);
        }
      }
      if (!registration.waiting) throw new Error('Release B worker never reached waiting');
      const controllerChanged = new Promise<void>((resolveChange, rejectChange) => {
        const timer = setTimeout(() => rejectChange(new Error('controllerchange timeout')), 15_000);
        navigator.serviceWorker.addEventListener(
          'controllerchange',
          () => {
            clearTimeout(timer);
            resolveChange();
          },
          { once: true },
        );
      });
      registration.waiting.postMessage({ type: 'SKIP_WAITING' });
      await controllerChanged;
      const end = Date.now() + 15_000;
      while (Date.now() < end) {
        const keys = await caches.keys();
        if (keys.includes(bCache)) return;
        await sleep(50);
      }
      throw new Error('Release B cache never appeared after activation');
    }, releases.bCache);

    // The old tab still runs release A's document and keeps release A cached.
    await expect(page.locator('meta[name="tandem-release"]')).toHaveAttribute('content', 'A');
    const cacheNames = await page.evaluate(() => caches.keys());
    expect(cacheNames).toEqual(expect.arrayContaining([releases.aCache, releases.bCache]));
    expect(releases.aAsset).not.toBe(releases.bAsset);

    await context.setOffline(true);

    // A fresh tab offline gets release B's shell and release B's lazy chunk.
    const newTab = await context.newPage();
    await newTab.goto(`${origin}/`);
    await expect(newTab.locator('meta[name="tandem-release"]')).toHaveAttribute('content', 'B');
    await expect(newTab.locator('#hero-title')).toBeVisible();
    await newTab.getByRole('link', { name: 'Practise', exact: true }).click();
    await expect(
      newTab.getByRole('heading', { name: /Two hands, one step at a time/ }),
    ).toBeVisible();
    await expect
      .poll(() => newTab.evaluate(() => (globalThis as { __TANDEM_RELEASE_CHUNK__?: string }).__TANDEM_RELEASE_CHUNK__))
      .toBe('B');

    // The open old tab lazy-loads its release A chunk offline from the retained
    // previous cache, even though release B's current cache is also present.
    await page.getByRole('link', { name: 'Practise', exact: true }).click();
    await expect(page.getByRole('heading', { name: /Two hands, one step at a time/ })).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => (globalThis as { __TANDEM_RELEASE_CHUNK__?: string }).__TANDEM_RELEASE_CHUNK__))
      .toBe('A');
    // Release B's cache never acquired release A's hashed chunk.
    const cachedKeys = await page.evaluate(async (bCache) => {
      const cache = await caches.open(bCache);
      return (await cache.keys()).map((request) => new URL(request.url).pathname);
    }, releases.bCache);
    expect(cachedKeys).not.toContain(`/${releases.aAsset}`);
    expect(cachedKeys).toContain(`/${releases.bAsset}`);
    await newTab.close();
  } finally {
    await context.setOffline(false).catch(() => undefined);
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    rmSync(releases.base, { recursive: true, force: true });
  }
});
