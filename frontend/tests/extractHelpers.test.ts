import { describe, expect, it } from 'vitest';
import {
  applyManualEditNormalization,
  findDuplicateIdNumbers,
  formatCellCopyValue,
  formatColumnCopyText,
  formatCompactTokenCount,
  formatElapsedTimer,
  formatRowCopyText,
  getQuotaTubeTone,
  loadExtractModelPrefs,
  saveExtractModelPrefs,
  type ExtractTableRow,
} from '../src/lib/extractHelpers';
import { validateExtractFile } from '../src/lib/fileCheck';

describe('Phase 2-4 Frontend Extract Helpers & Validation', () => {
  it('validates supported file formats and size limits cleanly', () => {
    const okImg = new File([new Uint8Array(100)], 'passport.jpg', { type: 'image/jpeg' });
    expect(validateExtractFile(okImg, 50)).toEqual({ ok: true, ext: 'jpg' });

    const okHeic = new File([new Uint8Array(100)], 'id.heic', { type: 'image/heic' });
    expect(validateExtractFile(okHeic, 50)).toEqual({ ok: true, ext: 'heic' });

    const okZip = new File([new Uint8Array(100)], 'docs.zip', { type: 'application/zip' });
    expect(validateExtractFile(okZip, 50)).toEqual({ ok: true, ext: 'zip' });

    const okDocx = new File([new Uint8Array(100)], 'list.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    expect(validateExtractFile(okDocx, 50)).toEqual({ ok: true, ext: 'docx' });

    const badExe = new File([new Uint8Array(100)], 'virus.exe', { type: 'application/octet-stream' });
    expect(validateExtractFile(badExe, 50).ok).toBe(false);

    const bigPdf = new File([new Uint8Array(10)], 'huge.pdf', { type: 'application/pdf' });
    Object.defineProperty(bigPdf, 'size', { value: 55 * 1024 * 1024 });
    expect(validateExtractFile(bigPdf, 50).ok).toBe(false);
  });

  it('formats live timer, vertical column copy, horizontal row copy, and duplicate IDs', () => {
    expect(formatElapsedTimer(0)).toBe('0:00');
    expect(formatElapsedTimer(9400)).toBe('0:09');
    expect(formatElapsedTimer(125000)).toBe('2:05');

    const rows = [
      { name: 'Ali Khan', idNumber: 'AB-123 456', nationality: 'Pakistan' },
      { name: '', idNumber: 'CD998877', nationality: 'United States' },
      { name: 'Zainab', idNumber: 'AB123456', nationality: 'Pakistani' },
    ];

    expect(formatColumnCopyText(rows, 'name')).toBe('Ali Khan\n-\nZainab');
    expect(formatColumnCopyText(rows, 'idNumber')).toBe('AB-123 456\nCD998877\nAB123456');
    expect(formatColumnCopyText(rows, 'nationality')).toBe('Pakistan\nUnited States\nPakistani');

    expect(formatRowCopyText(rows[0])).toBe('Ali Khan\tAB-123 456\tPakistan');
    expect(formatRowCopyText(rows[1])).toBe('-\tCD998877\tUnited States');

    const dups = findDuplicateIdNumbers(rows);
    expect(dups.has('AB123456')).toBe(true);
    expect(dups.has('CD998877')).toBe(false);
  });

  it('persists and restores model preferences cleanly', () => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
      },
      configurable: true,
    });

    expect(loadExtractModelPrefs()).toEqual({ selectedModel: 'auto', allowFallback: false });
    saveExtractModelPrefs({ selectedModel: 'gemini-3.6-flash', allowFallback: true });
    expect(loadExtractModelPrefs()).toEqual({
      selectedModel: 'gemini-3.6-flash',
      allowFallback: true,
    });

    // Falls back to sessionStorage when localStorage throws
    const sessionMap = new Map<string, string>();
    Object.defineProperty(globalThis, 'sessionStorage', {
      value: {
        getItem: (k: string) => sessionMap.get(k) ?? null,
        setItem: (k: string, v: string) => sessionMap.set(k, v),
      },
      configurable: true,
    });
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: () => {
          throw new Error('Blocked');
        },
        setItem: () => {
          throw new Error('Blocked');
        },
      },
      configurable: true,
    });
    saveExtractModelPrefs({ selectedModel: 'gemini-3.5-flash-lite', allowFallback: false });
    expect(loadExtractModelPrefs()).toEqual({
      selectedModel: 'gemini-3.5-flash-lite',
      allowFallback: false,
    });
  });

  it('formats compact token counts and computes green/yellow/red quota tube colors', () => {
    expect(formatCompactTokenCount(0)).toBe('0');
    expect(formatCompactTokenCount(850)).toBe('850');
    expect(formatCompactTokenCount(1520)).toBe('1.5K');
    expect(formatCompactTokenCount(998500)).toBe('999K');
    expect(formatCompactTokenCount(1000000)).toBe('1M');

    expect(getQuotaTubeTone(100, 'ready').tone).toBe('green');
    expect(getQuotaTubeTone(51, 'ready').tone).toBe('green');
    expect(getQuotaTubeTone(50, 'ready').tone).toBe('yellow');
    expect(getQuotaTubeTone(21, 'ready').tone).toBe('yellow');
    expect(getQuotaTubeTone(20, 'ready').tone).toBe('red');
    expect(getQuotaTubeTone(0, 'cooldown').tone).toBe('red');
  });

  it('applies Arabic document rules identically to copy buttons and edit/save', () => {
    const baseRow: ExtractTableRow = {
      rowId: 'job-ar-1',
      jobId: 'job-ar-1',
      displayOrder: 1,
      parentFileId: 'f-ar-1',
      parentFileName: 'iqama.jpg',
      archivePath: null,
      contentSha256: 'sha-ar',
      fileId: 'f-ar-1',
      accessToken: 'tok-ar',
      fileName: 'iqama.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 2048,
      kind: 'image',
      pageNumber: null,
      thumbnailUrl: null,
      status: 'done',
      uploadProgress: 100,
      isArabicDocument: true,
      name: 'محمد علي',
      originalScriptName: 'محمد علي',
      idNumber: '٢٤٥٦٧٨٩٠١٢',
      idType: 'iqama',
      nationality: 'الهند',
      originalScriptNationality: 'الهند',
      confidence: 0.92,
      modelUsed: 'gemini-3.6-flash',
      triedModels: ['gemini-3.6-flash'],
      errorMessage: null,
      startedAt: null,
      elapsedMs: 300,
      manuallyEdited: false,
    };

    // Copy buttons convert Name to English transliteration, ID to ASCII digits, Nationality to country name ("India")
    expect(formatCellCopyValue(baseRow, 'name')).toBe('Muhammad Ali');
    expect(formatCellCopyValue(baseRow, 'idNumber')).toBe('2456789012');
    expect(formatCellCopyValue(baseRow, 'nationality')).toBe('India');
    expect(formatRowCopyText(baseRow)).toBe('Muhammad Ali\t2456789012\tIndia');
    expect(formatColumnCopyText([baseRow], 'nationality')).toBe('India');

    // Bilingual printed English name is preserved with original Arabic line below
    const bilingualSaved = applyManualEditNormalization(baseRow, {
      name: 'MUHAMMAD ALI KHAN',
      idNumber: '٠١٢٣٤٥٦٧٨٩',
      idType: 'iqama',
      nationality: 'بنجلاديش',
    });
    expect(bilingualSaved.name).toBe('MUHAMMAD ALI KHAN');
    expect(bilingualSaved.originalScriptName).toBe('محمد علي');
    expect(bilingualSaved.idNumber).toBe('0123456789');
    expect(bilingualSaved.nationality).toBe('Bangladesh');
    expect(bilingualSaved.originalScriptNationality).toBe('بنجلاديش');
    expect(bilingualSaved.unknownNationality).toBe(false);

    // Editing an Arabic row with an Arabic name & English demonym normalizes to English transliteration & country name
    const demonymEdit = applyManualEditNormalization(baseRow, {
      name: 'أحمد سياب',
      idNumber: '٢٦٢٧٥٧١٩٧١',
      idType: 'iqama',
      nationality: 'Indian',
    });
    expect(demonymEdit.name).toBe('Ahmad Siyab');
    expect(demonymEdit.originalScriptName).toBe('أحمد سياب');
    expect(demonymEdit.idNumber).toBe('2627571971');
    expect(demonymEdit.nationality).toBe('India');

    // Editing with an unknown Arabic nationality preserves original Arabic text and flags for review
    const unknownEdit = applyManualEditNormalization(baseRow, {
      name: 'Ali',
      idNumber: '2456789012',
      idType: 'iqama',
      nationality: 'دولة غير معروفة',
    });
    expect(unknownEdit.nationality).toBe('دولة غير معروفة');
    expect(unknownEdit.unknownNationality).toBe(true);
    expect(unknownEdit.needsReview).toBe(true);
    expect(unknownEdit.warnings?.some((w) => w.includes('not in the country lookup table'))).toBe(true);

    // Non-Arabic US passport edit preserves USA verbatim
    const nonArabicRow: ExtractTableRow = {
      ...baseRow,
      isArabicDocument: false,
      originalScriptName: undefined,
      originalScriptNationality: undefined,
      name: 'Jane Doe',
      idNumber: 'AB123456',
      idType: 'passport',
      nationality: 'USA',
    };
    const usSaved = applyManualEditNormalization(nonArabicRow, {
      name: 'Jane Doe',
      idNumber: 'AB123456',
      idType: 'passport',
      nationality: 'USA',
    });
    expect(usSaved.nationality).toBe('USA');
    expect(formatRowCopyText(usSaved)).toBe('Jane Doe\tAB123456\tUSA');
  });
});
