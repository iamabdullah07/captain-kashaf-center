import { useCallback, useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  ChevronRight,
  FilePenLine,
  FileText,
  Info,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import {
  deleteUploadedItem,
  fetchApiCapabilities,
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
import {
  inspectPdfForEditing,
  type PdfInspectionResult,
  type PdfPlacement,
} from '../lib/pdfEditor';
import { generateVerifiedQr } from '../lib/qrEngine';
import { PdfQrPlacementPanel } from './PdfQrPlacementPanel';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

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
  const [pendingAutoOpenPdf, setPendingAutoOpenPdf] = useState<File | null>(null);

  // Final generated state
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
    setPendingAutoOpenPdf(null);
    setOriginalRecord(null);
    setSourceKind(null);
    setWorkingPdfBytes(null);
    setPdfDocument(null);
    setInspection(null);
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
          safeMargin,
          strictMargin: true,
        });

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

        uploadedRecordToCleanup = null;
        setOriginalRecord(prepared.originalRecord);
        setWorkingPdfBytes(prepared.pdfBytes);
        setPdfDocument(loadedPdf);
        setInspection(prepared.inspection);
        setSourceKind(kind);
        setGeneratedQrDataUrl(verifiedQr.pngDataUrl);
        setQrModuleCount(verifiedQr.moduleCount);
      } catch (err) {
        if (uploadedRecordToCleanup) {
          void deleteUploadedItem(
            uploadedRecordToCleanup.id,
            uploadedRecordToCleanup.deleteToken
          ).catch(() => {});
        }
        if (openReqIdRef.current === reqId) {
          setError(err instanceof Error ? err.message : 'Unable to open document in PDF editor.');
        }
      } finally {
        if (openReqIdRef.current === reqId) {
          setPreparing(false);
          setPrepareStage('');
        }
      }
    },
    [safeMargin, wordToPdfEnabled]
  );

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
      void openDocumentSession(file, 'pdf', '');
    }
  };

  useEffect(() => {
    if (!pendingAutoOpenPdf || preparing) return;
    const fileToOpen = pendingAutoOpenPdf;
    setPendingAutoOpenPdf(null);
    void openDocumentSession(fileToOpen, 'pdf', '');
  }, [pendingAutoOpenPdf, preparing, openDocumentSession]);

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

  const isEditorOpen = Boolean(pdfDocument && inspection && workingPdfBytes && originalRecord);
  const wordBlockedByServer = selectedKind === 'word' && wordToPdfEnabled === false;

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
                    setPendingAutoOpenPdf(null);
                    setError(null);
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

          {preparing && (
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs font-semibold ck-text-main">
                <span>{prepareStage || 'Preparing document...'}</span>
                <span className="font-mono">{uploadProgress}%</span>
              </div>
              <div className="h-2.5 w-full bg-[var(--ck-surface-2)] rounded-full overflow-hidden border ck-border-hairline">
                <div
                  className="h-full bg-[#D9A441] dark:bg-[#E8B94F] transition-all duration-150"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            </div>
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
                <span>{prepareStage || 'Opening Editor...'}</span>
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

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 pt-6">
      <PdfQrPlacementPanel
        pdfDocument={pdfDocument!}
        inspection={inspection!}
        qrPngDataUrl={generatedQrDataUrl}
        qrModuleCount={qrModuleCount}
        documentName={selectedFile?.name || 'Place the QR on your PDF'}
        sourceKindLabel={sourceKind === 'word' ? 'Converted from Word' : null}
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
