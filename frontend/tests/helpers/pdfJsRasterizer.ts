import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';

interface Matrix2D {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

type PathOp =
  | { type: 'moveTo' | 'lineTo'; x: number; y: number }
  | { type: 'rect'; x: number; y: number; w: number; h: number }
  | { type: 'closePath' };

class RasterPath2D {
  ops: PathOp[] = [];
  constructor(init?: RasterPath2D) {
    if (init?.ops) {
      this.ops.push(...init.ops);
    }
  }
  moveTo(x: number, y: number) {
    this.ops.push({ type: 'moveTo', x, y });
  }
  lineTo(x: number, y: number) {
    this.ops.push({ type: 'lineTo', x, y });
  }
  rect(x: number, y: number, w: number, h: number) {
    this.ops.push({ type: 'rect', x, y, w, h });
  }
  closePath() {
    this.ops.push({ type: 'closePath' });
  }
  addPath(sub: RasterPath2D, mat?: Matrix2D) {
    if (!sub?.ops) return;
    if (!mat) {
      this.ops.push(...sub.ops);
      return;
    }
    const xf = (x: number, y: number) => ({
      x: mat.a * x + mat.c * y + mat.e,
      y: mat.b * x + mat.d * y + mat.f,
    });
    for (const op of sub.ops) {
      if (op.type === 'rect') {
        const p1 = xf(op.x, op.y);
        const p2 = xf(op.x + op.w, op.y + op.h);
        this.ops.push({
          type: 'rect',
          x: Math.min(p1.x, p2.x),
          y: Math.min(p1.y, p2.y),
          w: Math.abs(p2.x - p1.x),
          h: Math.abs(p2.y - p1.y),
        });
      } else if (op.type === 'closePath') {
        this.ops.push(op);
      } else {
        const p = xf(op.x, op.y);
        this.ops.push({ type: op.type, x: p.x, y: p.y });
      }
    }
  }
}

function parseCssColorRgba(color: unknown): [number, number, number, number] {
  if (typeof color !== 'string') return [0, 0, 0, 255];
  const s = color.trim();
  const hex6 = s.match(/^#([0-9a-f]{6})$/i);
  if (hex6) {
    const n = Number.parseInt(hex6[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 255];
  }
  const hex3 = s.match(/^#([0-9a-f]{3})$/i);
  if (hex3) {
    return [
      Number.parseInt(hex3[1][0] + hex3[1][0], 16),
      Number.parseInt(hex3[1][1] + hex3[1][1], 16),
      Number.parseInt(hex3[1][2] + hex3[1][2], 16),
      255,
    ];
  }
  const rgbMatch = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
  if (rgbMatch) {
    return [
      Math.round(Number(rgbMatch[1])),
      Math.round(Number(rgbMatch[2])),
      Math.round(Number(rgbMatch[3])),
      255,
    ];
  }
  return [0, 0, 0, 255];
}

function fillPixelRect(
  data32: Uint32Array,
  bufW: number,
  bufH: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rgba32: number
) {
  const ix0 = Math.max(0, Math.min(bufW, Math.round(x0)));
  const iy0 = Math.max(0, Math.min(bufH, Math.round(y0)));
  const ix1 = Math.max(0, Math.min(bufW, Math.round(x1)));
  const iy1 = Math.max(0, Math.min(bufH, Math.round(y1)));
  if (ix1 <= ix0 || iy1 <= iy0) return;
  for (let py = iy0; py < iy1; py++) {
    const rowStart = py * bufW;
    data32.fill(rgba32, rowStart + ix0, rowStart + ix1);
  }
}

function packRgbaLittleEndian(rgba: [number, number, number, number]): number {
  return ((rgba[3] << 24) | (rgba[2] << 16) | (rgba[1] << 8) | rgba[0]) >>> 0;
}

/**
 * Renders a PDF page via real pdfjs-dist `page.render(...)` at `dpi` (default 300 DPI)
 * by executing the exact PDF CTM stack & vector `Path2D` fills into an RGBA pixel buffer.
 */
export async function renderPdfPageViaPdfJsToRgba(params: {
  pdfBytes: Uint8Array;
  pageNumber?: number;
  dpi?: number;
  userUnit?: number;
}): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
  const { pdfBytes, pageNumber = 1, dpi = 300, userUnit = 1 } = params;
  const prevPath2D = (globalThis as { Path2D?: unknown }).Path2D;
  (globalThis as { Path2D?: unknown }).Path2D = RasterPath2D;

  const pdfJsDoc = await pdfjsLib.getDocument({ data: pdfBytes.slice(), verbosity: 0 }).promise;
  try {
    const page = await pdfJsDoc.getPage(pageNumber);
    // Physical 300 DPI: PDF user-space unit is (userUnit / 72) inches
    const scale = (dpi / 72) * userUnit;
    const viewport = page.getViewport({ scale });
    const width = Math.max(1, Math.ceil(viewport.width));
    const height = Math.max(1, Math.ceil(viewport.height));
    const data = new Uint8ClampedArray(width * height * 4);
    const data32 = new Uint32Array(data.buffer);
    data32.fill(0xffffffff);

    let ctm: Matrix2D = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
    let fillStyleVal: unknown = '#000000';
    let currentOps: PathOp[] = [];
    const stack: Array<{ ctm: Matrix2D; fillStyle: unknown }> = [];

    const mul = (m1: Matrix2D, m2: Matrix2D): Matrix2D => ({
      a: m1.a * m2.a + m1.c * m2.b,
      b: m1.b * m2.a + m1.d * m2.b,
      c: m1.a * m2.c + m1.c * m2.d,
      d: m1.b * m2.c + m1.d * m2.d,
      e: m1.a * m2.e + m1.c * m2.f + m1.e,
      f: m1.b * m2.e + m1.d * m2.f + m1.f,
    });

    const xfPt = (x: number, y: number) => ({
      x: ctm.a * x + ctm.c * y + ctm.e,
      y: ctm.b * x + ctm.d * y + ctm.f,
    });

    const rasterizeOps = (ops: PathOp[]) => {
      const color32 = packRgbaLittleEndian(parseCssColorRgba(fillStyleVal));
      let polyPts: Array<{ x: number; y: number }> = [];
      const flushPoly = () => {
        if (polyPts.length >= 3) {
          let minX = Infinity;
          let minY = Infinity;
          let maxX = -Infinity;
          let maxY = -Infinity;
          for (const pt of polyPts) {
            if (pt.x < minX) minX = pt.x;
            if (pt.y < minY) minY = pt.y;
            if (pt.x > maxX) maxX = pt.x;
            if (pt.y > maxY) maxY = pt.y;
          }
          fillPixelRect(data32, width, height, minX, minY, maxX, maxY, color32);
        }
        polyPts = [];
      };

      for (const op of ops) {
        if (op.type === 'rect') {
          flushPoly();
          const p1 = xfPt(op.x, op.y);
          const p2 = xfPt(op.x + op.w, op.y + op.h);
          fillPixelRect(
            data32,
            width,
            height,
            Math.min(p1.x, p2.x),
            Math.min(p1.y, p2.y),
            Math.max(p1.x, p2.x),
            Math.max(p1.y, p2.y),
            color32
          );
        } else if (op.type === 'moveTo') {
          flushPoly();
          polyPts.push(xfPt(op.x, op.y));
        } else if (op.type === 'lineTo') {
          polyPts.push(xfPt(op.x, op.y));
        } else if (op.type === 'closePath') {
          flushPoly();
        }
      }
      flushPoly();
    };

    const ctx = new Proxy(
      {
        canvas: { width, height },
        get fillStyle() {
          return fillStyleVal;
        },
        set fillStyle(val: unknown) {
          fillStyleVal = val;
        },
        getTransform() {
          return { ...ctm };
        },
        save() {
          stack.push({ ctm: { ...ctm }, fillStyle: fillStyleVal });
        },
        restore() {
          const prev = stack.pop();
          if (prev) {
            ctm = prev.ctm;
            fillStyleVal = prev.fillStyle;
          }
        },
        setTransform(a: number | Matrix2D, b = 0, c = 0, d = 1, e = 0, f = 0) {
          ctm = typeof a === 'object' ? { ...a } : { a, b, c, d, e, f };
        },
        transform(a: number, b: number, c: number, d: number, e: number, f: number) {
          ctm = mul(ctm, { a, b, c, d, e, f });
        },
        scale(sx: number, sy: number) {
          ctm = mul(ctm, { a: sx, b: 0, c: 0, d: sy, e: 0, f: 0 });
        },
        translate(tx: number, ty: number) {
          ctm = mul(ctm, { a: 1, b: 0, c: 0, d: 1, e: tx, f: ty });
        },
        fillRect(x: number, y: number, w: number, h: number) {
          const p1 = xfPt(x, y);
          const p2 = xfPt(x + w, y + h);
          fillPixelRect(
            data32,
            width,
            height,
            Math.min(p1.x, p2.x),
            Math.min(p1.y, p2.y),
            Math.max(p1.x, p2.x),
            Math.max(p1.y, p2.y),
            packRgbaLittleEndian(parseCssColorRgba(fillStyleVal))
          );
        },
        beginPath() {
          currentOps = [];
        },
        moveTo(x: number, y: number) {
          currentOps.push({ type: 'moveTo', x, y });
        },
        lineTo(x: number, y: number) {
          currentOps.push({ type: 'lineTo', x, y });
        },
        rect(x: number, y: number, w: number, h: number) {
          currentOps.push({ type: 'rect', x, y, w, h });
        },
        closePath() {
          currentOps.push({ type: 'closePath' });
        },
        fill(arg?: unknown) {
          if (arg instanceof RasterPath2D) {
            rasterizeOps(arg.ops);
          } else if (typeof arg === 'object' && arg !== null && 'ops' in arg) {
            rasterizeOps((arg as RasterPath2D).ops);
          } else {
            rasterizeOps(currentOps);
          }
        },
      },
      {
        get(target, prop, receiver) {
          if (prop in target) return Reflect.get(target, prop, receiver);
          return () => {};
        },
      }
    );

    await page.render({
      canvasContext: ctx as unknown as CanvasRenderingContext2D,
      canvas: null,
      viewport,
    }).promise;

    page.cleanup();
    return { width, height, data };
  } finally {
    await pdfJsDoc.loadingTask.destroy();
    if (prevPath2D === undefined) {
      delete (globalThis as { Path2D?: unknown }).Path2D;
    } else {
      (globalThis as { Path2D?: unknown }).Path2D = prevPath2D;
    }
  }
}

/**
 * Rasterizes the SVG emitted by `buildCrispSvg` (`<rect>` background + `<path d="M..h..v1h-..z">` runs)
 * at integer module scale so tests can verify true SVG path decoding with jsQR.
 */
export function rasterizeSinglePathQrSvgToRgba(
  svgString: string,
  scalePxPerModule = 12
): { width: number; height: number; totalModules: number; data: Uint8ClampedArray } {
  const vbMatch = svgString.match(/viewBox="0 0 (\d+) (\d+)"/);
  if (!vbMatch) throw new Error('SVG missing viewBox');
  const totalModules = Number(vbMatch[1]);
  const bgMatch = svgString.match(/<rect[^>]*fill="([^"]+)"/);
  const pathMatch = svgString.match(/<path[^>]*d="([^"]+)"[^>]*fill="([^"]+)"/);
  if (!pathMatch) throw new Error('SVG missing foreground <path>');

  const bgRgba32 = packRgbaLittleEndian(parseCssColorRgba(bgMatch?.[1] ?? '#FFFFFF'));
  const fgRgba32 = packRgbaLittleEndian(parseCssColorRgba(pathMatch[2]));
  const width = totalModules * scalePxPerModule;
  const height = width;
  const data = new Uint8ClampedArray(width * height * 4);
  const data32 = new Uint32Array(data.buffer);
  data32.fill(bgRgba32);

  const runRe = /M(\d+),(\d+)h(\d+)v1h-\d+z/g;
  let m: RegExpExecArray | null;
  while ((m = runRe.exec(pathMatch[1])) !== null) {
    const x = Number(m[1]) * scalePxPerModule;
    const y = Number(m[2]) * scalePxPerModule;
    const w = Number(m[3]) * scalePxPerModule;
    const h = scalePxPerModule;
    fillPixelRect(data32, width, height, x, y, x + w, y + h, fgRgba32);
  }

  return { width, height, totalModules, data };
}
