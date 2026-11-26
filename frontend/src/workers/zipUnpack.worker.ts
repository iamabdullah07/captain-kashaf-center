import { unpackZipBytes, type SkippedZipEntry } from '../lib/zipCore';

export interface ZipWorkerRequest {
  id: string;
  archiveName: string;
  maxPdfBytes: number;
  zipBuffer: ArrayBuffer;
}

export interface ZipWorkerEntryTransfer {
  archivePath: string;
  fileName: string;
  mimeType: string;
  kind: 'image' | 'pdf' | 'text';
  sourceArchive: string;
  buffer: ArrayBuffer;
}

export interface ZipWorkerResponse {
  id: string;
  ok: true;
  entries: ZipWorkerEntryTransfer[];
  skipped: SkippedZipEntry[];
}

export interface ZipWorkerErrorResponse {
  id: string;
  ok: false;
  error: string;
}

const workerScope = self as unknown as {
  onmessage: ((ev: MessageEvent<ZipWorkerRequest>) => void) | null;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
};

workerScope.onmessage = (ev: MessageEvent<ZipWorkerRequest>) => {
  const { id, archiveName, maxPdfBytes, zipBuffer } = ev.data;
  try {
    const res = unpackZipBytes({
      zipBytes: new Uint8Array(zipBuffer),
      archiveName,
      maxPdfBytes,
    });
    const transferables: ArrayBuffer[] = [];
    const entries: ZipWorkerEntryTransfer[] = res.entries.map((entry) => {
      const copy = new Uint8Array(entry.bytes.byteLength);
      copy.set(entry.bytes);
      const buffer = copy.buffer as ArrayBuffer;
      transferables.push(buffer);
      return {
        archivePath: entry.archivePath,
        fileName: entry.fileName,
        mimeType: entry.mimeType,
        kind: entry.kind,
        sourceArchive: entry.sourceArchive,
        buffer,
      };
    });

    const msg: ZipWorkerResponse = {
      id,
      ok: true,
      entries,
      skipped: res.skipped,
    };
    workerScope.postMessage(msg, transferables);
  } catch (err) {
    const msg: ZipWorkerErrorResponse = {
      id,
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to unpack ZIP archive.',
    };
    workerScope.postMessage(msg);
  }
};
