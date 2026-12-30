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
        expect(action).toMatch(/^[\w.-]+\/[\w.-]+(?:\/[\w.-]+)?@[0-9a-f]{40}$/);
      }
    }
  });

  it('runs CodeQL and secret scanning on pull requests', () => {
    expect(security).toContain('pull_request:');
    expect(security).toContain('github/codeql-action/init@');
    expect(security).toContain('github/codeql-action/analyze@');
    expect(security).toContain('gitleaks/gitleaks-action@');
    expect(security).toContain('security-events: write');
    expect(security).toContain('fetch-depth: 0');
  });

  it('derives the iOS marketing version from package.json in CI', () => {
    expect(ci).toContain("require('./package.json').version");
    expect(ci).toContain('MARKETING_VERSION="${{ steps.package.outputs.version }}"');
    expect(ci).toContain('CURRENT_PROJECT_VERSION="${{ github.run_number }}"');
  });
});
