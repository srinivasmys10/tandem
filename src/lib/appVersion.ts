/** Build version injected by Vite, or "unknown" outside a bundled build. */
export function appBuildVersion(): string {
  try {
    return typeof __APP_VERSION__ === 'string' && __APP_VERSION__.trim() !== ''
      ? __APP_VERSION__
      : 'unknown';
  } catch {
    return 'unknown';
  }
}
