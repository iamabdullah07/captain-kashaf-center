import { describe, expect, it } from 'vitest';
import jsQR from 'jsqr';
import {
  buildCrispSvg,
  buildMatrixGrid,
  buildQrPixelBuffer,
  computeExportPngDimensions,
  computeWholePixelScale,
  evaluateQrContrast,
  MIN_EXPORT_MODULE_PX,
  MIN_EXPORT_PNG_PX,
  verifyTransparentBufferOnLightBg,
} from '../src/lib/qrEngine';
import {
  MAX_QR_TEXT_BYTES,
  validateSelectedFile,
  validateTextInput,
  validateUrlInput,
} from '../src/lib/fileCheck';

describe('QR Contrast, Validation & Transparent PNG Decoding', () => {
  it('warns on low contrast below 4:1 without blocking, and blocks inverted light-on-dark colors', () => {
    const good = evaluateQrContrast('#0A1832', '#FFFFFF');
    expect(good.isBlocked).toBe(false);
    expect(good.isWarning).toBe(false);
    expect(good.ratio).toBeGreaterThan(14);

    const low = evaluateQrContrast('#94A3B8', '#FFFFFF');
    expect(low.isBlocked).toBe(false);
    expect(low.isWarning).toBe(true);
    expect(low.ratio).toBeLessThan(4.0);
    expect(low.message).toContain('4.0:1');

    const inverted = evaluateQrContrast('#FFFFFF', '#0A1832');
    expect(inverted.isBlocked).toBe(true);
    expect(inverted.isLightOnDark).toBe(true);
  });

  it('validates file types and URL schemes strictly on the client', () => {
    expect(validateUrlInput('https://example.com/test').ok).toBe(true);
    expect(validateUrlInput('javascript:alert(1)').ok).toBe(false);

    const fakeSvg = new File(['<svg></svg>'], 'icon.svg', { type: 'image/svg+xml' });
    expect(validateSelectedFile(fakeSvg, 'image').ok).toBe(false);

    const validXlsx = new File([new Uint8Array(100)], 'budget.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    expect(validateSelectedFile(validXlsx, 'document').ok).toBe(true);

    const validPptx = new File([new Uint8Array(100)], 'deck.pptx');
    expect(validateSelectedFile(validPptx, 'document').ok).toBe(true);
  });

  it('produces whole-pixel scale buffers that decode cleanly with jsQR and enforce >= 1000px & >= 10px/module exports', () => {
    const shortUrl = 'https://captain-kashaf-center.worker-hub.workers.dev/f/AbC123xYz';
    const matrix = buildMatrixGrid(shortUrl, 'M');
    const n = matrix.length;
    expect(n).toBe(33); // Version 4 uppercase alphanumeric

    for (const targetPx of [200, 500, 1000, 1500]) {
      const expected = computeWholePixelScale(targetPx, n, 4);
      expect(expected.scale).toBe(Math.floor(targetPx / (n + 8)));
      expect(expected.imagePx).toBe(expected.scale * (n + 8));

      const buf = buildQrPixelBuffer({
        matrix,
        targetSizePx: targetPx,
        quietZoneModules: 4,
        fgColor: '#0A1832',
        bgColor: '#FFFFFF',
      });

      expect(buf.scale).toBe(expected.scale);
      expect(buf.width).toBe(expected.imagePx);
      expect(buf.height).toBe(expected.imagePx);

      const decoded = jsQR(buf.data, buf.width, buf.height, { inversionAttempts: 'dontInvert' });
      expect(decoded).not.toBeNull();
      expect(decoded?.data).toBe('HTTPS://CAPTAIN-KASHAF-CENTER.WORKER-HUB.WORKERS.DEV/F/ABC123XYZ');
    }

    // Export guarantees >= 1000 px and >= 10 px/module even if UI preset is 300px
    for (const preset of [200, 300, 1000, 1500, 2100]) {
      const exportDims = computeExportPngDimensions(preset, n, 4);
      expect(exportDims.scale).toBeGreaterThanOrEqual(MIN_EXPORT_MODULE_PX);
      expect(exportDims.imagePx).toBeGreaterThanOrEqual(MIN_EXPORT_PNG_PX);
      expect(exportDims.imagePx % (n + 8)).toBe(0);
    }

    // Crisp single-path SVG includes 4-module quiet zone viewBox and shape-rendering crispEdges
    const svg = buildCrispSvg({
      matrix,
      sizePx: 1025,
      quietZoneModules: 4,
      fgColor: '#0A1832',
      bgColor: '#FFFFFF',
    });
    expect(svg).toContain(`viewBox="0 0 ${n + 8} ${n + 8}"`);
    expect(svg).toContain('shape-rendering="crispEdges"');
    expect((svg.match(/<path /g) ?? []).length).toBe(1);
  });

  it('generates zero-margin transparent QR buffer that decodes cleanly with jsQR on a light background', () => {
    const shortUrl = 'https://captain-kashaf-center.worker-hub.workers.dev/f/AbC123xYz';
    const expectedPayload = 'HTTPS://CAPTAIN-KASHAF-CENTER.WORKER-HUB.WORKERS.DEV/F/ABC123XYZ';
    const matrix = buildMatrixGrid(shortUrl, 'M');

    const transBuf = buildQrPixelBuffer({
      matrix,
      targetSizePx: 300,
      quietZoneModules: 0,
      fgColor: '#0A1832',
      bgColor: null,
      tightTransparent: true,
    });

    // Top-left corner (0,0) is always a dark finder module -> opaque #0A1832
    expect(transBuf.data[0]).toBe(10);
    expect(transBuf.data[1]).toBe(24);
    expect(transBuf.data[2]).toBe(50);
    expect(transBuf.data[3]).toBe(255);

    // Verify there are truly transparent (alpha=0) pixels in the buffer and no white background pixels
    let transparentCount = 0;
    let whiteBgCount = 0;
    for (let i = 0; i < transBuf.data.length; i += 4) {
      if (transBuf.data[i + 3] === 0) transparentCount++;
      if (transBuf.data[i] === 255 && transBuf.data[i + 1] === 255 && transBuf.data[i + 2] === 255) {
        whiteBgCount++;
      }
    }
    expect(transparentCount).toBeGreaterThan(0);
    expect(whiteBgCount).toBe(0);

    // Without white padding, raw transparent pixels have R=G=B=0 (cannot scan),
    // but placed on a light background with quiet margin, jsQR decodes accurately!
    expect(verifyTransparentBufferOnLightBg(transBuf, expectedPayload, 24)).toBe(true);
  });

  it('validates plain text inputs and encodes multi-line / UTF-8 text into decodable QR buffers', () => {
    expect(validateTextInput('   ').ok).toBe(false);
    expect(validateTextInput('a'.repeat(MAX_QR_TEXT_BYTES + 1)).ok).toBe(false);

    const check = validateTextInput('  Captain Kashaf Center\nPhone: +92-300-0000000  ');
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    expect(check.text).toBe('Captain Kashaf Center\nPhone: +92-300-0000000');

    const matrix = buildMatrixGrid(check.text, 'M');
    const buf = buildQrPixelBuffer({
      matrix,
      targetSizePx: 400,
      quietZoneModules: 4,
      fgColor: '#0A1832',
      bgColor: '#FFFFFF',
    });
    const decoded = jsQR(buf.data, buf.width, buf.height, { inversionAttempts: 'dontInvert' });
    expect(decoded?.data).toBe(check.text);
  });
});
