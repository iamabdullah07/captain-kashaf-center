import {
  concatTransformationMatrix,
  degrees,
  EncryptedPDFError,
  fill,
  PDFArray,
  PDFDict,
  PDFDocument,
  type PDFImage,
  PDFName,
  PDFNumber,
  type PDFPage,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
  setFillingRgbColor,
  StandardFonts,
} from 'pdf-lib';
import { collectMergedHorizontalRuns } from './qrEngine';

export const PT_PER_CM = 72 / 2.54;
export const MIN_QR_PRINT_CM = 0.5;
export const DEFAULT_QR_PRINT_CM = 2.5;
export const SMALL_QR_WARNING_CM = 1.5;
export const DEFAULT_MIN_MODULE_MM = 0.4;
export const MAX_CANVAS_SIDE_PX = 4096;
export const MAX_CANVAS_AREA_PX = 16_000_000;

/**
 * Computes physical printed module width/height in millimeters given printed QR box size in cm
 * and module count (including 4-module quiet zone on all sides by default).
 */
export function computePrintedModuleSizeMm(
  qrSizeCm: number,
  moduleCount: number,
  quietZoneModules = 4
): number {
  const totalModules = Math.max(1, moduleCount + Math.max(0, quietZoneModules) * 2);
  return (qrSizeCm * 10) / totalModules;
}

export type PdfRotationAngle = 0 | 90 | 180 | 270;

export interface PdfPlacement {
  id: string;
  pageIndex: number;
  /** Fraction [0..1] of displayed page width from left edge */
  x: number;
  /** Fraction [0..1] of displayed page height from top edge */
  y: number;
  /** Fraction [0..1] of displayed page width */
  w: number;
  /** Fraction [0..1] of displayed page height */
  h: number;
}

export interface PdfPageGeometry {
  pageIndex: number;
  cropX: number;
  cropY: number;
  cropWidth: number;
  cropHeight: number;
  rotation: PdfRotationAngle;
  userUnit: number;
  /** Physical displayed width in 1/72" PDF points (accounting for rotation and /UserUnit). */
  displayedWidthPt: number;
  /** Physical displayed height in 1/72" PDF points (accounting for rotation and /UserUnit). */
  displayedHeightPt: number;
}

export interface PdfInspectionResult {
  pageCount: number;
  isSigned: boolean;
  signatureDetails: string | null;
  pages: PdfPageGeometry[];
}

export interface PdfDrawPlacement {
  x: number;
  y: number;
  width: number;
  height: number;
  rotateDegrees: PdfRotationAngle;
}

export function normalizePdfRotation(angle: number): PdfRotationAngle {
  const mod = ((Math.round(angle) % 360) + 360) % 360;
  if (mod === 90 || mod === 180 || mod === 270) return mod;
  return 0;
}

function readPageUserUnit(pageNode: ReturnType<PDFDocument['getPage']>['node']): number {
  const raw = pageNode.lookup(PDFName.of('UserUnit'));
  if (raw instanceof PDFNumber) {
    const val = raw.asNumber();
    if (Number.isFinite(val) && val > 0) return val;
  }
  return 1;
}

function detectPdfSignatures(pdfDoc: PDFDocument, rawBytes: Uint8Array): {
  isSigned: boolean;
  details: string | null;
} {
  const reasons = new Set<string>();

  try {
    const acroForm = pdfDoc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
    if (acroForm) {
      const sigFlags = acroForm.lookup(PDFName.of('SigFlags'));
      if (sigFlags instanceof PDFNumber && sigFlags.asNumber() > 0) {
        reasons.add('/SigFlags');
      }
      const fields = acroForm.lookupMaybe(PDFName.of('Fields'), PDFArray);
      if (fields) {
        for (let i = 0; i < fields.size(); i++) {
          const field = fields.lookupMaybe(i, PDFDict);
          const ft = field?.lookup(PDFName.of('FT'));
          if (ft === PDFName.of('Sig')) {
            reasons.add('Signature field (/FT /Sig)');
            break;
          }
        }
      }
    }

    for (const page of pdfDoc.getPages()) {
      const annots = page.node.Annots();
      if (!annots) continue;
      for (let i = 0; i < annots.size(); i++) {
        const annot = annots.lookupMaybe(i, PDFDict);
        if (!annot) continue;
        if (annot.lookup(PDFName.of('FT')) === PDFName.of('Sig')) {
          reasons.add('Signature widget annotation');
          break;
        }
      }
    }
  } catch {
    // Fall back to byte-level scan below
  }

  // Also scan PDF structure markers in latin1 (catches incremental/detached signature dictionaries)
  const text = new TextDecoder('latin1').decode(rawBytes);
  if (/\/ByteRange\s*\[/.test(text)) {
    reasons.add('/ByteRange');
  }
  if (/\/SigFlags\s+[1-9]/.test(text)) {
    reasons.add('/SigFlags');
  }
  if (/\/SubFilter\s*\/(?:adbe\.pkcs7|ETSI\.CAdES|adbe\.x509)/.test(text)) {
    reasons.add('PKCS#7/CAdES signature');
  }

  if (reasons.size === 0) {
    return { isSigned: false, details: null };
  }
  return {
    isSigned: true,
    details: `Detected digital signature markers (${Array.from(reasons).join(', ')}). Adding a QR code and saving will invalidate existing signatures.`,
  };
}

/**
 * Inspects a PDF before opening in the editor:
 * - Rejects encrypted or permission-locked PDFs (never uses ignoreEncryption: true)
 * - Detects digital signatures so the UI can warn the user upfront
 * - Extracts CropBox, /Rotate, and /UserUnit geometry for each page
 */
export async function inspectPdfForEditing(pdfBytes: Uint8Array): Promise<PdfInspectionResult> {
  if (pdfBytes.byteLength < 8) {
    throw new Error('Selected PDF file is empty or too small.');
  }

  let pdfDoc: PDFDocument;
  try {
    pdfDoc = await PDFDocument.load(pdfBytes);
  } catch (err) {
    const isEncrypted =
      err instanceof EncryptedPDFError ||
      (err instanceof Error && /encrypt|password/i.test(err.message));
    if (isEncrypted) {
      throw new Error(
        'This PDF is encrypted or permission-locked and cannot be edited safely. Please unlock or print-to-PDF first.'
      );
    }
    throw new Error('Could not read this PDF file. It may be corrupted or unsupported.');
  }

  if (pdfDoc.isEncrypted) {
    throw new Error(
      'This PDF is encrypted or permission-locked and cannot be edited safely. Please unlock or print-to-PDF first.'
    );
  }

  const rawPages = pdfDoc.getPages();
  if (rawPages.length === 0) {
    throw new Error('This PDF contains zero pages.');
  }

  const pages: PdfPageGeometry[] = rawPages.map((page, pageIndex) => {
    const mediaBox = page.getMediaBox();
    const rawCropBox = page.getCropBox();
    const interLeft = Math.max(mediaBox.x, rawCropBox.x);
    const interBottom = Math.max(mediaBox.y, rawCropBox.y);
    const interRight = Math.min(mediaBox.x + mediaBox.width, rawCropBox.x + rawCropBox.width);
    const interTop = Math.min(mediaBox.y + mediaBox.height, rawCropBox.y + rawCropBox.height);
    const cropBox =
      interRight > interLeft && interTop > interBottom
        ? {
            x: interLeft,
            y: interBottom,
            width: interRight - interLeft,
            height: interTop - interBottom,
          }
        : rawCropBox;

    const rotation = normalizePdfRotation(page.getRotation().angle);
    const userUnit = readPageUserUnit(page.node);
    const dispUserW = rotation === 90 || rotation === 270 ? cropBox.height : cropBox.width;
    const dispUserH = rotation === 90 || rotation === 270 ? cropBox.width : cropBox.height;

    return {
      pageIndex,
      cropX: cropBox.x,
      cropY: cropBox.y,
      cropWidth: cropBox.width,
      cropHeight: cropBox.height,
      rotation,
      userUnit,
      displayedWidthPt: dispUserW * userUnit,
      displayedHeightPt: dispUserH * userUnit,
    };
  });

  const sig = detectPdfSignatures(pdfDoc, pdfBytes);
  return {
    pageCount: pages.length,
    isSigned: sig.isSigned,
    signatureDetails: sig.details,
    pages,
  };
}

export function getMinQrPrintPt(pageGeom: PdfPageGeometry): number {
  const minPageSide = Math.min(pageGeom.displayedWidthPt, pageGeom.displayedHeightPt);
  // Allow QR codes down to 0.5 cm in PDF points (clamped on tiny pages)
  const floorPt = MIN_QR_PRINT_CM * PT_PER_CM;
  return Math.min(floorPt, minPageSide * 0.85);
}

export function getMaxQrPrintPt(pageGeom: PdfPageGeometry): number {
  return Math.min(pageGeom.displayedWidthPt, pageGeom.displayedHeightPt);
}

/**
 * Ensures a QR placement stays strictly square in physical/displayed space,
 * respects minimum print size (0.5 cm), and stays strictly inside page bounds.
 */
export function clampSquarePlacement(
  raw: Pick<PdfPlacement, 'x' | 'y' | 'w' | 'h'>,
  pageGeom: PdfPageGeometry
): Pick<PdfPlacement, 'x' | 'y' | 'w' | 'h'> {
  const minPt = getMinQrPrintPt(pageGeom);
  const maxPt = getMaxQrPrintPt(pageGeom);

  const requestedW = raw.w * pageGeom.displayedWidthPt;
  const requestedH = raw.h * pageGeom.displayedHeightPt;
  const candidatePt = Number.isFinite(requestedW) && requestedW > 0 ? requestedW : requestedH;
  const sidePt = Math.min(maxPt, Math.max(minPt, candidatePt || minPt));

  const w = Math.min(1, sidePt / pageGeom.displayedWidthPt);
  const h = Math.min(1, sidePt / pageGeom.displayedHeightPt);
  const x = Math.min(Math.max(0, raw.x), Math.max(0, 1 - w));
  const y = Math.min(Math.max(0, raw.y), Math.max(0, 1 - h));

  return { x, y, w, h };
}

export type QrPlacementAnchor =
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right'
  | 'top-center'
  | 'bottom-center';

export function createDefaultPage1Placement(
  pageGeom: PdfPageGeometry,
  id = 'qr-page-1'
): PdfPlacement {
  const minPt = getMinQrPrintPt(pageGeom);
  const maxPt = getMaxQrPrintPt(pageGeom);
  const targetPt = Math.min(maxPt * 0.45, Math.max(minPt, DEFAULT_QR_PRINT_CM * PT_PER_CM));
  const marginPt = Math.min(20, maxPt * 0.06);

  const w = targetPt / pageGeom.displayedWidthPt;
  const h = targetPt / pageGeom.displayedHeightPt;
  const mx = marginPt / pageGeom.displayedWidthPt;
  const my = marginPt / pageGeom.displayedHeightPt;

  // Default to top-right placement
  const clamped = clampSquarePlacement(
    {
      x: Math.max(0, 1 - w - mx),
      y: Math.max(0, my),
      w,
      h,
    },
    pageGeom
  );

  return {
    id,
    pageIndex: pageGeom.pageIndex,
    ...clamped,
  };
}

export function getQrWidthPctBounds(pageGeom: PdfPageGeometry): { minPct: number; maxPct: number } {
  const minPt = getMinQrPrintPt(pageGeom);
  const maxPt = getMaxQrPrintPt(pageGeom);
  const pageW = Math.max(1, pageGeom.displayedWidthPt);
  const rawMin = (minPt / pageW) * 100;
  const rawMax = (maxPt / pageW) * 100;
  const minPct = Math.max(0.1, Math.min(60, Math.floor(rawMin * 10) / 10));
  const maxPct = Math.max(minPct, Math.min(60, Math.floor(rawMax)));
  return { minPct, maxPct };
}

export function createPlacementFromPrefs(
  pageGeom: PdfPageGeometry,
  prefs: {
    xFrac: number;
    yFrac: number;
    wFrac: number;
    hFrac?: number;
    anchor?: QrPlacementAnchor;
    referenceWidthPt?: number;
  },
  id = 'qr-page-1'
): PdfPlacement {
  // Preserve physical look when reference page width is available, clamped inside page bounds & min size
  const targetSidePt =
    typeof prefs.referenceWidthPt === 'number' &&
    Number.isFinite(prefs.referenceWidthPt) &&
    prefs.referenceWidthPt > 0
      ? prefs.wFrac * prefs.referenceWidthPt
      : prefs.wFrac * pageGeom.displayedWidthPt;

  const minPt = getMinQrPrintPt(pageGeom);
  const maxPt = getMaxQrPrintPt(pageGeom);
  const clampedSidePt = Math.min(maxPt, Math.max(minPt, targetSidePt));
  const targetW = clampedSidePt / Math.max(1, pageGeom.displayedWidthPt);
  const targetH = clampedSidePt / Math.max(1, pageGeom.displayedHeightPt);

  const srcH =
    typeof prefs.hFrac === 'number' && Number.isFinite(prefs.hFrac) && prefs.hFrac > 0
      ? prefs.hFrac
      : targetH;

  let targetX = prefs.xFrac;
  let targetY = prefs.yFrac;

  if (prefs.anchor === 'top-right') {
    const rightGap = Math.max(0, 1 - (prefs.xFrac + prefs.wFrac));
    targetX = 1 - rightGap - targetW;
    targetY = prefs.yFrac;
  } else if (prefs.anchor === 'bottom-left') {
    const bottomGap = Math.max(0, 1 - (prefs.yFrac + srcH));
    targetX = prefs.xFrac;
    targetY = 1 - bottomGap - targetH;
  } else if (prefs.anchor === 'bottom-right') {
    const rightGap = Math.max(0, 1 - (prefs.xFrac + prefs.wFrac));
    const bottomGap = Math.max(0, 1 - (prefs.yFrac + srcH));
    targetX = 1 - rightGap - targetW;
    targetY = 1 - bottomGap - targetH;
  } else if (prefs.anchor === 'top-center') {
    targetX = (1 - targetW) / 2;
    targetY = prefs.yFrac;
  } else if (prefs.anchor === 'bottom-center') {
    const bottomGap = Math.max(0, 1 - (prefs.yFrac + srcH));
    targetX = (1 - targetW) / 2;
    targetY = 1 - bottomGap - targetH;
  }

  const clamped = clampSquarePlacement(
    {
      x: targetX,
      y: targetY,
      w: targetW,
      h: targetH,
    },
    pageGeom
  );

  return {
    id,
    pageIndex: pageGeom.pageIndex,
    ...clamped,
  };
}

export function copyPlacementToPage(
  source: PdfPlacement,
  sourcePage: PdfPageGeometry,
  targetPage: PdfPageGeometry,
  newId: string
): PdfPlacement {
  const cx = source.x + source.w / 2;
  const cy = source.y + source.h / 2;
  const isHorizontalCenter = Math.abs(cx - 0.5) <= 0.04;
  const anchor: QrPlacementAnchor =
    cy < 0.5
      ? isHorizontalCenter
        ? 'top-center'
        : cx < 0.5
        ? 'top-left'
        : 'top-right'
      : isHorizontalCenter
      ? 'bottom-center'
      : cx < 0.5
      ? 'bottom-left'
      : 'bottom-right';

  return createPlacementFromPrefs(
    targetPage,
    {
      xFrac: source.x,
      yFrac: source.y,
      wFrac: source.w,
      hFrac: source.h,
      anchor,
      referenceWidthPt: sourcePage.displayedWidthPt,
    },
    newId
  );
}

/** Toggles QR placement ON or OFF for `targetPageIndex`. When turning ON, copies from `sourcePageIndex` (or nearest placed page) in page-relative units. */
export function toggleQrOnPage(params: {
  placements: PdfPlacement[];
  pages: PdfPageGeometry[];
  targetPageIndex: number;
  sourcePageIndex?: number;
  fallbackPrefs?: Parameters<typeof createPlacementFromPrefs>[1];
  createId?: () => string;
}): PdfPlacement[] {
  const {
    placements,
    pages,
    targetPageIndex,
    sourcePageIndex,
    fallbackPrefs,
    createId = () => `qr-${crypto.randomUUID()}`,
  } = params;
  const targetPage = pages[targetPageIndex];
  if (!targetPage) return placements;

  if (placements.some((p) => p.pageIndex === targetPageIndex)) {
    return placements.filter((p) => p.pageIndex !== targetPageIndex);
  }

  const source =
    (sourcePageIndex !== undefined
      ? placements.find((p) => p.pageIndex === sourcePageIndex)
      : undefined) ??
    placements[placements.length - 1] ??
    null;

  if (source) {
    const sourcePage = pages[source.pageIndex] ?? targetPage;
    return [...placements, copyPlacementToPage(source, sourcePage, targetPage, createId())];
  }

  const created = fallbackPrefs
    ? createPlacementFromPrefs(targetPage, fallbackPrefs, createId())
    : createDefaultPage1Placement(targetPage, createId());
  return [...placements, created];
}

/** Copies `source` placement onto `targetPageIndex`, replacing any existing placement on that page so QRs never stack. */
export function copyPlacementOntoTargetPage(params: {
  placements: PdfPlacement[];
  pages: PdfPageGeometry[];
  source: PdfPlacement;
  targetPageIndex: number;
  createId?: () => string;
}): PdfPlacement[] {
  const {
    placements,
    pages,
    source,
    targetPageIndex,
    createId = () => `qr-${crypto.randomUUID()}`,
  } = params;
  const sourcePage = pages[source.pageIndex];
  const targetPage = pages[targetPageIndex];
  if (!sourcePage || !targetPage) return placements;

  const copied = copyPlacementToPage(source, sourcePage, targetPage, createId());
  return [...placements.filter((p) => p.pageIndex !== targetPageIndex), copied];
}

/** Applies `source` placement to all pages in `pages` (1 QR per page, keeping `source` untouched on its page). */
export function copyPlacementToAllDocumentPages(params: {
  placements: PdfPlacement[];
  pages: PdfPageGeometry[];
  source: PdfPlacement;
  createId?: () => string;
}): PdfPlacement[] {
  const {
    placements,
    pages,
    source,
    createId = () => `qr-${crypto.randomUUID()}`,
  } = params;
  const sourcePage = pages[source.pageIndex];
  if (!sourcePage) return placements;

  return pages.map((page) => {
    if (page.pageIndex === source.pageIndex) return source;
    const existing = placements.find((p) => p.pageIndex === page.pageIndex);
    return copyPlacementToPage(source, sourcePage, page, existing?.id ?? createId());
  });
}

export function getPlacementPrintCm(
  placement: PdfPlacement,
  pageGeom: PdfPageGeometry
): { widthCm: number; heightCm: number } {
  const widthCm = (placement.w * pageGeom.displayedWidthPt) / PT_PER_CM;
  const heightCm = (placement.h * pageGeom.displayedHeightPt) / PT_PER_CM;
  return {
    widthCm: Number(widthCm.toFixed(1)),
    heightCm: Number(heightCm.toFixed(1)),
  };
}

/**
 * Clamps canvas backing pixel ratio for huge pages (e.g. CAD sheets) and mobile Safari limits,
 * while keeping CSS page dimensions exact for DOM overlay positioning.
 */
export function computeClampedCanvasBackingScale(params: {
  cssWidth: number;
  cssHeight: number;
  desiredDpr?: number;
  maxDpr?: number;
}): number {
  const { cssWidth, cssHeight, desiredDpr = 1, maxDpr = 3 } = params;
  if (cssWidth <= 0 || cssHeight <= 0) return 1;

  let dpr = Math.min(Math.max(1, desiredDpr), maxDpr);
  const maxSideScale = Math.min(
    MAX_CANVAS_SIDE_PX / cssWidth,
    MAX_CANVAS_SIDE_PX / cssHeight
  );
  const maxAreaScale = Math.sqrt(MAX_CANVAS_AREA_PX / (cssWidth * cssHeight));
  dpr = Math.min(dpr, maxSideScale, maxAreaScale);
  return Math.max(0.005, dpr);
}

/**
 * Converts a normalized displayed-page placement (top-left origin, [0..1] fractions)
 * back into raw pdf-lib user space coordinates, handling:
 * - Y-axis flip and image height subtraction
 * - All four /Rotate angles (0, 90, 180, 270)
 * - Non-zero CropBox origin (cropX, cropY)
 * - /UserUnit cancellation (viewportWidth / userUnit recovers raw displayed user-space size)
 */
export function placementToPdfDrawOptions(
  placement: PdfPlacement,
  pageGeom: PdfPageGeometry
): PdfDrawPlacement {
  const { cropX, cropY, cropWidth, cropHeight, rotation } = pageGeom;
  const dispUserW = rotation === 90 || rotation === 270 ? cropHeight : cropWidth;
  const dispUserH = rotation === 90 || rotation === 270 ? cropWidth : cropHeight;

  const boxW = placement.w * dispUserW;
  const boxH = placement.h * dispUserH;
  const fx = placement.x;
  const fy = placement.y;
  const fh = placement.h;

  switch (rotation) {
    case 90:
      return {
        x: cropX + (fy + fh) * cropWidth,
        y: cropY + fx * cropHeight,
        width: boxW,
        height: boxH,
        rotateDegrees: 90,
      };
    case 180:
      return {
        x: cropX + (1 - fx) * cropWidth,
        y: cropY + (fy + fh) * cropHeight,
        width: boxW,
        height: boxH,
        rotateDegrees: 180,
      };
    case 270:
      return {
        x: cropX + (1 - fy - fh) * cropWidth,
        y: cropY + (1 - fx) * cropHeight,
        width: boxW,
        height: boxH,
        rotateDegrees: 270,
      };
    case 0:
    default:
      return {
        x: cropX + fx * cropWidth,
        y: cropY + (1 - fy - fh) * cropHeight,
        width: boxW,
        height: boxH,
        rotateDegrees: 0,
      };
  }
}

/**
 * Helper showing explicit /UserUnit normalization when starting from a pdf.js viewport box.
 * Divides viewport width/height by page userUnit before computing normalized fractions.
 */
export function viewportRectToNormalizedPlacement(params: {
  rectCss: { x: number; y: number; width: number; height: number };
  pageCssSize: { width: number; height: number };
  userUnit: number;
  pageGeom: PdfPageGeometry;
  id: string;
}): PdfPlacement {
  const { rectCss, pageCssSize, userUnit, pageGeom, id } = params;
  const safeUnit = userUnit > 0 ? userUnit : 1;
  // Recover unscaled CSS units proportional to raw PDF user space before normalizing
  const unscaledPageW = pageCssSize.width / safeUnit;
  const unscaledPageH = pageCssSize.height / safeUnit;
  const raw = {
    x: (rectCss.x / safeUnit) / unscaledPageW,
    y: (rectCss.y / safeUnit) / unscaledPageH,
    w: (rectCss.width / safeUnit) / unscaledPageW,
    h: (rectCss.height / safeUnit) / unscaledPageH,
  };
  const clamped = clampSquarePlacement(raw, pageGeom);
  return {
    id,
    pageIndex: pageGeom.pageIndex,
    ...clamped,
  };
}

export function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) throw new Error('Invalid image data URL.');
  const base64 = dataUrl.slice(comma + 1);
  const bin = atob(base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export const QR_LABEL_FONT_STACK =
  'system-ui, -apple-system, "Segoe UI", Tahoma, Arial, sans-serif';

export interface QrLabelLayout {
  lines: string[];
  fontSizePt: number;
  lineHeightPt: number;
  boxLeftPt: number;
  boxTopPt: number;
  boxWidthPt: number;
  boxHeightPt: number;
  /** Normalized [0..1] box coordinates relative to displayed page */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RenderedQrLabelPng {
  pngBytes: Uint8Array;
  widthPt: number;
  heightPt: number;
}

export type QrLabelPngRenderer = (
  layout: QrLabelLayout
) => RenderedQrLabelPng | null;

/**
 * Formats an uploaded document filename for printing directly below a placed QR.
 * Strips only the trailing `.pdf` (or `.doc`/`.docx` when converted) extension while
 * preserving every word, symbol (e.g. `$`), space, and Arabic character verbatim.
 */
export function formatQrPdfLabel(fileName: string | null | undefined): string {
  if (!fileName) return '';
  if (/\.pdf$/i.test(fileName)) {
    return fileName.replace(/\.pdf$/i, '');
  }
  if (/\.docx?$/i.test(fileName)) {
    return fileName.replace(/\.docx?$/i, '');
  }
  return fileName;
}

function detectFirstStrongDirection(text: string): 'rtl' | 'ltr' {
  // Arabic / Hebrew strong RTL ranges vs Latin / Basic scripts
  const rtlRe = /[\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
  const ltrRe = /[A-Za-z]/;
  for (const ch of text) {
    if (rtlRe.test(ch)) return 'rtl';
    if (ltrRe.test(ch)) return 'ltr';
  }
  return rtlRe.test(text) ? 'rtl' : 'ltr';
}

function splitGraphemes(token: string): string[] {
  if (typeof Intl !== 'undefined') {
    const intlWithSeg = Intl as unknown as {
      Segmenter?: new (
        locales?: string | string[],
        options?: { granularity: 'grapheme' }
      ) => { segment: (input: string) => Iterable<{ segment: string }> };
    };
    if (intlWithSeg.Segmenter) {
      const segmenter = new intlWithSeg.Segmenter(undefined, { granularity: 'grapheme' });
      return Array.from(segmenter.segment(token), (s) => s.segment);
    }
  }
  return Array.from(token);
}

let cachedMeasureCtx: CanvasRenderingContext2D | null | undefined;

function getBrowserMeasureContext(): CanvasRenderingContext2D | null {
  if (cachedMeasureCtx !== undefined) return cachedMeasureCtx;
  if (typeof document === 'undefined') {
    cachedMeasureCtx = null;
    return null;
  }
  try {
    const canvas = document.createElement('canvas');
    cachedMeasureCtx = canvas.getContext('2d');
    return cachedMeasureCtx;
  } catch {
    cachedMeasureCtx = null;
    return null;
  }
}

export function measureQrLabelTextWidthPt(text: string, fontSizePt: number): number {
  const ctx = getBrowserMeasureContext();
  if (ctx) {
    ctx.font = `600 ${fontSizePt}px ${QR_LABEL_FONT_STACK}`;
    return ctx.measureText(text).width;
  }
  let widthUnits = 0;
  for (const ch of text) {
    if (ch === ' ') {
      widthUnits += 0.30;
    } else if ('ilI1|.,:;\'"!'.includes(ch)) {
      widthUnits += 0.35;
    } else if (/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(ch)) {
      widthUnits += 0.62;
    } else if (/[A-ZWM@$%&]/.test(ch)) {
      widthUnits += 0.72;
    } else {
      widthUnits += 0.56;
    }
  }
  return widthUnits * fontSizePt;
}

function wrapLabelText(
  text: string,
  maxWidthPt: number,
  fontSizePt: number,
  measureWidthPt: (line: string, fontSizePt: number) => number
): { lines: string[]; hadWordSplit: boolean } {
  const tokens = text.split(/(\s+)/).filter((t) => t.length > 0);
  const lines: string[] = [];
  let currentLine = '';
  let pendingSpace = '';
  let hadWordSplit = false;

  for (const token of tokens) {
    if (/^\s+$/.test(token)) {
      if (currentLine.length > 0) {
        pendingSpace += token;
      }
      continue;
    }

    const candidate = currentLine ? `${currentLine}${pendingSpace}${token}` : token;
    if (measureWidthPt(candidate, fontSizePt) <= maxWidthPt) {
      currentLine = candidate;
      pendingSpace = '';
      continue;
    }

    if (currentLine) {
      lines.push(currentLine);
      currentLine = '';
      pendingSpace = '';
    }

    if (measureWidthPt(token, fontSizePt) <= maxWidthPt) {
      currentLine = token;
      continue;
    }

    // Single unbroken token exceeds maxWidthPt: break only at grapheme boundaries without dropping chars
    hadWordSplit = true;
    const graphemes = splitGraphemes(token);
    let chunk = '';
    for (const g of graphemes) {
      const next = `${chunk}${g}`;
      if (chunk.length > 0 && measureWidthPt(next, fontSizePt) > maxWidthPt) {
        lines.push(chunk);
        chunk = g;
      } else {
        chunk = next;
      }
    }
    currentLine = chunk;
  }

  if (currentLine.length > 0) {
    lines.push(currentLine);
  }

  return { lines, hadWordSplit };
}

/**
 * Computes the bounding rectangle and wrapped typography for the filename label
 * directly below a placed QR code. Ensures the text never crosses page edges or the QR box.
 */
export function computeQrLabelLayout(params: {
  text: string;
  placement: Pick<PdfPlacement, 'x' | 'y' | 'w' | 'h'>;
  pageWidthPt: number;
  pageHeightPt: number;
  measureWidthPt?: (line: string, fontSizePt: number) => number;
}): QrLabelLayout | null {
  const { text, placement, pageWidthPt, pageHeightPt } = params;
  if (!text || text.trim().length === 0 || pageWidthPt <= 0 || pageHeightPt <= 0) {
    return null;
  }

  const measureFn = params.measureWidthPt ?? measureQrLabelTextWidthPt;

  const qrLeftPt = placement.x * pageWidthPt;
  const qrTopPt = placement.y * pageHeightPt;
  const qrWidthPt = placement.w * pageWidthPt;
  const qrHeightPt = placement.h * pageHeightPt;
  const qrBottomPt = qrTopPt + qrHeightPt;
  const qrCenterXPt = qrLeftPt + qrWidthPt / 2;

  const marginXPt = Math.min(8, Math.max(3, pageWidthPt * 0.015));
  const marginBottomPt = Math.min(6, Math.max(2, pageHeightPt * 0.008));
  const gapFromQrPt = Math.max(1.5, Math.min(3.5, qrHeightPt * 0.04));

  const labelTopPt = qrBottomPt + gapFromQrPt;
  const availableHeightPt = pageHeightPt - marginBottomPt - labelTopPt;
  if (availableHeightPt < 3.5) {
    return null;
  }

  const maxPageTextWPt = Math.max(12, pageWidthPt - marginXPt * 2);
  const padXPt = 1.5;
  const padYPt = 1;
  const startFontPt = Math.min(7.5, Math.max(5.2, qrHeightPt * 0.14));
  const preferredWidthPt = Math.min(maxPageTextWPt, Math.max(qrWidthPt + 24, 150));
  const widthCandidates = Array.from(
    new Set([
      preferredWidthPt,
      Math.min(maxPageTextWPt, Math.max(preferredWidthPt, 220)),
      maxPageTextWPt,
    ])
  );

  let chosen: {
    lines: string[];
    fontSizePt: number;
    lineHeightPt: number;
    boxWidthPt: number;
    boxHeightPt: number;
  } | null = null;

  // Pass 1: Prefer unbroken words within neat width before allowing word splits
  for (const widthCapPt of widthCandidates) {
    const innerMaxW = Math.max(6, widthCapPt - padXPt * 2);
    for (let fontPt = startFontPt; fontPt >= 4.0; fontPt -= 0.4) {
      const f = Number(fontPt.toFixed(2));
      const { lines, hadWordSplit } = wrapLabelText(text, innerMaxW, f, measureFn);
      if (hadWordSplit) continue;
      const lineHeightPt = f * 1.24;
      const totalH = lines.length * lineHeightPt + padYPt * 2;
      if (totalH <= availableHeightPt && (lines.length <= 4 || widthCapPt >= maxPageTextWPt)) {
        const widest = Math.max(...lines.map((l) => measureFn(l, f)));
        chosen = {
          lines,
          fontSizePt: f,
          lineHeightPt,
          boxWidthPt: Math.min(maxPageTextWPt, Math.max(12, Math.ceil(widest + padXPt * 2))),
          boxHeightPt: totalH,
        };
        break;
      }
    }
    if (chosen) break;
  }

  // Pass 2: Fallback allowing grapheme splits or smaller font for huge unbroken tokens / tight bottom
  if (!chosen) {
    for (const widthCapPt of widthCandidates) {
      const innerMaxW = Math.max(6, widthCapPt - padXPt * 2);
      for (let fontPt = startFontPt; fontPt >= 2.6; fontPt -= 0.3) {
        const f = Number(fontPt.toFixed(2));
        const { lines } = wrapLabelText(text, innerMaxW, f, measureFn);
        const lineHeightPt = f * 1.24;
        const totalH = lines.length * lineHeightPt + padYPt * 2;
        if (totalH <= availableHeightPt) {
          const widest = Math.max(...lines.map((l) => measureFn(l, f)));
          chosen = {
            lines,
            fontSizePt: f,
            lineHeightPt,
            boxWidthPt: Math.min(maxPageTextWPt, Math.max(12, Math.ceil(widest + padXPt * 2))),
            boxHeightPt: totalH,
          };
          break;
        }
      }
      if (chosen) break;
    }
  }

  if (!chosen) {
    const minF = 2.6;
    const innerMaxW = Math.max(6, maxPageTextWPt - padXPt * 2);
    const { lines } = wrapLabelText(text, innerMaxW, minF, measureFn);
    const lineHeightPt = Math.min(minF * 1.2, availableHeightPt / Math.max(1, lines.length));
    const effectiveFontPt = Math.max(2.2, Math.min(minF, lineHeightPt / 1.15));
    const widest = Math.max(...lines.map((l) => measureFn(l, effectiveFontPt)));
    chosen = {
      lines,
      fontSizePt: effectiveFontPt,
      lineHeightPt,
      boxWidthPt: Math.min(maxPageTextWPt, Math.max(12, Math.ceil(widest + padXPt * 2))),
      boxHeightPt: Math.min(availableHeightPt, lines.length * lineHeightPt + padYPt * 2),
    };
  }

  const boxLeftPt = Math.max(
    marginXPt,
    Math.min(pageWidthPt - marginXPt - chosen.boxWidthPt, qrCenterXPt - chosen.boxWidthPt / 2)
  );

  return {
    lines: chosen.lines,
    fontSizePt: chosen.fontSizePt,
    lineHeightPt: chosen.lineHeightPt,
    boxLeftPt,
    boxTopPt: labelTopPt,
    boxWidthPt: chosen.boxWidthPt,
    boxHeightPt: chosen.boxHeightPt,
    x: boxLeftPt / pageWidthPt,
    y: labelTopPt / pageHeightPt,
    w: chosen.boxWidthPt / pageWidthPt,
    h: chosen.boxHeightPt / pageHeightPt,
  };
}

/**
 * Renders a wrapped label layout to a crisp transparent PNG via browser HTML5 Canvas
 * so Unicode, special symbols (`$`), Arabic shaping, and BiDi ordering print accurately.
 */
export function renderQrLabelLayoutToPng(layout: QrLabelLayout): RenderedQrLabelPng | null {
  if (typeof document === 'undefined') return null;
  let canvas: HTMLCanvasElement | null = null;
  try {
    canvas = document.createElement('canvas');
    const dpiScale = 4;
    const pxW = Math.max(4, Math.ceil(layout.boxWidthPt * dpiScale));
    const pxH = Math.max(4, Math.ceil(layout.boxHeightPt * dpiScale));
    canvas.width = pxW;
    canvas.height = pxH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.scale(dpiScale, dpiScale);
    ctx.clearRect(0, 0, layout.boxWidthPt, layout.boxHeightPt);
    ctx.font = `600 ${layout.fontSizePt}px ${QR_LABEL_FONT_STACK}`;
    ctx.fillStyle = '#0A1832';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const totalTextH = layout.lines.length * layout.lineHeightPt;
    const startY = (layout.boxHeightPt - totalTextH) / 2 + layout.lineHeightPt / 2;
    const maxDrawWidth = Math.max(1, layout.boxWidthPt - 1);

    for (let i = 0; i < layout.lines.length; i++) {
      const line = layout.lines[i];
      ctx.direction = detectFirstStrongDirection(line);
      ctx.fillText(line, layout.boxWidthPt / 2, startY + i * layout.lineHeightPt, maxDrawWidth);
    }

    const dataUrl = canvas.toDataURL('image/png');
    return {
      pngBytes: dataUrlToUint8Array(dataUrl),
      widthPt: layout.boxWidthPt,
      heightPt: layout.boxHeightPt,
    };
  } catch {
    return null;
  } finally {
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}

function isWinAnsiPrintable(text: string): boolean {
  return /^[\x20-\x7E\xA0-\xFF\r\n]*$/.test(text);
}

export interface QrVectorStampSpec {
  matrix: boolean[][];
  quietZoneModules: number;
  fgColor?: string;
  bgColor?: string | null;
}

function parseHexColorRgb01(hex: string | null | undefined): [number, number, number] | null {
  if (!hex) return null;
  const match = hex.trim().match(/^#([0-9a-fA-F]{6})$/);
  if (!match) return null;
  const num = Number.parseInt(match[1], 16);
  return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255];
}

function drawVectorQrOnPage(params: {
  page: PDFPage;
  drawOpts: PdfDrawPlacement;
  spec: QrVectorStampSpec;
}): void {
  const { page, drawOpts, spec } = params;
  const n = spec.matrix.length;
  if (n <= 0) return;

  const qz = Math.max(0, Math.floor(spec.quietZoneModules));
  const total = n + qz * 2;
  const sx = drawOpts.width / total;
  const sy = drawOpts.height / total;

  let a = sx;
  let b = 0;
  let c = 0;
  let d = sy;
  switch (drawOpts.rotateDegrees) {
    case 90:
      a = 0;
      b = sx;
      c = -sy;
      d = 0;
      break;
    case 180:
      a = -sx;
      b = 0;
      c = 0;
      d = -sy;
      break;
    case 270:
      a = 0;
      b = -sx;
      c = sy;
      d = 0;
      break;
    case 0:
    default:
      break;
  }

  const ops = [
    pushGraphicsState(),
    concatTransformationMatrix(a, b, c, d, drawOpts.x, drawOpts.y),
  ];

  const bgRgb = parseHexColorRgb01(spec.bgColor);
  if (bgRgb) {
    ops.push(
      setFillingRgbColor(bgRgb[0], bgRgb[1], bgRgb[2]),
      rectangle(0, 0, total, total),
      fill()
    );
  }

  const fgRgb = parseHexColorRgb01(spec.fgColor) ?? [10 / 255, 24 / 255, 50 / 255];
  const runs = collectMergedHorizontalRuns(spec.matrix);
  if (runs.length > 0) {
    ops.push(setFillingRgbColor(fgRgb[0], fgRgb[1], fgRgb[2]));
    for (const { row, col, len } of runs) {
      const rx = col + qz;
      const ry = total - qz - row - 1;
      ops.push(rectangle(rx, ry, len, 1));
    }
    ops.push(fill());
  }

  ops.push(popGraphicsState());
  page.pushOperators(...ops);
}

/**
 * Stamps the QR onto each placed page coordinate using a single combined vector path of
 * merged horizontal runs (`qrVector`), keeping `qrPngBytes` strictly as fallback.
 * When `labelText` is provided, draws the label directly below each placed QR code.
 * Never passes ignoreEncryption: true.
 */
export async function embedQrIntoPdf(params: {
  pdfBytes: Uint8Array;
  qrPngBytes?: Uint8Array;
  qrVector?: QrVectorStampSpec;
  placements: PdfPlacement[];
  labelText?: string;
  renderLabelPng?: QrLabelPngRenderer;
}): Promise<Uint8Array> {
  const { pdfBytes, qrPngBytes, qrVector, placements, labelText, renderLabelPng } = params;
  if (placements.length === 0) {
    throw new Error('Place at least one QR code on the document before generating.');
  }

  const useVector = Boolean(qrVector && qrVector.matrix.length > 0);
  if (!useVector && !qrPngBytes) {
    throw new Error('QR vector matrix or PNG fallback bytes are required.');
  }

  const inspection = await inspectPdfForEditing(pdfBytes);
  const pdfDoc = await PDFDocument.load(pdfBytes);
  const pages = pdfDoc.getPages();

  // PNG fallback embedded only once when vector spec is not supplied
  const embeddedQr = !useVector && qrPngBytes ? await pdfDoc.embedPng(qrPngBytes) : null;
  const cleanLabel = formatQrPdfLabel(labelText);
  const effectiveRenderer: QrLabelPngRenderer | undefined =
    renderLabelPng ?? (typeof document !== 'undefined' ? renderQrLabelLayoutToPng : undefined);

  const labelImageCache = new Map<string, PDFImage>();
  let fallbackHelvetica: Awaited<ReturnType<typeof pdfDoc.embedFont>> | null = null;

  for (const placement of placements) {
    const page = pages[placement.pageIndex];
    const pageGeom = inspection.pages[placement.pageIndex];
    if (!page || !pageGeom) {
      throw new Error(`Invalid target page index: ${placement.pageIndex + 1}`);
    }

    const clamped = clampSquarePlacement(placement, pageGeom);
    const drawOpts = placementToPdfDrawOptions(
      { ...placement, ...clamped },
      pageGeom
    );

    if (useVector && qrVector) {
      drawVectorQrOnPage({ page, drawOpts, spec: qrVector });
    } else if (embeddedQr) {
      page.drawImage(embeddedQr, {
        x: drawOpts.x,
        y: drawOpts.y,
        width: drawOpts.width,
        height: drawOpts.height,
        rotate: degrees(drawOpts.rotateDegrees),
      });
    }

    if (cleanLabel) {
      const labelLayout = computeQrLabelLayout({
        text: cleanLabel,
        placement: { ...placement, ...clamped },
        pageWidthPt: pageGeom.displayedWidthPt,
        pageHeightPt: pageGeom.displayedHeightPt,
      });

      if (labelLayout) {
        const renderedPng = effectiveRenderer ? effectiveRenderer(labelLayout) : null;
        if (renderedPng) {
          const cacheKey = `${labelLayout.lines.join('\n')}|${labelLayout.boxWidthPt.toFixed(
            1
          )}|${labelLayout.boxHeightPt.toFixed(1)}|${labelLayout.fontSizePt.toFixed(2)}`;
          let embeddedLabel = labelImageCache.get(cacheKey);
          if (!embeddedLabel) {
            embeddedLabel = await pdfDoc.embedPng(renderedPng.pngBytes);
            labelImageCache.set(cacheKey, embeddedLabel);
          }

          const labelDraw = placementToPdfDrawOptions(
            {
              id: `${placement.id}-label`,
              pageIndex: placement.pageIndex,
              x: labelLayout.x,
              y: labelLayout.y,
              w: labelLayout.w,
              h: labelLayout.h,
            },
            pageGeom
          );

          page.drawImage(embeddedLabel, {
            x: labelDraw.x,
            y: labelDraw.y,
            width: labelDraw.width,
            height: labelDraw.height,
            rotate: degrees(labelDraw.rotateDegrees),
          });
        } else if (isWinAnsiPrintable(cleanLabel)) {
          if (!fallbackHelvetica) {
            fallbackHelvetica = await pdfDoc.embedFont(StandardFonts.Helvetica);
          }
          const safeUnit = pageGeom.userUnit > 0 ? pageGeom.userUnit : 1;
          const fontSizeUser = labelLayout.fontSizePt / safeUnit;
          const topPadPt =
            (labelLayout.boxHeightPt - labelLayout.lines.length * labelLayout.lineHeightPt) / 2;

          for (let i = 0; i < labelLayout.lines.length; i++) {
            const line = labelLayout.lines[i];
            const lineWidthPt = fallbackHelvetica.widthOfTextAtSize(line, fontSizeUser) * safeUnit;
            const lineLeftPt =
              labelLayout.boxLeftPt + Math.max(0, (labelLayout.boxWidthPt - lineWidthPt) / 2);
            const baselinePt =
              labelLayout.boxTopPt + topPadPt + i * labelLayout.lineHeightPt + labelLayout.fontSizePt * 0.85;

            const lineDraw = placementToPdfDrawOptions(
              {
                id: `${placement.id}-line-${i}`,
                pageIndex: placement.pageIndex,
                x: lineLeftPt / pageGeom.displayedWidthPt,
                y: baselinePt / pageGeom.displayedHeightPt,
                w: Math.max(0.001, lineWidthPt / pageGeom.displayedWidthPt),
                h: 0,
              },
              pageGeom
            );

            page.drawText(line, {
              x: lineDraw.x,
              y: lineDraw.y,
              size: fontSizeUser,
              font: fallbackHelvetica,
              color: rgb(10 / 255, 24 / 255, 50 / 255),
              rotate: degrees(lineDraw.rotateDegrees),
            });
          }
        }
      }
    }
  }

  return new Uint8Array(await pdfDoc.save());
}

/**
 * Evaluates whether a normalized [0..1] placement rectangle over an RGBA pixel buffer
 * contains predominantly dark content (low luminance or heavy dark coverage).
 */
export function isRgbaRegionDark(
  data: Uint8ClampedArray,
  imgWidth: number,
  imgHeight: number,
  placement: Pick<PdfPlacement, 'x' | 'y' | 'w' | 'h'>
): boolean {
  if (imgWidth <= 0 || imgHeight <= 0 || data.length < imgWidth * imgHeight * 4) {
    return false;
  }

  const rx = Math.max(0, Math.min(imgWidth - 1, Math.floor(placement.x * imgWidth)));
  const ry = Math.max(0, Math.min(imgHeight - 1, Math.floor(placement.y * imgHeight)));
  const rw = Math.max(1, Math.min(imgWidth - rx, Math.ceil(placement.w * imgWidth)));
  const rh = Math.max(1, Math.min(imgHeight - ry, Math.ceil(placement.h * imgHeight)));

  const stepX = Math.max(1, Math.floor(rw / 24));
  const stepY = Math.max(1, Math.floor(rh / 24));

  let totalLuminance = 0;
  let darkPixels = 0;
  let count = 0;

  for (let py = ry; py < ry + rh; py += stepY) {
    for (let px = rx; px < rx + rw; px += stepX) {
      const i = (py * imgWidth + px) * 4;
      const alpha = data[i + 3] / 255;
      // Composite transparent page pixels over white paper
      const r = (data[i] * alpha + 255 * (1 - alpha)) / 255;
      const g = (data[i + 1] * alpha + 255 * (1 - alpha)) / 255;
      const b = (data[i + 2] * alpha + 255 * (1 - alpha)) / 255;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      totalLuminance += lum;
      if (lum < 0.45) darkPixels++;
      count++;
    }
  }

  if (count === 0) return false;
  const avgLuminance = totalLuminance / count;
  const darkRatio = darkPixels / count;
  return avgLuminance < 0.56 || darkRatio > 0.45;
}

/**
 * Samples pixels from a rendered PDF page canvas under the QR placement rectangle.
 * Returns true if the region contains dark content so the UI can warn the user.
 */
export function checkQrRegionDark(
  canvas: HTMLCanvasElement,
  placement: Pick<PdfPlacement, 'x' | 'y' | 'w' | 'h'>
): boolean {
  try {
    if (canvas.width <= 0 || canvas.height <= 0) return false;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return false;

    const rx = Math.max(0, Math.min(canvas.width - 1, Math.floor(placement.x * canvas.width)));
    const ry = Math.max(0, Math.min(canvas.height - 1, Math.floor(placement.y * canvas.height)));
    const rw = Math.max(1, Math.min(canvas.width - rx, Math.ceil(placement.w * canvas.width)));
    const rh = Math.max(1, Math.min(canvas.height - ry, Math.ceil(placement.h * canvas.height)));

    const imageData = ctx.getImageData(rx, ry, rw, rh);
    return isRgbaRegionDark(imageData.data, imageData.width, imageData.height, {
      x: 0,
      y: 0,
      w: 1,
      h: 1,
    });
  } catch {
    return false;
  }
}
