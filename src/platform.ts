import { Capacitor } from '@capacitor/core';

/**
 * True only inside the Capacitor iPad wrapper. Every desktop and mobile
 * browser — including iPad Safari — returns false and keeps the Web MIDI copy.
 */
export function isNativeIos(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios';
  } catch {
    return false;
  }
}
