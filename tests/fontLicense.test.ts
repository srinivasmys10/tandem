import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();

describe('bundled font licence', () => {
  it('ships the OFL text with both font copyright notices in the public build folder', () => {
    const licencePath = join(root, 'public/licenses/OFL.txt');
    expect(existsSync(licencePath)).toBe(true);
    const text = readFileSync(licencePath, 'utf8');
    expect(text).toContain('SIL OPEN FONT LICENSE Version 1.1');
    expect(text).toContain('The Archivo Project Authors');
    expect(text).toContain('The Bricolage Grotesque Project Authors');
  });

  it('credits both fonts in CREDITS.md', () => {
    const credits = readFileSync(join(root, 'CREDITS.md'), 'utf8');
    expect(credits).toContain('Bricolage Grotesque');
    expect(credits).toContain('Archivo');
    expect(credits).toContain('SIL Open Font License');
    expect(credits).toContain('public/licenses/OFL.txt');
  });
});
