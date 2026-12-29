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

installChunkLoadRecovery();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
