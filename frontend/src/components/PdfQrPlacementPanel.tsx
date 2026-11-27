import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Info,
  Loader2,
  Move,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { CreatedQrRecord } from '../lib/api';
import {
  clearQrPlacementPrefs,
  inferPlacementAnchor,
  loadQrPlacementPrefs,
  saveQrPlacementPrefs,
} from '../lib/homePrefs';
import {
  checkQrRegionDark,
  clampSquarePlacement,
  computePrintedModuleSizeMm,
  copyPlacementOntoTargetPage,
  copyPlacementToAllDocumentPages,
  createDefaultPage1Placement,
  createPlacementFromPrefs,
  DEFAULT_MIN_MODULE_MM,
  formatQrPdfLabel,
  getPlacementPrintCm,
  getQrWidthPctBounds,
  PT_PER_CM,
  SMALL_QR_WARNING_CM,
  toggleQrOnPage,
  type PdfInspectionResult,
  type PdfPlacement,
} from '../lib/pdfEditor';
import { PdfPageCanvas } from './PdfPageCanvas';

const ZOOM_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3] as const;

interface PdfQrPlacementPanelProps {
  pdfDocument: PDFDocumentProxy;
  inspection: PdfInspectionResult;
  qrPngDataUrl: string | null;
  qrModuleCount?: number;
  minModuleWarningMm?: number;
  documentName?: string;
  sourceFileName?: string;
  sourceKindLabel?: string | null;
  stepNumber?: number;
  safeMargin?: boolean;
  onSafeMarginChange?: (next: boolean) => void;
  isGeneratingQr?: boolean;
  downloading?: boolean;
  downloadSuccess?: boolean;
  downloadError?: string | null;
  onDownloadAgain?: () => void;
  onChangeFile?: () => void;
  onDownloadPdfWithQr: (placements: PdfPlacement[]) => Promise<void>;
  /** Optional record + delete handler for the collapsed Short Link & Delete Token section */
  originalRecord?: CreatedQrRecord | null;
  deletingOriginal?: boolean;
  deletedMessage?: string | null;
  onDeleteOriginal?: () => Promise<void>;
  onUploadAnotherAfterDelete?: () => void;
}

export function PdfQrPlacementPanel({
  pdfDocument,
  inspection,
  qrPngDataUrl,
  qrModuleCount = 33,
  minModuleWarningMm = DEFAULT_MIN_MODULE_MM,
  documentName,
  sourceFileName,
  sourceKindLabel,
  stepNumber,
  safeMargin,
  onSafeMarginChange,
  isGeneratingQr = false,
  downloading = false,
  downloadSuccess = false,
  downloadError = null,
  onDownloadAgain,
  onChangeFile,
  onDownloadPdfWithQr,
  originalRecord,
  deletingOriginal = false,
  deletedMessage = null,
  onDeleteOriginal,
  onUploadAnotherAfterDelete,
}: PdfQrPlacementPanelProps) {
  const [zoom, setZoom] = useState<number>(1);
  const [currentPageIndex, setCurrentPageIndex] = useState(0);
  const [placements, setPlacements] = useState<PdfPlacement[]>(() => {
    const page1 = inspection.pages[0];
    return page1
      ? [createPlacementFromPrefs(page1, loadQrPlacementPrefs(), `qr-${crypto.randomUUID()}`)]
      : [];
  });
  const [selectedPlacementId, setSelectedPlacementId] = useState<string | null>(null);
  const [liveSizeOverride, setLiveSizeOverride] = useState<{
    id: string;
    cm: number;
    pct: number;
  } | null>(null);
  const [isDarkRegion, setIsDarkRegion] = useState(false);
  const [showPreviewBorder, setShowPreviewBorder] = useState(true);
  const qrLabelText = useMemo(() => formatQrPdfLabel(sourceFileName), [sourceFileName]);

  // Saved "Copy to all pages" pre-selected offer (never applied silently)
  const [copyAllOfferVisible, setCopyAllOfferVisible] = useState<boolean>(() => {
    const prefs = loadQrPlacementPrefs();
    return inspection.pageCount > 1 && prefs.usedCopyToAllPages;
  });

  // Reset confirmation state
  const [confirmingReset, setConfirmingReset] = useState(false);

  // Collapsed sections (all closed by default)
  const [multiPageOpen, setMultiPageOpen] = useState(false);
  const [placedListOpen, setPlacedListOpen] = useState(false);
  const [linkSectionOpen, setLinkSectionOpen] = useState(false);
  const [copyPageInput, setCopyPageInput] = useState(() =>
    inspection.pageCount > 1 ? '2' : '1'
  );

  // Short link / delete token UI states
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);

  const workspaceRef = useRef<HTMLElement | null>(null);
  const pageCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastScrolledInspectionRef = useRef<PdfInspectionResult | null>(null);
  const lastSourcePageIndexRef = useRef<number>(0);

  // Re-initialize placements from saved localStorage prefs whenever a new PDF loads
  useEffect(() => {
    const page1 = inspection.pages[0];
    if (!page1) return;
    const saved = loadQrPlacementPrefs();
    const initial = createPlacementFromPrefs(page1, saved, `qr-${crypto.randomUUID()}`);
    setZoom(1);
    setCurrentPageIndex(0);
    lastSourcePageIndexRef.current = 0;
    setPlacements([initial]);
    setSelectedPlacementId(initial.id);
    setLiveSizeOverride(null);
    setIsDarkRegion(false);
    setConfirmingReset(false);
    setCopyPageInput(inspection.pageCount > 1 ? '2' : '1');
    setCopyAllOfferVisible(inspection.pageCount > 1 && saved.usedCopyToAllPages);
    pageCanvasRef.current = null;
  }, [inspection]);

  // Smoothly scroll workspace into view once per newly loaded PDF
  useEffect(() => {
    if (lastScrolledInspectionRef.current === inspection) return;
    lastScrolledInspectionRef.current = inspection;
    const timer = window.setTimeout(() => {
      workspaceRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [inspection]);

  const currentPageGeom = inspection.pages[currentPageIndex] ?? inspection.pages[0];

  const currentPagePlacements = useMemo(
    () => placements.filter((p) => p.pageIndex === currentPageIndex),
    [placements, currentPageIndex]
  );

  const activeOnCurrentPage = useMemo(() => {
    if (currentPagePlacements.length === 0) return null;
    return (
      currentPagePlacements.find((p) => p.id === selectedPlacementId) ?? currentPagePlacements[0]
    );
  }, [currentPagePlacements, selectedPlacementId]);

  const placedPageSet = useMemo(
    () => new Set(placements.map((p) => p.pageIndex)),
    [placements]
  );

  const hasQrOnCurrentPage = currentPagePlacements.length > 0;

  // Remember which page last had an active QR so toggling ON another page starts from it
  useEffect(() => {
    if (hasQrOnCurrentPage) {
      lastSourcePageIndexRef.current = currentPageIndex;
    }
  }, [currentPageIndex, hasQrOnCurrentPage]);

  const evaluateDarkUnderPlacement = useCallback(
    (target: PdfPlacement | null) => {
      const canvas = pageCanvasRef.current;
      if (!canvas || canvas.width <= 0 || canvas.height <= 0 || !target) {
        setIsDarkRegion(false);
        return;
      }
      if (target.pageIndex !== currentPageIndex) {
        setIsDarkRegion(false);
        return;
      }
      setIsDarkRegion(checkQrRegionDark(canvas, target));
    },
    [currentPageIndex]
  );

  useEffect(() => {
    evaluateDarkUnderPlacement(activeOnCurrentPage);
  }, [activeOnCurrentPage, evaluateDarkUnderPlacement]);

  const handleCanvasReady = useCallback(
    (canvas: HTMLCanvasElement) => {
      pageCanvasRef.current = canvas;
      evaluateDarkUnderPlacement(activeOnCurrentPage);
    },
    [activeOnCurrentPage, evaluateDarkUnderPlacement]
  );

  const persistPlacementToPrefs = useCallback(
    (item: Pick<PdfPlacement, 'x' | 'y' | 'w' | 'h'>, pageGeom: (typeof inspection.pages)[number]) => {
      saveQrPlacementPrefs({
        xFrac: item.x,
        yFrac: item.y,
        wFrac: item.w,
        hFrac: item.h,
        anchor: inferPlacementAnchor(item),
        referenceWidthPt: pageGeom.displayedWidthPt,
        referenceHeightPt: pageGeom.displayedHeightPt,
      });
    },
    []
  );

  const handleUpdatePlacement = useCallback(
    (id: string, next: Pick<PdfPlacement, 'x' | 'y' | 'w' | 'h'>) => {
      setLiveSizeOverride(null);
      setPlacements((prev) =>
        prev.map((item) => {
          if (item.id !== id) return item;
          const geom = inspection.pages[item.pageIndex] ?? currentPageGeom;
          if (geom) {
            persistPlacementToPrefs(next, geom);
          }
          return { ...item, ...next };
        })
      );
    },
    [inspection.pages, currentPageGeom, persistPlacementToPrefs]
  );

  const goToPage = (targetIdx: number) => {
    const safeIdx = Math.max(0, Math.min(inspection.pageCount - 1, targetIdx));
    if (safeIdx === currentPageIndex) return;
    pageCanvasRef.current = null;
    setIsDarkRegion(false);
    setLiveSizeOverride(null);
    setConfirmingReset(false);
    setCurrentPageIndex(safeIdx);
    const onTarget = placements.find((p) => p.pageIndex === safeIdx);
    if (onTarget) {
      setSelectedPlacementId(onTarget.id);
    }
  };

  const getSourcePlacementForCopy = useCallback((): {
    source: PdfPlacement;
    sourcePage: (typeof inspection.pages)[number];
  } | null => {
    if (activeOnCurrentPage) {
      return { source: activeOnCurrentPage, sourcePage: currentPageGeom };
    }
    const fromLastPage = placements.find(
      (p) => p.pageIndex === lastSourcePageIndexRef.current
    );
    const fallback = fromLastPage ?? placements[placements.length - 1] ?? null;
    if (!fallback) return null;
    const sourcePage = inspection.pages[fallback.pageIndex] ?? currentPageGeom;
    return { source: fallback, sourcePage };
  }, [activeOnCurrentPage, currentPageGeom, inspection.pages, placements]);

  const handleTogglePageQr = () => {
    const next = toggleQrOnPage({
      placements,
      pages: inspection.pages,
      targetPageIndex: currentPageIndex,
      sourcePageIndex: lastSourcePageIndexRef.current,
      fallbackPrefs: loadQrPlacementPrefs(),
    });
    setPlacements(next);
    if (hasQrOnCurrentPage) {
      setIsDarkRegion(false);
      setLiveSizeOverride(null);
      if (next.length > 0 && !next.some((p) => p.id === selectedPlacementId)) {
        setSelectedPlacementId(next[0].id);
      }
    } else {
      const added = next.find((p) => p.pageIndex === currentPageIndex);
      if (added) setSelectedPlacementId(added.id);
      lastSourcePageIndexRef.current = currentPageIndex;
    }
  };

  const handleCopyToNextPage = () => {
    if (currentPageIndex >= inspection.pageCount - 1) return;
    const srcInfo = getSourcePlacementForCopy();
    if (!srcInfo) return;
    const nextIdx = currentPageIndex + 1;
    const next = copyPlacementOntoTargetPage({
      placements,
      pages: inspection.pages,
      source: srcInfo.source,
      targetPageIndex: nextIdx,
    });
    setPlacements(next);
    const onNext = next.find((p) => p.pageIndex === nextIdx);
    if (onNext) setSelectedPlacementId(onNext.id);
    goToPage(nextIdx);
  };

  const handleCopyToPageNumber = () => {
    const pageNum = Number.parseInt(copyPageInput, 10);
    if (!Number.isInteger(pageNum) || pageNum < 1 || pageNum > inspection.pageCount) return;
    const targetIdx = pageNum - 1;
    const srcInfo = getSourcePlacementForCopy();
    if (!srcInfo) return;
    const next = copyPlacementOntoTargetPage({
      placements,
      pages: inspection.pages,
      source: srcInfo.source,
      targetPageIndex: targetIdx,
    });
    setPlacements(next);
    const onTarget = next.find((p) => p.pageIndex === targetIdx);
    if (onTarget) setSelectedPlacementId(onTarget.id);
    goToPage(targetIdx);
  };

  const handleCopyToAllPages = () => {
    if (inspection.pageCount <= 1) return;
    const srcInfo = getSourcePlacementForCopy();
    if (!srcInfo) return;
    const nextPlacements = copyPlacementToAllDocumentPages({
      placements,
      pages: inspection.pages,
      source: srcInfo.source,
    });
    setPlacements(nextPlacements);
    setCopyAllOfferVisible(false);
    saveQrPlacementPrefs({ usedCopyToAllPages: true });
    const currentAfter = nextPlacements.find((p) => p.pageIndex === currentPageIndex);
    if (currentAfter) setSelectedPlacementId(currentAfter.id);
  };

  const handleRemoveFromCurrentPage = () => {
    if (!hasQrOnCurrentPage) return;
    const remaining = placements.filter((p) => p.pageIndex !== currentPageIndex);
    setPlacements(remaining);
    setIsDarkRegion(false);
    setLiveSizeOverride(null);
    setSelectedPlacementId(remaining[0]?.id ?? null);
  };

  const handleRemovePlacementById = (id: string) => {
    const remaining = placements.filter((p) => p.id !== id);
    setPlacements(remaining);
    if (selectedPlacementId === id) {
      setSelectedPlacementId(remaining[0]?.id ?? null);
    }
  };

  const handleConfirmResetPosition = () => {
    clearQrPlacementPrefs();
    setConfirmingReset(false);
    setCopyAllOfferVisible(false);
    setLiveSizeOverride(null);

    if (!currentPageGeom) return;
    const fresh = createDefaultPage1Placement(
      currentPageGeom,
      activeOnCurrentPage?.id ?? `qr-${crypto.randomUUID()}`
    );
    setPlacements((prev) => [
      ...prev.filter((p) => p.pageIndex !== currentPageIndex),
      fresh,
    ]);
    setSelectedPlacementId(fresh.id);
  };

  const handleDownloadClick = async () => {
    if (placements.length === 0 || !qrPngDataUrl || deletedMessage) return;
    const prefTarget = activeOnCurrentPage ?? placements[0];
    if (prefTarget) {
      const geom = inspection.pages[prefTarget.pageIndex] ?? currentPageGeom;
      if (geom) {
        persistPlacementToPrefs(prefTarget, geom);
      }
    }
    await onDownloadPdfWithQr(placements);
  };

  const handleCopyText = async (text: string, which: 'link' | 'token') => {
    try {
      await navigator.clipboard.writeText(text);
      if (which === 'link') {
        setCopiedLink(true);
        window.setTimeout(() => setCopiedLink(false), 2000);
      } else {
        setCopiedToken(true);
        window.setTimeout(() => setCopiedToken(false), 2000);
      }
    } catch {
      // ignore clipboard errors
    }
  };

  const { minPct, maxPct } = useMemo(
    () => getQrWidthPctBounds(currentPageGeom),
    [currentPageGeom]
  );

  const sliderValuePct = activeOnCurrentPage
    ? Math.max(
        minPct,
        Math.min(maxPct, Number((activeOnCurrentPage.w * 100).toFixed(1)))
      )
    : Math.max(minPct, Math.min(maxPct, 18));

  const displayPct = useMemo(() => {
    if (!activeOnCurrentPage) return null;
    const rawPct =
      liveSizeOverride && liveSizeOverride.id === activeOnCurrentPage.id
        ? liveSizeOverride.pct
        : activeOnCurrentPage.w * 100;
    return rawPct < 10 ? Number(rawPct.toFixed(1)) : Math.round(rawPct);
  }, [activeOnCurrentPage, liveSizeOverride]);

  const sizeDisplayCm = useMemo(() => {
    if (!activeOnCurrentPage) return null;
    if (liveSizeOverride && liveSizeOverride.id === activeOnCurrentPage.id) {
      return liveSizeOverride.cm;
    }
    return getPlacementPrintCm(activeOnCurrentPage, currentPageGeom).widthCm;
  }, [activeOnCurrentPage, liveSizeOverride, currentPageGeom]);

  const quietZoneModules = safeMargin === false ? 0 : 4;
  const moduleSizeMm = useMemo(() => {
    if (sizeDisplayCm === null) return null;
    return computePrintedModuleSizeMm(sizeDisplayCm, qrModuleCount, quietZoneModules);
  }, [sizeDisplayCm, qrModuleCount, quietZoneModules]);

  const isVerySmallQr =
    (sizeDisplayCm !== null && sizeDisplayCm < SMALL_QR_WARNING_CM) ||
    (moduleSizeMm !== null && moduleSizeMm < minModuleWarningMm);

  const handleSliderChange = (nextPct: number) => {
    if (!activeOnCurrentPage || !currentPageGeom) return;
    const wCandidate = nextPct / 100;
    const hCandidate =
      (wCandidate * currentPageGeom.displayedWidthPt) /
      Math.max(1, currentPageGeom.displayedHeightPt);
    const clamped = clampSquarePlacement(
      {
        x: activeOnCurrentPage.x,
        y: activeOnCurrentPage.y,
        w: wCandidate,
        h: hCandidate,
      },
      currentPageGeom
    );
    handleUpdatePlacement(activeOnCurrentPage.id, clamped);
  };

  const canDownload = Boolean(qrPngDataUrl) && placements.length > 0 && !downloading && !deletedMessage;

  return (
    <section
      ref={workspaceRef}
      aria-label="Place the QR on your PDF"
      className="scroll-mt-20 space-y-2.5 pb-16 lg:pb-0"
    >
      {/* Compact Top Workspace Header / Toolbar */}
      <div className="bg-white rounded-xl border border-slate-200/80 shadow-xs px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {stepNumber ? (
            <span className="w-6 h-6 rounded-full bg-[#0A1832] text-white text-[11px] font-bold flex items-center justify-center shrink-0">
              {stepNumber}
            </span>
          ) : (
            <FileText className="w-4 h-4 text-[#D9A441] shrink-0" />
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-[#0A1832] truncate">
                {documentName || 'Place the QR on your PDF'}
              </h2>
              {isGeneratingQr && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 shrink-0">
                  <Loader2 className="w-3 h-3 animate-spin text-[#D9A441]" />
                  <span>Generating QR...</span>
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500 truncate">
              {inspection.pageCount} {inspection.pageCount === 1 ? 'page' : 'pages'}
              {sourceKindLabel ? ` · ${sourceKindLabel}` : ''} ·{' '}
              {placedPageSet.size} of {inspection.pageCount} with QR
            </p>
          </div>
        </div>

        {/* Zoom (-, %, +, Fit) & Change File */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex items-center bg-slate-100 rounded-lg p-0.5 gap-0.5">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
              title="Zoom out"
              aria-label="Zoom out"
              className="p-1 rounded-md text-slate-600 hover:bg-white hover:text-[#0A1832] transition cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <select
              aria-label="Zoom level"
              value={ZOOM_PRESETS.includes(zoom as (typeof ZOOM_PRESETS)[number]) ? zoom : ''}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (v > 0) setZoom(v);
              }}
              className="bg-transparent text-[11px] font-bold text-[#0A1832] px-1 outline-none cursor-pointer"
            >
              {!ZOOM_PRESETS.includes(zoom as (typeof ZOOM_PRESETS)[number]) && (
                <option value="">{Math.round(zoom * 100)}%</option>
              )}
              {ZOOM_PRESETS.map((z) => (
                <option key={z} value={z}>
                  {z === 1 ? 'Fit' : `${Math.round(z * 100)}%`}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
              title="Zoom in"
              aria-label="Zoom in"
              className="p-1 rounded-md text-slate-600 hover:bg-white hover:text-[#0A1832] transition cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setZoom(1)}
              title="Reset zoom to compact fit"
              className={`px-1.5 py-0.5 rounded-md text-[11px] font-bold transition cursor-pointer ${
                zoom === 1
                  ? 'bg-white text-[#0A1832] shadow-2xs'
                  : 'text-slate-600 hover:bg-white hover:text-[#0A1832]'
              }`}
            >
              Fit
            </button>
          </div>

          {onChangeFile && (
            <button
              type="button"
              onClick={onChangeFile}
              className="px-2.5 py-1 rounded-lg border border-slate-200 hover:border-[#0A1832] text-[11px] font-bold text-slate-600 hover:text-[#0A1832] transition cursor-pointer"
            >
              Change File
            </button>
          )}
        </div>
      </div>

      {/* Contextual Notices */}
      {inspection.isSigned && (
        <div className="flex items-start gap-2 bg-amber-50 border border-amber-300 rounded-xl px-3 py-2 text-[11px] text-amber-900">
          <ShieldAlert className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <strong>Digitally Signed PDF Warning:</strong> {inspection.signatureDetails}
          </div>
        </div>
      )}

      {sourceKindLabel === 'Converted from Word' && (
        <div className="flex items-start gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-[11px] text-slate-600">
          <Info className="w-3.5 h-3.5 text-[#D9A441] shrink-0 mt-0.5" />
          <span>Converted from Word to PDF — review layout before downloading.</span>
        </div>
      )}

      {/* Main 2-Column Compact Workspace: Preview Left (or Top on Mobile) + Narrow Sticky Sidebar (280px) */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_280px] gap-3 lg:gap-4 items-start">
        {/* Left: Compact Page Preview Card */}
        <div className="bg-slate-100/90 border border-slate-200/90 rounded-2xl p-2 sm:p-3 flex flex-col items-center gap-2 min-w-0">
          <div className="w-full flex items-center justify-between gap-2 px-0.5">
            <span className="text-[11px] font-semibold text-slate-600 inline-flex items-center gap-1.5">
              <span
                className={`w-2 h-2 rounded-full ${
                  hasQrOnCurrentPage ? 'bg-[#D9A441]' : 'bg-slate-300'
                }`}
                aria-hidden="true"
              />
              Page {currentPageIndex + 1} of {inspection.pageCount}
              {currentPageGeom.rotation !== 0 ? ` (${currentPageGeom.rotation}°)` : ''}
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
              <Move className="w-3 h-3 text-[#D9A441]" />
              <span>Drag · corner resize</span>
            </span>
          </div>

          <div className="w-full overflow-auto max-h-[62vh] flex justify-center py-1">
            <PdfPageCanvas
              key={`preview-page-${currentPageIndex}`}
              pdfDocument={pdfDocument}
              pageGeom={currentPageGeom}
              zoom={zoom}
              scrollRoot={null}
              fitContainerWidth={true}
              maxBaseWidthPx={560}
              showPageLabel={false}
              showBorder={showPreviewBorder}
              placements={currentPagePlacements}
              selectedPlacementId={activeOnCurrentPage?.id ?? null}
              generatedQrDataUrl={qrPngDataUrl}
              qrLabelText={qrLabelText}
              disabled={downloading}
              onSelectPlacement={setSelectedPlacementId}
              onUpdatePlacement={handleUpdatePlacement}
              onLiveSizeChange={(id, liveWidthPx, pageCssWidth) => {
                if (pageCssWidth <= 0) return;
                const frac = liveWidthPx / pageCssWidth;
                const cm = Number(((frac * currentPageGeom.displayedWidthPt) / PT_PER_CM).toFixed(1));
                const pct = Number((frac * 100).toFixed(1));
                setLiveSizeOverride({ id, cm, pct });
              }}
              onCanvasReady={handleCanvasReady}
            />
          </div>
        </div>

        {/* Right: Narrow Sticky Control Panel (280px on desktop) */}
        <aside className="w-full bg-white rounded-2xl border border-slate-200/80 shadow-[0_8px_24px_-10px_rgba(10,24,50,0.08)] p-3 space-y-2.5 text-xs lg:sticky lg:top-20">
          {/* 1. Always-visible: Page Navigator + Gold Dot Indicators + Per-Page Toggle */}
          <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-2 space-y-2">
            <div className="flex items-center justify-between gap-1.5">
              <button
                type="button"
                aria-label="Previous page"
                disabled={currentPageIndex <= 0}
                onClick={() => goToPage(currentPageIndex - 1)}
                className="p-1.5 rounded-lg border border-slate-200 bg-white hover:border-[#0A1832] text-[#0A1832] disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>

              <span className="text-xs font-bold text-[#0A1832] inline-flex items-center gap-1.5">
                {hasQrOnCurrentPage && (
                  <span
                    className="w-2 h-2 rounded-full bg-[#D9A441]"
                    title="This page has a QR code"
                  />
                )}
                Page {currentPageIndex + 1} of {inspection.pageCount}
              </span>

              <button
                type="button"
                aria-label="Next page"
                disabled={currentPageIndex >= inspection.pageCount - 1}
                onClick={() => goToPage(currentPageIndex + 1)}
                className="p-1.5 rounded-lg border border-slate-200 bg-white hover:border-[#0A1832] text-[#0A1832] disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Page indicator strip with gold dots for pages that have a QR */}
            {inspection.pageCount > 1 && (
              <div
                aria-label="Pages with QR indicators"
                className="flex items-center gap-1 overflow-x-auto pb-0.5"
              >
                {inspection.pages.map((p) => {
                  const hasQr = placedPageSet.has(p.pageIndex);
                  const isCurrent = p.pageIndex === currentPageIndex;
                  return (
                    <button
                      key={p.pageIndex}
                      type="button"
                      onClick={() => goToPage(p.pageIndex)}
                      title={`Page ${p.pageIndex + 1}${hasQr ? ' (has QR)' : ''}`}
                      className={`shrink-0 px-1.5 py-0.5 rounded-md text-[10px] font-bold inline-flex items-center gap-1 border transition cursor-pointer ${
                        isCurrent
                          ? 'bg-[#0A1832] text-white border-[#0A1832]'
                          : 'bg-white text-slate-600 border-slate-200 hover:border-[#0A1832]'
                      }`}
                    >
                      <span>{p.pageIndex + 1}</span>
                      {hasQr && (
                        <span
                          aria-label={`Page ${p.pageIndex + 1} has QR`}
                          className="w-1.5 h-1.5 rounded-full bg-[#D9A441]"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Clear per-page toggle */}
            <label className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70 cursor-pointer select-none">
              <span className="text-[11px] font-bold text-[#0A1832]">Add QR on this page</span>
              <button
                type="button"
                role="switch"
                aria-checked={hasQrOnCurrentPage}
                aria-label="Add QR on this page"
                onClick={handleTogglePageQr}
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                  hasQrOnCurrentPage ? 'bg-[#0A1832]' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full shadow-xs transition-transform ${
                    hasQrOnCurrentPage ? 'translate-x-[18px] bg-[#D9A441]' : 'translate-x-1 bg-white'
                  }`}
                />
              </button>
            </label>
          </div>

          {/* 2. Always-visible: QR Size Slider + Value + Reset Position */}
          <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-1">
              <label htmlFor="qr-size-slider" className="text-[11px] font-bold text-[#0A1832]">
                QR size on the page
              </label>
              <span className="font-mono text-[11px] font-bold text-[#0A1832]">
                {sizeDisplayCm !== null && displayPct !== null
                  ? `${sizeDisplayCm.toFixed(1)} cm · ${displayPct}%`
                  : 'Off'}
              </span>
            </div>

            <input
              id="qr-size-slider"
              type="range"
              min={minPct}
              max={maxPct}
              step={0.1}
              disabled={!hasQrOnCurrentPage}
              value={sliderValuePct}
              onInput={(e) => handleSliderChange(Number((e.target as HTMLInputElement).value))}
              onChange={(e) => handleSliderChange(Number(e.target.value))}
              className="w-full h-2 accent-[#D9A441] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed touch-pan-y"
            />

            {isVerySmallQr && (
              <div
                role="status"
                className="flex items-start gap-1.5 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5 text-[10px] text-amber-900 leading-snug"
              >
                <AlertTriangle className="w-3 h-3 text-[#D9A441] shrink-0 mt-0.5" />
                <span>
                  {moduleSizeMm !== null && moduleSizeMm < minModuleWarningMm
                    ? `Printed module size is ${moduleSizeMm.toFixed(2)} mm (below ${minModuleWarningMm.toFixed(2)} mm recommended) — small QRs may be harder for some phone cameras to scan.`
                    : `Very small QR (under ${SMALL_QR_WARNING_CM.toFixed(1)} cm) may be harder for some phone cameras to scan.`}
                </span>
              </div>
            )}

            {!confirmingReset ? (
              <button
                type="button"
                onClick={() => setConfirmingReset(true)}
                className="w-full py-1.5 px-2.5 rounded-lg border border-slate-200 bg-white hover:border-[#0A1832] text-[11px] font-bold text-slate-700 hover:text-[#0A1832] flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset position</span>
              </button>
            ) : (
              <div className="bg-white border border-amber-300 rounded-lg p-2 space-y-1.5">
                <p className="text-[10px] font-semibold text-[#0A1832] leading-snug">
                  Clear saved size &amp; position and reset to top-right?
                </p>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleConfirmResetPosition}
                    className="flex-1 py-1 px-2 rounded-md bg-[#0A1832] hover:bg-[#13294B] text-white text-[10px] font-bold cursor-pointer"
                  >
                    Yes, reset
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmingReset(false)}
                    className="py-1 px-2 rounded-md border border-slate-200 text-[10px] font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            <div className="pt-1.5 border-t border-slate-200/70">
              <label className="flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer select-none leading-snug">
                <input
                  type="checkbox"
                  checked={showPreviewBorder}
                  onChange={(e) => setShowPreviewBorder(e.target.checked)}
                  className="w-3.5 h-3.5 accent-[#D9A441] rounded shrink-0"
                />
                <span>Show yellow border &amp; handle in preview</span>
              </label>
            </div>

            {typeof safeMargin === 'boolean' && onSafeMarginChange && (
              <div className="pt-1.5 border-t border-slate-200/70 space-y-1.5">
                <label className="flex items-start gap-2 text-[11px] text-slate-700 cursor-pointer select-none leading-snug">
                  <input
                    type="checkbox"
                    checked={safeMargin}
                    onChange={(e) => onSafeMarginChange(e.target.checked)}
                    className="w-3.5 h-3.5 mt-0.5 accent-[#D9A441] rounded shrink-0"
                  />
                  <span>Add a safe quiet margin (recommended for printing and scanning)</span>
                </label>
                {!safeMargin && (
                  <div className="flex items-start gap-1.5 text-[10px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5 leading-snug">
                    <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5 text-[#D9A441]" />
                    <span>
                      Disabling the quiet margin can make some phone cameras struggle to detect the QR code.
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Pre-selected 1-click Copy-to-all prompt if used on previous PDF */}
          {copyAllOfferVisible && inspection.pageCount > 1 && placedPageSet.size < inspection.pageCount && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <Sparkles className="w-3.5 h-3.5 text-[#D9A441] shrink-0" />
                <span className="text-[11px] font-semibold text-amber-950 truncate">
                  Apply to all {inspection.pageCount} pages?
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={handleCopyToAllPages}
                  className="px-2 py-1 rounded-md bg-[#0A1832] hover:bg-[#13294B] text-white text-[10px] font-bold cursor-pointer"
                >
                  Apply
                </button>
                <button
                  type="button"
                  aria-label="Dismiss copy to all suggestion"
                  onClick={() => {
                    setCopyAllOfferVisible(false);
                    saveQrPlacementPrefs({ usedCopyToAllPages: false });
                  }}
                  className="p-0.5 text-amber-700 hover:text-amber-950 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            </div>
          )}

          {isDarkRegion && (
            <div
              role="status"
              className="flex items-start gap-1.5 bg-amber-50 border border-amber-300 rounded-xl p-2 text-[11px] text-amber-900 leading-snug"
            >
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
              <span>
                <strong>Dark area:</strong> move QR to a lighter area so phones can scan easily.
              </span>
            </div>
          )}

          {placements.length === 0 && (
            <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-2.5 py-1.5">
              Turn on <strong>Add QR on this page</strong> on at least one page to download.
            </div>
          )}

          {downloadError && (
            <div className="flex items-start gap-1.5 bg-rose-50 border border-rose-200 rounded-xl p-2 text-[11px] text-rose-700">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{downloadError}</span>
            </div>
          )}

          {/* 3. Always-visible: Download PDF with QR */}
          <button
            type="button"
            disabled={!canDownload}
            onClick={() => void handleDownloadClick()}
            className={`w-full py-2.5 px-3 rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition ${
              canDownload
                ? 'bg-[#0A1832] hover:bg-[#13294B] text-white cursor-pointer shadow-xs'
                : 'bg-slate-400 text-white cursor-not-allowed opacity-85'
            }`}
          >
            {downloading ? (
              <>
                <Loader2 className="w-4 h-4 text-[#D9A441] animate-spin" />
                <span>Preparing PDF...</span>
              </>
            ) : !qrPngDataUrl ? (
              <>
                <Loader2 className="w-4 h-4 text-[#D9A441] animate-spin" />
                <span>Generating QR...</span>
              </>
            ) : (
              <>
                <Download className="w-4 h-4 text-[#D9A441]" />
                <span>Download PDF with QR</span>
              </>
            )}
          </button>

          {downloadSuccess && !deletedMessage && (
            <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-2.5 py-1.5">
              <span className="inline-flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>PDF downloaded!</span>
              </span>
              {onDownloadAgain && (
                <button
                  type="button"
                  onClick={onDownloadAgain}
                  className="underline hover:text-emerald-900 cursor-pointer inline-flex items-center gap-1"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Save again</span>
                </button>
              )}
            </div>
          )}

          {/* 4. Collapsed Sections (closed by default) */}
          <div className="space-y-1.5 pt-1 border-t border-slate-100">
            {/* Multi-page options */}
            <div className="border border-slate-200/90 rounded-xl overflow-hidden">
              <button
                type="button"
                aria-expanded={multiPageOpen}
                onClick={() => setMultiPageOpen((v) => !v)}
                className="w-full px-2.5 py-2 bg-slate-50/70 hover:bg-slate-100/70 flex items-center justify-between text-[11px] font-bold text-[#0A1832] cursor-pointer"
              >
                <span>Multi-page options</span>
                {multiPageOpen ? (
                  <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
                )}
              </button>

              {multiPageOpen && (
                <div className="p-2.5 bg-white space-y-2 border-t border-slate-200/70">
                  <div className="grid grid-cols-1 gap-1.5">
                    <button
                      type="button"
                      disabled={
                        currentPageIndex >= inspection.pageCount - 1 || placements.length === 0
                      }
                      onClick={handleCopyToNextPage}
                      className="w-full py-1.5 px-2.5 rounded-lg border border-slate-200 hover:border-[#0A1832] text-[11px] font-bold text-[#0A1832] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer text-left"
                    >
                      Copy to next page
                    </button>
                    <button
                      type="button"
                      disabled={inspection.pageCount <= 1 || placements.length === 0}
                      onClick={handleCopyToAllPages}
                      className="w-full py-1.5 px-2.5 rounded-lg border border-slate-200 hover:border-[#0A1832] text-[11px] font-bold text-[#0A1832] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer text-left"
                    >
                      Copy to all pages
                    </button>
                    <button
                      type="button"
                      disabled={!hasQrOnCurrentPage}
                      onClick={handleRemoveFromCurrentPage}
                      className="w-full py-1.5 px-2.5 rounded-lg border border-rose-200 hover:bg-rose-50 text-[11px] font-bold text-rose-700 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer text-left"
                    >
                      Remove from this page
                    </button>
                  </div>

                  {inspection.pageCount > 2 && (
                    <div className="flex items-center gap-1.5 pt-1 border-t border-slate-100">
                      <input
                        type="number"
                        min={1}
                        max={inspection.pageCount}
                        value={copyPageInput}
                        onChange={(e) => setCopyPageInput(e.target.value)}
                        aria-label="Copy to page number"
                        className="w-14 px-1.5 py-1 rounded-lg border border-slate-300 text-[11px] font-bold text-[#0A1832] text-center"
                      />
                      <button
                        type="button"
                        disabled={placements.length === 0}
                        onClick={handleCopyToPageNumber}
                        className="flex-1 py-1 px-2 rounded-lg border border-[#0A1832] text-[#0A1832] hover:bg-[#0A1832] hover:text-white text-[11px] font-bold inline-flex items-center justify-center gap-1 transition cursor-pointer disabled:opacity-40"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Copy to Page {copyPageInput}</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Placed QR codes list */}
            <div className="border border-slate-200/90 rounded-xl overflow-hidden">
              <button
                type="button"
                aria-expanded={placedListOpen}
                onClick={() => setPlacedListOpen((v) => !v)}
                className="w-full px-2.5 py-2 bg-slate-50/70 hover:bg-slate-100/70 flex items-center justify-between text-[11px] font-bold text-[#0A1832] cursor-pointer"
              >
                <span>Placed QR codes ({placements.length})</span>
                {placedListOpen ? (
                  <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
                )}
              </button>

              {placedListOpen && (
                <div className="p-2 bg-white border-t border-slate-200/70 max-h-36 overflow-y-auto space-y-1">
                  {placements.length === 0 ? (
                    <p className="text-[11px] text-slate-500 py-1 text-center">
                      No pages have a QR yet.
                    </p>
                  ) : (
                    placements.map((p, idx) => {
                      const geom = inspection.pages[p.pageIndex];
                      const cm = geom ? getPlacementPrintCm(p, geom) : null;
                      const isSelected = p.pageIndex === currentPageIndex;
                      return (
                        <div
                          key={p.id}
                          className={`flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg border text-[11px] ${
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
                            #{idx + 1} · Page {p.pageIndex + 1}
                            {cm ? ` (${cm.widthCm} cm)` : ''}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemovePlacementById(p.id)}
                            aria-label={`Remove QR placement ${idx + 1}`}
                            className="p-0.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>

            {/* Short link & delete token block (collapsed by default) */}
            {originalRecord && (
              <div className="border border-slate-200/90 rounded-xl overflow-hidden">
                <button
                  type="button"
                  aria-expanded={linkSectionOpen}
                  onClick={() => setLinkSectionOpen((v) => !v)}
                  className="w-full px-2.5 py-2 bg-slate-50/70 hover:bg-slate-100/70 flex items-center justify-between text-[11px] font-bold text-[#0A1832] cursor-pointer"
                >
                  <span>Short link &amp; delete token</span>
                  {linkSectionOpen ? (
                    <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
                  )}
                </button>

                {linkSectionOpen && (
                  <div className="p-2.5 bg-white border-t border-slate-200/70 space-y-2">
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-1.5 flex items-center gap-1.5">
                      <input
                        type="text"
                        readOnly
                        value={originalRecord.shortUrl}
                        aria-label="Original uploaded file short link"
                        className="flex-1 bg-transparent text-[11px] font-mono text-[#0A1832] focus:outline-none truncate px-1"
                      />
                      <button
                        type="button"
                        onClick={() => void handleCopyText(originalRecord.shortUrl, 'link')}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white border border-slate-200 hover:border-[#0A1832] text-[10px] font-semibold text-[#0A1832] cursor-pointer shrink-0"
                      >
                        {copiedLink ? (
                          <Check className="w-3 h-3 text-emerald-600" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        {copiedLink ? 'Copied' : 'Copy'}
                      </button>
                      <a
                        href={originalRecord.shortUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Open short link"
                        className="p-1 rounded bg-white border border-slate-200 hover:border-[#0A1832] text-slate-600 hover:text-[#0A1832] shrink-0"
                      >
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>

                    {deletedMessage ? (
                      <div className="space-y-1.5">
                        <div className="text-[11px] bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg p-2">
                          {deletedMessage}
                        </div>
                        {onUploadAnotherAfterDelete && (
                          <button
                            type="button"
                            onClick={onUploadAnotherAfterDelete}
                            className="w-full py-1.5 px-2.5 rounded-lg border border-slate-200 hover:border-[#0A1832] text-[11px] font-bold text-slate-700 inline-flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <Upload className="w-3 h-3" />
                            <span>Upload Another Document</span>
                          </button>
                        )}
                      </div>
                    ) : (
                      onDeleteOriginal && (
                        <div className="bg-slate-50/70 border border-slate-200 rounded-lg p-2 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-semibold text-slate-600">
                              Delete Token:
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleCopyText(originalRecord.deleteToken, 'token')}
                              className="text-[10px] font-semibold text-[#0A1832] hover:text-[#D9A441] inline-flex items-center gap-1 cursor-pointer"
                            >
                              {copiedToken ? (
                                <Check className="w-2.5 h-2.5 text-emerald-600" />
                              ) : (
                                <Copy className="w-2.5 h-2.5" />
                              )}
                              {copiedToken ? 'Copied' : 'Copy Token'}
                            </button>
                          </div>
                          <div className="text-[10px] font-mono text-slate-500 truncate bg-white px-1.5 py-1 rounded border border-slate-200">
                            {originalRecord.deleteToken}
                          </div>
                          <button
                            type="button"
                            disabled={deletingOriginal}
                            onClick={() => void onDeleteOriginal()}
                            className="w-full py-1 px-2 rounded-md border border-rose-200 text-rose-700 hover:bg-rose-50 text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-60"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>{deletingOriginal ? 'Deleting...' : 'Delete Uploaded File'}</span>
                          </button>
                        </div>
                      )
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Mobile Sticky Bottom Bar */}
      <div className="fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur border-t border-slate-200 px-3 py-2 shadow-[0_-4px_18px_rgba(10,24,50,0.09)] flex items-center justify-between gap-2 lg:hidden">
        <div className="text-[11px] font-bold text-[#0A1832] min-w-0 truncate">
          Page {currentPageIndex + 1}/{inspection.pageCount} · {placedPageSet.size} QR
        </div>
        <button
          type="button"
          disabled={!canDownload}
          onClick={() => void handleDownloadClick()}
          className={`px-4 py-2 rounded-xl font-bold text-xs inline-flex items-center justify-center gap-1.5 shrink-0 transition ${
            canDownload
              ? 'bg-[#0A1832] hover:bg-[#13294B] text-white cursor-pointer shadow-xs'
              : 'bg-slate-400 text-white cursor-not-allowed opacity-85'
          }`}
        >
          {downloading ? (
            <Loader2 className="w-3.5 h-3.5 text-[#D9A441] animate-spin" />
          ) : (
            <Download className="w-3.5 h-3.5 text-[#D9A441]" />
          )}
          <span>{downloading ? 'Preparing...' : 'Download PDF with QR'}</span>
        </button>
      </div>
    </section>
  );
}
