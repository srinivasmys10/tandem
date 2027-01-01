/**
 * Post-deploy production smoke test.
 *
 * Fetches the live site and checks that the deployed service worker and shell
 * match the exact build artifact that CI tested and uploaded. Exits non-zero
 * on any failure so the workflow can roll back automatically.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const siteUrl = (process.env.TANDEM_SITE_URL ?? '').trim().replace(/\/+$/, '');
const distDir = process.env.TANDEM_DIST_DIR ?? 'dist';

function digest(text) {
  return createHash('sha256').update(text).digest('hex');
}

async function fetchText(path) {
  const url = `${siteUrl}${path}${path.includes('?') ? '&' : '?'}smoke=${Date.now()}`;
  const response = await fetch(url, {
    headers: { 'cache-control': 'no-cache' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`${path} returned HTTP ${response.status}`);
  return response.text();
}

async function main() {
  if (!siteUrl) {
    throw new Error('TANDEM_SITE_URL repository variable is required for the post-deploy smoke test');
  }
  const expectedShell = await readFile(join(distDir, 'index.html'), 'utf8');
  const expectedWorker = await readFile(join(distDir, 'sw.js'), 'utf8');
  const expectedManifest = await readFile(join(distDir, 'manifest.webmanifest'), 'utf8');

  const shell = await fetchText('/');
  if (digest(shell) !== digest(expectedShell)) {
    throw new Error('Deployed index.html does not match the tested build artifact');
  }
  const worker = await fetchText('/sw.js');
  if (digest(worker) !== digest(expectedWorker)) {
    throw new Error('Deployed sw.js does not match the tested build artifact');
  }
  const manifest = await fetchText('/manifest.webmanifest');
  if (digest(manifest) !== digest(expectedManifest)) {
    throw new Error('Deployed manifest.webmanifest does not match the tested build artifact');
  }

  const assets = [...new Set([...expectedShell.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((match) => match[1]))];
  if (assets.length === 0) throw new Error('Tested index.html references no hashed assets');
  for (const asset of assets) {
    const response = await fetch(`${siteUrl}${asset}`, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`${asset} returned HTTP ${response.status}`);
    const body = await response.arrayBuffer();
    if (body.byteLength === 0) throw new Error(`${asset} is empty`);
  }
  console.log(`Smoke test passed: ${siteUrl} matches tested artifact (${digest(expectedWorker).slice(0, 12)}).`);
}

main().catch((error) => {
  console.error(`Post-deploy smoke test failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
