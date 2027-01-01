import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { READING_LIBRARY } from '../src/music/reading';

const readme = readFileSync(join(process.cwd(), 'README.md'), 'utf8');

describe('README stays in sync with the implementation', () => {
  it('states the actual number of reading drills', () => {
    expect(READING_LIBRARY.length).toBe(13);
    expect(readme).toContain(`${READING_LIBRARY.length} sight-reading drills`);
    expect(readme).toContain(`the ${READING_LIBRARY.length} Reading drills`);
    expect(readme).not.toMatch(/\b12 sight-reading drills\b/);
  });

  it('documents every persistent local storage key', () => {
    const keys = [
      'tandem.imports.v1',
      'tandem.progress.v1',
      'tandem.practice.v1',
      'tandem.fingering.v1',
      'tandem.backup.v1',
      'tandem.shortcuts.v1',
      'tandem.metronome',
      'tandem.sound.enabled',
      'tandem.sound.volume',
      'tandem.focus-draft.v1',
      'tandem.error-log.v1',
      'tandem.pre-restore.v1',
      'tandem.restore-in-progress.v1',
      'tandem.storage-persistence.v1',
      'tandem.chunk-reload-at',
    ];
    for (const key of keys) expect(readme, key).toContain(`\`${key}\``);
  });

  it('credits Web MIDI support on Android from Chrome 43, not Chrome 159', () => {
    expect(readme).toContain('Chrome 43');
    expect(readme).not.toContain('Chrome 159');
  });

  it('lists the current source layout directories', () => {
    for (const entry of ['app/', 'lib/', 'views/', 'state/backup/']) {
      expect(readme).toContain(entry);
    }
  });
});
