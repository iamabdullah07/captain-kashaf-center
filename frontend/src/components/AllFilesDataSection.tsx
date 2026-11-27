import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  FileArchive,
  FileText,
  GitMerge,
  KeyRound,
  Loader2,
  Pencil,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  extractApi,
  type ExtractConfigResponse,
  type ExtractedIdType,
  type GeminiModelOption,
  type PublicKeyQuotaSnapshot,
} from '../lib/api';
import {
  applyManualEditNormalization,
  buildExtractDedupSummary,
  deduplicateRowsById,
  DEFAULT_GEMINI_MODELS,
  formatCellCopyValue,
  formatColumnCopyText,
  formatCompactTokenCount,
  formatElapsedTimer,
  formatRowCopyText,
  getQuotaTubeTone,
  getShortModelBadge,
  loadExtractModelPrefs,
  saveExtractModelPrefs,
  type DuplicateIdRemoval,
  type ExtractTableRow,
} from '../lib/extractHelpers';
import {
  applyVerifiedExtractionResult,
  buildExtractionCacheKey,
  computeFileSha256Hex,
  createConcurrencyLimiter,
  DEFAULT_EXTRACTION_CONCURRENCY,
  mergeExtractRows,
  resolveExtractionConcurrency,
  runSingleJobWithRetry,
  verifyBatchIntegrity,
  type IntegrityCheckResult,
  type SessionExtractionCache,
} from '../lib/extractQueue';
import { EXTRACT_UPLOAD_RULES, formatBytes, validateExtractFile } from '../lib/fileCheck';
import {
  clearPdfRenderCache,
  isDisplayableImageMime,
  optimizeImageForExtraction,
  preparePdfExtractionPages,
} from '../lib/pdfClient';
import { unpackZipInBrowser } from '../lib/zipClient';

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

interface PreparedJob {
  jobId: string;
  displayOrder: number;
  parentFileId: string;
  parentFileName: string;
  archivePath: string | null;
  sourceArchive?: string;
  pageNumber: number | null;
  kind: 'image' | 'pdf' | 'text';
  file: File;
  contentSha256: string;
  thumbnailUrl: string | null;
}

interface ExtractTableState {
  rows: ExtractTableRow[];
  totalUploadedCount: number;
  removedDuplicates: DuplicateIdRemoval[];
}

const EMPTY_TABLE_STATE: ExtractTableState = {
  rows: [],
  totalUploadedCount: 0,
  removedDuplicates: [],
};

function applyRowsUpdateWithDedup(
  prev: ExtractTableState,
  nextRows: ExtractTableRow[],
  extraUploadedDelta = 0
): ExtractTableState {
  const { keptRows, removedDuplicates: newlyRemoved } = deduplicateRowsById(nextRows);
  if (newlyRemoved.length === 0) {
    return {
      rows: keptRows,
      totalUploadedCount: prev.totalUploadedCount + extraUploadedDelta,
      removedDuplicates: prev.removedDuplicates,
    };
  }
  const seenRemovedIds = new Set(prev.removedDuplicates.map((d) => d.rowId));
  const appended = newlyRemoved.filter((d) => !seenRemovedIds.has(d.rowId));
  return {
    rows: keptRows,
    totalUploadedCount: prev.totalUploadedCount + extraUploadedDelta,
    removedDuplicates: appended.length > 0 ? [...prev.removedDuplicates, ...appended] : prev.removedDuplicates,
  };
}

export function AllFilesDataSection() {
  const [config, setConfig] = useState<ExtractConfigResponse>({
    ok: true,
    maxPdfMb: 50,
    concurrency: DEFAULT_EXTRACTION_CONCURRENCY,
    effectiveConcurrency: DEFAULT_EXTRACTION_CONCURRENCY,
    inlineThresholdMb: 4,
    activeKeyCount: 0,
    wordToPdfEnabled: false,
    models: [...DEFAULT_GEMINI_MODELS],
  });
  const [configLoaded, setConfigLoaded] = useState(false);
  const [quota, setQuota] = useState<PublicKeyQuotaSnapshot | null>(null);

  const initialPrefs = useMemo(() => loadExtractModelPrefs(), []);
  const [selectedModel, setSelectedModel] = useState<string>(initialPrefs.selectedModel);
  const [allowFallback, setAllowFallback] = useState<boolean>(initialPrefs.allowFallback);

  const [tableState, setTableState] = useState<ExtractTableState>(EMPTY_TABLE_STATE);
  const rows = tableState.rows;
  const [selectedMergeIds, setSelectedMergeIds] = useState<Set<string>>(() => new Set());
  const [preparingBatch, setPreparingBatch] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [integrityWarning, setIntegrityWarning] = useState<string | null>(null);
  const [skippedNotices, setSkippedNotices] = useState<string[]>([]);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [tickNow, setTickNow] = useState<number>(() => Date.now());
  const [batchStartedAt, setBatchStartedAt] = useState<number | null>(null);
  const [batchFinishedAt, setBatchFinishedAt] = useState<number | null>(null);

  // Modals / confirmations
  const [editingRow, setEditingRow] = useState<ExtractTableRow | null>(null);
  const [editName, setEditName] = useState('');
  const [editIdNumber, setEditIdNumber] = useState('');
  const [editIdType, setEditIdType] = useState<ExtractedIdType | ''>('');
  const [editNationality, setEditNationality] = useState('');

  const [deleteConfirmRow, setDeleteConfirmRow] = useState<ExtractTableRow | null>(null);
  const [reextractConfirm, setReextractConfirm] = useState<{
    row: ExtractTableRow;
    tryNextModel: boolean;
  } | null>(null);
  const [previewModal, setPreviewModal] = useState<{
    title: string;
    url: string | null;
    kind: 'image' | 'pdf' | 'text';
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const rowsRef = useRef<ExtractTableRow[]>([]);
  rowsRef.current = rows;

  const createdObjectUrlsRef = useRef<Set<string>>(new Set());
  const localFilesByJobIdRef = useRef<Map<string, File>>(new Map());
  const cleanedRemovedRowIdsRef = useRef<Set<string>>(new Set());
  const sessionCacheRef = useRef<SessionExtractionCache>(new Map());
  const nextDisplayOrderRef = useRef<number>(1);
  const activeRunCountRef = useRef<number>(0);
  const batchTicketRef = useRef<string>('');

  const modelPrefsRef = useRef({ selectedModel, allowFallback });
  modelPrefsRef.current = { selectedModel, allowFallback };

  const activeConcurrency = useMemo(() => {
    const serverEff = config.effectiveConcurrency || DEFAULT_EXTRACTION_CONCURRENCY;
    return resolveExtractionConcurrency(Math.max(DEFAULT_EXTRACTION_CONCURRENCY, serverEff));
  }, [config.effectiveConcurrency]);

  const modelsList: readonly GeminiModelOption[] = useMemo(
    () => (config.models?.length ? config.models : DEFAULT_GEMINI_MODELS),
    [config.models]
  );

  useEffect(() => {
    saveExtractModelPrefs({ selectedModel, allowFallback });
  }, [selectedModel, allowFallback]);

  useEffect(() => {
    let mounted = true;
    extractApi
      .getConfig()
      .then((cfg) => {
        if (!mounted) return;
        setConfig(cfg);
        if (cfg.quota) setQuota(cfg.quota);
        if (
          cfg.models?.length &&
          modelPrefsRef.current.selectedModel !== 'auto' &&
          !cfg.models.some((m) => m.id === modelPrefsRef.current.selectedModel)
        ) {
          setSelectedModel('auto');
        }
        setConfigLoaded(true);
      })
      .catch(() => {
        if (mounted) setConfigLoaded(true);
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      clearPdfRenderCache();
      for (const u of createdObjectUrlsRef.current) {
        URL.revokeObjectURL(u);
      }
      createdObjectUrlsRef.current.clear();
    };
  }, []);

  const hasActiveWork = useMemo(
    () =>
      preparingBatch ||
      rows.some((r) => r.status === 'queued' || r.status === 'uploading' || r.status === 'extracting'),
    [preparingBatch, rows]
  );

  useEffect(() => {
    if (!hasActiveWork) {
      if (batchStartedAt !== null && rows.length > 0 && batchFinishedAt === null) {
        setBatchFinishedAt(Date.now());
      }
      return;
    }
    setBatchFinishedAt(null);
    const id = window.setInterval(() => {
      setTickNow(Date.now());
    }, 250);
    return () => window.clearInterval(id);
  }, [hasActiveWork, batchStartedAt, batchFinishedAt, rows.length]);

  const dedupSummary = useMemo(
    () =>
      buildExtractDedupSummary({
        rows: tableState.rows,
        totalUploadedCount: tableState.totalUploadedCount,
        removedDuplicates: tableState.removedDuplicates,
      }),
    [tableState]
  );

  // Clean up local file refs, selection checkboxes, and unused server temp files for removed duplicate rows
  useEffect(() => {
    const newlyRemoved = tableState.removedDuplicates.filter(
      (d) => !cleanedRemovedRowIdsRef.current.has(d.rowId)
    );
    if (newlyRemoved.length === 0) return;

    for (const d of newlyRemoved) {
      cleanedRemovedRowIdsRef.current.add(d.rowId);
      localFilesByJobIdRef.current.delete(d.jobId);
      if (d.fileId && d.accessToken) {
        const stillReferenced = rowsRef.current.some((r) => r.fileId === d.fileId);
        if (!stillReferenced) {
          void extractApi.deleteFile(d.fileId, d.accessToken).catch(() => {});
        }
      }
    }

    setSelectedMergeIds((prev) => {
      let changed = false;
      const next = new Set(prev);
      for (const d of newlyRemoved) {
        if (next.delete(d.rowId)) changed = true;
      }
      return changed ? next : prev;
    });
  }, [tableState.removedDuplicates]);

  const progressSummary = useMemo(() => {
    const total = rows.length;
    const done = rows.filter((r) => r.status === 'done').length;
    const failed = rows.filter((r) => r.status === 'failed').length;
    const settled = done + failed;
    return { total, done, failed, settled };
  }, [rows]);

  const markCopied = useCallback((key: string) => {
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1500);
  }, []);

  const applyQuotaFromError = useCallback((err: unknown) => {
    const attachedQuota = (err as { quota?: PublicKeyQuotaSnapshot } | null)?.quota;
    if (attachedQuota) {
      setQuota(attachedQuota);
      return;
    }
    void extractApi
      .getConfig()
      .then((cfg) => {
        if (cfg.quota) setQuota(cfg.quota);
      })
      .catch(() => {});
  }, []);

  const loadThumbnailFromServerIfNeeded = useCallback(
    async (rowId: string, fileId: string, accessToken: string, mimeType: string) => {
      if (!isDisplayableImageMime(mimeType)) return;
      try {
        const blob = await extractApi.fetchFileBlob(fileId, accessToken);
        const objUrl = URL.createObjectURL(blob);
        createdObjectUrlsRef.current.add(objUrl);
        setTableState((prev) => ({
          ...prev,
          rows: prev.rows.map((r) => (r.rowId === rowId ? { ...r, thumbnailUrl: objUrl } : r)),
        }));
      } catch {
        // Icon badge fallback
      }
    },
    []
  );

  /**
   * Executes extraction for a single already-ingested jobId, verifying jobId round-trip,
   * retrying up to 2 times with exponential backoff + jitter and 429/503 per-job fallback.
   */
  const executeIngestedJob = useCallback(
    async (params: {
      jobId: string;
      fileId: string;
      accessToken: string;
      contentSha256: string;
      excludeModels?: string[];
      forceNextModel?: boolean;
      replaceExistingRowOnly?: boolean;
      bypassCache?: boolean;
    }) => {
      const startTs = Date.now();
      const { selectedModel: modelChoice, allowFallback: fallbackEnabled } = modelPrefsRef.current;
      const effectiveModel = params.forceNextModel ? 'auto' : modelChoice;
      const effectiveFallback = params.forceNextModel ? true : fallbackEnabled;
      const cacheKey = buildExtractionCacheKey({
        contentSha256: params.contentSha256,
        model: effectiveModel,
        allowFallback: effectiveFallback,
      });

      if (!params.bypassCache && !params.forceNextModel && params.contentSha256) {
        const cached = sessionCacheRef.current.get(cacheKey);
        if (cached) {
          const elapsed = Math.max(1, Date.now() - startTs);
          setTableState((prev) =>
            applyRowsUpdateWithDedup(
              prev,
              applyVerifiedExtractionResult(prev.rows, {
                requestedJobId: params.jobId,
                response: {
                  ok: true,
                  jobId: params.jobId,
                  fileId: params.fileId,
                  modelUsed: cached.modelUsed,
                  durationMs: elapsed,
                  quota: cached.quota,
                  documents: cached.documents,
                  attempts: [],
                },
                elapsedMs: elapsed,
                replaceExistingRowOnly: params.replaceExistingRowOnly,
              })
            )
          );
          return;
        }
      }

      setTableState((prev) => ({
        ...prev,
        rows: prev.rows.map((r) =>
          r.jobId === params.jobId
            ? {
                ...r,
                fileId: params.fileId,
                accessToken: params.accessToken,
                status: 'extracting',
                uploadProgress: 100,
                errorMessage: null,
                startedAt: r.startedAt ?? startTs,
              }
            : r
        ),
      }));

      try {
        const res = await runSingleJobWithRetry({
          jobId: params.jobId,
          initialModel: effectiveModel,
          allowFallback: effectiveFallback,
          availableModels: modelsList,
          initialExcludeModels: params.excludeModels,
          executeAttempt: ({ jobId, model, allowFallback: fb, excludeModels }) =>
            extractApi.runExtraction({
              jobId,
              fileId: params.fileId,
              accessToken: params.accessToken,
              model,
              allowFallback: fb,
              excludeModels,
            }),
        });

        if (res.quota) setQuota(res.quota);

        if (params.contentSha256) {
          sessionCacheRef.current.set(cacheKey, {
            modelUsed: res.modelUsed,
            documents: res.documents,
            quota: res.quota,
          });
        }

        const elapsed = Math.max(1, Date.now() - startTs);
        setTableState((prev) =>
          applyRowsUpdateWithDedup(
            prev,
            applyVerifiedExtractionResult(prev.rows, {
              requestedJobId: params.jobId,
              response: res,
              elapsedMs: elapsed,
              replaceExistingRowOnly: params.replaceExistingRowOnly,
            })
          )
        );
      } catch (err) {
        const elapsed = Math.max(1, Date.now() - startTs);
        const message = err instanceof Error ? err.message : 'Extraction failed.';
        applyQuotaFromError(err);
        setTableState((prev) => ({
          ...prev,
          rows: prev.rows.map((r) =>
            r.jobId === params.jobId
              ? {
                  ...r,
                  status: 'failed',
                  errorMessage: message,
                  startedAt: null,
                  elapsedMs: elapsed,
                }
              : r
          ),
        }));
      }
    },
    [applyQuotaFromError, modelsList]
  );

  /**
   * Processes one prepared job end-to-end (upload -> extract) using pipelined upload/extract limiters
   * so uploads for wave 2 overlap with Gemini extraction for wave 1 while bounding both at concurrency 8.
   */
  const processPreparedJob = useCallback(
    async (
      job: PreparedJob,
      batchTicket: string,
      submittedIds: Set<string>,
      runUploadSlot: <T>(task: () => Promise<T>) => Promise<T>,
      runExtractSlot: <T>(task: () => Promise<T>) => Promise<T>
    ): Promise<string[]> => {
      const startTs = Date.now();
      const { selectedModel: modelChoice, allowFallback: fallbackEnabled } = modelPrefsRef.current;
      const cacheKey = buildExtractionCacheKey({
        contentSha256: job.contentSha256,
        model: modelChoice,
        allowFallback: fallbackEnabled,
      });

      // Fast SHA-256 session cache hit (skip upload + Gemini call if identical bytes already extracted)
      const cached = sessionCacheRef.current.get(cacheKey);
      if (cached) {
        const elapsed = Math.max(1, Date.now() - startTs);
        setTableState((prev) =>
          applyRowsUpdateWithDedup(
            prev,
            applyVerifiedExtractionResult(prev.rows, {
              requestedJobId: job.jobId,
              response: {
                ok: true,
                jobId: job.jobId,
                fileId: 'cached',
                modelUsed: cached.modelUsed,
                durationMs: elapsed,
                quota: cached.quota,
                documents: cached.documents,
                attempts: [],
              },
              elapsedMs: elapsed,
            })
          )
        );
        return [job.jobId];
      }

      try {
        const ingestRes = await runUploadSlot(async () => {
          setTableState((prev) => ({
            ...prev,
            rows: prev.rows.map((r) =>
              r.jobId === job.jobId
                ? { ...r, status: 'uploading', uploadProgress: 0, errorMessage: null, startedAt: startTs }
                : r
            ),
          }));
          return await extractApi.ingestFileWithProgress({
            file: job.file,
            turnstileToken: '',
            batchTicket,
            onProgress: (pct) => {
              setTableState((prev) => ({
                ...prev,
                rows: prev.rows.map((r) => (r.jobId === job.jobId ? { ...r, uploadProgress: pct } : r)),
              }));
            },
          });
        });

        if (ingestRes.skipped?.length) {
          setSkippedNotices((prev) => [
            ...prev,
            ...ingestRes.skipped.map((s) => `${s.fileName}: ${s.reason}`),
          ]);
        }

        const items = ingestRes.items ?? [];
        if (items.length === 0) {
          setTableState((prev) => ({
            ...prev,
            rows: prev.rows.map((r) =>
              r.jobId === job.jobId
                ? {
                    ...r,
                    status: 'failed',
                    errorMessage: 'No supported content found.',
                    startedAt: null,
                    elapsedMs: Math.max(1, Date.now() - startTs),
                  }
                : r
            ),
          }));
          return [job.jobId];
        }

        if (items.length === 1) {
          const item = items[0];
          await runExtractSlot(() =>
            executeIngestedJob({
              jobId: job.jobId,
              fileId: item.fileId,
              accessToken: item.accessToken,
              contentSha256: job.contentSha256,
            })
          );
          return [job.jobId];
        }

        // Rare multi-item server unpack (e.g., DOCX containing text + embedded images):
        // Create distinct UUID jobIds for extra sub-items and extract each independently.
        const subJobs = items.map((item, idx) => {
          const subJobId = idx === 0 ? job.jobId : `job-${crypto.randomUUID()}`;
          if (idx > 0) submittedIds.add(subJobId);
          return { subJobId, idx, item };
        });

        setTableState((prev) => {
          const targetIdx = prev.rows.findIndex((r) => r.jobId === job.jobId);
          if (targetIdx === -1) return prev;
          const baseRow = prev.rows[targetIdx];
          const expanded: ExtractTableRow[] = subJobs.map(({ subJobId, idx, item }) => ({
            ...baseRow,
            rowId: subJobId,
            jobId: subJobId,
            displayOrder: baseRow.displayOrder + idx * 0.01,
            fileId: item.fileId,
            accessToken: item.accessToken,
            fileName: item.fileName,
            mimeType: item.mimeType,
            sizeBytes: item.sizeBytes,
            kind: item.kind,
            thumbnailUrl: idx === 0 ? baseRow.thumbnailUrl : null,
            status: 'extracting',
            uploadProgress: 100,
          }));
          return {
            ...prev,
            totalUploadedCount: prev.totalUploadedCount + Math.max(0, subJobs.length - 1),
            rows: [...prev.rows.slice(0, targetIdx), ...expanded, ...prev.rows.slice(targetIdx + 1)],
          };
        });

        const settledIds: string[] = [];
        await Promise.allSettled(
          subJobs.map(async ({ subJobId, idx, item }) => {
            if (idx > 0 && item.kind === 'image') {
              void loadThumbnailFromServerIfNeeded(subJobId, item.fileId, item.accessToken, item.mimeType);
            }
            await runExtractSlot(() =>
              executeIngestedJob({
                jobId: subJobId,
                fileId: item.fileId,
                accessToken: item.accessToken,
                contentSha256: idx === 0 ? job.contentSha256 : '',
              })
            );
            settledIds.push(subJobId);
          })
        );
        return settledIds;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Upload failed.';
        setTableState((prev) => ({
          ...prev,
          rows: prev.rows.map((r) =>
            r.jobId === job.jobId
              ? {
                  ...r,
                  status: 'failed',
                  errorMessage: message,
                  startedAt: null,
                  elapsedMs: Math.max(1, Date.now() - startTs),
                }
              : r
          ),
        }));
        return [job.jobId];
      }
    },
    [executeIngestedJob, loadThumbnailFromServerIfNeeded]
  );

  const prepareFilesToJobs = useCallback(
    async (validFiles: File[]): Promise<{ jobs: PreparedJob[]; skipped: string[] }> => {
      const jobs: PreparedJob[] = [];
      const skipped: string[] = [];

      for (const topFile of validFiles) {
        const parentFileId = `file-${crypto.randomUUID()}`;
        const ext = topFile.name.split('.').pop()?.toLowerCase() ?? '';

        if (ext === 'zip') {
          try {
            const unpacked = await unpackZipInBrowser(topFile, config.maxPdfMb);
            for (const notice of unpacked.skipped) {
              skipped.push(`${notice.fileName}: ${notice.reason}`);
            }

            for (const entry of unpacked.entries) {
              if (entry.kind === 'pdf') {
                const pdfSha256 = await computeFileSha256Hex(entry.file);
                const pages = await preparePdfExtractionPages({ file: entry.file, pdfSha256 });
                for (const pg of pages) {
                  const jobId = `job-${crypto.randomUUID()}`;
                  const pageSha256 =
                    pages.length === 1 ? pdfSha256 : await computeFileSha256Hex(pg.file);
                  if (pg.thumbnailUrl) createdObjectUrlsRef.current.add(pg.thumbnailUrl);
                  jobs.push({
                    jobId,
                    displayOrder: nextDisplayOrderRef.current++,
                    parentFileId,
                    parentFileName: topFile.name,
                    archivePath: entry.archivePath,
                    sourceArchive: entry.sourceArchive,
                    pageNumber: pg.pageCount > 1 || pg.pageNumber === 1 ? pg.pageNumber : null,
                    kind: pg.kind,
                    file: pg.file,
                    contentSha256: pageSha256,
                    thumbnailUrl: pg.thumbnailUrl,
                  });
                }
              } else if (entry.kind === 'image') {
                const optimized = await optimizeImageForExtraction(entry.file);
                const contentSha256 = await computeFileSha256Hex(optimized);
                let thumb: string | null = null;
                if (isDisplayableImageMime(optimized.type)) {
                  thumb = URL.createObjectURL(optimized);
                  createdObjectUrlsRef.current.add(thumb);
                }
                jobs.push({
                  jobId: `job-${crypto.randomUUID()}`,
                  displayOrder: nextDisplayOrderRef.current++,
                  parentFileId,
                  parentFileName: topFile.name,
                  archivePath: entry.archivePath,
                  sourceArchive: entry.sourceArchive,
                  pageNumber: null,
                  kind: 'image',
                  file: optimized,
                  contentSha256,
                  thumbnailUrl: thumb,
                });
              } else {
                const contentSha256 = await computeFileSha256Hex(entry.file);
                jobs.push({
                  jobId: `job-${crypto.randomUUID()}`,
                  displayOrder: nextDisplayOrderRef.current++,
                  parentFileId,
                  parentFileName: topFile.name,
                  archivePath: entry.archivePath,
                  sourceArchive: entry.sourceArchive,
                  pageNumber: null,
                  kind: 'text',
                  file: entry.file,
                  contentSha256,
                  thumbnailUrl: null,
                });
              }
            }
          } catch (err) {
            skipped.push(
              `${topFile.name}: ${err instanceof Error ? err.message : 'Unable to unpack ZIP archive.'}`
            );
          }
          continue;
        }

        if (ext === 'pdf') {
          const pdfSha256 = await computeFileSha256Hex(topFile);
          const pages = await preparePdfExtractionPages({ file: topFile, pdfSha256 });
          for (const pg of pages) {
            const jobId = `job-${crypto.randomUUID()}`;
            const pageSha256 =
              pages.length === 1 ? pdfSha256 : await computeFileSha256Hex(pg.file);
            if (pg.thumbnailUrl) createdObjectUrlsRef.current.add(pg.thumbnailUrl);
            jobs.push({
              jobId,
              displayOrder: nextDisplayOrderRef.current++,
              parentFileId,
              parentFileName: topFile.name,
              archivePath: null,
              pageNumber: pg.pageNumber,
              kind: pg.kind,
              file: pg.file,
              contentSha256: pageSha256,
              thumbnailUrl: pg.thumbnailUrl,
            });
          }
          continue;
        }

        if (
          ext === 'jpg' ||
          ext === 'jpeg' ||
          ext === 'png' ||
          ext === 'webp' ||
          ext === 'heic' ||
          ext === 'heif'
        ) {
          const optimized = await optimizeImageForExtraction(topFile);
          const contentSha256 = await computeFileSha256Hex(optimized);
          let thumb: string | null = null;
          if (isDisplayableImageMime(optimized.type)) {
            thumb = URL.createObjectURL(optimized);
            createdObjectUrlsRef.current.add(thumb);
          }
          jobs.push({
            jobId: `job-${crypto.randomUUID()}`,
            displayOrder: nextDisplayOrderRef.current++,
            parentFileId,
            parentFileName: topFile.name,
            archivePath: null,
            pageNumber: null,
            kind: 'image',
            file: optimized,
            contentSha256,
            thumbnailUrl: thumb,
          });
          continue;
        }

        // DOCX / DOC / XLSX / CSV / TXT
        const contentSha256 = await computeFileSha256Hex(topFile);
        jobs.push({
          jobId: `job-${crypto.randomUUID()}`,
          displayOrder: nextDisplayOrderRef.current++,
          parentFileId,
          parentFileName: topFile.name,
          archivePath: null,
          pageNumber: null,
          kind: 'text',
          file: topFile,
          contentSha256,
          thumbnailUrl: null,
        });
      }

      return { jobs, skipped };
    },
    [config.maxPdfMb]
  );

  const handleFilesSelected = async (fileList: FileList | File[]) => {
    const picked = Array.from(fileList);
    if (picked.length === 0) return;

    setBannerError(null);
    setIntegrityWarning(null);
    setSkippedNotices([]);

    const validFiles: File[] = [];
    const validationErrors: string[] = [];
    for (const f of picked) {
      const check = validateExtractFile(f, config.maxPdfMb);
      if (!check.ok) {
        validationErrors.push(check.error);
      } else {
        validFiles.push(f);
      }
    }
    if (validationErrors.length > 0) {
      setBannerError(validationErrors[0]);
    }
    if (validFiles.length === 0) return;

    if (configLoaded && config.activeKeyCount === 0) {
      setBannerError(
        'No Gemini API keys are configured on the server yet. Please add at least one key in the Admin Dashboard.'
      );
      return;
    }

    let batchTicket = '';

    const batchStart = Date.now();
    setBatchStartedAt((prev) => prev ?? batchStart);
    setBatchFinishedAt(null);
    setPreparingBatch(true);

    let prepared: { jobs: PreparedJob[]; skipped: string[] };
    try {
      prepared = await prepareFilesToJobs(validFiles);
    } finally {
      setPreparingBatch(false);
    }

    if (prepared.skipped.length > 0) {
      setSkippedNotices((prev) => [...prev, ...prepared.skipped]);
    }
    if (prepared.jobs.length === 0) {
      if (validationErrors.length === 0) {
        setBannerError('No supported images, PDF pages, or readable documents were found.');
      }
      return;
    }

    // Store local files keyed by jobId so failed uploads can also be retried cleanly
    for (const j of prepared.jobs) {
      localFilesByJobIdRef.current.set(j.jobId, j.file);
    }

    // Create all rows immediately in Queued status, keyed by stable jobId and ordered by displayOrder
    const queuedRows: ExtractTableRow[] = prepared.jobs.map((job) => ({
      rowId: job.jobId,
      jobId: job.jobId,
      displayOrder: job.displayOrder,
      parentFileId: job.parentFileId,
      parentFileName: job.parentFileName,
      archivePath: job.archivePath,
      contentSha256: job.contentSha256,
      fileId: null,
      accessToken: null,
      fileName: job.file.name,
      mimeType: job.file.type || 'application/octet-stream',
      sizeBytes: job.file.size,
      kind: job.kind,
      sourceArchive: job.sourceArchive,
      pageNumber: job.pageNumber,
      thumbnailUrl: job.thumbnailUrl,
      status: 'queued',
      uploadProgress: 0,
      name: null,
      idNumber: null,
      idType: null,
      nationality: null,
      confidence: null,
      modelUsed: null,
      triedModels: [],
      errorMessage: null,
      startedAt: null,
      elapsedMs: 0,
      manuallyEdited: false,
    }));

    setTableState((prev) =>
      applyRowsUpdateWithDedup(
        prev,
        [...prev.rows, ...queuedRows].sort((a, b) => a.displayOrder - b.displayOrder),
        queuedRows.length
      )
    );

    const submittedIds = new Set(prepared.jobs.map((j) => j.jobId));
    const settledIds: string[] = [];
    const runUploadSlot = createConcurrencyLimiter(activeConcurrency);
    const runExtractSlot = createConcurrencyLimiter(activeConcurrency);
    activeRunCountRef.current += 1;

    try {
      await Promise.allSettled(
        prepared.jobs.map(async (job) => {
          const doneIds = await processPreparedJob(
            job,
            batchTicket,
            submittedIds,
            runUploadSlot,
            runExtractSlot
          );
          settledIds.push(...doneIds);
        })
      );

      // Integrity check: verify set of submitted job IDs === set of settled job IDs
      const integrity: IntegrityCheckResult = verifyBatchIntegrity(submittedIds, settledIds);
      if (!integrity.ok) {
        const parts: string[] = [];
        if (integrity.missingIds.length > 0) {
          parts.push(`${integrity.missingIds.length} missing (${integrity.missingIds.join(', ')})`);
        }
        if (integrity.duplicateIds.length > 0) {
          parts.push(`${integrity.duplicateIds.length} duplicate (${integrity.duplicateIds.join(', ')})`);
        }
        if (integrity.unexpectedIds.length > 0) {
          parts.push(`${integrity.unexpectedIds.length} unexpected`);
        }
        setIntegrityWarning(
          `Batch integrity check detected mismatched job results: ${parts.join('; ')}. Please retry any failed rows.`
        );
      }
    } finally {
      activeRunCountRef.current = Math.max(0, activeRunCountRef.current - 1);
    }
  };

  const triggerReextract = async (row: ExtractTableRow, tryNextModel: boolean) => {
    // If the file never finished uploading (no fileId yet), retry upload + extraction using stored local File
    if (!row.fileId || !row.accessToken) {
      const localFile = localFilesByJobIdRef.current.get(row.jobId);
      if (!localFile) {
        setBannerError('Original local file is no longer in memory; please re-upload it.');
        return;
      }
      const syntheticJob: PreparedJob = {
        jobId: row.jobId,
        displayOrder: row.displayOrder,
        parentFileId: row.parentFileId,
        parentFileName: row.parentFileName,
        archivePath: row.archivePath,
        sourceArchive: row.sourceArchive,
        pageNumber: row.pageNumber,
        kind: row.kind,
        file: localFile,
        contentSha256: row.contentSha256,
        thumbnailUrl: row.thumbnailUrl,
      };
      // Clear cache entry for this content so retry re-runs extraction freshly
      const { selectedModel: modelChoice, allowFallback: fallbackEnabled } = modelPrefsRef.current;
      sessionCacheRef.current.delete(
        buildExtractionCacheKey({
          contentSha256: row.contentSha256,
          model: modelChoice,
          allowFallback: fallbackEnabled,
        })
      );
      await processPreparedJob(
        syntheticJob,
        batchTicketRef.current,
        new Set([row.jobId]),
        createConcurrencyLimiter(1),
        createConcurrencyLimiter(1)
      );
      return;
    }

    const excludeModels = tryNextModel ? row.triedModels : [];
    await executeIngestedJob({
      jobId: row.jobId,
      fileId: row.fileId,
      accessToken: row.accessToken,
      contentSha256: row.contentSha256,
      excludeModels,
      forceNextModel: tryNextModel,
      replaceExistingRowOnly: true,
      bypassCache: true,
    });
  };

  const handleRequestReextract = (row: ExtractTableRow, tryNextModel = false) => {
    if (row.manuallyEdited) {
      setReextractConfirm({ row, tryNextModel });
      return;
    }
    void triggerReextract(row, tryNextModel);
  };

  const openEditModal = (row: ExtractTableRow) => {
    setEditingRow(row);
    setEditName(row.name ?? '');
    setEditIdNumber(row.idNumber ?? '');
    setEditIdType(row.idType ?? '');
    setEditNationality(row.nationality ?? '');
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRow) return;
    const updatedRow = applyManualEditNormalization(editingRow, {
      name: editName,
      idNumber: editIdNumber,
      idType: editIdType,
      nationality: editNationality,
    });

    setTableState((prev) =>
      applyRowsUpdateWithDedup(
        prev,
        prev.rows.map((r) => (r.rowId === editingRow.rowId ? updatedRow : r))
      )
    );
    setEditingRow(null);
  };

  const handleConfirmDeleteRow = async () => {
    if (!deleteConfirmRow) return;
    const target = deleteConfirmRow;
    setDeleteConfirmRow(null);
    localFilesByJobIdRef.current.delete(target.jobId);
    setSelectedMergeIds((prev) => {
      if (!prev.has(target.rowId)) return prev;
      const next = new Set(prev);
      next.delete(target.rowId);
      return next;
    });

    const remainingWithSameFile = rowsRef.current.filter(
      (r) => r.rowId !== target.rowId && r.fileId && r.fileId === target.fileId
    );

    setTableState((prev) => {
      const nextRows = prev.rows.filter((r) => r.rowId !== target.rowId);
      if (nextRows.length === 0) {
        return EMPTY_TABLE_STATE;
      }
      return {
        ...prev,
        rows: nextRows,
      };
    });

    if (target.fileId && target.accessToken && remainingWithSameFile.length === 0) {
      await extractApi.deleteFile(target.fileId, target.accessToken).catch(() => {});
    }
  };

  const handleClearAll = async () => {
    const current = rowsRef.current;
    localFilesByJobIdRef.current.clear();
    cleanedRemovedRowIdsRef.current.clear();
    sessionCacheRef.current.clear();
    clearPdfRenderCache();
    setSelectedMergeIds(new Set());
    setIntegrityWarning(null);
    setTableState(EMPTY_TABLE_STATE);
    setBatchStartedAt(null);
    setBatchFinishedAt(null);
    setSkippedNotices([]);
    setBannerError(null);
    if (current.length === 0) return;

    const uniqueFiles = new Map<string, string>();
    for (const r of current) {
      if (r.fileId && r.accessToken) uniqueFiles.set(r.fileId, r.accessToken);
    }
    await Promise.all(
      Array.from(uniqueFiles.entries()).map(([fId, tok]) =>
        extractApi.deleteFile(fId, tok).catch(() => {})
      )
    );
  };

  const toggleMergeSelection = (rowId: string) => {
    setSelectedMergeIds((prev) => {
      const next = new Set(prev);
      if (next.has(rowId)) {
        next.delete(rowId);
      } else {
        next.add(rowId);
      }
      return next;
    });
  };

  const handleMergeSelectedRows = () => {
    if (selectedMergeIds.size < 2) return;
    setTableState((prev) =>
      applyRowsUpdateWithDedup(prev, mergeExtractRows(prev.rows, selectedMergeIds))
    );
    setSelectedMergeIds(new Set());
  };

  const handleCopyColumn = async (col: 'name' | 'idNumber' | 'nationality') => {
    const text = formatColumnCopyText(rows, col);
    if (!text) return;
    if (await copyTextToClipboard(text)) {
      markCopied(`col:${col}`);
    }
  };

  const handleCopyRow = async (row: ExtractTableRow) => {
    const text = formatRowCopyText(row);
    if (await copyTextToClipboard(text)) {
      markCopied(`row:${row.rowId}`);
    }
  };

  const handleCopyCellValue = async (
    key: string,
    row: ExtractTableRow,
    col: 'name' | 'idNumber' | 'nationality'
  ) => {
    const value = formatCellCopyValue(row, col);
    if (!value || value === '-') return;
    if (await copyTextToClipboard(value)) {
      markCopied(key);
    }
  };

  const handleCopyAllRows = async () => {
    if (rows.length === 0) return;
    const text = rows.map((r) => formatRowCopyText(r)).join('\n');
    if (await copyTextToClipboard(text)) {
      markCopied('all-rows');
    }
  };

  const totalBatchMs = useMemo(() => {
    if (batchStartedAt === null || rows.length === 0) return 0;
    const end = hasActiveWork ? tickNow : batchFinishedAt ?? tickNow;
    return Math.max(0, end - batchStartedAt);
  }, [batchStartedAt, batchFinishedAt, hasActiveWork, rows.length, tickNow]);

  const averagePerFileMs = useMemo(() => {
    const finished = rows.filter((r) => r.status === 'done' || r.status === 'failed');
    if (finished.length === 0) return 0;
    const sum = finished.reduce((acc, r) => acc + r.elapsedMs, 0);
    return Math.round(sum / finished.length);
  }, [rows]);

  const canTryAnotherModel = (row: ExtractTableRow) => {
    return row.triedModels.length < modelsList.length;
  };

  const getStatusLabel = (row: ExtractTableRow): { text: string; badgeClass: string } => {
    if (row.status === 'queued') {
      return { text: 'Queued', badgeClass: 'bg-slate-100 text-slate-600' };
    }
    if (row.status === 'uploading' || row.status === 'extracting') {
      return { text: 'Processing', badgeClass: 'bg-amber-50 text-amber-800 border border-amber-200' };
    }
    if (row.status === 'failed') {
      return { text: 'Failed', badgeClass: 'bg-rose-100 text-rose-700 border border-rose-200' };
    }
    return { text: 'Done', badgeClass: 'bg-emerald-50 text-emerald-700 border border-emerald-200' };
  };

  return (
    <section className="max-w-5xl mx-auto px-4 sm:px-6 space-y-5">
      {/* Top Bar: Model Selector + Progress & Elapsed Timer */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <label
              htmlFor="extract-model-select"
              className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1"
            >
              AI Vision Model
            </label>
            <select
              id="extract-model-select"
              value={selectedModel}
              onChange={(e) => {
                const nextModel = e.target.value;
                setSelectedModel(nextModel);
                saveExtractModelPrefs({ selectedModel: nextModel, allowFallback });
              }}
              className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm font-semibold text-[#0A1832] focus:border-[#0A1832] outline-none cursor-pointer"
            >
              <option value="auto">Auto (recommended)</option>
              {modelsList.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>

          {selectedModel !== 'auto' && (
            <label className="mt-4 inline-flex items-center gap-2 text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-200 px-3 py-2 rounded-xl cursor-pointer select-none">
              <input
                type="checkbox"
                checked={allowFallback}
                onChange={(e) => {
                  const nextFallback = e.target.checked;
                  setAllowFallback(nextFallback);
                  saveExtractModelPrefs({ selectedModel, allowFallback: nextFallback });
                }}
                className="w-3.5 h-3.5 accent-[#D9A441] rounded"
              />
              <span>Allow fallback</span>
            </label>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 font-semibold">
            <Sparkles className="w-3.5 h-3.5 text-[#D9A441]" />
            Source: AI Vision Extraction
          </span>
          <span
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold tabular-nums"
            data-testid="extract-progress-count"
          >
            {progressSummary.total === 0
              ? '0 Jobs'
              : `${progressSummary.done} of ${progressSummary.total} done`}
            {progressSummary.failed > 0 && (
              <span className="text-rose-700">&middot; {progressSummary.failed} failed</span>
            )}
          </span>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 font-bold tabular-nums">
            <Clock className="w-3.5 h-3.5 text-[#D9A441]" />
            {formatElapsedTimer(totalBatchMs)}
            {averagePerFileMs > 0 && (
              <span className="font-medium text-amber-700">
                &middot; Avg {formatElapsedTimer(averagePerFileMs)}/job
              </span>
            )}
          </span>
        </div>
      </div>

      {/* Active API Key Usage & Quota Tube */}
      {quota && (
        <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 font-bold text-[#0A1832]">
              <KeyRound className="w-3.5 h-3.5 text-[#D9A441]" />
              {quota.totalKeys === 0
                ? 'No API Keys Configured'
                : quota.totalKeys === 1
                ? 'API Key 1 of 1'
                : `Active Key ${quota.activeKeyNumber} of ${quota.totalKeys}`}
            </span>

            {quota.totalKeys > 1 && (
              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-semibold">
                {quota.keysUsedToday}/{quota.totalKeys} Keys Used
              </span>
            )}

            {quota.exhaustedKeysCount > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-rose-700 font-semibold">
                {quota.exhaustedKeysCount} Cooldown / Exhausted
              </span>
            )}

            {quota.activeKeyStatus === 'cooldown' && (
              <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 font-semibold">
                Cooldown
              </span>
            )}

            {quota.activeKeyStatus === 'ready' && (quota.cooledDownModels?.length ?? 0) > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 font-semibold">
                {quota.cooledDownModels!.map((m) => getShortModelBadge(m)).join(', ')} Cooldown &middot; Fallback Ready
              </span>
            )}
          </div>

          {quota.totalKeys > 0 &&
            (() => {
              const tube = getQuotaTubeTone(quota.remainingPct, quota.activeKeyStatus);
              return (
                <div
                  className="flex flex-wrap items-center gap-2.5 ml-auto"
                  title={`Key #${quota.activeKeyNumber}: ${quota.tokensUsedToday.toLocaleString()} tokens used today, ${quota.tokensRemaining.toLocaleString()} left out of ${quota.dailyTokenBudget.toLocaleString()} daily token budget (${quota.requestsToday} requests).`}
                >
                  <span className="text-[11px] font-semibold text-slate-600 tabular-nums">
                    Used:{' '}
                    <strong className="text-[#0A1832]">
                      {formatCompactTokenCount(quota.tokensUsedToday)}
                    </strong>{' '}
                    &middot; Left:{' '}
                    <strong className={tube.textClass}>
                      {formatCompactTokenCount(quota.tokensRemaining)}
                    </strong>{' '}
                    <span className="text-slate-400">
                      / {formatCompactTokenCount(quota.dailyTokenBudget)} tokens
                    </span>
                  </span>

                  <div className="flex items-center gap-1.5">
                    <div
                      className="h-2.5 w-28 sm:w-36 rounded-full bg-slate-200 overflow-hidden border border-slate-200/80"
                      role="progressbar"
                      aria-valuenow={quota.remainingPct}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label="Active API key remaining token quota"
                    >
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${tube.barClass}`}
                        style={{ width: `${quota.remainingPct}%` }}
                      />
                    </div>
                    <span
                      className={`px-1.5 py-0.5 rounded-md border text-[10px] font-extrabold tabular-nums ${tube.badgeClass}`}
                    >
                      {quota.remainingPct}%
                    </span>
                  </div>
                </div>
              );
            })()}
        </div>
      )}

      {/* Upload Dropzone Card */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-[0_12px_35px_-12px_rgba(10,24,50,0.08)] p-5 space-y-4">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={EXTRACT_UPLOAD_RULES.accept}
          onChange={(e) => {
            if (e.target.files) {
              void handleFilesSelected(e.target.files);
            }
            e.target.value = '';
          }}
          className="hidden"
        />

        <div
          role="button"
          tabIndex={0}
          onClick={() => fileInputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            if (e.dataTransfer.files?.length) {
              void handleFilesSelected(e.dataTransfer.files);
            }
          }}
          className={`border-2 border-dashed rounded-xl p-6 text-center transition cursor-pointer ${
            dragActive
              ? 'border-[#D9A441] bg-amber-50/40'
              : 'border-slate-300 hover:border-[#D9A441] bg-slate-50/40'
          }`}
        >
          <div className="space-y-2">
            <div className="w-11 h-11 rounded-xl bg-white border border-slate-200 shadow-xs flex items-center justify-center mx-auto text-[#0A1832]">
              {preparingBatch ? (
                <Loader2 className="w-5 h-5 animate-spin text-[#D9A441]" />
              ) : (
                <Upload className="w-5 h-5" />
              )}
            </div>
            <div className="text-sm font-bold text-[#0A1832]">
              {preparingBatch
                ? 'Unpacking archives & preparing PDF pages...'
                : 'Drop images, PDFs, ZIP archives, Word, or Excel/CSV documents here'}
            </div>
            <div className="text-xs text-slate-500">
              or click to select multiple files &middot; up to {config.maxPdfMb} MB per PDF/ZIP
            </div>
            <div className="text-[11px] text-slate-400">
              Accepted: JPG, JPEG, PNG, WEBP, HEIC, PDF (1 job/page), ZIP (nested supported), DOCX, DOC, XLSX, CSV, TXT
              {` · Parallel concurrency: ${activeConcurrency}`}
            </div>
          </div>
        </div>

        {bannerError && (
          <div className="flex items-start gap-2.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-4 py-3 text-xs sm:text-sm">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
            <span className="flex-1">{bannerError}</span>
            <button
              type="button"
              onClick={() => setBannerError(null)}
              aria-label="Dismiss error"
              className="text-rose-500 hover:text-rose-700 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {integrityWarning && (
          <div className="flex items-start gap-2.5 bg-amber-50 border border-amber-300 text-amber-900 rounded-xl px-4 py-3 text-xs sm:text-sm">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
            <span className="flex-1">{integrityWarning}</span>
            <button
              type="button"
              onClick={() => setIntegrityWarning(null)}
              aria-label="Dismiss integrity warning"
              className="text-amber-700 hover:text-amber-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {skippedNotices.length > 0 && (
          <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-xl px-4 py-3 text-xs space-y-1">
            <div className="font-bold">Some archive items were skipped:</div>
            <ul className="list-disc list-inside space-y-0.5">
              {skippedNotices.slice(0, 6).map((msg, i) => (
                <li key={i}>{msg}</li>
              ))}
              {skippedNotices.length > 6 && (
                <li>...and {skippedNotices.length - 6} more skipped file(s).</li>
              )}
            </ul>
          </div>
        )}
      </div>

      {/* ALL FILES DATA Card */}
      <div className="bg-white rounded-2xl border-2 border-emerald-200/80 shadow-xs p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-emerald-600" />
            <h2 className="text-sm font-extrabold tracking-wide uppercase text-[#0A1832]">
              ALL FILES DATA
            </h2>
          </div>

          {rows.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {selectedMergeIds.size >= 2 && (
                <button
                  type="button"
                  onClick={handleMergeSelectedRows}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-xs font-bold text-amber-900 transition cursor-pointer"
                >
                  <GitMerge className="w-3.5 h-3.5" />
                  <span>Merge Selected ({selectedMergeIds.size})</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleCopyAllRows}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-[#0A1832] transition cursor-pointer"
              >
                {copiedKey === 'all-rows' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Copied All</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-slate-500" />
                    <span>Copy All Rows</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleClearAll}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>CLEAR</span>
              </button>
            </div>
          )}
        </div>

        {(tableState.totalUploadedCount > 0 || rows.length > 0) && (
          <div
            data-testid="extract-dedup-summary"
            className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200/80 text-xs text-slate-700"
          >
            <span>
              Total files uploaded:{' '}
              <strong className="text-[#0A1832]">{dedupSummary.totalFilesUploaded}</strong>
            </span>
            <span className="text-slate-300" aria-hidden="true">
              &middot;
            </span>
            <span>
              Unique IDs:{' '}
              <strong className="text-emerald-700">{dedupSummary.uniqueIdCount}</strong>
            </span>
            <span className="text-slate-300" aria-hidden="true">
              &middot;
            </span>
            <span>
              Duplicate IDs removed:{' '}
              <strong
                className={
                  dedupSummary.duplicateIdsRemovedCount > 0 ? 'text-amber-800' : 'text-[#0A1832]'
                }
              >
                {dedupSummary.duplicateIdsRemovedCount}
              </strong>
            </span>
            <span className="text-slate-300" aria-hidden="true">
              &middot;
            </span>
            <span className="min-w-0 break-all">
              Repeated IDs:{' '}
              {dedupSummary.repeatedIdValues.length > 0 ? (
                <strong className="font-mono text-[#0A1832]">
                  {dedupSummary.repeatedIdValues.join(', ')}
                </strong>
              ) : (
                <span className="text-slate-500">None</span>
              )}
            </span>
          </div>
        )}

        <div className="border border-slate-200 rounded-xl overflow-x-auto bg-white">
          <table className="w-full text-left border-collapse min-w-[820px]">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/60 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4 w-[215px]">IMAGE / FILE</th>
                <th className="py-3 px-4">
                  <div className="inline-flex items-center gap-1.5">
                    <span>NAME</span>
                    <button
                      type="button"
                      onClick={() => handleCopyColumn('name')}
                      title="Copy all names (vertical)"
                      aria-label="Copy all names"
                      className="p-1 rounded hover:bg-slate-200/70 text-slate-500 hover:text-[#0A1832] transition cursor-pointer"
                    >
                      {copiedKey === 'col:name' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </th>
                <th className="py-3 px-4">
                  <div className="inline-flex items-center gap-1.5">
                    <span>PASSPORT / IQAMA / NATIONAL ID</span>
                    <button
                      type="button"
                      onClick={() => handleCopyColumn('idNumber')}
                      title="Copy all ID numbers (vertical)"
                      aria-label="Copy all ID numbers"
                      className="p-1 rounded hover:bg-slate-200/70 text-slate-500 hover:text-[#0A1832] transition cursor-pointer"
                    >
                      {copiedKey === 'col:idNumber' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </th>
                <th className="py-3 px-4">
                  <div className="inline-flex items-center gap-1.5">
                    <span>NATIONALITY</span>
                    <button
                      type="button"
                      onClick={() => handleCopyColumn('nationality')}
                      title="Copy all nationalities (vertical)"
                      aria-label="Copy all nationalities"
                      className="p-1 rounded hover:bg-slate-200/70 text-slate-500 hover:text-[#0A1832] transition cursor-pointer"
                    >
                      {copiedKey === 'col:nationality' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </th>
                <th className="py-3 px-4 text-right">ACTIONS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs sm:text-sm">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 px-4 text-center text-xs sm:text-sm text-slate-400">
                    Upload images, PDFs, ZIPs, or DOCX files above to extract Name, ID Number, and
                    Nationality automatically.
                  </td>
                </tr>
              ) : (
                rows.map((row) => {
                  const isBusy =
                    row.status === 'queued' || row.status === 'uploading' || row.status === 'extracting';
                  const liveMs =
                    (row.status === 'uploading' || row.status === 'extracting') && row.startedAt
                      ? Math.max(0, tickNow - row.startedAt)
                      : row.elapsedMs;
                  const statusInfo = getStatusLabel(row);

                  return (
                    <tr
                      key={row.rowId}
                      data-job-id={row.jobId}
                      className={`group transition ${
                        row.status === 'failed' ? 'bg-rose-50/30' : 'hover:bg-slate-50/70'
                      }`}
                    >
                      {/* Col 1: IMAGE / FILE */}
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={selectedMergeIds.has(row.rowId)}
                            onChange={() => toggleMergeSelection(row.rowId)}
                            disabled={isBusy}
                            title="Select row to merge manually"
                            aria-label={`Select ${row.fileName} to merge`}
                            className="w-3.5 h-3.5 accent-[#D9A441] rounded shrink-0 cursor-pointer disabled:opacity-40"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewModal({
                                title: row.fileName,
                                url: row.thumbnailUrl,
                                kind: row.kind,
                              })
                            }
                            title="Preview file"
                            className="w-10 h-10 rounded-lg border border-slate-200 bg-slate-50 overflow-hidden flex items-center justify-center shrink-0 cursor-pointer hover:border-[#D9A441]"
                          >
                            {row.thumbnailUrl ? (
                              <img
                                src={row.thumbnailUrl}
                                alt={row.fileName}
                                className="w-full h-full object-cover"
                              />
                            ) : row.kind === 'pdf' ? (
                              <FileText className="w-5 h-5 text-rose-500" />
                            ) : row.sourceArchive ? (
                              <FileArchive className="w-5 h-5 text-amber-600" />
                            ) : (
                              <FileText className="w-5 h-5 text-slate-500" />
                            )}
                          </button>
                          <div className="min-w-0 max-w-[125px]">
                            <div
                              className="text-xs font-semibold text-[#0A1832] truncate"
                              title={row.archivePath ? `${row.parentFileName} / ${row.archivePath}` : row.fileName}
                            >
                              {row.fileName}
                            </div>
                            <div className="text-[10px] text-slate-400 flex items-center gap-1 flex-wrap">
                              <span>{formatBytes(row.sizeBytes)}</span>
                              {row.pageNumber !== null && (
                                <span className="px-1 rounded bg-slate-100 text-slate-600 font-semibold">
                                  p.{row.pageNumber}
                                </span>
                              )}
                            </div>
                            {row.status === 'uploading' && (
                              <div className="mt-1 w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-[#D9A441] transition-all duration-150"
                                  style={{ width: `${row.uploadProgress}%` }}
                                />
                              </div>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* Col 2: NAME */}
                      <td className="py-3 px-4">
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-1.5">
                            <span className="font-semibold text-[#0A1832]">
                              {row.status === 'queued'
                                ? 'Queued...'
                                : row.status === 'uploading'
                                ? `Uploading ${row.uploadProgress}%`
                                : row.status === 'extracting'
                                ? 'Processing...'
                                : row.name || '-'}
                            </span>
                            {row.name && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleCopyCellValue(`cell:name:${row.rowId}`, row, 'name')
                                }
                                title="Copy name (English)"
                                aria-label="Copy name"
                                className="p-1 rounded hover:bg-slate-100 text-slate-400 hover:text-[#0A1832] transition cursor-pointer shrink-0"
                              >
                                {copiedKey === `cell:name:${row.rowId}` ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                            )}
                          </div>
                          {row.originalScriptName && (
                            <div className="text-[11px] text-slate-500" dir="auto">
                              {row.originalScriptName}
                            </div>
                          )}
                          {row.status === 'done' && row.unclearFields?.includes('name') && (
                            <div>
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                                <AlertTriangle className="w-2.5 h-2.5" />
                                Unclear name — review
                              </span>
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Col 3: PASSPORT / IQAMA / NATIONAL ID */}
                      <td className="py-3 px-4">
                        <div className="space-y-1">
                          <div className="inline-flex items-center gap-1.5">
                            <span className="inline-flex items-center px-2.5 py-1 rounded-md bg-emerald-50 border border-emerald-100 text-emerald-900 font-mono text-xs font-semibold">
                              {row.idNumber || '-'}
                            </span>
                            {row.idNumber && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleCopyCellValue(`cell:id:${row.rowId}`, row, 'idNumber')
                                }
                                title="Copy ID number"
                                aria-label="Copy ID number"
                                className="p-1 rounded hover:bg-slate-100 text-slate-400 hover:text-[#0A1832] transition cursor-pointer"
                              >
                                {copiedKey === `cell:id:${row.rowId}` ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                            )}
                          </div>

                          {row.idType === 'passport' && row.mrzMismatch && row.mrzDocumentNumber && (
                            <div className="flex items-center gap-1 flex-wrap">
                              <span
                                className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-100 text-rose-800"
                                title={row.warnings?.join('; ')}
                              >
                                <AlertTriangle className="w-2.5 h-2.5" />
                                MRZ mismatch ({row.mrzDocumentNumber})
                              </span>
                            </div>
                          )}

                          {row.status === 'done' && row.unclearFields?.includes('id_number') && (
                            <div>
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                                <AlertTriangle className="w-2.5 h-2.5" />
                                Unclear ID — review
                              </span>
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Col 4: NATIONALITY */}
                      <td className="py-3 px-4">
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-1.5">
                            <span className="font-medium text-slate-700" dir="auto">
                              {row.nationality || '-'}
                            </span>
                            {(row.nationality || row.originalScriptNationality) && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleCopyCellValue(
                                    `cell:nat:${row.rowId}`,
                                    row,
                                    'nationality'
                                  )
                                }
                                title="Copy nationality"
                                aria-label="Copy nationality"
                                className="p-1 rounded hover:bg-slate-100 text-slate-400 hover:text-[#0A1832] transition cursor-pointer shrink-0"
                              >
                                {copiedKey === `cell:nat:${row.rowId}` ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                            )}
                          </div>
                          {row.originalScriptNationality &&
                            row.originalScriptNationality !== row.nationality && (
                              <div className="text-[11px] text-slate-500" dir="auto">
                                {row.originalScriptNationality}
                              </div>
                            )}
                          {row.status === 'done' && row.unknownNationality && (
                            <div>
                              <span
                                className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800"
                                title={row.warnings?.join('; ')}
                              >
                                <AlertTriangle className="w-2.5 h-2.5" />
                                Not in country table — review
                              </span>
                            </div>
                          )}
                          {row.status === 'done' &&
                            !row.unknownNationality &&
                            row.unclearFields?.includes('nationality') && (
                              <div>
                                <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                                  <AlertTriangle className="w-2.5 h-2.5" />
                                  Unclear nationality — review
                                </span>
                              </div>
                            )}
                        </div>
                      </td>

                      {/* Col 5: ACTIONS */}
                      <td className="py-3 px-4 text-right">
                        <div className="flex flex-col items-end gap-1.5">
                          <div className="inline-flex items-center gap-1.5">
                            {/* Per-row status + timer */}
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold tabular-nums ${statusInfo.badgeClass}`}
                              title={row.errorMessage ?? undefined}
                            >
                              {(row.status === 'uploading' || row.status === 'extracting') && (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              )}
                              <span>{statusInfo.text}</span>
                              {liveMs > 0 && <span>({formatElapsedTimer(liveMs)})</span>}
                            </span>

                            {row.status === 'failed' && (
                              <button
                                type="button"
                                onClick={() => handleRequestReextract(row, false)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-800 text-xs font-bold cursor-pointer"
                              >
                                <RefreshCw className="w-3 h-3" />
                                <span>Retry</span>
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => handleCopyRow(row)}
                              disabled={isBusy}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-[#0A1832] shadow-2xs transition cursor-pointer disabled:opacity-40"
                            >
                              {copiedKey === `row:${row.rowId}` ? (
                                <>
                                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                                  <span>Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5 text-slate-500" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>

                            <button
                              type="button"
                              onClick={() => handleRequestReextract(row, false)}
                              disabled={isBusy || (!row.fileId && !localFilesByJobIdRef.current.has(row.jobId))}
                              title="Re-extract this file"
                              aria-label="Re-extract file"
                              className="p-1.5 rounded-lg border border-transparent text-slate-600 hover:text-[#0A1832] hover:bg-slate-100 transition cursor-pointer disabled:opacity-40"
                            >
                              <RefreshCw className={`w-4 h-4 ${isBusy ? 'animate-spin' : ''}`} />
                            </button>

                            <button
                              type="button"
                              onClick={() => openEditModal(row)}
                              disabled={isBusy}
                              title="Edit extracted fields"
                              aria-label="Edit row"
                              className="p-1.5 rounded-lg text-slate-600 hover:text-[#0A1832] hover:bg-slate-100 transition cursor-pointer disabled:opacity-40"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>

                            <button
                              type="button"
                              onClick={() => setDeleteConfirmRow(row)}
                              title="Delete row and file"
                              aria-label="Delete row"
                              className="p-1.5 rounded-lg text-rose-500 hover:text-rose-700 hover:bg-rose-50 transition cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>

                          <div className="flex items-center gap-2 text-[10px] text-slate-400">
                            {row.modelUsed && <span>{getShortModelBadge(row.modelUsed)}</span>}
                            {row.manuallyEdited && (
                              <span className="px-1.5 py-0.2 rounded bg-blue-50 text-blue-700 font-semibold">
                                Edited
                              </span>
                            )}
                            {row.status === 'done' && row.needsReview && (
                              <span
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-semibold"
                                title={row.warnings?.join('\n') || 'Flagged for manual review'}
                              >
                                <AlertTriangle className="w-2.5 h-2.5" />
                                Review
                              </span>
                            )}
                            {row.status === 'failed' && row.errorMessage && (
                              <span className="text-rose-600 max-w-[180px] truncate" title={row.errorMessage}>
                                {row.errorMessage}
                              </span>
                            )}
                            {(row.status === 'failed' || row.status === 'done') &&
                              row.fileId &&
                              canTryAnotherModel(row) && (
                                <button
                                  type="button"
                                  onClick={() => handleRequestReextract(row, true)}
                                  className={`underline font-semibold cursor-pointer ${
                                    row.status === 'failed' || !row.name || !row.idNumber
                                      ? 'text-rose-700 hover:text-rose-900'
                                      : 'text-slate-500 hover:text-[#0A1832]'
                                  }`}
                                >
                                  Try next model
                                </button>
                              )}
                          </div>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Inline Edit Modal */}
      {editingRow && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEdit}
            className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-md p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-[#0A1832]">Edit Extracted Data</h3>
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Full Name
                </label>
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  placeholder="e.g. Muhammad Ali Khan"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm text-[#0A1832] outline-none focus:border-[#0A1832]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    ID Number
                  </label>
                  <input
                    type="text"
                    value={editIdNumber}
                    onChange={(e) => setEditIdNumber(e.target.value)}
                    placeholder="e.g. AB1234567"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-sm text-[#0A1832] outline-none focus:border-[#0A1832]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    ID Type
                  </label>
                  <select
                    value={editIdType}
                    onChange={(e) => setEditIdType(e.target.value as ExtractedIdType | '')}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white text-[#0A1832] outline-none focus:border-[#0A1832]"
                  >
                    <option value="">Auto / None</option>
                    <option value="passport">Passport</option>
                    <option value="iqama">Iqama</option>
                    <option value="national_id">National ID</option>
                    <option value="visa">Visa</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Nationality / Country
                </label>
                <input
                  type="text"
                  value={editNationality}
                  onChange={(e) => setEditNationality(e.target.value)}
                  placeholder="e.g. Pakistan"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm text-[#0A1832] outline-none focus:border-[#0A1832]"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#0A1832] hover:bg-[#13294B] text-white text-xs font-bold cursor-pointer"
              >
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteConfirmRow && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-sm p-5 space-y-4">
            <h3 className="text-base font-extrabold text-[#0A1832]">Delete File &amp; Row?</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              This will remove <strong>{deleteConfirmRow.fileName}</strong> from the table and delete
              its temporary uploaded file.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteConfirmRow(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteRow}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Manual Edit Overwrite Confirmation on Re-extract */}
      {reextractConfirm && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-sm p-5 space-y-4">
            <h3 className="text-base font-extrabold text-[#0A1832]">Overwrite Manual Edits?</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              You manually edited <strong>{reextractConfirm.row.fileName}</strong>. Re-extracting
              with AI will replace your manual changes. Continue?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReextractConfirm(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = reextractConfirm;
                  setReextractConfirm(null);
                  void triggerReextract(target.row, target.tryNextModel);
                }}
                className="px-4 py-2 rounded-xl bg-[#0A1832] hover:bg-[#13294B] text-white text-xs font-bold cursor-pointer"
              >
                Re-extract
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Thumbnail Preview Modal */}
      {previewModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPreviewModal(null)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-xl w-full p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-bold text-[#0A1832] truncate">{previewModal.title}</span>
              <button
                type="button"
                onClick={() => setPreviewModal(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex items-center justify-center min-h-[220px]">
              {previewModal.url ? (
                <img
                  src={previewModal.url}
                  alt={previewModal.title}
                  className="max-h-[70vh] w-auto object-contain rounded-lg"
                />
              ) : (
                <div className="text-xs text-slate-500 text-center space-y-2">
                  <FileText className="w-8 h-8 mx-auto text-slate-400" />
                  <div>Preview thumbnail unavailable for this document format.</div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
