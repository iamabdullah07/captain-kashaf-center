import { useCallback, useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  AlertCircle,
  AlertTriangle,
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
      <section className="max-w-xl mx-auto px-4 sm:px-6">
        <form
          onSubmit={handleOpenDocument}
          className="bg-white rounded-xl border border-slate-200/80 shadow-[0_8px_24px_-10px_rgba(10,24,50,0.08)] p-4 sm:p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="w-7 h-7 rounded-full bg-[#0A1832] text-[#D9A441] flex items-center justify-center">
                <FilePenLine className="w-3.5 h-3.5" />
              </span>
              <div>
                <h2 className="text-sm font-bold text-[#0A1832]">Add QR to Document</h2>
                <p className="text-[11px] text-slate-500">
                  Place a QR code on any page and download the PDF.
                </p>
              </div>
            </div>

            {wordToPdfEnabled !== null && (
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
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
            className={`border-2 border-dashed rounded-xl p-4 text-center transition cursor-pointer ${
              dragActive
                ? 'border-[#D9A441] bg-amber-50/40'
                : 'border-slate-300 hover:border-[#D9A441] bg-slate-50/40'
            }`}
          >
            {selectedFile ? (
              <div className="flex items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-3 py-2 text-left">
                <div className="flex items-center gap-2 min-w-0">
                  <FileText className="w-4 h-4 text-[#D9A441] shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#0A1832] truncate">
                      {selectedFile.name}
                    </div>
                    <div className="text-[11px] text-slate-500">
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
                  className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <div className="space-y-1.5 py-1">
                <div className="w-9 h-9 rounded-xl bg-white border border-slate-200 shadow-xs flex items-center justify-center mx-auto text-[#0A1832]">
                  <Upload className="w-4 h-4" />
                </div>
                <div className="text-xs font-bold text-[#0A1832]">
                  Click to choose a PDF or Word document
                </div>
                <div className="text-[11px] text-slate-500">
                  or drag & drop here · up to {EDITABLE_DOC_RULES.maxLabel}
                </div>
                <div className="text-[10px] text-slate-400">
                  Allowed: PDF, DOC, DOCX (PDF opens directly; Word converts to PDF)
                </div>
              </div>
            )}
          </div>

          {selectedKind === 'word' && wordToPdfEnabled === false && (
            <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-900 leading-relaxed">
              <AlertTriangle className="w-3.5 h-3.5 text-[#D9A441] shrink-0 mt-0.5" />
              <div>
                <strong>Word conversion coming soon:</strong> The live server does not have the
                Word-to-PDF converter enabled yet. Please export or save your Word file as a{' '}
                <strong>PDF</strong> first and upload the PDF here.
              </div>
            </div>
          )}

          {selectedKind === 'word' && wordToPdfEnabled !== false && (
            <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-900 leading-relaxed">
              <AlertTriangle className="w-3.5 h-3.5 text-[#D9A441] shrink-0 mt-0.5" />
              <div>
                Your Word file will be converted to PDF. Fonts, tables or spacing may shift slightly,
                and you will download a PDF.
              </div>
            </div>
          )}

          <div className="flex items-start gap-2 bg-slate-50 border border-slate-200/80 rounded-xl p-2.5 text-[11px] text-slate-600 leading-relaxed">
            <Info className="w-3.5 h-3.5 text-[#D9A441] shrink-0 mt-0.5" />
            <div>
              <p>
                Files are kept as long as storage is available; the oldest files may be removed when
                the storage limit is reached.
              </p>
              <p className="mt-0.5 text-slate-500">
                Anyone who has the short link can open the file. Do not upload private or illegal
                material.
              </p>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={safeMargin}
                onChange={(e) => setSafeMargin(e.target.checked)}
                className="w-4 h-4 accent-[#D9A441] rounded shrink-0"
              />
              <span>Add a safe quiet margin (recommended for printing and scanning)</span>
            </label>
            {!safeMargin && (
              <div className="flex items-center gap-2 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-[#D9A441]" />
                <span>
                  Disabling the quiet margin can make some phone cameras struggle to detect the QR code.
                </span>
              </div>
            )}
          </div>

          {preparing && (
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs font-semibold text-[#0A1832]">
                <span>{prepareStage || 'Preparing document...'}</span>
                <span>{uploadProgress}%</span>
              </div>
              <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#D9A441] transition-all duration-150"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2 bg-rose-50 border border-rose-200 rounded-xl p-2.5 text-xs text-rose-700">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={preparing || !selectedFile || wordBlockedByServer}
            className={`w-full py-3 px-4 rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition ${
              !preparing && selectedFile && !wordBlockedByServer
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
    <div className="max-w-5xl mx-auto px-4 sm:px-6">
      <PdfQrPlacementPanel
        pdfDocument={pdfDocument!}
        inspection={inspection!}
        qrPngDataUrl={generatedQrDataUrl}
        qrModuleCount={qrModuleCount}
        documentName={selectedFile?.name || 'Place the QR on your PDF'}
        sourceFileName={selectedFile?.name}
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
