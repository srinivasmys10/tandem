import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Tandem iPad wrapper (Stage 5).
 *
 * `webDir` is the production Vite build. The custom CoreMIDI plugin lives in
 * `ios/App/App/TandemMidiPlugin.swift` (local, no third-party plugin needed).
 * Everything else — MIDI parsing, scoring, curriculum, progress — is the same
 * web code that runs in the browser.
 */
const config: CapacitorConfig = {
  appId: 'app.tandem.practice',
  appName: 'Tandem',
  webDir: 'dist',
  ios: {
    contentInset: 'never',
    backgroundColor: '#101612',
    preferredContentMode: 'desktop',
    allowsLinkPreview: false,
  },
  server: {
    androidScheme: 'https',
  },
};

export default config;
