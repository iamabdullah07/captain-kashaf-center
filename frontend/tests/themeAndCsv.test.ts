import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildExtractCsvContent,
  escapeExtractCsvCell,
  getQuotaTubeTone,
} from '../src/lib/extractHelpers';
import {
  applyThemeToDocument,
  readSavedTheme,
  saveThemePreference,
  THEME_STORAGE_KEY,
} from '../src/lib/theme';

describe('theme preference helpers', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('defaults to light when storage is unavailable or empty', () => {
    expect(readSavedTheme()).toBe('light');
  });

  it('persists and reads dark and light themes from localStorage', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    });
    vi.stubGlobal('sessionStorage', {
      getItem: () => null,
      setItem: () => {},
    });

    saveThemePreference('dark');
    expect(store.get(THEME_STORAGE_KEY)).toBe('dark');
    expect(readSavedTheme()).toBe('dark');

    saveThemePreference('light');
    expect(readSavedTheme()).toBe('light');
  });

  it('toggles document dark class and meta theme-color safely', () => {
    const classes = new Set<string>();
    const meta = { content: '' };
    vi.stubGlobal('document', {
      documentElement: {
        classList: {
          add: (c: string) => classes.add(c),
          remove: (c: string) => classes.delete(c),
        },
      },
      querySelector: () => meta,
    });

    applyThemeToDocument('dark');
    expect(classes.has('dark')).toBe(true);
    expect(meta.content).toBe('#07080B');

    applyThemeToDocument('light');
    expect(classes.has('dark')).toBe(false);
    expect(meta.content).toBe('#0A1832');
  });
});

describe('extractHelpers CSV export & quota tones', () => {
  it('escapes RFC 4180 quotes/commas and neutralizes spreadsheet formula prefixes', () => {
    expect(escapeExtractCsvCell('=CMD("calc")')).toBe(`"'=CMD(""calc"")"`);
    expect(escapeExtractCsvCell('+12345')).toBe("'+12345");
    expect(escapeExtractCsvCell('-12345')).toBe("'-12345");
    expect(escapeExtractCsvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(escapeExtractCsvCell('Khan, Ali')).toBe('"Khan, Ali"');
  });

  it('serializes extracted rows into CSV with header and CRLF rows', () => {
    const csv = buildExtractCsvContent([
      {
        fileName: 'passport_01.jpg',
        name: 'Muhammad Ali Khan',
        idNumber: 'AB1234567',
        nationality: 'Pakistan',
        status: 'done',
      },
      {
        fileName: 'iqama,front.png',
        name: '=IMPORTXML()',
        idNumber: '2450011223',
        nationality: 'India',
        status: 'done',
      },
    ]);

    const lines = csv.split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe('File Name,Name,Passport / Iqama / National ID,Nationality,Status');
    expect(lines[1]).toBe('passport_01.jpg,Muhammad Ali Khan,AB1234567,Pakistan,done');
    expect(lines[2]).toBe('"iqama,front.png",\'=IMPORTXML(),2450011223,India,done');
  });

  it('keeps dark-aware classes on getQuotaTubeTone while preserving tone values', () => {
    const green = getQuotaTubeTone(85, 'ready');
    const yellow = getQuotaTubeTone(40, 'ready');
    const red = getQuotaTubeTone(15, 'ready');

    expect(green.tone).toBe('green');
    expect(green.badgeClass).toContain('dark:');
    expect(yellow.tone).toBe('yellow');
    expect(yellow.badgeClass).toContain('dark:');
    expect(red.tone).toBe('red');
    expect(red.badgeClass).toContain('dark:');
  });
});
