import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FilePenLine,
  FileText,
  Info,
  Loader2,
  Move,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  deleteUploadedItem,
  fetchApiCapabilities,
  TURNSTILE_SITE_KEY,
  type CreatedQrRecord,
} from '../lib/api';
import {
  generateDocumentWithOriginalQr,
  prepareDocumentForEditor,
} from '../lib/documentQrFlow';
import {
  EDITABLE_DOC_RULES,
  formatBytes,
  validateEditableDocFile,
  type EditableDocKind,
} from '../lib/fileCheck';
import { loadQrPlacementPrefs, saveQrPlacementPrefs } from '../lib/homePrefs';
import {
  checkQrRegionDark,
  clampSquarePlacement,
  copyPlacementToPage,
  createDefaultPage1Placement,
  createPlacementFromPrefs,
  getPlacementPrintCm,
  getQrWidthPctBounds,
  inspectPdfForEditing,
  PT_PER_CM,
  type PdfInspectionResult,
  type PdfPlacement,
} from '../lib/pdfEditor';
import { generateVerifiedQr } from '../lib/qrEngine';
import { PdfPageCanvas } from './PdfPageCanvas';
import { TurnstileBox } from './TurnstileBox';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const ZOOM_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3] as const;

function triggerBlobDownload(blobUrl: string, filename: string) {
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function DocumentQrEditor() {
  const [wordToPdfEnabled, setWordToPdfEnabled] = useState<boolean | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedKind, setSelectedKind] = useState<EditableDocKind | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);

  const [preparing, setPreparing] = useState(false);
  const [prepareStage, setPrepareStage] = useState('');
  const [uploadProgress, setUploadProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  // Loaded editor session state
  const [originalRecord, setOriginalRecord] = useState<CreatedQrRecord | null>(null);
  const [sourceKind, setSourceKind] = useState<EditableDocKind | null>(null);
  const [workingPdfBytes, setWorkingPdfBytes] = useState<Uint8Array | null>(null);
  const [pdfDocument, setPdfDocument] = useState<PDFDocumentProxy | null>(null);
  const [inspection, setInspection] = useState<PdfInspectionResult | null>(null);

  const [zoom, setZoom] = useState<number>(1);
  const [currentPageIndex, setCurrentPageIndex] = useState(0);
  const [copyPageInput, setCopyPageInput] = useState('2');

  const [placements, setPlacements] = useState<PdfPlacement[]>([]);
  const [selectedPlacementId, setSelectedPlacementId] = useState<string | null>(null);
  const [liveCmOverride, setLiveCmOverride] = useState<{ id: string; cm: number } | null>(null);
  const [isDarkRegion, setIsDarkRegion] = useState(false);
  const [pendingAutoOpenPdf, setPendingAutoOpenPdf] = useState<File | null>(null);

  // Final generated state
  const [generating, setGenerating] = useState(false);
  const [generatedQrDataUrl, setGeneratedQrDataUrl] = useState<string | null>(null);
  const [savedPdfReady, setSavedPdfReady] = useState(false);
  const [finalPdfUrl, setFinalPdfUrl] = useState<string | null>(null);
  const [finalPdfFilename, setFinalPdfFilename] = useState('document-with-qr.pdf');
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);
  const [deletingOriginal, setDeletingOriginal] = useState(false);
  const [deletedMessage, setDeletedMessage] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const pageCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const openReqIdRef = useRef(0);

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

  const resetEditorSession = () => {
    openReqIdRef.current += 1;
    if (pdfDocument) {
      pdfDocument.loadingTask.destroy().catch(() => {});
    }
    if (finalPdfUrl) {
      URL.revokeObjectURL(finalPdfUrl);
    }
    pageCanvasRef.current = null;
    setPendingAutoOpenPdf(null);
    setOriginalRecord(null);
    setSourceKind(null);
    setWorkingPdfBytes(null);
    setPdfDocument(null);
    setInspection(null);
    setCurrentPageIndex(0);
    setPlacements([]);
    setSelectedPlacementId(null);
    setLiveCmOverride(null);
    setIsDarkRegion(false);
    setGeneratedQrDataUrl(null);
    setSavedPdfReady(false);
    setFinalPdfUrl(null);
    setDeletedMessage(null);
    setError(null);
    setUploadProgress(0);
  };

  const openDocumentSession = useCallback(
    async (file: File, kind: EditableDocKind, token: string) => {
      const reqId = ++openReqIdRef.current;
      setError(null);
      setPendingAutoOpenPdf(null);

      if (kind === 'word' && wordToPdfEnabled === false) {
        setError(
          'Word-to-PDF conversion is coming soon on this server. Please export your Word document as a PDF first and upload the PDF here.'
        );
        return;
      }

      if (TURNSTILE_SITE_KEY && !token) {
        setError('Please complete the security verification check.');
        return;
      }

      setPreparing(true);
      setUploadProgress(0);
      let uploadedRecordToCleanup: CreatedQrRecord | null = null;

      try {
        const prepared = await prepareDocumentForEditor({
          file,
          kind,
          turnstileToken: token,
          onStage: setPrepareStage,
          onProgress: (pct) => {
            if (openReqIdRef.current === reqId) setUploadProgress(pct);
          },
        });
        uploadedRecordToCleanup = prepared.originalRecord;

        setPrepareStage('Generating QR & loading PDF pages...');
        const verifiedQr = generateVerifiedQr({
          shortUrl: prepared.originalRecord.shortUrl,
          sizePx: 1000,
          errorCorrection: 'M',
          fgColor: '#0A1832',
          bgColor: '#FFFFFF',
          safeMargin: true,
        });

        // Pass a copy (.slice()) because pdf.js transfers the ArrayBuffer to its worker thread
        const loadingTask = pdfjsLib.getDocument({ data: prepared.pdfBytes.slice() });
        const loadedPdf = await loadingTask.promise;

        if (openReqIdRef.current !== reqId) {
          await loadingTask.destroy().catch(() => {});
          if (uploadedRecordToCleanup) {
            void deleteUploadedItem(
              uploadedRecordToCleanup.id,
              uploadedRecordToCleanup.deleteToken
            ).catch(() => {});
          }
          return;
        }

        if (prepared.inspection.pageCount !== loadedPdf.numPages) {
          await loadingTask.destroy().catch(() => {});
          throw new Error('Converted PDF page count did not match.');
        }

        const page1 = prepared.inspection.pages[0];
        const restoredPlacement = createPlacementFromPrefs(
          page1,
          loadQrPlacementPrefs(),
          `qr-${crypto.randomUUID()}`
        );

        uploadedRecordToCleanup = null;
        setOriginalRecord(prepared.originalRecord);
        setWorkingPdfBytes(prepared.pdfBytes);
        setPdfDocument(loadedPdf);
        setInspection(prepared.inspection);
        setSourceKind(kind);
        setZoom(1);
        setCurrentPageIndex(0);
        setCopyPageInput(prepared.inspection.pageCount > 1 ? '2' : '1');
        setPlacements([restoredPlacement]);
        setSelectedPlacementId(restoredPlacement.id);
        setGeneratedQrDataUrl(verifiedQr.pngDataUrl);
        setTurnstileResetKey((k) => k + 1);
      } catch (err) {
        if (uploadedRecordToCleanup) {
          void deleteUploadedItem(
            uploadedRecordToCleanup.id,
            uploadedRecordToCleanup.deleteToken
          ).catch(() => {});
        }
        if (openReqIdRef.current === reqId) {
          setError(err instanceof Error ? err.message : 'Unable to open document in PDF editor.');
          setTurnstileResetKey((k) => k + 1);
        }
      } finally {
        if (openReqIdRef.current === reqId) {
          setPreparing(false);
          setPrepareStage('');
        }
      }
    },
    [wordToPdfEnabled]
  );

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

    if (check.kind === 'pdf') {
      try {
        const previewBytes = new Uint8Array(await file.arrayBuffer());
        await inspectPdfForEditing(previewBytes);
      } catch (err) {
        setSelectedFile(null);
        setSelectedKind(null);
        setError(err instanceof Error ? err.message : 'Unable to open PDF.');
        return;
      }
    }

    setError(null);
    setSelectedFile(file);
    setSelectedKind(check.kind);

    if (check.kind === 'pdf') {
      if (!TURNSTILE_SITE_KEY || turnstileToken) {
        void openDocumentSession(file, 'pdf', turnstileToken);
      } else {
        setPendingAutoOpenPdf(file);
      }
    }
  };

  useEffect(() => {
    if (!pendingAutoOpenPdf || preparing) return;
    if (TURNSTILE_SITE_KEY && !turnstileToken) return;
    const fileToOpen = pendingAutoOpenPdf;
    setPendingAutoOpenPdf(null);
    void openDocumentSession(fileToOpen, 'pdf', turnstileToken);
  }, [pendingAutoOpenPdf, preparing, turnstileToken, openDocumentSession]);

  const handleOpenDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile || !selectedKind) return;
    await openDocumentSession(selectedFile, selectedKind, turnstileToken);
  };

  const activePlacement = useMemo(() => {
    const onCurrentPage = placements.find(
      (p) => p.pageIndex === currentPageIndex && p.id === selectedPlacementId
    );
    if (onCurrentPage) return onCurrentPage;
    return (
      placements.find((p) => p.pageIndex === currentPageIndex) ??
      placements.find((p) => p.id === selectedPlacementId) ??
      placements[0] ??
      null
    );
  }, [placements, selectedPlacementId, currentPageIndex]);

  const activePageGeom = useMemo(() => {
    if (!inspection || !activePlacement) return null;
    return inspection.pages[activePlacement.pageIndex] ?? null;
  }, [inspection, activePlacement]);

  const currentPageGeom = useMemo(() => {
    if (!inspection) return null;
    return inspection.pages[currentPageIndex] ?? inspection.pages[0] ?? null;
  }, [inspection, currentPageIndex]);

  const activeSizeDisplay = useMemo(() => {
    if (!activePlacement || !activePageGeom) return null;
    if (liveCmOverride && liveCmOverride.id === activePlacement.id) {
      return { widthCm: liveCmOverride.cm, heightCm: liveCmOverride.cm };
    }
    return getPlacementPrintCm(activePlacement, activePageGeom);
  }, [activePlacement, activePageGeom, liveCmOverride]);

  const evaluateDarkUnderPlacement = useCallback(
    (target: PdfPlacement | null) => {
      const canvas = pageCanvasRef.current;
      if (!canvas || !target || target.pageIndex !== currentPageIndex) {
        setIsDarkRegion(false);
        return;
      }
      setIsDarkRegion(checkQrRegionDark(canvas, target));
    },
    [currentPageIndex]
  );

  useEffect(() => {
    evaluateDarkUnderPlacement(activePlacement);
  }, [activePlacement, evaluateDarkUnderPlacement]);

  const handleCanvasReady = useCallback(
    (canvas: HTMLCanvasElement) => {
      pageCanvasRef.current = canvas;
      evaluateDarkUnderPlacement(activePlacement);
    },
    [activePlacement, evaluateDarkUnderPlacement]
  );

  const goToPage = (pageIndex: number) => {
    if (!inspection) return;
    const safeIdx = Math.max(0, Math.min(inspection.pageCount - 1, pageIndex));
    if (safeIdx === currentPageIndex) return;
    const targetPage = inspection.pages[safeIdx];
    if (!targetPage) return;

    pageCanvasRef.current = null;
    setIsDarkRegion(false);
    setLiveCmOverride(null);
    setCurrentPageIndex(safeIdx);

    if (placements.length === 1) {
      const only = placements[0];
      const moved = createPlacementFromPrefs(
        targetPage,
        { xFrac: only.x, yFrac: only.y, wFrac: only.w },
        only.id
      );
      setPlacements([moved]);
      setSelectedPlacementId(moved.id);
    } else {
      const existingOnTarget = placements.find((p) => p.pageIndex === safeIdx);
      if (existingOnTarget) {
        setSelectedPlacementId(existingOnTarget.id);
      }
    }
  };

  const handleUpdatePlacement = (id: string, next: Pick<PdfPlacement, 'x' | 'y' | 'w' | 'h'>) => {
    setLiveCmOverride(null);
    setSavedPdfReady(false);
    setPlacements((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...next } : item))
    );
    saveQrPlacementPrefs({ xFrac: next.x, yFrac: next.y, wFrac: next.w });
  };

  const handleResetPosition = () => {
    if (!currentPageGeom) return;
    setLiveCmOverride(null);
    setSavedPdfReady(false);
    const targetId = activePlacement?.id ?? `qr-${crypto.randomUUID()}`;
    const fresh = createDefaultPage1Placement(currentPageGeom, targetId);
    if (placements.some((p) => p.id === targetId && p.pageIndex === currentPageIndex)) {
      setPlacements((prev) => prev.map((p) => (p.id === targetId ? fresh : p)));
    } else {
      setPlacements((prev) => [...prev, fresh]);
    }
    setSelectedPlacementId(fresh.id);
    saveQrPlacementPrefs({ xFrac: fresh.x, yFrac: fresh.y, wFrac: fresh.w });
  };

  const handleLiveSizeChange = (id: string, liveWidthPx: number, pageCssWidth: number) => {
    if (!inspection || pageCssWidth <= 0) return;
    const target = placements.find((p) => p.id === id);
    const pageGeom = target ? inspection.pages[target.pageIndex] : null;
    if (!pageGeom) return;
    const cm = Number((((liveWidthPx / pageCssWidth) * pageGeom.displayedWidthPt) / PT_PER_CM).toFixed(1));
    setLiveCmOverride({ id, cm });
  };

  const handleCopyToPage = () => {
    if (!inspection || !activePlacement || !activePageGeom) return;
    const pageNum = Number.parseInt(copyPageInput, 10);
    if (!Number.isInteger(pageNum) || pageNum < 1 || pageNum > inspection.pageCount) {
      setError(`Enter a page number between 1 and ${inspection.pageCount}.`);
      return;
    }
    const targetIdx = pageNum - 1;
    const targetPage = inspection.pages[targetIdx];
    const copied = copyPlacementToPage(
      activePlacement,
      activePageGeom,
      targetPage,
      `qr-${crypto.randomUUID()}`
    );
    setError(null);
    setSavedPdfReady(false);
    setPlacements((prev) => [...prev, copied]);
    setSelectedPlacementId(copied.id);
    goToPage(targetIdx);
  };

  const handleCopyToAllPages = () => {
    if (!inspection || !activePlacement || !activePageGeom) return;
    const existingPages = new Set(placements.map((p) => p.pageIndex));
    const additions: PdfPlacement[] = [];
    for (const page of inspection.pages) {
      if (existingPages.has(page.pageIndex)) continue;
      additions.push(
        copyPlacementToPage(
          activePlacement,
          activePageGeom,
          page,
          `qr-${crypto.randomUUID()}`
        )
      );
    }
    if (additions.length === 0) return;
    setError(null);
    setSavedPdfReady(false);
    setPlacements((prev) => [...prev, ...additions]);
  };

  const handleRemovePlacement = (id: string) => {
    if (placements.length <= 1) return;
    setSavedPdfReady(false);
    const remaining = placements.filter((p) => p.id !== id);
    setPlacements(remaining);
    if (selectedPlacementId === id) {
      setSelectedPlacementId(remaining[0]?.id ?? null);
    }
  };

  const handlePlaceOnCurrentPage = () => {
    if (!currentPageGeom) return;
    setSavedPdfReady(false);
    const next = createPlacementFromPrefs(
      currentPageGeom,
      loadQrPlacementPrefs(),
      `qr-${crypto.randomUUID()}`
    );
    setPlacements((prev) => [...prev, next]);
    setSelectedPlacementId(next.id);
  };

  const handleGenerateAndSave = async () => {
    if (
      !workingPdfBytes ||
      !originalRecord ||
      !selectedFile ||
      placements.length === 0 ||
      deletedMessage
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

  const handleCopy = async (text: string, which: 'link' | 'token') => {
    try {
      await navigator.clipboard.writeText(text);
      if (which === 'link') {
        setCopiedLink(true);
        setTimeout(() => setCopiedLink(false), 2000);
      } else {
        setCopiedToken(true);
        setTimeout(() => setCopiedToken(false), 2000);
      }
    } catch {
      // ignore clipboard errors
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

  const isEditorOpen = Boolean(pdfDocument && inspection && workingPdfBytes && originalRecord);
  const wordBlockedByServer = selectedKind === 'word' && wordToPdfEnabled === false;

  if (!isEditorOpen) {
    return (
      <section className="max-w-3xl mx-auto px-4 sm:px-6">
        <form
          onSubmit={handleOpenDocument}
          className="bg-white rounded-2xl border border-slate-200/80 shadow-[0_12px_35px_-12px_rgba(10,24,50,0.08)] p-6 sm:p-8 space-y-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="w-8 h-8 rounded-full bg-[#0A1832] text-[#D9A441] flex items-center justify-center">
                <FilePenLine className="w-4 h-4" />
              </span>
              <div>
                <h2 className="text-lg font-bold text-[#0A1832]">Add QR to Document</h2>
                <p className="text-xs text-slate-500">
                  Place a scannable QR code on page 1 (or any page) and download the finished PDF.
                </p>
              </div>
            </div>

            {wordToPdfEnabled !== null && (
              <span
                className={`text-[11px] font-bold px-2.5 py-1 rounded-full border ${
                  wordToPdfEnabled
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-amber-50 text-amber-800 border-amber-200'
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
            className={`border-2 border-dashed rounded-xl p-7 text-center transition cursor-pointer ${
              dragActive
                ? 'border-[#D9A441] bg-amber-50/40'
                : 'border-slate-300 hover:border-[#D9A441] bg-slate-50/40'
            }`}
          >
            {selectedFile ? (
              <div className="flex items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-4 py-3 text-left">
                <div className="flex items-center gap-3 min-w-0">
                  <FileText className="w-5 h-5 text-[#D9A441] shrink-0" />
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-[#0A1832] truncate">{selectedFile.name}</div>
                    <div className="text-xs text-slate-500">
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
                  }}
                  aria-label="Remove selected document"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <div className="space-y-2 py-2">
                <div className="w-11 h-11 rounded-xl bg-white border border-slate-200 shadow-xs flex items-center justify-center mx-auto text-[#0A1832]">
                  <Upload className="w-5 h-5" />
                </div>
                <div className="text-sm font-bold text-[#0A1832]">
                  Click to choose a PDF or Word document
                </div>
                <div className="text-xs text-slate-500">
                  or drag &amp; drop here &middot; up to {EDITABLE_DOC_RULES.maxLabel}
                </div>
                <div className="text-[11px] text-slate-400">
                  Allowed: PDF, DOC, DOCX (PDF opens directly; Word converts to PDF)
                </div>
              </div>
            )}
          </div>

          {selectedKind === 'word' && wordToPdfEnabled === false && (
            <div className="flex items-start gap-2.5 bg-amber-50 border border-amber-200 rounded-xl p-3.5 text-xs text-amber-900 leading-relaxed">
              <AlertTriangle className="w-4 h-4 text-[#D9A441] shrink-0 mt-0.5" />
              <div>
                <strong>Word conversion coming soon:</strong> The live server does not have the
                Word-to-PDF converter enabled yet. Please export or save your Word file as a{' '}
                <strong>PDF</strong> first and upload the PDF here.
              </div>
            </div>
          )}

          {selectedKind === 'word' && wordToPdfEnabled !== false && (
            <div className="flex items-start gap-2.5 bg-amber-50 border border-amber-200 rounded-xl p-3.5 text-xs text-amber-900 leading-relaxed">
              <AlertTriangle className="w-4 h-4 text-[#D9A441] shrink-0 mt-0.5" />
              <div>
                Your Word file will be converted to PDF. Fonts, tables or spacing may shift slightly,
                and you will download a PDF.
              </div>
            </div>
          )}

          <div className="flex items-start gap-2.5 bg-slate-50 border border-slate-200/80 rounded-xl p-3 text-xs text-slate-600 leading-relaxed">
            <Info className="w-4 h-4 text-[#D9A441] shrink-0 mt-0.5" />
            <div>
              <p>
                Files are kept as long as storage is available; the oldest files may be removed when
                the storage limit is reached.
              </p>
              <p className="mt-1 text-slate-500">
                Anyone who has the short link can open the file. Do not upload private or illegal
                material.
              </p>
            </div>
          </div>

          <TurnstileBox onToken={setTurnstileToken} resetTrigger={turnstileResetKey} />

          {pendingAutoOpenPdf && TURNSTILE_SITE_KEY && !turnstileToken && (
            <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
              Complete the security check above — your PDF editor and QR code will open
              automatically.
            </div>
          )}

          {preparing && (
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs font-semibold text-[#0A1832]">
                <span>{prepareStage || 'Preparing document...'}</span>
                <span>{uploadProgress}%</span>
              </div>
              <div className="h-2.5 w-full bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#D9A441] transition-all duration-150"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2.5 bg-rose-50 border border-rose-200 rounded-xl p-3 text-xs text-rose-700">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={
              preparing ||
              !selectedFile ||
              wordBlockedByServer ||
              (Boolean(TURNSTILE_SITE_KEY) && !turnstileToken)
            }
            className={`w-full py-3.5 px-5 rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition ${
              !preparing &&
              selectedFile &&
              !wordBlockedByServer &&
              (!TURNSTILE_SITE_KEY || turnstileToken)
                ? 'bg-[#0A1832] hover:bg-[#13294B] text-white cursor-pointer shadow-sm'
                : 'bg-slate-400 text-white cursor-not-allowed opacity-85'
            }`}
          >
            {preparing ? (
              <>
                <Loader2 className="w-4 h-4 text-[#D9A441] animate-spin" />
                <span>{prepareStage || 'Opening Editor...'}</span>
              </>
            ) : selectedKind === 'word' ? (
              <>
                <FilePenLine className="w-4 h-4 text-[#D9A441]" />
                <span>Upload &amp; Convert to PDF</span>
              </>
            ) : (
              <>
                <FilePenLine className="w-4 h-4 text-[#D9A441]" />
                <span>Open PDF in Editor</span>
              </>
            )}
          </button>
        </form>
      </section>
    );
  }

  return (
    <section className="max-w-6xl mx-auto px-4 sm:px-6 space-y-4">
      {/* Top Editor Toolbar */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-3.5 sm:px-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <FileText className="w-5 h-5 text-[#D9A441] shrink-0" />
          <div className="min-w-0">
            <div className="text-sm font-bold text-[#0A1832] truncate max-w-[240px] sm:max-w-xs">
              {selectedFile?.name || 'Document'}
            </div>
            <div className="text-[11px] text-slate-500">
              {inspection!.pageCount} {inspection!.pageCount === 1 ? 'page' : 'pages'}
              {sourceKind === 'word' ? ' · Converted from Word' : ''}
            </div>
          </div>
        </div>

        {/* Zoom & Page Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center bg-slate-100 rounded-xl p-1 gap-1">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
              title="Zoom out"
              className="p-1.5 rounded-lg text-slate-600 hover:bg-white hover:text-[#0A1832] transition cursor-pointer"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <select
              aria-label="Zoom level"
              value={ZOOM_PRESETS.includes(zoom as (typeof ZOOM_PRESETS)[number]) ? zoom : ''}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (v > 0) setZoom(v);
              }}
              className="bg-transparent text-xs font-bold text-[#0A1832] px-1 outline-none cursor-pointer"
            >
              {!ZOOM_PRESETS.includes(zoom as (typeof ZOOM_PRESETS)[number]) && (
                <option value="">{Math.round(zoom * 100)}%</option>
              )}
              {ZOOM_PRESETS.map((z) => (
                <option key={z} value={z}>
                  {Math.round(z * 100)}%
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
              title="Zoom in"
              className="p-1.5 rounded-lg text-slate-600 hover:bg-white hover:text-[#0A1832] transition cursor-pointer"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              resetEditorSession();
              setSelectedFile(null);
              setSelectedKind(null);
            }}
            className="px-3 py-1.5 rounded-xl border border-slate-200 hover:border-[#0A1832] text-xs font-bold text-slate-600 hover:text-[#0A1832] transition cursor-pointer"
          >
            Change File
          </button>
        </div>
      </div>

      {/* Digital Signature Warning */}
      {inspection!.isSigned && (
        <div className="flex items-start gap-2.5 bg-amber-50 border border-amber-300 rounded-xl p-3.5 text-xs text-amber-900">
          <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <strong>Digitally Signed PDF Warning:</strong> {inspection!.signatureDetails}
          </div>
        </div>
      )}

      {/* Word Conversion Notice */}
      {sourceKind === 'word' && (
        <div className="flex items-start gap-2.5 bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs text-slate-600">
          <Info className="w-4 h-4 text-[#D9A441] shrink-0 mt-0.5" />
          <span>
            Converted from Word to PDF — please review page layout before downloading. Output
            downloads as a PDF.
          </span>
        </div>
      )}

      {/* Main Editor Grid: Single-Page PDF Canvas + Controls Sidebar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-8 bg-slate-100/90 border border-slate-300/80 rounded-2xl p-3.5 sm:p-5 space-y-4">
          {/* Page Navigation Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-2">
              <button
                type="button"
                aria-label="Previous page"
                disabled={currentPageIndex <= 0}
                onClick={() => goToPage(currentPageIndex - 1)}
                className="p-2 rounded-xl border border-slate-200 bg-white hover:border-[#0A1832] text-[#0A1832] disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-xs sm:text-sm font-bold text-[#0A1832] px-2">
                Page {currentPageIndex + 1} of {inspection!.pageCount}
              </span>
              <button
                type="button"
                aria-label="Next page"
                disabled={currentPageIndex >= inspection!.pageCount - 1}
                onClick={() => goToPage(currentPageIndex + 1)}
                className="p-2 rounded-xl border border-slate-200 bg-white hover:border-[#0A1832] text-[#0A1832] disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
              <Move className="w-3.5 h-3.5 text-[#D9A441]" />
              <span>Drag &middot; corner to resize</span>
            </span>
          </div>

          <div className="overflow-auto flex justify-center">
            {currentPageGeom && (
              <PdfPageCanvas
                key={`editor-page-${currentPageIndex}`}
                pdfDocument={pdfDocument!}
                pageGeom={currentPageGeom}
                zoom={zoom}
                scrollRoot={null}
                fitContainerWidth={true}
                maxBaseWidthPx={560}
                showPageLabel={false}
                placements={placements.filter((p) => p.pageIndex === currentPageIndex)}
                selectedPlacementId={selectedPlacementId}
                generatedQrDataUrl={generatedQrDataUrl}
                disabled={generating}
                onSelectPlacement={setSelectedPlacementId}
                onUpdatePlacement={handleUpdatePlacement}
                onLiveSizeChange={handleLiveSizeChange}
                onCanvasReady={handleCanvasReady}
              />
            )}
          </div>
        </div>

        {/* Right Sidebar: Size Slider, Reset Position, Copy to Page N, Download PDF with QR */}
        <aside className="lg:col-span-4 bg-white rounded-2xl border border-slate-200/80 shadow-[0_12px_35px_-12px_rgba(10,24,50,0.08)] p-5 space-y-5">
          <div>
            <h3 className="text-base font-bold text-[#0A1832] flex items-center gap-2">
              <QrCode className="w-4 h-4 text-[#D9A441]" />
              <span>Place the QR on your PDF</span>
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              Drag the QR anywhere on the page and resize from any corner or using the slider below.
            </p>
          </div>

          {activePlacement && activePageGeom && activeSizeDisplay && (
            (() => {
              const { minPct, maxPct } = getQrWidthPctBounds(activePageGeom);
              const sliderPct = Math.max(
                minPct,
                Math.min(maxPct, Math.round(activePlacement.w * 100))
              );
              return (
                <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3.5 space-y-3 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-500">Selected Page</span>
                    <strong className="text-[#0A1832]">
                      Page {activePlacement.pageIndex + 1} of {inspection!.pageCount}
                    </strong>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label htmlFor="editor-qr-size-slider" className="font-semibold text-slate-600">
                        QR size on the page
                      </label>
                      <strong className="font-mono text-[#0A1832]">
                        {activeSizeDisplay.widthCm.toFixed(1)} cm &middot; {sliderPct}%
                      </strong>
                    </div>
                    <input
                      id="editor-qr-size-slider"
                      type="range"
                      min={minPct}
                      max={maxPct}
                      step={1}
                      value={sliderPct}
                      onInput={(e) => {
                        const pct = Number((e.target as HTMLInputElement).value) / 100;
                        const clamped = clampSquarePlacement(
                          {
                            x: activePlacement.x,
                            y: activePlacement.y,
                            w: pct,
                            h:
                              (pct * activePageGeom.displayedWidthPt) /
                              Math.max(1, activePageGeom.displayedHeightPt),
                          },
                          activePageGeom
                        );
                        handleUpdatePlacement(activePlacement.id, clamped);
                      }}
                      onChange={(e) => {
                        const pct = Number(e.target.value) / 100;
                        const clamped = clampSquarePlacement(
                          {
                            x: activePlacement.x,
                            y: activePlacement.y,
                            w: pct,
                            h:
                              (pct * activePageGeom.displayedWidthPt) /
                              Math.max(1, activePageGeom.displayedHeightPt),
                          },
                          activePageGeom
                        );
                        handleUpdatePlacement(activePlacement.id, clamped);
                      }}
                      className="w-full h-2.5 accent-[#D9A441] cursor-pointer touch-pan-y"
                    />
                    <div className="flex justify-between text-[10px] text-slate-400">
                      <span>Min ({minPct}%)</span>
                      <span>Large ({maxPct}%)</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleResetPosition}
                    className="w-full py-2 px-3 rounded-xl border border-slate-200 bg-white hover:border-[#0A1832] text-xs font-bold text-slate-700 hover:text-[#0A1832] flex items-center justify-center gap-1.5 transition cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset position</span>
                  </button>
                </div>
              );
            })()
          )}

          {isDarkRegion && (
            <div
              role="status"
              className="flex items-start gap-2 bg-amber-50 border border-amber-300 rounded-xl p-3 text-xs text-amber-900 leading-relaxed"
            >
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                <strong>Dark content detected under QR:</strong> move the QR to a lighter area or
                margin so phone cameras can scan reliably.
              </span>
            </div>
          )}

          {/* Copy to Page N & Placed List */}
          <div className="space-y-3 border-t border-slate-100 pt-4">
            {inspection!.pageCount > 1 && (
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-600">
                  Multi-page options
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    max={inspection!.pageCount}
                    value={copyPageInput}
                    onChange={(e) => setCopyPageInput(e.target.value)}
                    aria-label="Copy to page number"
                    className="w-20 px-2.5 py-2 rounded-xl border border-slate-300 text-sm font-bold text-[#0A1832] text-center"
                  />
                  <button
                    type="button"
                    onClick={handleCopyToPage}
                    disabled={!activePlacement}
                    className="flex-1 py-2 px-3 rounded-xl border border-[#0A1832] text-[#0A1832] hover:bg-[#0A1832] hover:text-white text-xs font-bold flex items-center justify-center gap-1 transition cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Copy to Page {copyPageInput}</span>
                  </button>
                </div>
                <button
                  type="button"
                  onClick={handleCopyToAllPages}
                  disabled={!activePlacement}
                  className="w-full py-2 px-3 rounded-xl border border-slate-200 hover:border-[#0A1832] text-xs font-semibold text-slate-600 hover:text-[#0A1832] transition cursor-pointer"
                >
                  Copy to All Remaining Pages
                </button>
              </div>
            )}

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
                <span>Placed QR Codes ({placements.length})</span>
                {!placements.some((p) => p.pageIndex === currentPageIndex) && (
                  <button
                    type="button"
                    onClick={handlePlaceOnCurrentPage}
                    className="text-[11px] font-bold text-[#0A1832] hover:text-[#D9A441] cursor-pointer"
                  >
                    + Place on Page {currentPageIndex + 1}
                  </button>
                )}
              </div>
              <div className="max-h-32 overflow-y-auto space-y-1.5 pr-1">
                {placements.map((p, idx) => {
                  const geom = inspection!.pages[p.pageIndex];
                  const cm = geom ? getPlacementPrintCm(p, geom) : null;
                  const isSelected = p.id === activePlacement?.id;
                  return (
                    <div
                      key={p.id}
                      className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-xs ${
                        isSelected
                          ? 'bg-amber-50/70 border-[#D9A441] text-[#0A1832]'
                          : 'bg-white border-slate-200 text-slate-600'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedPlacementId(p.id);
                          goToPage(p.pageIndex);
                        }}
                        className="flex-1 text-left font-semibold truncate cursor-pointer"
                      >
                        #{idx + 1} &middot; Page {p.pageIndex + 1}
                        {cm ? ` (${cm.widthCm} cm)` : ''}
                      </button>
                      {placements.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemovePlacement(p.id)}
                          aria-label={`Remove QR placement ${idx + 1}`}
                          className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {error && (
            <div className="flex items-start gap-2 bg-rose-50 border border-rose-200 rounded-xl p-3 text-xs text-rose-700">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="button"
            disabled={generating || placements.length === 0 || Boolean(deletedMessage)}
            onClick={handleGenerateAndSave}
            className={`w-full py-3.5 px-5 rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition ${
              !generating && placements.length > 0 && !deletedMessage
                ? 'bg-[#0A1832] hover:bg-[#13294B] text-white cursor-pointer shadow-sm'
                : 'bg-slate-400 text-white cursor-not-allowed'
            }`}
          >
            {generating ? (
              <>
                <Loader2 className="w-4 h-4 text-[#D9A441] animate-spin" />
                <span>Preparing PDF with QR...</span>
              </>
            ) : (
              <>
                <Download className="w-4 h-4 text-[#D9A441]" />
                <span>Download PDF with QR</span>
              </>
            )}
          </button>

          {savedPdfReady && (
            <div className="flex items-center justify-between gap-2 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Downloaded!</span>
              </span>
              {finalPdfUrl && !deletedMessage && (
                <button
                  type="button"
                  onClick={() => triggerBlobDownload(finalPdfUrl, finalPdfFilename)}
                  className="underline hover:text-emerald-900 cursor-pointer inline-flex items-center gap-1"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Save again</span>
                </button>
              )}
            </div>
          )}

          {/* Short link & self-delete section */}
          <div className="space-y-3 border-t border-slate-100 pt-4">
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={originalRecord!.shortUrl}
                aria-label="Original uploaded file short link"
                className="flex-1 bg-transparent text-xs font-mono text-[#0A1832] focus:outline-none truncate px-1"
              />
              <button
                type="button"
                onClick={() => handleCopy(originalRecord!.shortUrl, 'link')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-[#0A1832] text-xs font-semibold text-[#0A1832] cursor-pointer shrink-0"
              >
                {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedLink ? 'Copied' : 'Copy'}
              </button>
              <a
                href={originalRecord!.shortUrl}
                target="_blank"
                rel="noopener noreferrer"
                title="Open original uploaded file short link"
                className="p-1.5 rounded-lg bg-white border border-slate-200 hover:border-[#0A1832] text-slate-600 hover:text-[#0A1832] shrink-0"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>

            {deletedMessage ? (
              <div className="space-y-2">
                <div className="text-xs bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl p-3">
                  {deletedMessage}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    resetEditorSession();
                    setSelectedFile(null);
                    setSelectedKind(null);
                  }}
                  className="w-full py-2 px-3 rounded-xl border border-slate-200 hover:border-[#0A1832] text-xs font-bold text-slate-600 hover:text-[#0A1832] flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upload Another Document</span>
                </button>
              </div>
            ) : (
              <div className="border border-slate-200 rounded-xl p-3 bg-slate-50/70 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-slate-600">
                    Uploaded File Delete Token:
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopy(originalRecord!.deleteToken, 'token')}
                    className="text-[11px] font-semibold text-[#0A1832] hover:text-[#D9A441] inline-flex items-center gap-1 cursor-pointer"
                  >
                    {copiedToken ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                    {copiedToken ? 'Token Copied' : 'Copy Token'}
                  </button>
                </div>
                <div className="text-[11px] font-mono text-slate-500 truncate bg-white px-2 py-1 rounded border border-slate-200">
                  {originalRecord!.deleteToken}
                </div>
                <button
                  type="button"
                  disabled={deletingOriginal}
                  onClick={handleDeleteOriginal}
                  className="w-full py-1.5 px-3 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-60"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {deletingOriginal ? 'Deleting...' : 'Delete Uploaded File from Server'}
                </button>
              </div>
            )}
          </div>
        </aside>
      </div>
    </section>
  );
}
