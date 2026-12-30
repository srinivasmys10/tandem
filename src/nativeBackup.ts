import { registerPlugin } from '@capacitor/core';
import { isNativeIos } from './platform';

/**
 * JS bridge to `TandemBackupPlugin.swift`, used to open the iOS share sheet for
 * backup exports instead of relying on an anchor download inside the web view.
 */
export interface NativeBackupPlugin {
  shareBackup(options: { filename: string; content: string }): Promise<{ completed?: boolean }>;
}

const NativeBackup = registerPlugin<NativeBackupPlugin>('TandemBackup');

/** True when the share sheet completed, false when cancelled, null if unavailable. */
export async function shareBackupNatively(
  filename: string,
  content: string,
): Promise<boolean | null> {
  if (!isNativeIos()) return null;
  try {
    const result = await NativeBackup.shareBackup({ filename, content });
    return result?.completed !== false;
  } catch {
    // Older builds may not include the plugin; let the caller fall back.
    return null;
  }
}
