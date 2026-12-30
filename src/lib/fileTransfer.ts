import { isNativeIos } from '../platform';
import { shareBackupNatively } from '../nativeBackup';

export type FileTransferMethod = 'download' | 'web-share' | 'native-share' | 'cancelled';

function isIosBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent ?? '';
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  // iPadOS 13+ reports a Mac desktop user agent but exposes touch points.
  return /Macintosh/.test(ua) && (navigator.maxTouchPoints ?? 0) > 1;
}

/** Returns true when shared, false when the user cancelled, null if unsupported. */
async function shareWithWebShare(
  filename: string,
  content: string,
  mimeType: string,
): Promise<boolean | null> {
  if (typeof navigator === 'undefined' || typeof File === 'undefined') return null;
  const { share, canShare } = navigator as Navigator & {
    share?: (data: ShareData) => Promise<void>;
    canShare?: (data: ShareData) => boolean;
  };
  if (typeof share !== 'function' || typeof canShare !== 'function') return null;
  const file = new File([content], filename, { type: mimeType });
  try {
    if (!canShare.call(navigator, { files: [file] })) return null;
  } catch {
    return null;
  }
  try {
    await share.call(navigator, { files: [file], title: filename });
    return true;
  } catch (error) {
    if (typeof DOMException !== 'undefined' && error instanceof DOMException && error.name === 'AbortError') {
      return false;
    }
    // NotAllowedError and similar mean this browser refused Web Share; the
    // caller can still fall back to a download.
    return null;
  }
}

function downloadInBrowser(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Saves a text file: native share sheet in the iPad wrapper, Web Share on iOS
 * browsers, or a normal browser download elsewhere.
 */
export async function saveTextFile(
  filename: string,
  content: string,
  mimeType: string,
): Promise<FileTransferMethod> {
  const native = await shareBackupNatively(filename, content);
  if (native === true) return 'native-share';
  if (native === false) return 'cancelled';

  if (isIosBrowser()) {
    const webShare = await shareWithWebShare(filename, content, mimeType);
    if (webShare === true) return 'web-share';
    if (webShare === false) return 'cancelled';
  }

  if (isNativeIos()) {
    // Never claim an anchor download worked inside the iPad web view.
    throw new Error('Tandem couldn’t open the share sheet. Update the app, then try again.');
  }

  downloadInBrowser(filename, content, mimeType);
  return 'download';
}
