import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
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

installChunkLoadRecovery();

async function boot(): Promise<void> {
  // Roll back a restore/undo that was interrupted by a crash before any store
  // reads the half-written state.
  await recoverInterruptedRestore().catch(() => undefined);
  createRoot(document.getElementById('root')!).render(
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

void boot();
