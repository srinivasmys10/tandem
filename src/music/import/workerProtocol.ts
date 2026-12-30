import type { ParsedScore } from './model';

/** Messages exchanged with the score-import Web Worker. */
export interface ImportWorkerRequest {
  id: number;
  fileName: string;
  buffer: ArrayBuffer;
}

export type ImportWorkerResponse =
  | { id: number; ok: true; parsed: ParsedScore }
  | { id: number; ok: false; error: string };
