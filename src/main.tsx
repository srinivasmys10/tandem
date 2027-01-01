import { StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import '@fontsource-variable/bricolage-grotesque/standard.css';
import '@fontsource-variable/archivo/wdth.css';
import './styles/tokens.css';
import './styles/app.css';
import './styles/keyboard.css';
import './styles/panels.css';
import './styles/practice.css';
import './styles/focus.css';
import './styles/progress.css';
import App from './App';
import { installChunkLoadRecovery } from './pwa';
import { flushSessionHistory } from './state/progress';
import { finalizeFocusDraft } from './state/focusDraft';
import { recoverInterruptedRestore } from './state/backup/safety';
import { StartupRecoveryScreen } from './state/backup/startupRecovery';
import { recordErrorCategory } from './lib/errorLog';

installChunkLoadRecovery();

function mountApp(root: Root): void {
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
  // Recover a focus session saved when the tab was reloaded or closed, then
  // move any legacy or pending localStorage sessions into IndexedDB.
  void finalizeFocusDraft()
    .catch(() => undefined)
    .then(() => flushSessionHistory())
    .catch(() => undefined);
}

async function boot(): Promise<void> {
  const rootElement = document.getElementById('root')!;
  const root = createRoot(rootElement);
  // Roll back a restore/undo that was interrupted by a crash before any store
  // reads the half-written state. A failure blocks the app behind an explicit
  // recovery screen so nothing writes over data that still needs recovery.
  try {
    await recoverInterruptedRestore();
  } catch (error) {
    recordErrorCategory('backup');
    root.render(
      <StrictMode>
        <StartupRecoveryScreen error={error} onRecovered={() => mountApp(root)} />
      </StrictMode>,
    );
    return;
  }
  mountApp(root);
}

void boot();
