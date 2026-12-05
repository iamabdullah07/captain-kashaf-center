import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearQrPlacementPrefs,
  DEFAULT_QR_GENERATOR_PREFS,
  DEFAULT_QR_PLACEMENT_PREFS,
  inferPlacementAnchor,
  loadHomeSection,
  loadQrGeneratorPrefs,
  loadQrPlacementPrefs,
  QR_PLACEMENT_PREFS_KEY,
  resetQrPlacementPrefs,
  saveHomeSection,
  saveQrGeneratorPrefs,
  saveQrPlacementPrefs,
} from '../src/lib/homePrefs';

function installMockWebStorage() {
  const local = new Map<string, string>();
  const session = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    value: {
      getItem: (k: string) => local.get(k) ?? null,
      setItem: (k: string, v: string) => local.set(k, v),
      removeItem: (k: string) => local.delete(k),
      clear: () => local.clear(),
    },
    configurable: true,
  });
  Object.defineProperty(globalThis, 'sessionStorage', {
    value: {
      getItem: (k: string) => session.get(k) ?? null,
      setItem: (k: string, v: string) => session.set(k, v),
      removeItem: (k: string) => session.delete(k),
      clear: () => session.clear(),
    },
    configurable: true,
  });
  return { local, session };
}

describe('Home Section & Section 1 QR Preferences Persistence', () => {
  beforeEach(() => {
    installMockWebStorage();
  });

  it('persists and restores active section (generate, edit-file, extract-data) across reloads', () => {
    expect(loadHomeSection()).toBe('generate');

    saveHomeSection('edit-file');
    expect(loadHomeSection()).toBe('edit-file');

    saveHomeSection('extract-data');
    expect(loadHomeSection()).toBe('extract-data');

    // Valid URL query param takes precedence and updates persisted state
    expect(loadHomeSection('edit-file')).toBe('edit-file');
    expect(loadHomeSection()).toBe('edit-file');

    // Invalid URL param falls back to persisted section
    expect(loadHomeSection('unknown-section')).toBe('edit-file');
  });

  it('persists Section 1 QR generator settings including sizePx=200, activeTab, ecl, colors, safeMargin', () => {
    expect(loadQrGeneratorPrefs()).toEqual(DEFAULT_QR_GENERATOR_PREFS);

    saveQrGeneratorPrefs({
      activeTab: 'image',
      sizePx: 200,
      ecl: 'H',
      fgColor: '#112233',
      bgColor: '#fafafa',
      safeMargin: false,
    });

    expect(loadQrGeneratorPrefs()).toEqual({
      activeTab: 'image',
      sizePx: 200,
      ecl: 'H',
      fgColor: '#112233',
      bgColor: '#FAFAFA',
      safeMargin: false,
    });

    // Partial/invalid hex while typing does not overwrite previously saved valid color
    saveQrGeneratorPrefs({
      activeTab: 'document',
      sizePx: 200,
      ecl: 'Q',
      fgColor: '#12',
      bgColor: '#FAFAFA',
      safeMargin: true,
    });

    expect(loadQrGeneratorPrefs()).toEqual({
      activeTab: 'document',
      sizePx: 200,
      ecl: 'Q',
      fgColor: '#112233',
      bgColor: '#FAFAFA',
      safeMargin: true,
    });

    saveQrGeneratorPrefs({
      activeTab: 'text',
      sizePx: 500,
      ecl: 'M',
      fgColor: '#0A1832',
      bgColor: '#FFFFFF',
      safeMargin: true,
    });
    expect(loadQrGeneratorPrefs().activeTab).toBe('text');
  });

  it('falls back to safe defaults if stored QR prefs JSON is corrupted', () => {
    localStorage.setItem('cac_qr_generator_prefs_v1', '{bad-json');
    expect(loadQrGeneratorPrefs()).toEqual(DEFAULT_QR_GENERATOR_PREFS);
  });

  it('persists, restores, validates, and resets QR PDF placement prefs in localStorage', () => {
    expect(loadQrPlacementPrefs()).toEqual(DEFAULT_QR_PLACEMENT_PREFS);

    saveQrPlacementPrefs({
      xFrac: 0.04,
      yFrac: 0.06,
      wFrac: 0.24,
      hFrac: 0.17,
      referenceWidthPt: 612,
      referenceHeightPt: 792,
      usedCopyToAllPages: true,
    });
    expect(loadQrPlacementPrefs()).toEqual({
      xFrac: 0.04,
      yFrac: 0.06,
      wFrac: 0.24,
      hFrac: 0.17,
      anchor: 'top-left',
      referenceWidthPt: 612,
      referenceHeightPt: 792,
      usedCopyToAllPages: true,
    });

    // Out-of-range or NaN values must not overwrite previously valid saved coords
    saveQrPlacementPrefs({ xFrac: -0.5, yFrac: Number.NaN, wFrac: 2.5 });
    expect(loadQrPlacementPrefs()).toEqual({
      xFrac: 0.04,
      yFrac: 0.06,
      wFrac: 0.24,
      hFrac: 0.17,
      anchor: 'top-left',
      referenceWidthPt: 612,
      referenceHeightPt: 792,
      usedCopyToAllPages: true,
    });

    // Corrupted JSON falls back cleanly
    localStorage.setItem(QR_PLACEMENT_PREFS_KEY, '{corrupt');
    expect(loadQrPlacementPrefs()).toEqual(DEFAULT_QR_PLACEMENT_PREFS);

    // Reset/clear removes stored preference and returns top-right defaults
    saveQrPlacementPrefs({ xFrac: 0.02, yFrac: 0.8, wFrac: 0.3, usedCopyToAllPages: true });
    expect(clearQrPlacementPrefs()).toEqual(DEFAULT_QR_PLACEMENT_PREFS);
    expect(localStorage.getItem(QR_PLACEMENT_PREFS_KEY)).toBeNull();
    expect(resetQrPlacementPrefs()).toEqual(DEFAULT_QR_PLACEMENT_PREFS);
    expect(loadQrPlacementPrefs()).toEqual(DEFAULT_QR_PLACEMENT_PREFS);
  });

  it('infers top-center and bottom-center anchors accurately for centered QR placements', () => {
    const w = 0.12;
    const h = 0.085;
    const centeredX = (1 - w) / 2;
    expect(inferPlacementAnchor({ x: centeredX, y: 0.03, w, h })).toBe('top-center');
    expect(inferPlacementAnchor({ x: centeredX, y: 1 - h - 0.03, w, h })).toBe('bottom-center');
    expect(inferPlacementAnchor({ x: 0.03, y: 0.03, w, h })).toBe('top-left');
    expect(inferPlacementAnchor({ x: 1 - w - 0.03, y: 1 - h - 0.03, w, h })).toBe('bottom-right');
  });
});
