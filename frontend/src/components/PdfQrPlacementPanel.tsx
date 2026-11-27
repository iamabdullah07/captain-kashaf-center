import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  AlertCircle,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  Move,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import { loadQrPlacementPrefs, saveQrPlacementPrefs } from '../lib/homePrefs';
import {
  checkQrRegionDark,
  clampSquarePlacement,
  createDefaultPage1Placement,
  createPlacementFromPrefs,
  getPlacementPrintCm,
  getQrWidthPctBounds,
  PT_PER_CM,
  type PdfInspectionResult,
  type PdfPlacement,
} from '../lib/pdfEditor';
import { PdfPageCanvas } from './PdfPageCanvas';

interface PdfQrPlacementPanelProps {
  pdfDocument: PDFDocumentProxy;
  inspection: PdfInspectionResult;
  qrPngDataUrl: string | null;
  isGeneratingQr?: boolean;
  downloading?: boolean;
  downloadError?: string | null;
  stepNumber?: number;
  zoom?: number;
  onDownloadPdfWithQr: (placements: PdfPlacement[]) => Promise<void>;
}

export function PdfQrPlacementPanel({
  pdfDocument,
  inspection,
  qrPngDataUrl,
  isGeneratingQr = false,
  downloading = false,
  downloadError = null,
  stepNumber = 4,
  zoom = 1,
  onDownloadPdfWithQr,
}: PdfQrPlacementPanelProps) {
  const [currentPageIndex, setCurrentPageIndex] = useState(0);
  const [placement, setPlacement] = useState<PdfPlacement>(() => {
    const page1 = inspection.pages[0];
    return createPlacementFromPrefs(page1, loadQrPlacementPrefs(), 'qr-placement-1');
  });
  const [liveCmOverride, setLiveCmOverride] = useState<number | null>(null);
  const [isDarkRegion, setIsDarkRegion] = useState(false);

  const pageCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Re-initialize placement from saved localStorage prefs whenever a new PDF is loaded
  useEffect(() => {
    const page1 = inspection.pages[0];
    if (!page1) return;
    setCurrentPageIndex(0);
    setLiveCmOverride(null);
    setIsDarkRegion(false);
    pageCanvasRef.current = null;
    setPlacement(createPlacementFromPrefs(page1, loadQrPlacementPrefs(), 'qr-placement-1'));
  }, [inspection]);

  const currentPageGeom = inspection.pages[currentPageIndex] ?? inspection.pages[0];

  const evaluateDarkRegion = useCallback(
    (targetPlacement: PdfPlacement) => {
      const canvas = pageCanvasRef.current;
      if (!canvas || canvas.width <= 0 || canvas.height <= 0) {
        setIsDarkRegion(false);
        return;
      }
      setIsDarkRegion(checkQrRegionDark(canvas, targetPlacement));
    },
    []
  );

  useEffect(() => {
    evaluateDarkRegion(placement);
  }, [placement, currentPageIndex, evaluateDarkRegion]);

  const handleCanvasReady = useCallback(
    (canvas: HTMLCanvasElement) => {
      pageCanvasRef.current = canvas;
      evaluateDarkRegion(placement);
    },
    [evaluateDarkRegion, placement]
  );

  const handleUpdatePlacement = useCallback(
    (_id: string, next: Pick<PdfPlacement, 'x' | 'y' | 'w' | 'h'>) => {
      setLiveCmOverride(null);
      setPlacement((prev) => {
        const updated: PdfPlacement = {
          ...prev,
          pageIndex: currentPageIndex,
          ...next,
        };
        saveQrPlacementPrefs({ xFrac: updated.x, yFrac: updated.y, wFrac: updated.w });
        return updated;
      });
    },
    [currentPageIndex]
  );

  const handleGoToPage = (targetIndex: number) => {
    const safeIdx = Math.max(0, Math.min(inspection.pageCount - 1, targetIndex));
    if (safeIdx === currentPageIndex) return;
    const targetPage = inspection.pages[safeIdx];
    if (!targetPage) return;

    pageCanvasRef.current = null;
    setIsDarkRegion(false);
    setLiveCmOverride(null);
    setCurrentPageIndex(safeIdx);
    setPlacement((prev) =>
      createPlacementFromPrefs(
        targetPage,
        { xFrac: prev.x, yFrac: prev.y, wFrac: prev.w },
        prev.id
      )
    );
  };

  const handleResetPosition = () => {
    if (!currentPageGeom) return;
    setLiveCmOverride(null);
    const fresh = createDefaultPage1Placement(currentPageGeom, placement.id);
    setPlacement(fresh);
    saveQrPlacementPrefs({ xFrac: fresh.x, yFrac: fresh.y, wFrac: fresh.w });
  };

  const { minPct, maxPct } = useMemo(
    () => getQrWidthPctBounds(currentPageGeom),
    [currentPageGeom]
  );

  const sliderValuePct = Math.max(
    minPct,
    Math.min(maxPct, Math.round(placement.w * 100))
  );

  const sizeDisplayCm = useMemo(() => {
    if (liveCmOverride !== null) return liveCmOverride;
    return getPlacementPrintCm(placement, currentPageGeom).widthCm;
  }, [liveCmOverride, placement, currentPageGeom]);

  const handleSliderChange = (nextPct: number) => {
    if (!currentPageGeom) return;
    const wCandidate = nextPct / 100;
    const hCandidate =
      (wCandidate * currentPageGeom.displayedWidthPt) /
      Math.max(1, currentPageGeom.displayedHeightPt);
    const clamped = clampSquarePlacement(
      {
        x: placement.x,
        y: placement.y,
        w: wCandidate,
        h: hCandidate,
      },
      currentPageGeom
    );
    handleUpdatePlacement(placement.id, clamped);
  };

  return (
    <section
      aria-label="Place the QR on your PDF"
      className="bg-white rounded-2xl border border-slate-200/80 shadow-[0_12px_35px_-12px_rgba(10,24,50,0.08)] p-5 sm:p-6 space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <span className="w-7 h-7 rounded-full bg-[#0A1832] text-white text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
            {stepNumber}
          </span>
          <div>
            <h2 className="text-lg font-bold text-[#0A1832]">Place the QR on your PDF</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Drag the code where you want it, resize from the corner or slider, then download the
              finished PDF. No need to upload again.
            </p>
          </div>
        </div>

        {isGeneratingQr && (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D9A441]" />
            <span>Generating QR automatically...</span>
          </span>
        )}
      </div>

      {inspection.isSigned && (
        <div className="flex items-start gap-2.5 bg-amber-50 border border-amber-300 rounded-xl p-3 text-xs text-amber-900">
          <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <strong>Digitally Signed PDF Warning:</strong> {inspection.signatureDetails}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left/Center: Single-Page Preview + Page Navigation */}
        <div className="lg:col-span-7 flex flex-col items-center gap-3">
          <div className="w-full flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-2">
              <button
                type="button"
                aria-label="Previous page"
                disabled={currentPageIndex <= 0}
                onClick={() => handleGoToPage(currentPageIndex - 1)}
                className="p-2 rounded-xl border border-slate-200 bg-white hover:border-[#0A1832] text-[#0A1832] disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-xs sm:text-sm font-bold text-[#0A1832] px-2">
                Page {currentPageIndex + 1} of {inspection.pageCount}
              </span>
              <button
                type="button"
                aria-label="Next page"
                disabled={currentPageIndex >= inspection.pageCount - 1}
                onClick={() => handleGoToPage(currentPageIndex + 1)}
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

          <div className="w-full bg-slate-100/90 border border-slate-200/90 rounded-2xl p-3 sm:p-5 flex justify-center">
            <PdfPageCanvas
              key={`preview-page-${currentPageIndex}`}
              pdfDocument={pdfDocument}
              pageGeom={currentPageGeom}
              zoom={zoom}
              scrollRoot={null}
              fitContainerWidth={true}
              maxBaseWidthPx={520}
              showPageLabel={false}
              placements={[placement]}
              selectedPlacementId={placement.id}
              generatedQrDataUrl={qrPngDataUrl}
              disabled={downloading}
              onSelectPlacement={() => {}}
              onUpdatePlacement={handleUpdatePlacement}
              onLiveSizeChange={(_id, liveWidthPx, pageCssWidth) => {
                if (pageCssWidth <= 0) return;
                const cm = Number(
                  (((liveWidthPx / pageCssWidth) * currentPageGeom.displayedWidthPt) / PT_PER_CM).toFixed(1)
                );
                setLiveCmOverride(cm);
              }}
              onCanvasReady={handleCanvasReady}
            />
          </div>
        </div>

        {/* Right: Size Slider, Reset Position, Warnings, Download Button */}
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-slate-50/80 border border-slate-200/80 rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 text-xs">
              <label htmlFor="qr-size-slider" className="font-bold text-[#0A1832]">
                QR size on the page
              </label>
              <span className="font-mono font-bold text-[#0A1832]">
                {sizeDisplayCm.toFixed(1)} cm &middot; {sliderValuePct}%
              </span>
            </div>

            <input
              id="qr-size-slider"
              type="range"
              min={minPct}
              max={maxPct}
              step={1}
              value={sliderValuePct}
              onInput={(e) => handleSliderChange(Number((e.target as HTMLInputElement).value))}
              onChange={(e) => handleSliderChange(Number(e.target.value))}
              className="w-full h-2.5 accent-[#D9A441] cursor-pointer touch-pan-y"
            />

            <div className="flex justify-between text-[11px] text-slate-400">
              <span>Min scannable ({minPct}%)</span>
              <span>Large ({maxPct}%)</span>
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

          {isDarkRegion && (
            <div
              role="status"
              className="flex items-start gap-2.5 bg-amber-50 border border-amber-300 rounded-xl p-3 text-xs text-amber-900 leading-relaxed"
            >
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                <strong>Dark content detected under QR:</strong> move the QR to a lighter area or
                clear page margin so phone cameras can scan reliably.
              </span>
            </div>
          )}

          {downloadError && (
            <div className="flex items-start gap-2 bg-rose-50 border border-rose-200 rounded-xl p-3 text-xs text-rose-700">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{downloadError}</span>
            </div>
          )}

          <button
            type="button"
            disabled={downloading || !qrPngDataUrl}
            onClick={() => void onDownloadPdfWithQr([placement])}
            className={`w-full py-3.5 px-5 rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition ${
              !downloading && qrPngDataUrl
                ? 'bg-[#0A1832] hover:bg-[#13294B] text-white cursor-pointer shadow-sm'
                : 'bg-slate-400 text-white cursor-not-allowed opacity-85'
            }`}
          >
            {downloading ? (
              <>
                <Loader2 className="w-4 h-4 text-[#D9A441] animate-spin" />
                <span>Preparing PDF with QR...</span>
              </>
            ) : !qrPngDataUrl ? (
              <>
                <Loader2 className="w-4 h-4 text-[#D9A441] animate-spin" />
                <span>Waiting for QR Code...</span>
              </>
            ) : (
              <>
                <Download className="w-4 h-4 text-[#D9A441]" />
                <span>Download PDF with QR</span>
              </>
            )}
          </button>

          <p className="text-xs text-slate-500 leading-relaxed text-center sm:text-left">
            <strong>Tip:</strong> place the QR in a clear area (a corner or margin) so it scans
            clearly. Original PDF quality is preserved without re-rendering pages.
          </p>
        </div>
      </div>
    </section>
  );
}
