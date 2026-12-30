import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

describe('runtime import graph', () => {
  it('has no runtime import cycles across src', () => {
    const output = execFileSync(process.execPath, ['scripts/check-import-cycles.mjs'], {
      encoding: 'utf8',
    });
    expect(output).toMatch(/No runtime import cycles/);
  });
});
