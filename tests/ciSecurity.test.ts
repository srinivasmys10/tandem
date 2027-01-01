import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const ci = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8');
const security = readFileSync(join(root, '.github/workflows/security.yml'), 'utf8');

describe('CI supply chain hardening', () => {
  it('pins every workflow action to a full commit SHA', () => {
    for (const workflow of [ci, security]) {
      const uses = [...workflow.matchAll(/uses:\s+([^\s#]+)/g)].map((match) => match[1]);
      expect(uses.length).toBeGreaterThan(0);
      for (const action of uses) {
        if (action.startsWith('./.github/workflows/')) continue;
        expect(action).toMatch(/^[\w.-]+\/[\w.-]+(?:\/[\w.-]+)?@[0-9a-f]{40}$/);
      }
    }
  });

  it('runs CodeQL and secret scanning as a reusable security workflow gating deploy', () => {
    expect(security).toContain('workflow_call:');
    expect(security).toContain('github/codeql-action/init@');
    expect(security).toContain('github/codeql-action/analyze@');
    expect(security).toContain('gitleaks/gitleaks-action@');
    expect(security).toContain('security-events: write');
    expect(security).toContain('fetch-depth: 0');
    expect(ci).toContain('uses: ./.github/workflows/security.yml');
    expect(ci).toMatch(/needs:\s*\[[^\]]*\bsecurity\b[^\]]*\]/);
  });

  it('deploys the exact tested build artifact and gates deploy with concurrency and timeouts', () => {
    expect(ci).toMatch(/upload-artifact@[0-9a-f]{40}/);
    expect(ci).toMatch(/download-artifact@[0-9a-f]{40}/);
    expect(ci).toContain('name: production-dist');
    const deployJob = ci.slice(ci.indexOf('\n  deploy:'));
    expect(deployJob).not.toContain('npm run build');
    expect(deployJob).toContain('npx wrangler deploy');
    expect(deployJob).toContain('node scripts/smoke-deploy.mjs');
    expect(deployJob).toContain('npx wrangler rollback');
    expect(deployJob).toContain('group: deploy-prod');
    expect(deployJob).toContain('cancel-in-progress: false');
    expect(ci).toContain('timeout-minutes:');
  });

  it('verifies the generated exercise library matches its generator', () => {
    expect(ci).toContain('node scripts/generate-exercises.mjs');
    expect(ci).toContain('git diff --exit-code -- src/music/library/');
  });

  it('derives the iOS marketing version from package.json in CI', () => {
    expect(ci).toContain("require('./package.json').version");
    expect(ci).toContain('MARKETING_VERSION="${{ steps.package.outputs.version }}"');
    expect(ci).toContain('CURRENT_PROJECT_VERSION="${{ github.run_number }}"');
  });
});
