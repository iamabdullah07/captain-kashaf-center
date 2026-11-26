import { unpackZipBytes, type SkippedZipEntry } from './zipCore';
import type {
  ZipWorkerErrorResponse,
  ZipWorkerRequest,
  ZipWorkerResponse,
} from '../workers/zipUnpack.worker';

export interface UnpackedBrowserZipFile {
  archivePath: string;
  file: File;
  kind: 'image' | 'pdf' | 'text';
  sourceArchive: string;
}

export interface UnpackZipBrowserResult {
  entries: UnpackedBrowserZipFile[];
  skipped: SkippedZipEntry[];
}

function toBrowserFile(entry: {
  fileName: string;
  mimeType: string;
  buffer: ArrayBuffer | Uint8Array;
}): File {
  const baseName = entry.fileName.split('/').pop() || entry.fileName;
  const payload =
    entry.buffer instanceof Uint8Array
      ? (entry.buffer.slice().buffer as ArrayBuffer)
      : entry.buffer;
  return new File([payload], baseName, { type: entry.mimeType });
}

/**
 * Unpacks a ZIP archive off the UI thread using a Web Worker when available,
 * falling back to synchronous unpacking in environments without Web Workers.
 * Entries are always returned in deterministic archive-path order.
 */
export async function unpackZipInBrowser(
  file: File,
  maxPdfMb = 50
): Promise<UnpackZipBrowserResult> {
  const maxPdfBytes = Math.max(5, maxPdfMb) * 1024 * 1024;
  const zipBuffer = await file.arrayBuffer();

  if (typeof Worker === 'undefined') {
    const res = unpackZipBytes({
      zipBytes: new Uint8Array(zipBuffer),
      archiveName: file.name,
      maxPdfBytes,
    });
    return {
      entries: res.entries.map((entry) => ({
        archivePath: entry.archivePath,
        file: toBrowserFile({
          fileName: entry.fileName,
          mimeType: entry.mimeType,
          buffer: entry.bytes,
        }),
        kind: entry.kind,
        sourceArchive: entry.sourceArchive,
      })),
      skipped: res.skipped,
    };
  }

  return await new Promise<UnpackZipBrowserResult>((resolve, reject) => {
    const worker = new Worker(new URL('../workers/zipUnpack.worker.ts', import.meta.url), {
      type: 'module',
    });
    const reqId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `zip-${Date.now()}-${Math.random()}`;

    const cleanup = () => {
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
    };

    worker.onmessage = (ev: MessageEvent<ZipWorkerResponse | ZipWorkerErrorResponse>) => {
      if (ev.data.id !== reqId) return;
      cleanup();
      if (!ev.data.ok) {
        reject(new Error(ev.data.error));
        return;
      }
      resolve({
        entries: ev.data.entries.map((entry) => ({
          archivePath: entry.archivePath,
          file: toBrowserFile({
            fileName: entry.fileName,
            mimeType: entry.mimeType,
            buffer: entry.buffer,
          }),
          kind: entry.kind,
          sourceArchive: entry.sourceArchive,
        })),
        skipped: ev.data.skipped,
      });
    };

    worker.onerror = (err) => {
      cleanup();
      reject(new Error(err.message || 'ZIP unpacking failed in Web Worker.'));
    };

    const req: ZipWorkerRequest = {
      id: reqId,
      archiveName: file.name,
      maxPdfBytes,
      zipBuffer,
    };
    worker.postMessage(req, [zipBuffer]);
  });
}
