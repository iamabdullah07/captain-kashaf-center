import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { Rnd } from 'react-rnd';
import {
  clampSquarePlacement,
  computeClampedCanvasBackingScale,
  computeQrLabelLayout,
  getMaxQrPrintPt,
  getMinQrPrintPt,
  PT_PER_CM,
  QR_LABEL_FONT_STACK,
  type PdfPageGeometry,
  type PdfPlacement,
} from '../lib/pdfEditor';

interface PdfPageCanvasProps {
  pdfDocument: PDFDocumentProxy;
  pageGeom: PdfPageGeometry;
  zoom: number;
  scrollRoot: HTMLElement | null;
  placements: PdfPlacement[];
  selectedPlacementId: string | null;
  generatedQrDataUrl: string | null;
  qrLabelText?: string;
  disabled?: boolean;
  fitContainerWidth?: boolean;
  maxBaseWidthPx?: number;
  showPageLabel?: boolean;
  showBorder?: boolean;
  onSelectPlacement: (id: string) => void;
  onUpdatePlacement: (id: string, next: Pick<PdfPlacement, 'x' | 'y' | 'w' | 'h'>) => void;
  onLiveSizeChange?: (id: string, liveWidthPx: number, pageCssWidth: number) => void;
  onCanvasReady?: (canvas: HTMLCanvasElement) => void;
}

function DummyQrPlaceholder({ active, showBorder }: { active: boolean; showBorder: boolean }) {
  return (
    <div
      aria-label="QR preview placeholder"
      className={`w-full h-full bg-white p-[10%] flex flex-col items-center justify-center relative select-none pointer-events-none ${
        showBorder
          ? active
            ? 'border-2 border-[#D9A441]'
            : 'border-2 border-slate-400 border-dashed'
          : ''
      }`}
    >
      <svg
        viewBox="0 0 29 29"
        className="w-full h-full text-slate-400/85"
        aria-hidden="true"
        shapeRendering="crispEdges"
      >
        <path fill="currentColor" d="M1 1h7v7H1V1zm1 1v5h5V2H2zm1 1h3v3H3V3z" />
        <path fill="currentColor" d="M21 1h7v7h-7V1zm1 1v5h5V2h-5zm1 1h3v3h-3V3z" />
        <path fill="currentColor" d="M1 21h7v7H1v-7zm1 1v5h5v-5H2zm1 1h3v3H3v-3z" />
        <path
          fill="currentColor"
          d="M10 2h2v2h-2zM14 2h3v2h-3zM11 6h2v3h-2zM16 5h2v2h-2zM2 10h2v2H2zM6 11h3v2H6zM12 11h5v5h-5zM20 10h2v3h-2zM25 11h2v2h-2zM3 15h3v2H3zM19 16h3v2h-3zM24 16h3v3h-3zM10 19h2v3h-2zM15 20h4v2h-4zM21 21h2v2h-2zM25 22h3v3h-3zM11 25h3v2h-3zM17 25h3v3h-3zM23 26h2v2h-2z"
        />
      </svg>
      <span className="absolute inset-x-1 bottom-1 mx-auto w-fit px-1.5 py-0.5 rounded bg-[#0A1832]/85 text-white text-[9px] font-bold tracking-wide uppercase">
        QR Preview
      </span>
    </div>
  );
}

const CORNER_HIT_STYLE_BASE = {
  width: '16px',
  height: '16px',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  touchAction: 'none' as const,
  cursor: 'nwse-resize',
  zIndex: 30,
};

function CornerDotHandle() {
  return (
    <span
      aria-hidden="true"
      className="w-3.5 h-3.5 rounded-full bg-[#D9A441] border-2 border-[#0A1832] shadow-md pointer-events-none block ring-2 ring-[#D9A441]/30"
    />
  );
}

export function PdfPageCanvas({
  pdfDocument,
  pageGeom,
  zoom,
  scrollRoot,
  placements,
  selectedPlacementId,
  generatedQrDataUrl,
  qrLabelText,
  disabled = false,
  fitContainerWidth = true,
  maxBaseWidthPx = 620,
  showPageLabel = false,
  showBorder = true,
  onSelectPlacement,
  onUpdatePlacement,
  onLiveSizeChange,
  onCanvasReady,
}: PdfPageCanvasProps) {
  const outerRef = useRef<HTMLDivElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const onCanvasReadyRef = useRef(onCanvasReady);
  onCanvasReadyRef.current = onCanvasReady;

  const [containerWidth, setContainerWidth] = useState<number>(maxBaseWidthPx);
  const [liveBoxOverride, setLiveBoxOverride] = useState<{
    id: string;
    x: number;
    y: number;
    side: number;
  } | null>(null);
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number }>(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1366,
    height: typeof window !== 'undefined' ? window.innerHeight : 768,
  }));

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onWinResize = () => {
      setViewportSize({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener('resize', onWinResize);
    return () => window.removeEventListener('resize', onWinResize);
  }, []);

  useEffect(() => {
    const el = outerRef.current;
    if (!el || !fitContainerWidth) return;

    const updateWidth = () => {
      const w = el.clientWidth;
      if (w > 0) setContainerWidth(w);
    };

    updateWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fitContainerWidth]);

  const rawScaleAt100 = 96 / 72;
  const isDesktopViewport = viewportSize.width >= 1024;
  // Keep default compact fit <= ~58% of viewport height so preview + controls stay visible together
  const maxFitHeightPx = isDesktopViewport
    ? Math.max(280, Math.min(620, Math.round(viewportSize.height * 0.58)))
    : Math.max(240, Math.round(viewportSize.height * 0.54));
  const fitCapWidth = Math.max(200, Math.min(maxBaseWidthPx, containerWidth - 4));
  const fitScaleByW = fitCapWidth / Math.max(1, pageGeom.displayedWidthPt);
  const fitScaleByH = maxFitHeightPx / Math.max(1, pageGeom.displayedHeightPt);
  const baseScale = fitContainerWidth
    ? Math.min(rawScaleAt100, fitScaleByW, fitScaleByH)
    : rawScaleAt100;
  const cssScale = baseScale * zoom;
  const cssWidth = Math.max(120, Math.round(pageGeom.displayedWidthPt * cssScale));
  const cssHeight = Math.max(120, Math.round(pageGeom.displayedHeightPt * cssScale));

  const [isVisible, setIsVisible] = useState(true);
  const [measuredSize, setMeasuredSize] = useState<{ width: number; height: number }>({
    width: cssWidth,
    height: cssHeight,
  });

  // Track actual CSS box via getBoundingClientRect (never canvas backing width or devicePixelRatio)
  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;

    const syncRect = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setMeasuredSize({ width: rect.width, height: rect.height });
      }
    };

    syncRect();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(syncRect);
    ro.observe(el);
    return () => ro.disconnect();
  }, [cssWidth, cssHeight]);

  // Lazy visibility tracking to keep 100+ page documents lightweight
  useEffect(() => {
    const el = wrapperRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setIsVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.target === el) {
            setIsVisible(entry.isIntersecting);
          }
        }
      },
      { root: scrollRoot, rootMargin: '450px 0px', threshold: 0.01 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [scrollRoot]);

  // Render PDF page offscreen and swap onto display canvas to prevent flicker during zoom
  // Low-res first paint: render at DPR=1 immediately, then upgrade to full DPR
  useEffect(() => {
    const displayCanvas = canvasRef.current;
    if (!displayCanvas) return;

    if (!isVisible) {
      displayCanvas.width = 0;
      displayCanvas.height = 0;
      return;
    }

    let cancelled = false;
    let renderTask: RenderTask | null = null;
    let loadedPage: Awaited<ReturnType<PDFDocumentProxy['getPage']>> | null = null;

    const renderPage = async (dpr: number, isLowRes: boolean) => {
      if (cancelled) return;
      try {
        if (!loadedPage) {
          loadedPage = await pdfDocument.getPage(pageGeom.pageIndex + 1);
        }
        if (cancelled) return;

        const baseViewport = loadedPage.getViewport({ scale: 1 });
        const desiredCssWidth = cssWidth;
        const desiredCssHeight = cssHeight;
        const backingDpr = computeClampedCanvasBackingScale({
          cssWidth: desiredCssWidth,
          cssHeight: desiredCssHeight,
          desiredDpr: dpr,
          // Cap at 2 (not 3) — above 2 gains nothing visible and costs memory/time
          maxDpr: 2,
        });

        const baseScaleFactor = desiredCssWidth / Math.max(1, baseViewport.width);
        const renderViewport = loadedPage.getViewport({ scale: baseScaleFactor * backingDpr });

        const offscreen = document.createElement('canvas');
        offscreen.width = Math.max(1, Math.floor(renderViewport.width));
        offscreen.height = Math.max(1, Math.floor(renderViewport.height));

        const offCtx = offscreen.getContext('2d');
        if (!offCtx) return;

        renderTask = loadedPage.render({
          canvasContext: offCtx,
          viewport: renderViewport,
          canvas: offscreen,
        });

        await renderTask.promise;
        if (cancelled) {
          offscreen.width = 0;
          offscreen.height = 0;
          return;
        }

        const displayCtx = displayCanvas.getContext('2d', { willReadFrequently: true });
        if (displayCtx) {
          displayCanvas.width = offscreen.width;
          displayCanvas.height = offscreen.height;
          displayCtx.clearRect(0, 0, displayCanvas.width, displayCanvas.height);
          displayCtx.drawImage(offscreen, 0, 0);
          onCanvasReadyRef.current?.(displayCanvas);
        }
        offscreen.width = 0;
        offscreen.height = 0;

        // After low-res first paint, schedule sharper re-render at full DPR
        if (isLowRes && !cancelled) {
          const fullDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
          if (fullDpr > 1.1) {
            // Small delay so the UI can paint the low-res version first
            await new Promise<void>((r) => setTimeout(r, 60));
            if (!cancelled) {
              await renderPage(fullDpr, false);
            }
          }
        }
      } catch (err) {
        if (
          err &&
          typeof err === 'object' &&
          'name' in err &&
          (err as { name?: string }).name === 'RenderingCancelledException'
        ) {
          return;
        }
      } finally {
        if (!isLowRes) {
          // Cleanup only after the final (full-res) render
          try {
            loadedPage?.cleanup();
          } catch {
            // ignore cleanup errors
          }
        }
      }
    };

    // Start with DPR=1 for fast first paint, then upgrade
    void renderPage(1, true);

    return () => {
      cancelled = true;
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          // ignore cancel error
        }
      }
    };
  }, [pdfDocument, pageGeom, cssWidth, cssHeight, isVisible]);

  const pageRectW = measuredSize.width || cssWidth;
  const pageRectH = measuredSize.height || cssHeight;
  const pxPerPt = pageRectW / Math.max(1, pageGeom.displayedWidthPt);
  const minCssPx = Math.max(6, Math.round(getMinQrPrintPt(pageGeom) * pxPerPt));
  const maxCssPx = Math.max(minCssPx, Math.floor(getMaxQrPrintPt(pageGeom) * pxPerPt));

  const cornerHandles = useMemo(
    () => ({
      bottomRight: { ...CORNER_HIT_STYLE_BASE, bottom: '-8px', right: '-8px' },
    }),
    []
  );

  const cornerHandleComponents = useMemo(
    () => ({
      bottomRight: <CornerDotHandle />,
    }),
    []
  );

  const cornerHandleClasses = useMemo(
    () => ({
      bottomRight: 'qr-resize-handle',
    }),
    []
  );

  const commitFromCssBox = (id: string, xPx: number, yPx: number, sidePx: number) => {
    const rect = wrapperRef.current?.getBoundingClientRect();
    const wCss = rect && rect.width > 0 ? rect.width : pageRectW;
    const hCss = rect && rect.height > 0 ? rect.height : pageRectH;

    const clamped = clampSquarePlacement(
      {
        x: xPx / wCss,
        y: yPx / hCss,
        w: sidePx / wCss,
        h: sidePx / hCss,
      },
      pageGeom
    );
    onUpdatePlacement(id, clamped);
  };

  return (
    <div ref={outerRef} className="w-full min-w-0 flex flex-col items-center gap-1.5">
      {showPageLabel && (
        <div className="text-[11px] font-mono font-semibold ck-text-muted">
          Page {pageGeom.pageIndex + 1}
          {pageGeom.rotation !== 0 ? ` (${pageGeom.rotation}° rotated)` : ''}
        </div>
      )}

      {/* White paper PDF surface strictly preserved in both light and dark modes */}
      <div
        ref={wrapperRef}
        data-page-index={pageGeom.pageIndex}
        style={{ width: `${cssWidth}px`, height: `${cssHeight}px` }}
        className="relative mx-auto bg-white shadow-[0_14px_38px_-10px_rgba(10,24,50,0.28)] border border-slate-300/90 rounded-[4px] select-none shrink-0"
      >
        <div className="w-full h-full overflow-hidden pointer-events-none rounded-[3px]">
          <canvas
            ref={canvasRef}
            style={{ width: `${cssWidth}px`, height: `${cssHeight}px` }}
            className="block w-full h-full pointer-events-none"
          />
        </div>

        {placements.map((placement) => {
          const boxX = placement.x * pageRectW;
          const boxY = placement.y * pageRectH;
          const boxSide = Math.max(minCssPx, Math.round(placement.w * pageRectW));
          const active = placement.id === selectedPlacementId;

          const effectiveX = liveBoxOverride?.id === placement.id ? liveBoxOverride.x : boxX;
          const effectiveY = liveBoxOverride?.id === placement.id ? liveBoxOverride.y : boxY;
          const effectiveSide =
            liveBoxOverride?.id === placement.id ? liveBoxOverride.side : boxSide;
          const liveCm = Number(
            (((effectiveSide / Math.max(1, pageRectW)) * pageGeom.displayedWidthPt) / PT_PER_CM).toFixed(1)
          );
          const labelLayout =
            qrLabelText && pageRectW > 0 && pageRectH > 0
              ? computeQrLabelLayout({
                  text: qrLabelText,
                  placement: {
                    x: effectiveX / pageRectW,
                    y: effectiveY / pageRectH,
                    w: effectiveSide / pageRectW,
                    h: effectiveSide / pageRectH,
                  },
                  pageWidthPt: pageGeom.displayedWidthPt,
                  pageHeightPt: pageGeom.displayedHeightPt,
                })
              : null;

          return (
            <Fragment key={placement.id}>
              <Rnd
                size={{ width: boxSide, height: boxSide }}
                position={{ x: boxX, y: boxY }}
                minWidth={minCssPx}
                minHeight={minCssPx}
                maxWidth={maxCssPx}
                maxHeight={maxCssPx}
                bounds="parent"
                lockAspectRatio={true}
                disableDragging={disabled}
                cancel=".qr-resize-handle"
                enableResizing={
                  disabled || !showBorder
                    ? false
                    : {
                        topLeft: false,
                        topRight: false,
                        bottomLeft: false,
                        bottomRight: true,
                        top: false,
                        right: false,
                        bottom: false,
                        left: false,
                      }
                }
                resizeHandleStyles={showBorder ? cornerHandles : undefined}
                resizeHandleClasses={showBorder ? cornerHandleClasses : undefined}
                resizeHandleComponent={showBorder ? cornerHandleComponents : undefined}
                onDragStart={() => onSelectPlacement(placement.id)}
                onDrag={(_e, data) => {
                  setLiveBoxOverride({
                    id: placement.id,
                    x: data.x,
                    y: data.y,
                    side: boxSide,
                  });
                }}
                onDragStop={(_e, data) => {
                  setLiveBoxOverride(null);
                  commitFromCssBox(placement.id, data.x, data.y, boxSide);
                }}
                onResizeStart={() => onSelectPlacement(placement.id)}
                onResize={(_e, _dir, ref, _delta, position) => {
                  const side = Math.min(ref.offsetWidth, ref.offsetHeight);
                  setLiveBoxOverride({
                    id: placement.id,
                    x: position.x,
                    y: position.y,
                    side,
                  });
                  if (onLiveSizeChange) {
                    const rect = wrapperRef.current?.getBoundingClientRect();
                    const wCss = rect && rect.width > 0 ? rect.width : pageRectW;
                    onLiveSizeChange(placement.id, ref.offsetWidth, wCss);
                  }
                }}
                onResizeStop={(_e, _dir, ref, _delta, position) => {
                  setLiveBoxOverride(null);
                  const side = Math.min(ref.offsetWidth, ref.offsetHeight);
                  commitFromCssBox(placement.id, position.x, position.y, side);
                }}
                style={{
                  zIndex: active ? 20 : 10,
                  touchAction: 'none',
                  cursor: disabled ? 'default' : 'move',
                }}
                className={`group ${
                  showBorder && active
                    ? 'ring-2 ring-[#D9A441] shadow-[0_4px_16px_rgba(217,164,65,0.3)]'
                    : ''
                }`}
              >
                {generatedQrDataUrl ? (
                  <div
                    className={`w-full h-full bg-white pointer-events-none select-none ${
                      showBorder ? 'border border-slate-200' : ''
                    }`}
                  >
                    <img
                      src={generatedQrDataUrl}
                      alt="Placed QR Code"
                      draggable={false}
                      className="w-full h-full object-contain block pointer-events-none select-none"
                      style={{ imageRendering: 'pixelated' }}
                    />
                  </div>
                ) : (
                  <DummyQrPlaceholder active={active} showBorder={showBorder} />
                )}

                {/* Floating Live Size Pill while actively dragging/resizing */}
                {showBorder && liveBoxOverride?.id === placement.id && (
                  <div className="pointer-events-none absolute -top-6 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-full bg-[#0A1832] text-[#FFC55F] font-mono text-[10px] font-bold whitespace-nowrap shadow-md">
                    {liveCm.toFixed(1)} cm
                  </div>
                )}
              </Rnd>

              {labelLayout && (
                <div
                  data-testid="qr-filename-preview-label"
                  dir="auto"
                  style={{
                    position: 'absolute',
                    left: `${labelLayout.x * pageRectW}px`,
                    top: `${labelLayout.y * pageRectH}px`,
                    width: `${labelLayout.w * pageRectW}px`,
                    height: `${labelLayout.h * pageRectH}px`,
                    fontSize: `${labelLayout.fontSizePt * pxPerPt}px`,
                    lineHeight: `${labelLayout.lineHeightPt * pxPerPt}px`,
                    fontFamily: QR_LABEL_FONT_STACK,
                    zIndex: active ? 19 : 9,
                  }}
                  className="pointer-events-none select-none flex flex-col justify-center items-center text-center text-[#0A1832] font-semibold overflow-hidden"
                >
                  {labelLayout.lines.map((line, i) => (
                    <span key={i} dir="auto" className="block whitespace-pre w-full text-center">
                      {line}
                    </span>
                  ))}
                </div>
              )}
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}
