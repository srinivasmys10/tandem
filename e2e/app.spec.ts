import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

const fixture = (name: string) => fileURLToPath(new URL(`../tests/fixtures/${name}`, import.meta.url));
const PROGRESS_KEY = 'tandem.progress.v1';
const IMPORTS_KEY = 'tandem.imports.v1';

async function openPracticeMyMusic(page: Page): Promise<void> {
  await page.goto('/#practice');
  await expect(page.getByRole('heading', { name: /Two hands, one step at a time/ })).toBeVisible();
  await page.locator('#unit-tab-mymusic').click();
}

async function storedFocusSessions(page: Page): Promise<{
  ids: string[];
  summaryCount: number;
  pendingCount: number;
}> {
  return page.evaluate(async () => {
    const progressRaw = localStorage.getItem('tandem.progress.v1');
    const progress = progressRaw ? JSON.parse(progressRaw) : {};
    const pending = Array.isArray(progress.sessions) ? progress.sessions : [];
    const archived = await new Promise<Array<{ id: string }>>((resolve) => {
      const request = indexedDB.open('tandem-sessions', 1);
      request.onerror = () => resolve([]);
      request.onsuccess = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('sessions')) {
          db.close();
          resolve([]);
          return;
        }
        const tx = db.transaction('sessions', 'readonly');
        const read = tx.objectStore('sessions').getAll();
        read.onsuccess = () => {
          resolve(read.result as Array<{ id: string }>);
          db.close();
        };
        read.onerror = () => {
          resolve([]);
          db.close();
        };
      };
    });
    return {
      ids: [...archived.map((session) => session.id), ...pending.map((session: { id: string }) => session.id)],
      summaryCount: progress.sessionSummary?.count ?? 0,
      pendingCount: pending.length,
    };
  });
}

async function startFocusSession(page: Page): Promise<void> {
  await page.goto('/#focus');
  await expect(page.getByRole('heading', { name: /A short, shaped session/ })).toBeVisible();
  await page.getByRole('button', { name: 'Start focus session' }).click();
  await expect(page.locator('.session-bar')).toHaveAttribute('data-stage', 'running');
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('tandem.focus-draft.v1') !== null))
    .toBe(true);
}

async function playActiveGroupsWithKeys(page: Page): Promise<void> {
  const player = page.locator('.player');
  for (let guard = 0; guard < 80; guard += 1) {
    if ((await player.getAttribute('data-phase')) === 'complete') return;
    const active = page.locator('.lane-key[data-hand]');
    await expect(active.first()).toBeVisible();
    const notes = await active.evaluateAll((keys) =>
      keys.map((key) => key.getAttribute('data-note') ?? '').sort(),
    );
    const signature = notes.join(',');
    for (const note of notes) {
      await page.locator(`.lane-key[data-note="${note}"]`).click();
    }
    await expect
      .poll(async () => {
        if ((await player.getAttribute('data-phase')) === 'complete') return 'complete';
        return page
          .locator('.lane-key[data-hand]')
          .evaluateAll((keys) =>
            keys
              .map((key) => key.getAttribute('data-note') ?? '')
              .sort()
              .join(','),
          );
      })
      .not.toBe(signature);
  }
  throw new Error('The piece did not finish while playing the on-screen keys');
}

async function downloadJson(page: Page, buttonName: string): Promise<{ filename: string; text: string }> {
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: buttonName }).first().click();
  const download = await downloadPromise;
  const path = await download.path();
  if (!path) throw new Error('Download did not produce a local file');
  return { filename: download.suggestedFilename(), text: await readFile(path, 'utf8') };
}

test.describe('Tandem browser workflows', () => {
  test('starts up and supports keyboard navigation between sections', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#hero-title')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Tandem home' })).toBeVisible();

    // The first Tab lands on the skip link, which moves focus to the content.
    // macOS WebKit follows Safari's default and skips links on plain Tab;
    // Option+Tab (Alt+Tab in Playwright) reaches them there.
    const firstTab =
      process.platform === 'darwin' && test.info().project.name === 'webkit' ? 'Alt+Tab' : 'Tab';
    await page.keyboard.press(firstTab);
    await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#main-content')).toBeFocused();

    // Section links are reachable from the keyboard and move focus on route change.
    await page.getByRole('link', { name: 'Practise', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#practice$/);
    await expect(page.getByRole('heading', { name: /Two hands, one step at a time/ })).toBeVisible();
    await expect(page.locator('#main-content')).toBeFocused();

    // Strand tabs implement roving tabindex with arrow keys.
    const piecesTab = page.locator('#strand-tab-pieces');
    await piecesTab.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#strand-tab-reading')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('heading', { name: /Reading/ }).first()).toBeVisible();
  });

  test('connects Web MIDI through a fake device and displays incoming notes and pedal', async ({ page }) => {
    await page.addInitScript(() => {
      const port = {
        id: 'piano-1',
        name: 'Yamaha Digital Piano',
        manufacturer: 'Yamaha',
        state: 'connected',
        connection: 'closed',
        onmidimessage: null as ((event: unknown) => void) | null,
        open: async () => {
          port.connection = 'open';
        },
      };
      const access = new EventTarget() as EventTarget & { inputs: Map<string, unknown> };
      access.inputs = new Map([['piano-1', port]]);
      (window as unknown as { __fakeMidi?: { port: typeof port } }).__fakeMidi = { port };
      Object.defineProperty(navigator, 'requestMIDIAccess', {
        configurable: true,
        value: async () => access,
      });
    });
    await page.goto('/');
    await expect(page.locator('.device-name')).toHaveText('Yamaha Digital Piano');
    await expect(page.locator('.device-meta')).toContainText('USB MIDI from Yamaha');
    await expect(page.locator('.tag-stamp')).toHaveAttribute('data-tone', 'ok');

    const send = (data: number[], timeStamp: number) =>
      page.evaluate(
        ({ bytes, stamp }) => {
          const port = (window as unknown as { __fakeMidi: { port: { onmidimessage: ((event: unknown) => void) | null } } })
            .__fakeMidi.port;
          port.onmidimessage?.({ data: new Uint8Array(bytes), timeStamp: stamp });
        },
        { bytes: data, stamp: timeStamp },
      );

    await send([0x90, 60, 100], 1000);
    await expect(page.locator('.telemetry')).toContainText('C4');
    await expect(page.locator('.telemetry')).toContainText('MIDI 60');
    await expect(page.locator('.telemetry')).toContainText('100');
    await expect(page.locator('.device-facts .numeric')).toHaveText('1');

    // Sustain pedal down, key up, then pedal up: the note is held only while
    // the pedal is down and the device readout tracks the pedal state.
    await send([0xb0, 64, 127], 1100);
    await expect(page.locator('.telemetry-value[data-pedal-down="true"]')).toContainText('Down');
    await send([0x80, 60, 0], 1200);
    await expect(page.locator('.note-chip-sustained')).toHaveText('C4');
    await send([0xb0, 64, 0], 1300);
    await expect(page.locator('.telemetry-value[data-pedal-down="false"]')).toContainText('Up');
    await expect(page.locator('.note-chip-sustained')).toHaveCount(0);
    await expect(page.locator('.device-facts .numeric')).toHaveText('4');
  });

  test('starts and stops a practise run, and explains locked pieces', async ({ page }) => {
    await page.goto('/#practice');
    const player = page.locator('.player');
    await expect(player).toHaveAttribute('data-phase', 'idle');
    await expect(page.locator('#piece-title')).toHaveText(/./);
    const selectedId = await page.locator('.exercise-card[data-selected="true"]').first().getAttribute('data-exercise-id');

    // Clicking a locked piece keeps the current selection and explains how to unlock it.
    const locked = page.locator('.exercise-card[data-locked="true"]').first();
    expect(await locked.count()).toBeGreaterThan(0);
    await expect(locked).toBeVisible();
    await locked.click({ force: true });
    await expect(page.locator('.library-notice').filter({ hasText: 'is locked' })).toBeVisible();
    await expect(
      page.locator('.exercise-card[data-selected="true"]').first(),
    ).toHaveAttribute('data-exercise-id', selectedId ?? '');

    // The main Start button drives the engine through count-in into playing.
    const start = page.locator('.player-start');
    await start.click();
    await expect(player).toHaveAttribute('data-phase', /countin|playing/);
    await expect(start).toHaveAttribute('data-running', 'true');

    // The start/stop keyboard shortcut stops the run again.
    await page.locator('#piece-title').click();
    await page.keyboard.press('Space');
    await expect(player).toHaveAttribute('data-phase', /idle|complete/);
    await expect(start).toHaveAttribute('data-running', 'false');
  });

  test('imports a MusicXML score into My music and keeps it after reload', async ({ page }) => {
    await openPracticeMyMusic(page);
    await expect(page.getByText('Nothing in My music yet')).toBeVisible();

    await page.locator('#score-import').setInputFiles(fixture('two-staff.musicxml'));
    const dialog = page.getByRole('dialog', { name: 'Preview & save' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Save to My music' }).click();
    await expect(dialog).toBeHidden();

    const card = page.locator('.import-item .exercise-card');
    await expect(card).toHaveCount(1);
    await expect(card.locator('.exercise-card-title')).toHaveText('Fixture Waltz');
    await expect(card).toHaveAttribute('data-selected', 'true');
    await expect(page.locator('#piece-title')).toHaveText('Fixture Waltz');

    // Stored locally and restored on reload.
    await expect
      .poll(async () =>
        page.evaluate((key) => {
          const raw = localStorage.getItem(key);
          return raw ? JSON.parse(raw).imports?.[0]?.exercise?.title : null;
        }, IMPORTS_KEY),
      )
      .toBe('Fixture Waltz');
    await page.reload();
    await page.locator('#unit-tab-mymusic').click();
    await expect(page.locator('.import-item .exercise-card-title')).toHaveText('Fixture Waltz');
  });

  test('shows a clear error for a malformed score without saving it', async ({ page }) => {
    await openPracticeMyMusic(page);
    await page.locator('#score-import').setInputFiles({
      name: 'broken.musicxml',
      mimeType: 'application/xml',
      buffer: Buffer.from('not a musicxml score'),
    });
    await expect(page.getByRole('alert').filter({ hasText: /MusicXML|score file|Couldn’t|read/i })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByText('Nothing in My music yet')).toBeVisible();
    await expect
      .poll(() => page.evaluate((key) => localStorage.getItem(key), IMPORTS_KEY))
      .toBeNull();
  });

  test('exports a backup, restores it over changed data, and can undo the restore', async ({ page }) => {
    await page.goto('/#practice');
    const exerciseId = await page
      .locator('.exercise-card[data-locked="false"]')
      .first()
      .getAttribute('data-exercise-id');
    if (!exerciseId) throw new Error('No unlocked exercise card with an exercise id');

    // Seed one clean pass for the unlocked exercise.
    await page.evaluate(
      ([key, id]) => {
        localStorage.setItem(
          key,
          JSON.stringify({
            version: 1,
            exercises: {
              [id]: {
                passes: 1,
                bestScore: 94,
                bestLeft: 94,
                bestRight: 96,
                attempts: 2,
                lastPlayedAt: 1_700_000_000_000,
                reviewStage: 0,
                reviewDueAt: null,
                lastCleanAt: 1_700_000_000_000,
              },
            },
            sessions: [],
            runs: {},
          }),
        );
      },
      [PROGRESS_KEY, exerciseId],
    );

    await page.goto('/#progress');
    await expect(page.getByRole('heading', { name: /What you’ve built, kept locally/ })).toBeVisible();
    const exported = await downloadJson(page, 'Export backup');
    expect(exported.filename).toMatch(/^tandem-backup-\d{4}-\d{2}-\d{2}\.json$/);
    const backup = JSON.parse(exported.text);
    expect(backup).toMatchObject({ app: 'tandem', kind: 'backup', version: 1 });
    expect(backup.data[PROGRESS_KEY].exercises[exerciseId].passes).toBe(1);

    // Change the local data to zero passes and reload so the app reads the change.
    await page.evaluate(
      ([key, id]) => {
        localStorage.setItem(
          key,
          JSON.stringify({ version: 1, exercises: { [id]: { passes: 0, bestScore: 0, attempts: 1 } }, sessions: [] }),
        );
      },
      [PROGRESS_KEY, exerciseId],
    );
    await page.reload();
    await expect(page.locator('#progress-backup')).toBeVisible();

    // Importing the backup asks for confirmation before writing.
    await page.locator('#backup-import').setInputFiles({
      name: exported.filename,
      mimeType: 'application/json',
      buffer: Buffer.from(exported.text),
    });
    const confirm = page.getByRole('group', { name: 'Confirm backup restore' });
    await expect(confirm).toBeVisible();
    // Still not written before confirming.
    expect(
      await page.evaluate(([key, id]) => {
        const raw = localStorage.getItem(key) as string;
        return JSON.parse(raw).exercises[id]?.passes;
      }, [PROGRESS_KEY, exerciseId]),
    ).toBe(0);
    await confirm.getByRole('button', { name: 'Restore backup' }).click();
    await expect(page.getByText(/Restored \d+ sections? from a backup/)).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(([key, id]) => {
          const raw = localStorage.getItem(key) as string;
          return JSON.parse(raw).exercises[id]?.passes;
        }, [PROGRESS_KEY, exerciseId]),
      )
      .toBe(1);

    // The safety copy lets the user undo the restore.
    await page.getByRole('button', { name: 'Undo last restore' }).click();
    const undo = page.getByRole('group', { name: 'Confirm undo restore' });
    await undo.getByRole('button', { name: 'Restore safety copy' }).click();
    await expect
      .poll(() =>
        page.evaluate(([key, id]) => {
          const raw = localStorage.getItem(key) as string;
          return JSON.parse(raw).exercises[id]?.passes;
        }, [PROGRESS_KEY, exerciseId]),
      )
      .toBe(0);
  });

  test('plays a piece with the on-screen keys to a clean pass and unlocks the next piece', async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto('/#practice');
    await expect(page.getByRole('heading', { name: /Two hands, one step at a time/ })).toBeVisible();
    const selectedId = await page
      .locator('.exercise-card[data-selected="true"]')
      .first()
      .getAttribute('data-exercise-id');
    if (!selectedId) throw new Error('No selected piece found');
    expect(selectedId).toBe('step-by-step');
    const nextCard = page.locator('.exercise-card[data-exercise-id="rocking-fifths"]');
    await expect(nextCard).toHaveAttribute('data-locked', 'true');

    // Seed the first clean pass so the played pass is the one that unlocks
    // the next core piece; this keeps the test to one full playthrough.
    await page.evaluate(([key, id]) => {
      localStorage.setItem(
        key,
        JSON.stringify({
          version: 1,
          exercises: {
            [id]: {
              passes: 1,
              bestScore: 96,
              bestLeft: 96,
              bestRight: 96,
              attempts: 1,
              lastPlayedAt: 1_700_000_000_000,
              reviewStage: 0,
              reviewDueAt: null,
              lastCleanAt: 1_700_000_000_000,
            },
          },
          sessions: [],
          runs: {},
        }),
      );
    }, [PROGRESS_KEY, selectedId]);
    await page.reload();

    const player = page.locator('.player');
    await expect(player).toHaveAttribute('data-phase', 'idle');
    await expect(page.locator('#piece-title')).toHaveText('Step by step');
    await page.locator('.player-start').click();
    await expect(player).toHaveAttribute('data-phase', 'playing');
    await playActiveGroupsWithKeys(page);

    const result = page.locator('.run-result');
    await expect(player).toHaveAttribute('data-phase', 'complete');
    await expect(result).toHaveAttribute('data-clean', 'true');
    await expect(result).toContainText('Mastered');
    await expect(result).toContainText('Rocking fifths');
    await expect(result).toContainText('is unlocked');
    await expect(nextCard).toHaveAttribute('data-locked', 'false');
    await expect
      .poll(() =>
        page.evaluate(([key, id]) => {
          const raw = localStorage.getItem(key);
          return raw ? JSON.parse(raw).exercises[id]?.passes : null;
        }, [PROGRESS_KEY, selectedId]),
      )
      .toBe(2);
  });

  test('finishes a Focus block break and block transition on the session clock', async ({ page }) => {
    await page.clock.install({ time: new Date('2027-01-01T10:00:00.000Z') });
    await page.goto('/#focus');
    await expect(page.getByRole('heading', { name: /A short, shaped session/ })).toBeVisible();
    await page.getByRole('button', { name: 'Start focus session' }).click();
    const bar = page.locator('.session-bar');
    await expect(bar).toHaveAttribute('data-stage', 'running');
    await expect(bar).toContainText('Block 1 of 3');
    await expect(bar.getByRole('timer')).toBeVisible();

    // 10 minutes: the warm-up is 15% = 90 s. Finish it on the session clock.
    await page.clock.fastForward(91_000);
    await expect(bar).toHaveAttribute('data-stage', 'break');
    await expect(page.getByRole('heading', { name: 'Breathe for a minute' })).toBeVisible();

    // The 60-second break ends automatically into the next block.
    await page.clock.fastForward(61_000);
    await expect(bar).toHaveAttribute('data-stage', 'running');
    await expect(bar).toContainText('Block 2 of 3');
    await expect(page.locator('#focus-run-title')).toContainText('Step by step');

    await page.getByRole('button', { name: 'End session' }).click();
    await expect(page.getByRole('heading', { name: 'Session ended early' })).toBeVisible();
    // The two blocks that ran are summarised; the unplayed free block is not.
    await expect(page.locator('.summary-block')).toHaveCount(2);
    await expect
      .poll(async () => {
        const stored = await storedFocusSessions(page);
        return { ids: stored.ids.length, drafts: await page.evaluate(() => localStorage.getItem('tandem.focus-draft.v1') === null) };
      })
      .toEqual({ ids: 1, drafts: true });
  });

  test('imports MIDI and compressed MusicXML scores into My music', async ({ page }) => {
    await openPracticeMyMusic(page);
    await expect(page.getByText('Nothing in My music yet')).toBeVisible();

    await page.locator('#score-import').setInputFiles(fixture('format0.mid'));
    let dialog = page.getByRole('dialog', { name: 'Preview & save' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Save to My music' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('.import-item .exercise-card-title')).toHaveText('MIDI Fixture');

    await page.locator('#score-import').setInputFiles(fixture('two-staff.mxl'));
    dialog = page.getByRole('dialog', { name: 'Preview & save' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Save to My music' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('.import-item .exercise-card-title')).toHaveCount(2);
    // Newest imports are listed first.
    await expect(page.locator('.import-item .exercise-card-title').nth(0)).toHaveText('Fixture Waltz');
    await expect(page.locator('.import-item .exercise-card-title').nth(1)).toHaveText('MIDI Fixture');

    // Both survive a reload from local storage.
    await page.reload();
    await page.locator('#unit-tab-mymusic').click();
    await expect(page.locator('.import-item .exercise-card-title')).toHaveCount(2);
    await expect(page.locator('.import-item .exercise-card-title').first()).toHaveText('Fixture Waltz');
  });

  test('downloads privacy-preserving diagnostics without practise data', async ({ page }) => {
    await openPracticeMyMusic(page);
    await page.locator('#score-import').setInputFiles(fixture('two-staff.musicxml'));
    await page.getByRole('dialog', { name: 'Preview & save' }).getByRole('button', { name: 'Save to My music' }).click();
    await expect(page.locator('.import-item .exercise-card-title')).toHaveText('Fixture Waltz');

    await page.goto('/#progress');
    await expect(page.getByRole('heading', { name: /What you’ve built, kept locally/ })).toBeVisible();

    // Force a real failure (invalid backup import) and confirm it survives a
    // reload before the user downloads diagnostics.
    await page.locator('#backup-import').setInputFiles({
      name: 'broken.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{not json'),
    });
    await expect(page.getByRole('alert')).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: /What you’ve built, kept locally/ })).toBeVisible();

    const report = await downloadJson(page, 'Download diagnostics');
    expect(report.filename).toMatch(/^tandem-diagnostics-.*\.json$/);
    const parsed = JSON.parse(report.text);
    expect(parsed.schema).toBe(1);
    expect(Object.keys(parsed).sort()).toEqual([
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
    expect(report.text).not.toContain('Fixture Waltz');
    expect(report.text).not.toContain('TandemMidi');
    expect(report.text).not.toContain('broken.json');
    expect(parsed.storage.available).toBe(true);
    expect(parsed.errorCategories).toContainEqual(
      expect.objectContaining({ category: 'backup' }),
    );
  });

  test('recovers an active focus session exactly once after a reload', async ({ page }) => {
    await startFocusSession(page);
    await page.waitForTimeout(350);

    await page.reload();
    await expect
      .poll(async () => {
        const state = await storedFocusSessions(page);
        return {
          summaryCount: state.summaryCount,
          total: state.ids.length,
          unique: new Set(state.ids).size,
        };
      })
      .toEqual({ summaryCount: 1, total: 1, unique: 1 });
    expect(await page.evaluate(() => localStorage.getItem('tandem.focus-draft.v1'))).toBeNull();

    // A second launch must not count the recovered session again.
    await page.reload();
    await expect
      .poll(async () => {
        const state = await storedFocusSessions(page);
        return {
          summaryCount: state.summaryCount,
          total: state.ids.length,
          unique: new Set(state.ids).size,
        };
      })
      .toEqual({ summaryCount: 1, total: 1, unique: 1 });
  });

  test('recovers an active focus session after the tab is closed', async ({ page, context }) => {
    await startFocusSession(page);
    await page.waitForTimeout(350);
    await page.close({ runBeforeUnload: true });

    const reopened = await context.newPage();
    await reopened.goto('/#progress');
    await expect
      .poll(async () => {
        const state = await storedFocusSessions(reopened);
        return {
          summaryCount: state.summaryCount,
          total: state.ids.length,
          unique: new Set(state.ids).size,
        };
      })
      .toEqual({ summaryCount: 1, total: 1, unique: 1 });
  });

  test('loads offline after the production service worker caches the app', async ({ page, context }) => {
    await page.goto('/');
    await expect(page.locator('#hero-title')).toBeVisible();
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    // The first page load registers the worker; a reload lets it take control.
    await page.reload();
    await expect
      .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
      .toBe(true);
    const cacheNames = await page.evaluate(() => caches.keys());
    expect(cacheNames.some((name) => name.startsWith('tandem-precache-'))).toBe(true);

    await context.setOffline(true);
    await page.reload();
    await expect(page.locator('#hero-title')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Tandem home' })).toBeVisible();

    // Cached route chunks also open offline.
    await page.getByRole('link', { name: 'Practise', exact: true }).click();
    await expect(page.getByRole('heading', { name: /Two hands, one step at a time/ })).toBeVisible();
    await context.setOffline(false);
  });

  test('falls back to the precached shell when a navigation never responds', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.locator('#hero-title')).toBeVisible();
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    await expect
      .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
      .toBe(true);

    // The preview server's /stalled-navigation endpoint accepts the request and
    // never answers: the service worker must time out and serve index.html.
    await page.goto('/stalled-navigation', { waitUntil: 'domcontentloaded', timeout: 15_000 });
    await expect(page.locator('#hero-title')).toBeVisible();
  });
});
