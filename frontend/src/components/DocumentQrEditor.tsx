import { useCallback, useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  FilePenLine,
  FileText,
  Info,
  Loader2,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react';
import {
  deleteUploadedItem,
  fetchApiCapabilities,
  uploadFileWithProgress,
  type CreatedQrRecord,
} from '../lib/api';
import {
  generateDocumentWithOriginalQr,
} from '../lib/documentQrFlow';
import {
  EDITABLE_DOC_RULES,
  formatBytes,
  validateEditableDocFile,
  type EditableDocKind,
} from '../lib/fileCheck';
import {
  inspectPdfForEditing,
  type PdfInspectionResult,
  type PdfPlacement,
} from '../lib/pdfEditor';
import { generateVerifiedQr } from '../lib/qrEngine';
import { createTimingLog } from '../lib/timingLog';
import { PdfQrPlacementPanel } from './PdfQrPlacementPanel';

// ─── Shared pdf.js worker (warm on app-load, reused for every PDF) ───────────
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

function triggerBlobDownload(blobUrl: string, filename: string) {
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

// ─── Step-status model ────────────────────────────────────────────────────────
type StepId =
  | 'reading'
  | 'inspecting'
  | 'loading-pdfjs'
  | 'qr'
  | 'uploading'
  | 'done';

type StepStatus = 'idle' | 'running' | 'done' | 'error';

interface StepState {
  id: StepId;
  label: string;
  status: StepStatus;
}

const INITIAL_STEPS: StepState[] = [
  { id: 'reading', label: 'Reading file', status: 'idle' },
  { id: 'inspecting', label: 'Checking PDF', status: 'idle' },
  { id: 'loading-pdfjs', label: 'Loading preview', status: 'idle' },
  { id: 'qr', label: 'Creating QR', status: 'idle' },
  { id: 'uploading', label: 'Uploading', status: 'idle' },
];

function StepStatusBar({ steps, uploadPct }: { steps: StepState[]; uploadPct: number }) {
  const active = steps.find((s) => s.status === 'running');
  const hasError = steps.some((s) => s.status === 'error');
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {steps.map((s) => {
          const isActive = s.status === 'running';
          const isDone = s.status === 'done';
          const isError = s.status === 'error';
          return (
            <span
              key={s.id}
              className={`inline-flex items-center gap-1 text-[11px] font-semibold font-mono transition-colors ${
                isActive
                  ? 'ck-gold-text'
                  : isDone
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : isError
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'ck-text-muted opacity-50'
              }`}
            >
              {isActive && <Loader2 className="w-3 h-3 animate-spin shrink-0" />}
              {isDone && <CheckCircle2 className="w-3 h-3 shrink-0" />}
              {isError && <AlertCircle className="w-3 h-3 shrink-0" />}
              {!isActive && !isDone && !isError && (
                <span className="w-3 h-3 rounded-full border border-current shrink-0" />
              )}
              {s.label}
            </span>
          );
        })}
      </div>

      {/* Only show progress bar when uploading and not done */}
      {active?.id === 'uploading' && uploadPct < 100 && (
        <div className="h-2 w-full bg-[var(--ck-surface-2)] rounded-full overflow-hidden border ck-border-hairline">
          <div
            className="h-full bg-[#D9A441] dark:bg-[#E8B94F] transition-all duration-150"
            style={{ width: `${uploadPct}%` }}
          />
        </div>
      )}

      {hasError && (
        <p className="text-[11px] text-rose-600 dark:text-rose-400 font-semibold">
          A step failed — see error message below.
        </p>
      )}
    </div>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────
export function DocumentQrEditor() {
  const [wordToPdfEnabled, setWordToPdfEnabled] = useState<boolean | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedKind, setSelectedKind] = useState<EditableDocKind | null>(null);
  const [dragActive, setDragActive] = useState(false);

  // ── Preparation state ──
  const [preparing, setPreparing] = useState(false);
  const [steps, setSteps] = useState<StepState[]>(INITIAL_STEPS);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // ── Editor session state ──
  const [originalRecord, setOriginalRecord] = useState<CreatedQrRecord | null>(null);
  /** True while background upload is still in flight */
  const [uploadPending, setUploadPending] = useState(false);
  const [sourceKind, setSourceKind] = useState<EditableDocKind | null>(null);
  const [workingPdfBytes, setWorkingPdfBytes] = useState<Uint8Array | null>(null);
  const [pdfDocument, setPdfDocument] = useState<PDFDocumentProxy | null>(null);
  const [inspection, setInspection] = useState<PdfInspectionResult | null>(null);

  // ── Final generated state ──
  const [safeMargin, setSafeMargin] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [generatedQrDataUrl, setGeneratedQrDataUrl] = useState<string | null>(null);
  const [qrModuleCount, setQrModuleCount] = useState<number>(33);
  const [savedPdfReady, setSavedPdfReady] = useState(false);
  const [finalPdfUrl, setFinalPdfUrl] = useState<string | null>(null);
  const [finalPdfFilename, setFinalPdfFilename] = useState('document.pdf');
  const [deletingOriginal, setDeletingOriginal] = useState(false);
  const [deletedMessage, setDeletedMessage] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const openReqIdRef = useRef(0);

  // ── Timing log ref ──
  const timingRef = useRef<ReturnType<typeof createTimingLog> | null>(null);

  useEffect(() => {
    let mounted = true;
    fetchApiCapabilities().then((caps) => {
      if (mounted) setWordToPdfEnabled(caps.wordToPdfEnabled);
    });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (pdfDocument) {
        pdfDocument.loadingTask.destroy().catch(() => {});
      }
    };
  }, [pdfDocument]);

  useEffect(() => {
    return () => {
      if (finalPdfUrl) {
        URL.revokeObjectURL(finalPdfUrl);
      }
    };
  }, [finalPdfUrl]);

  const setStep = useCallback((id: StepId, status: StepStatus) => {
    setSteps((prev) =>
      prev.map((s) => (s.id === id ? { ...s, status } : s))
    );
  }, []);

  const resetEditorSession = () => {
    openReqIdRef.current += 1;
    if (pdfDocument) {
      pdfDocument.loadingTask.destroy().catch(() => {});
    }
    if (finalPdfUrl) {
      URL.revokeObjectURL(finalPdfUrl);
    }
    setOriginalRecord(null);
    setUploadPending(false);
    setSourceKind(null);
    setWorkingPdfBytes(null);
    setPdfDocument(null);
    setInspection(null);
    setGeneratedQrDataUrl(null);
    setSavedPdfReady(false);
    setFinalPdfUrl(null);
    setDeletedMessage(null);
    setError(null);
    setUploadError(null);
    setUploadProgress(0);
    setSteps(INITIAL_STEPS.map((s) => ({ ...s, status: 'idle' })));
    timingRef.current = null;
  };

  /**
   * Fast-open flow for PDFs:
   *   1. Read file bytes  → local
   *   2. Inspect PDF      → local (pdf-lib)
   *   3. Load pdf.js      → local
   *   4. Generate QR      → local (synchronous)
   *   5. Show editor
   *   6. Upload in background → server
   *   7. Enable Download button when upload completes
   */
  const openDocumentSession = useCallback(
    async (file: File, kind: EditableDocKind, _token: string) => {
      const reqId = ++openReqIdRef.current;
      setError(null);
      setUploadError(null);

      if (kind === 'word' && wordToPdfEnabled === false) {
        setError(
          'Word-to-PDF conversion is coming soon on this server. Please export your Word document as a PDF first and upload the PDF here.'
        );
        return;
      }

      setPreparing(true);
      setUploadProgress(0);
      setSteps(INITIAL_STEPS.map((s) => ({ ...s, status: 'idle' })));

      const timing = createTimingLog(`PDF open: ${file.name} (${formatBytes(file.size)})`);
      timingRef.current = timing;

      // ── STEP 1: Read file bytes (local) ──────────────────────────────────
      setStep('reading', 'running');
      timing.mark('reading file');
      let pdfBytes: Uint8Array;
      try {
        pdfBytes = new Uint8Array(await file.arrayBuffer());
        timing.mark('reading done');
      } catch (err) {
        timing.mark('reading FAILED');
        timing.report();
        setStep('reading', 'error');
        if (openReqIdRef.current === reqId) {
          setError(err instanceof Error ? err.message : 'Could not read the file.');
          setPreparing(false);
        }
        return;
      }
      if (openReqIdRef.current !== reqId) return;
      setStep('reading', 'done');

      // ── STEP 2: Inspect PDF (local, pdf-lib) ─────────────────────────────
      setStep('inspecting', 'running');
      timing.mark('inspecting PDF');
      let pdfInspection: PdfInspectionResult;
      try {
        pdfInspection = await inspectPdfForEditing(pdfBytes);
        timing.mark('inspection done');
      } catch (err) {
        timing.mark('inspection FAILED');
        timing.report();
        setStep('inspecting', 'error');
        if (openReqIdRef.current === reqId) {
          setError(err instanceof Error ? err.message : 'Unable to open PDF.');
          setPreparing(false);
        }
        return;
      }
      if (openReqIdRef.current !== reqId) return;
      setStep('inspecting', 'done');

      // ── STEP 3: Load pdf.js (local) ──────────────────────────────────────
      setStep('loading-pdfjs', 'running');
      timing.mark('getDocument');
      let loadedPdf: PDFDocumentProxy;
      try {
        const loadingTask = pdfjsLib.getDocument({ data: pdfBytes.slice() });
        loadedPdf = await loadingTask.promise;
        timing.mark('getDocument done');
      } catch (err) {
        timing.mark('getDocument FAILED');
        timing.report();
        setStep('loading-pdfjs', 'error');
        if (openReqIdRef.current === reqId) {
          setError(err instanceof Error ? err.message : 'Could not parse PDF preview.');
          setPreparing(false);
        }
        return;
      }
      if (openReqIdRef.current !== reqId) {
        loadedPdf.loadingTask.destroy().catch(() => {});
        return;
      }
      setStep('loading-pdfjs', 'done');

      // ── STEP 4: Generate QR (synchronous, uses a placeholder URL first) ──
      //    We'll use the actual shortUrl once upload completes. For now we
      //    reserve the QR slot with a placeholder so the user sees something
      //    immediately. The placeholder URL will be replaced when the upload
      //    result arrives. We skip the QR step here and generate it after
      //    we have the short ID from the upload.
      //
      //    Strategy: show editor now (with null qrDataUrl → placeholder QR),
      //    upload in background, replace QR data url when upload finishes.
      //    Download button stays disabled until upload confirms.

      // Show editor immediately with placeholder QR
      setStep('qr', 'running');
      timing.mark('showing editor');

      if (openReqIdRef.current !== reqId) {
        loadedPdf.loadingTask.destroy().catch(() => {});
        return;
      }

      // Transition to editor view — preview is visible NOW
      setWorkingPdfBytes(pdfBytes);
      setPdfDocument(loadedPdf);
      setInspection(pdfInspection);
      setSourceKind(kind);
      setUploadPending(true);
      setPreparing(false); // Hide the loading card

      timing.mark('editor visible');
      console.info(
        '[CK] First paint ready in',
        Math.round(performance.now() - (timing.report()[0]?.startMs ?? 0)),
        'ms (upload running in background)'
      );

      // ── STEP 5: Upload in background ─────────────────────────────────────
      setStep('uploading', 'running');
      timing.mark('upload start');

      let uploadedRecord: CreatedQrRecord | null = null;
      try {
        uploadedRecord = await uploadFileWithProgress({
          file,
          category: 'document',
          turnstileToken: '',
          onProgress: (pct) => {
            if (openReqIdRef.current === reqId) setUploadProgress(pct);
          },
        });
        timing.mark('upload done');
      } catch (err) {
        timing.mark('upload FAILED');
        timing.report();
        setStep('uploading', 'error');
        if (openReqIdRef.current === reqId) {
          setUploadError(
            err instanceof Error ? err.message : 'Upload failed. Please retry.'
          );
          setUploadPending(false);
        }
        return;
      }

      if (openReqIdRef.current !== reqId) {
        // User changed file — delete the uploaded record
        void deleteUploadedItem(uploadedRecord.id, uploadedRecord.deleteToken).catch(() => {});
        return;
      }
      setStep('uploading', 'done');

      // ── Now we have the short URL — generate the real QR ─────────────────
      setStep('qr', 'running');
      timing.mark('QR generation');
      let verifiedQr: ReturnType<typeof generateVerifiedQr>;
      try {
        verifiedQr = generateVerifiedQr({
          shortUrl: uploadedRecord.shortUrl,
          sizePx: 1000,
          errorCorrection: 'M',
          fgColor: '#0A1832',
          bgColor: '#FFFFFF',
          safeMargin,
          strictMargin: true,
        });
        timing.mark('QR done');
      } catch (err) {
        timing.mark('QR FAILED');
        timing.report();
        setStep('qr', 'error');
        // Keep editor open — user can still see the placeholder
        if (openReqIdRef.current === reqId) {
          setError(err instanceof Error ? err.message : 'QR generation failed.');
          setOriginalRecord(uploadedRecord);
          setUploadPending(false);
        }
        return;
      }

      if (openReqIdRef.current !== reqId) {
        void deleteUploadedItem(uploadedRecord.id, uploadedRecord.deleteToken).catch(() => {});
        return;
      }

      // ── Everything done — unlock Download button ───────────────────────
      setOriginalRecord(uploadedRecord);
      setGeneratedQrDataUrl(verifiedQr.pngDataUrl);
      setQrModuleCount(verifiedQr.moduleCount);
      setUploadPending(false);
      setStep('qr', 'done');

      timing.report(); // Print final table to console
    },
    [safeMargin, wordToPdfEnabled, setStep]
  );

  // ── Retry upload if it failed ─────────────────────────────────────────────
  const handleRetryUpload = useCallback(async () => {
    if (!selectedFile || !workingPdfBytes || !inspection || !pdfDocument) return;
    setUploadError(null);
    setUploadProgress(0);
    setStep('uploading', 'running');
    setUploadPending(true);

    const reqId = openReqIdRef.current;
    let uploadedRecord: CreatedQrRecord | null = null;
    try {
      uploadedRecord = await uploadFileWithProgress({
        file: selectedFile,
        category: 'document',
        turnstileToken: '',
        onProgress: (pct) => {
          if (openReqIdRef.current === reqId) setUploadProgress(pct);
        },
      });
    } catch (err) {
      setStep('uploading', 'error');
      if (openReqIdRef.current === reqId) {
        setUploadError(err instanceof Error ? err.message : 'Upload failed. Please retry.');
        setUploadPending(false);
      }
      return;
    }
    if (openReqIdRef.current !== reqId) {
      void deleteUploadedItem(uploadedRecord.id, uploadedRecord.deleteToken).catch(() => {});
      return;
    }
    setStep('uploading', 'done');

    // Regenerate QR with real short URL
    setStep('qr', 'running');
    try {
      const verifiedQr = generateVerifiedQr({
        shortUrl: uploadedRecord.shortUrl,
        sizePx: 1000,
        errorCorrection: 'M',
        fgColor: '#0A1832',
        bgColor: '#FFFFFF',
        safeMargin,
        strictMargin: true,
      });
      setOriginalRecord(uploadedRecord);
      setGeneratedQrDataUrl(verifiedQr.pngDataUrl);
      setQrModuleCount(verifiedQr.moduleCount);
      setUploadPending(false);
      setStep('qr', 'done');
    } catch (err) {
      setStep('qr', 'error');
      setError(err instanceof Error ? err.message : 'QR generation failed.');
      setOriginalRecord(uploadedRecord);
      setUploadPending(false);
    }
  }, [selectedFile, workingPdfBytes, inspection, pdfDocument, safeMargin, setStep]);

  // Re-render editor preview QR whenever the safe quiet margin checkbox changes
  useEffect(() => {
    if (!originalRecord || deletedMessage) return;
    try {
      const updated = generateVerifiedQr({
        shortUrl: originalRecord.shortUrl,
        sizePx: 1000,
        errorCorrection: 'M',
        fgColor: '#0A1832',
        bgColor: '#FFFFFF',
        safeMargin,
        strictMargin: true,
      });
      setGeneratedQrDataUrl(updated.pngDataUrl);
      setQrModuleCount(updated.moduleCount);
    } catch {
      // Keep current preview if regeneration fails
    }
  }, [originalRecord, safeMargin, deletedMessage]);

  const handleFilePicked = async (file: File | undefined) => {
    if (!file) return;
    resetEditorSession();
    const check = validateEditableDocFile(file);
    if (!check.ok) {
      setSelectedFile(null);
      setSelectedKind(null);
      setError(check.error);
      return;
    }

    setError(null);
    setSelectedFile(file);
    setSelectedKind(check.kind);

    if (check.kind === 'pdf') {
      void openDocumentSession(file, 'pdf', '');
    }
  };

  const handleOpenDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile || !selectedKind) return;
    await openDocumentSession(selectedFile, selectedKind, '');
  };

  const handleDownloadPdfWithQr = async (placements: PdfPlacement[]) => {
    if (
      !workingPdfBytes ||
      !originalRecord ||
      !selectedFile ||
      placements.length === 0 ||
      deletedMessage ||
      uploadPending
    ) {
      return;
    }

    setError(null);
    setGenerating(true);

    try {
      const generated = await generateDocumentWithOriginalQr({
        workingPdfBytes,
        originalRecord,
        originalFilename: selectedFile.name,
        placements,
        qrStyle: { safeMargin },
      });

      const outBuffer = new ArrayBuffer(generated.outputPdfBytes.byteLength);
      new Uint8Array(outBuffer).set(generated.outputPdfBytes);

      const blobUrl = URL.createObjectURL(new Blob([outBuffer], { type: 'application/pdf' }));
      if (finalPdfUrl) URL.revokeObjectURL(finalPdfUrl);

      setGeneratedQrDataUrl(generated.qrPngDataUrl);
      setFinalPdfUrl(blobUrl);
      setFinalPdfFilename(generated.outputFilename);
      setSavedPdfReady(true);
      triggerBlobDownload(blobUrl, generated.outputFilename);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to embed QR code into PDF.');
    } finally {
      setGenerating(false);
    }
  };

  const handleDeleteOriginal = async () => {
    if (!originalRecord) return;
    setDeletingOriginal(true);
    try {
      await deleteUploadedItem(originalRecord.id, originalRecord.deleteToken);
      setDeletedMessage(
        'Original file removed from server. Scanning the QR code in your PDF will no longer open it.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete file.');
    } finally {
      setDeletingOriginal(false);
    }
  };

  const isEditorOpen = Boolean(pdfDocument && inspection && workingPdfBytes);
  const wordBlockedByServer = selectedKind === 'word' && wordToPdfEnabled === false;

  // ── Loading view (upload card with step status) ────────────────────────────
  if (preparing || (isEditorOpen && preparing)) {
    // This block is unreachable once setPreparing(false) is called right after
    // the editor transitions, but kept for safety.
  }

  if (!isEditorOpen) {
    return (
      <section className="max-w-2xl mx-auto px-4 sm:px-6 pt-8 pb-4 space-y-5">
        {/* Session Protocol Bar */}
        <div className="ck-card-compact px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 font-mono text-[11px] ck-text-muted">
            <span className="font-bold uppercase tracking-wider ck-text-main">Edit QR in File</span>
            <ChevronRight className="w-3.5 h-3.5 opacity-60" />
            <span>Document Stamping</span>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 font-mono text-[11px]">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#0A1832] text-white dark:bg-[#E8B94F] dark:text-[#0B0B0F] font-semibold">
              <span className="w-1.5 h-1.5 rounded-full bg-[#D9A441] dark:bg-[#0B0B0F] animate-pulse" />
              <span>1. Upload</span>
            </span>
            <ArrowRight className="w-3 h-3 ck-text-muted opacity-50" />
            <span className="ck-text-muted">2. Place QR</span>
            <ArrowRight className="w-3 h-3 ck-text-muted opacity-50" />
            <span className="ck-text-muted">3. Download</span>
          </div>
        </div>

        {/* Section Heading */}
        <div className="text-center space-y-2">
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold ck-text-main tracking-tight">
            Place a scannable QR code inside{' '}
            <span className="ck-gold-text">any PDF or Word file</span>
          </h1>
          <p className="text-xs sm:text-sm ck-text-muted max-w-xl mx-auto">
            Upload your document, drag and resize the vector QR on any page, and download a crisp
            print-ready PDF.
          </p>
        </div>

        {/* Upload Card */}
        <form onSubmit={handleOpenDocument} className="ck-card p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <span className="w-10 h-10 rounded-xl ck-gold-tint flex items-center justify-center shrink-0">
                <FilePenLine className="w-5 h-5" />
              </span>
              <div>
                <h2 className="font-display text-base font-bold ck-text-main">
                  Add QR to Document
                </h2>
                <p className="text-xs ck-text-muted">
                  Place a QR code on any page and download the PDF.
                </p>
              </div>
            </div>

            {wordToPdfEnabled !== null && (
              <span
                className={`font-mono text-[10px] font-bold px-2.5 py-1 rounded-full border ${
                  wordToPdfEnabled
                    ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border-emerald-500/25'
                    : 'ck-gold-tint'
                }`}
              >
                {wordToPdfEnabled ? 'PDF & Word Ready' : 'PDF Ready · Word Coming Soon'}
              </span>
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept={EDITABLE_DOC_RULES.accept}
            onChange={(e) => {
              const picked = e.target.files?.[0];
              e.target.value = '';
              void handleFilePicked(picked);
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
              void handleFilePicked(e.dataTransfer.files?.[0]);
            }}
            className={`border-2 border-dashed rounded-2xl p-6 text-center transition cursor-pointer ${
              dragActive
                ? 'border-[#D9A441] dark:border-[#E8B94F] bg-[var(--brand-gold-soft)]'
                : 'border-[var(--brand-gold-border)] hover:border-[#D9A441] dark:hover:border-[#E8B94F] bg-[var(--ck-surface-2)]/70 hover:bg-[var(--ck-surface-2)]'
            }`}
          >
            {selectedFile ? (
              <div className="flex items-center justify-between gap-3 bg-[var(--ck-surface)] border ck-border-hairline rounded-xl px-4 py-3 text-left shadow-xs">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl ck-gold-tint flex items-center justify-center shrink-0">
                    <FileText className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs sm:text-sm font-bold ck-text-main truncate">
                      {selectedFile.name}
                    </div>
                    <div className="font-mono text-[11px] ck-text-muted mt-0.5">
                      {formatBytes(selectedFile.size)} &middot;{' '}
                      {selectedKind === 'word' ? 'Word Document' : 'PDF Document'}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedFile(null);
                    setSelectedKind(null);
                    setError(null);
                    setSteps(INITIAL_STEPS.map((s) => ({ ...s, status: 'idle' })));
                  }}
                  aria-label="Remove selected document"
                  className="p-1.5 rounded-full ck-text-muted hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 transition cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <div className="space-y-2 py-2">
                <div className="w-12 h-12 rounded-2xl ck-gold-tint flex items-center justify-center mx-auto">
                  <Upload className="w-5 h-5" />
                </div>
                <div className="font-display text-sm font-bold ck-text-main">
                  Click to choose a PDF or Word document
                </div>
                <div className="text-xs ck-text-muted">
                  or drag &amp; drop here &middot; up to {EDITABLE_DOC_RULES.maxLabel}
                </div>
                <div className="font-mono text-[11px] ck-text-muted opacity-80">
                  Allowed: PDF, DOC, DOCX (PDF opens directly; Word converts to PDF)
                </div>
              </div>
            )}
          </div>

          {selectedKind === 'word' && wordToPdfEnabled === false && (
            <div className="flex items-start gap-2.5 ck-gold-tint rounded-xl p-3 text-xs leading-relaxed">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <strong>Word conversion coming soon:</strong> The live server does not have the
                Word-to-PDF converter enabled yet. Please export or save your Word file as a{' '}
                <strong>PDF</strong> first and upload the PDF here.
              </div>
            </div>
          )}

          {selectedKind === 'word' && wordToPdfEnabled !== false && (
            <div className="flex items-start gap-2.5 ck-gold-tint rounded-xl p-3 text-xs leading-relaxed">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                Your Word file will be converted to PDF. Fonts, tables or spacing may shift slightly,
                and you will download a PDF.
              </div>
            </div>
          )}

          <div className="flex items-start gap-2.5 ck-surface-recessed rounded-xl p-3 text-xs ck-text-muted leading-relaxed">
            <Info className="w-4 h-4 text-[#D9A441] dark:text-[#E8B94F] shrink-0 mt-0.5" />
            <div>
              <p>
                Files are kept as long as storage is available; the oldest files may be removed when
                the storage limit is reached.
              </p>
              <p className="mt-0.5">
                Anyone who has the short link can open the file. Do not upload private or illegal
                material.
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <label className="flex items-center gap-2.5 text-xs ck-text-muted cursor-pointer select-none">
              <input
                type="checkbox"
                checked={safeMargin}
                onChange={(e) => setSafeMargin(e.target.checked)}
                className="w-4 h-4 accent-[#D9A441] dark:accent-[#E8B94F] rounded shrink-0"
              />
              <span>Add a safe quiet margin (recommended for printing and scanning)</span>
            </label>
            {!safeMargin && (
              <div className="flex items-center gap-2 text-[11px] ck-gold-tint rounded-xl px-3 py-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Disabling the quiet margin can make some phone cameras struggle to detect the QR code.
                </span>
              </div>
            )}
          </div>

          {/* Step-by-step status (shown while preparing) */}
          {preparing && (
            <StepStatusBar steps={steps} uploadPct={uploadProgress} />
          )}

          {error && (
            <div className="flex items-start gap-2 bg-rose-500/10 border border-rose-500/25 rounded-xl p-3 text-xs text-rose-700 dark:text-rose-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={preparing || !selectedFile || wordBlockedByServer}
            className="ck-btn-primary w-full h-[52px] px-4 rounded-[14px] font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"
          >
            {preparing ? (
              <>
                <Loader2 className="w-4 h-4 text-[#D9A441] dark:text-[#0B0B0F] animate-spin" />
                <span>Opening Editor…</span>
              </>
            ) : selectedKind === 'word' ? (
              <>
                <FilePenLine className="w-4 h-4 text-[#D9A441] dark:text-[#0B0B0F]" />
                <span>Upload &amp; Convert to PDF</span>
              </>
            ) : (
              <>
                <FilePenLine className="w-4 h-4 text-[#D9A441] dark:text-[#0B0B0F]" />
                <span>Open PDF in Editor</span>
              </>
            )}
          </button>
        </form>
      </section>
    );
  }

  // ── Editor view ────────────────────────────────────────────────────────────
  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 pt-2.5 space-y-2">
      {/* Background upload status banner */}
      {uploadPending && !uploadError && (
        <div className="ck-card-compact px-3 py-1.5 flex flex-wrap items-center gap-2">
          <StepStatusBar steps={steps} uploadPct={uploadProgress} />
          <p className="text-[11px] ck-text-muted ml-auto">
            Preview is live. Download unlocks when upload completes.
          </p>
        </div>
      )}

      {/* Upload error with retry button */}
      {uploadError && (
        <div className="flex items-start gap-2.5 bg-rose-500/10 border border-rose-500/30 rounded-xl px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="flex-1">
            <strong className="block font-bold">Upload failed</strong>
            <span>{uploadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void handleRetryUpload()}
            className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-700 dark:text-rose-300 font-semibold text-[11px] transition cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3 h-3" />
            Retry
          </button>
        </div>
      )}

      <PdfQrPlacementPanel
        pdfDocument={pdfDocument!}
        inspection={inspection!}
        qrPngDataUrl={generatedQrDataUrl}
        qrModuleCount={qrModuleCount}
        documentName={selectedFile?.name || 'Place the QR on your PDF'}
        sourceKindLabel={sourceKind === 'word' ? 'Converted from Word' : null}
        isGeneratingQr={uploadPending}
        safeMargin={safeMargin}
        onSafeMarginChange={setSafeMargin}
        downloading={generating}
        downloadSuccess={savedPdfReady}
        downloadError={error}
        onDownloadAgain={
          finalPdfUrl ? () => triggerBlobDownload(finalPdfUrl, finalPdfFilename) : undefined
        }
        onChangeFile={() => {
          resetEditorSession();
          setSelectedFile(null);
          setSelectedKind(null);
        }}
        onDownloadPdfWithQr={handleDownloadPdfWithQr}
        originalRecord={originalRecord}
        uploadPending={uploadPending}
        deletingOriginal={deletingOriginal}
        deletedMessage={deletedMessage}
        onDeleteOriginal={handleDeleteOriginal}
        onUploadAnotherAfterDelete={() => {
          resetEditorSession();
          setSelectedFile(null);
          setSelectedKind(null);
        }}
      />
    </div>
  );
}
