import { Unzip, UnzipInflate } from 'fflate';

export interface RawUnpackedZipEntry {
  archivePath: string;
  fileName: string;
  mimeType: string;
  kind: 'image' | 'pdf' | 'text';
  sourceArchive: string;
  bytes: Uint8Array;
}

export interface SkippedZipEntry {
  fileName: string;
  reason: string;
}

export const BROWSER_ZIP_LIMITS = {
  maxDepth: 3,
  maxEntries: 100,
  maxTotalUncompressedBytes: 90 * 1024 * 1024,
  maxSingleImageBytes: 20 * 1024 * 1024,
  maxDocBytes: 25 * 1024 * 1024,
  maxTextBytes: 10 * 1024 * 1024,
  maxCompressionRatio: 120,
} as const;

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif',
};

const DOC_MIME_BY_EXT: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
  txt: 'text/plain',
};

function getExtLower(name: string): string {
  const clean = name.trim().toLowerCase();
  const dot = clean.lastIndexOf('.');
  if (dot < 0 || dot === clean.length - 1) return '';
  return clean.slice(dot + 1);
}

function startsWithBytes(buf: Uint8Array, prefix: number[], offset = 0): boolean {
  if (buf.length < offset + prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (buf[offset + i] !== prefix[i]) return false;
  }
  return true;
}

function asciiAt(buf: Uint8Array, offset: number, length: number): string {
  if (buf.length < offset + length) return '';
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(buf[offset + i]);
  }
  return out;
}

function sanitizeZipEntryPath(
  rawPath: string
): { safe: true; cleanPath: string; ignore: boolean } | { safe: false } {
  if (!rawPath || rawPath.includes('\0')) return { safe: false };
  const normalized = rawPath.replace(/\\/g, '/').trim();
  if (!normalized) return { safe: false };
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) return { safe: false };

  const segments = normalized.split('/').filter((s) => s.length > 0 && s !== '.');
  if (segments.some((s) => s === '..')) return { safe: false };
  if (normalized.endsWith('/') || segments.length === 0) {
    return { safe: true, cleanPath: '', ignore: true };
  }

  const base = segments[segments.length - 1];
  if (
    segments[0] === '__MACOSX' ||
    base === '.DS_Store' ||
    base === 'Thumbs.db' ||
    base === 'desktop.ini' ||
    base.startsWith('._')
  ) {
    return { safe: true, cleanPath: base, ignore: true };
  }

  const cleanPath = segments
    .join('/')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .slice(0, 180);
  return { safe: true, cleanPath: cleanPath || base, ignore: false };
}

function concatChunks(chunks: Uint8Array[], totalLength: number): Uint8Array {
  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

function compareArchivePaths(a: string, b: string): number {
  const cmp = a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
  if (cmp !== 0) return cmp;
  return a < b ? -1 : a > b ? 1 : 0;
}

function readZipEntriesSafely(params: {
  zipBytes: Uint8Array;
  maxSingleEntryBytes: number;
  tracker: { totalEntries: number; totalUncompressedBytes: number };
  skipped: SkippedZipEntry[];
}): Array<{ path: string; bytes: Uint8Array }> {
  const { zipBytes, maxSingleEntryBytes, tracker, skipped } = params;
  const rawEntries: Array<{ path: string; bytes: Uint8Array }> = [];
  let fatalMessage: string | null = null;

  const unzip = new Unzip((file) => {
    if (fatalMessage) return;
    const pathCheck = sanitizeZipEntryPath(file.name);
    if (!pathCheck.safe) {
      fatalMessage = `Blocked unsafe archive path: ${file.name}`;
      return;
    }
    if (pathCheck.ignore) return;

    tracker.totalEntries += 1;
    if (tracker.totalEntries > BROWSER_ZIP_LIMITS.maxEntries) {
      fatalMessage = `Archive exceeds maximum allowed entry count (${BROWSER_ZIP_LIMITS.maxEntries}).`;
      return;
    }

    if (typeof file.originalSize === 'number') {
      if (file.originalSize > maxSingleEntryBytes) {
        skipped.push({
          fileName: pathCheck.cleanPath,
          reason: `Exceeds maximum allowed entry size.`,
        });
        return;
      }
      if (
        tracker.totalUncompressedBytes + file.originalSize >
        BROWSER_ZIP_LIMITS.maxTotalUncompressedBytes
      ) {
        fatalMessage = 'Archive uncompressed size exceeds safety limit.';
        return;
      }
    }

    const chunks: Uint8Array[] = [];
    let entryBytes = 0;

    file.ondata = (err, data, final) => {
      if (fatalMessage) return;
      if (err) {
        fatalMessage = `Corrupted archive entry: ${pathCheck.cleanPath}`;
        return;
      }
      if (data && data.byteLength > 0) {
        entryBytes += data.byteLength;
        tracker.totalUncompressedBytes += data.byteLength;
        if (tracker.totalUncompressedBytes > BROWSER_ZIP_LIMITS.maxTotalUncompressedBytes) {
          fatalMessage = 'Archive uncompressed size exceeds safety limit.';
          return;
        }
        if (entryBytes > maxSingleEntryBytes) {
          fatalMessage = `Archive entry "${pathCheck.cleanPath}" exceeds maximum size limit.`;
          return;
        }
        if (
          typeof file.size === 'number' &&
          file.size > 0 &&
          entryBytes > 2 * 1024 * 1024 &&
          entryBytes / file.size > BROWSER_ZIP_LIMITS.maxCompressionRatio
        ) {
          fatalMessage = 'Archive entry rejected due to suspicious compression ratio.';
          return;
        }
        chunks.push(data);
      }

      if (final && !fatalMessage) {
        rawEntries.push({
          path: pathCheck.cleanPath,
          bytes: concatChunks(chunks, entryBytes),
        });
      }
    };

    file.start();
  });

  unzip.register(UnzipInflate);
  try {
    unzip.push(zipBytes, true);
  } catch (err) {
    if (fatalMessage) throw new Error(fatalMessage);
    throw new Error(err instanceof Error ? `Invalid ZIP archive: ${err.message}` : 'Invalid ZIP archive.');
  }

  if (fatalMessage) throw new Error(fatalMessage);

  rawEntries.sort((a, b) => compareArchivePaths(a.path, b.path));
  return rawEntries;
}

function validateEntryBytes(
  entryPath: string,
  bytes: Uint8Array,
  maxPdfBytes: number
):
  | { ok: true; category: 'zip' }
  | { ok: true; category: 'file'; mimeType: string; kind: 'image' | 'pdf' | 'text' }
  | { ok: false; reason: string } {
  const ext = getExtLower(entryPath);
  if (!ext) return { ok: false, reason: 'Missing file extension.' };
  if (bytes.byteLength <= 0) return { ok: false, reason: 'Empty file.' };

  if (ext === 'zip') {
    if (bytes.byteLength > maxPdfBytes) {
      return { ok: false, reason: 'Nested ZIP exceeds configured size limit.' };
    }
    const isZip =
      startsWithBytes(bytes, [0x50, 0x4b, 0x03, 0x04]) ||
      startsWithBytes(bytes, [0x50, 0x4b, 0x05, 0x06]);
    if (!isZip) return { ok: false, reason: 'Invalid nested ZIP header.' };
    return { ok: true, category: 'zip' };
  }

  if (Object.hasOwn(IMAGE_MIME_BY_EXT, ext)) {
    if (bytes.byteLength > BROWSER_ZIP_LIMITS.maxSingleImageBytes) {
      return { ok: false, reason: 'Image exceeds 20 MB limit.' };
    }
    return { ok: true, category: 'file', mimeType: IMAGE_MIME_BY_EXT[ext], kind: 'image' };
  }

  if (ext === 'pdf') {
    if (bytes.byteLength > maxPdfBytes) {
      return { ok: false, reason: 'PDF exceeds configured size limit.' };
    }
    const probe = asciiAt(bytes, 0, Math.min(32, bytes.byteLength));
    if (!probe.includes('%PDF-')) return { ok: false, reason: 'Invalid PDF header.' };
    return { ok: true, category: 'file', mimeType: 'application/pdf', kind: 'pdf' };
  }

  if (Object.hasOwn(DOC_MIME_BY_EXT, ext)) {
    const maxAllowed =
      ext === 'csv' || ext === 'txt' ? BROWSER_ZIP_LIMITS.maxTextBytes : BROWSER_ZIP_LIMITS.maxDocBytes;
    if (bytes.byteLength > maxAllowed) {
      return { ok: false, reason: `File exceeds size limit.` };
    }
    return { ok: true, category: 'file', mimeType: DOC_MIME_BY_EXT[ext], kind: 'text' };
  }

  return { ok: false, reason: `Unsupported file type (.${ext}).` };
}

/**
 * Unpacks a ZIP (and nested ZIPs up to depth 3) deterministically in archive-path order.
 * Shared by the browser Web Worker and fallback / test environments.
 */
export function unpackZipBytes(params: {
  zipBytes: Uint8Array;
  archiveName: string;
  maxPdfBytes: number;
  depth?: number;
  prefixPath?: string;
  tracker?: { totalEntries: number; totalUncompressedBytes: number };
}): { entries: RawUnpackedZipEntry[]; skipped: SkippedZipEntry[] } {
  const {
    zipBytes,
    archiveName,
    maxPdfBytes,
    depth = 1,
    prefixPath = '',
    tracker = { totalEntries: 0, totalUncompressedBytes: 0 },
  } = params;

  if (depth > BROWSER_ZIP_LIMITS.maxDepth) {
    return {
      entries: [],
      skipped: [
        {
          fileName: archiveName,
          reason: `Nested ZIP depth limit (${BROWSER_ZIP_LIMITS.maxDepth}) exceeded.`,
        },
      ],
    };
  }

  const skipped: SkippedZipEntry[] = [];
  const rawEntries = readZipEntriesSafely({
    zipBytes,
    maxSingleEntryBytes: Math.max(maxPdfBytes, BROWSER_ZIP_LIMITS.maxSingleImageBytes),
    tracker,
    skipped,
  });

  const entries: RawUnpackedZipEntry[] = [];
  for (const raw of rawEntries) {
    const fullArchivePath = prefixPath ? `${prefixPath}/${raw.path}` : raw.path;
    const check = validateEntryBytes(raw.path, raw.bytes, maxPdfBytes);
    if (!check.ok) {
      skipped.push({ fileName: fullArchivePath, reason: check.reason });
      continue;
    }

    if (check.category === 'zip') {
      const nested = unpackZipBytes({
        zipBytes: raw.bytes,
        archiveName: `${archiveName}/${raw.path}`,
        maxPdfBytes,
        depth: depth + 1,
        prefixPath: fullArchivePath,
        tracker,
      });
      entries.push(...nested.entries);
      skipped.push(...nested.skipped);
      continue;
    }

    entries.push({
      archivePath: fullArchivePath,
      fileName: raw.path,
      mimeType: check.mimeType,
      kind: check.kind,
      sourceArchive: archiveName,
      bytes: raw.bytes,
    });
  }

  entries.sort((a, b) => compareArchivePaths(a.archivePath, b.archivePath));
  return { entries, skipped };
}
