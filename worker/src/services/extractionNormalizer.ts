import {
  LATIN_NAME_BOILERPLATE,
  LATIN_NON_NATIONALITY_DISTRACTORS,
  normalizeArabicKey,
  normalizeEasternArabicDigits,
} from './arabicNormalization';

export type ExtractedIdType = 'passport' | 'iqama' | 'national_id' | 'visa';

export interface RawGeminiExtractedDoc {
  page_number?: number | null;
  name?: string | null;
  original_script_name?: string | null;
  arabic_name?: string | null;
  passport_number?: string | null;
  iqama_number?: string | null;
  national_id_number?: string | null;
  visa_number?: string | null;
  id_number?: string | null;
  id_type?: string | null;
  mrz_line1?: string | null;
  mrz_line2?: string | null;
  mrz_document_number?: string | null;
  nationality?: string | null;
  original_script_nationality?: string | null;
  arabic_nationality?: string | null;
  confidence?: number | null;
}

export interface NormalizedExtractedDoc {
  pageNumber: number | null;
  name: string;
  originalScriptName?: string;
  idNumber: string;
  idType: ExtractedIdType | null;
  nationality: string;
  originalScriptNationality?: string;
  mrzMismatch?: boolean;
  mrzDocumentNumber?: string;
  warnings?: string[];
  confidence: number | null;
}

const PLACEHOLDER_VALUES = new Set([
  '',
  '-',
  '--',
  'N/A',
  'NONE',
  'NULL',
  'NIL',
  'UNKNOWN',
  'NOT FOUND',
  'UNREADABLE',
  'NOT APPLICABLE',
]);

const PROTOTYPE_GUARD_KEYS = new Set(['CONSTRUCTOR', '__PROTO__', 'PROTOTYPE', 'TOSTRING', 'VALUEOF']);

const ARABIC_NAME_LABELS =
  /^\s*(?:الاسم\s+الكامل|الاسم\s+الرباعي|الاسم\s+الثلاثي|الاسم|الإسم|اسم\s+المقيم|اسم\s+العامل|اسم\s+الموظف|اسم\s+المسافر|اسم\s+حامل\s+الجواز)\s*[:：-]+\s*/i;

const ARABIC_NATIONALITY_LABELS = /^(?:الجنسية|جنسية|البلد|الدولة)\s*[:：-]+\s*/i;

const ARABIC_BOILERPLATE_NORM = new Set(
  [
    'المملكة العربية السعودية',
    'وزارة الداخلية',
    'المديرية العامة للجوازات',
    'هوية مقيم',
    'الهوية الوطنية',
    'الرياض',
    'جدة',
    'الدمام',
    'مكة',
    'المدينة',
    'مسلم',
    'الإسلام',
    'غير سعودي',
    'غير محدد',
    'غير معروف',
    'لا يوجد',
  ].map((s) => normalizeArabicKey(s))
);

function isPlaceholderOrBlocked(val: string): boolean {
  const upper = val.trim().toUpperCase();
  return PLACEHOLDER_VALUES.has(upper) || PROTOTYPE_GUARD_KEYS.has(upper);
}

function cleanWhitespaceOnly(raw: string | null | undefined, maxLen = 512): string {
  if (typeof raw !== 'string') return '';
  return raw.slice(0, maxLen).replace(/[\r\n\t]+/g, ' ').trim();
}

/**
 * Cleans an extracted holder name safely without changing case, script, spelling,
 * or transliterating. Rejects placeholders and obvious card-header boilerplate.
 */
export function normalizeExtractedName(raw: string | null | undefined): string {
  const trimmed = cleanWhitespaceOnly(raw, 512)
    .replace(/^(?:FULL\s+NAME|NAME)\s*[:：.-]+\s*/i, '')
    .replace(ARABIC_NAME_LABELS, '')
    .trim();

  if (!trimmed || isPlaceholderOrBlocked(trimmed)) return '';

  const upper = trimmed.toUpperCase();
  if (LATIN_NAME_BOILERPLATE.has(upper)) return '';

  const arNorm = normalizeArabicKey(trimmed);
  if (arNorm && ARABIC_BOILERPLATE_NORM.has(arNorm)) return '';

  // Require at least 2 word/letter characters (Latin, Arabic, or any Unicode letter)
  if (!/\p{L}{2,}/u.test(trimmed)) return '';

  return trimmed;
}

/**
 * Cleans an extracted document ID string without rewriting printed formatting or case.
 * Validates that the candidate contains at least 4 alphanumeric characters and at least one digit.
 */
export function normalizeExtractedIdNumber(raw: string | null | undefined): string {
  const trimmed = cleanWhitespaceOnly(raw, 256)
    .replace(/^(?:PASSPORT|IQAMA|NATIONAL\s+ID|VISA|NUMBER|NUM|NO|ID)\s*[:.#-]+\s*/i, '')
    .trim();

  if (!trimmed || isPlaceholderOrBlocked(trimmed)) return '';

  const comparable = normalizeEasternArabicDigits(trimmed)
    .replace(/[\s\-–—_.]+/g, '')
    .toUpperCase();
  if (!comparable || isPlaceholderOrBlocked(comparable)) return '';

  const alnum = comparable.replace(/[^A-Z0-9]/g, '');
  if (alnum.length < 4 || !/\d/.test(alnum)) {
    return '';
  }
  return trimmed;
}

/**
 * Normalizes an ID number solely for equality comparison (MRZ cross-check & duplicate detection).
 * Never used to mutate the stored display value.
 */
export function normalizeIdForComparison(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return '';
  return normalizeEasternArabicDigits(raw)
    .replace(/[\s\-–—_.<]+/g, '')
    .toUpperCase()
    .trim();
}

/**
 * Strictly enforces ID priority in backend code:
 * 1. Passport number
 * 2. Iqama number
 * 3. National ID number
 * 4. Visa number
 */
export function pickPriorityId(raw: RawGeminiExtractedDoc): {
  idNumber: string;
  idType: ExtractedIdType | null;
} {
  const passport = normalizeExtractedIdNumber(raw.passport_number);
  if (passport) return { idNumber: passport, idType: 'passport' };

  const iqama = normalizeExtractedIdNumber(raw.iqama_number);
  if (iqama) return { idNumber: iqama, idType: 'iqama' };

  const nationalId = normalizeExtractedIdNumber(raw.national_id_number);
  if (nationalId) return { idNumber: nationalId, idType: 'national_id' };

  const visa = normalizeExtractedIdNumber(raw.visa_number);
  if (visa) return { idNumber: visa, idType: 'visa' };

  const fallbackId = normalizeExtractedIdNumber(raw.id_number);
  if (fallbackId) {
    const rawType = (raw.id_type ?? '').trim().toLowerCase();
    const mappedType: ExtractedIdType =
      rawType === 'passport' || rawType === 'iqama' || rawType === 'national_id' || rawType === 'visa'
        ? rawType
        : 'national_id';
    return { idNumber: fallbackId, idType: mappedType };
  }

  return { idNumber: '', idType: null };
}

/**
 * Passthrough cleaner for nationality / country text.
 * Preserves the exact printed wording, case, and script (e.g., "Pakistan", "PAKISTAN",
 * "Pakistani", "USA", "United States", "UNITED STATES OF AMERICA", "باكستاني") with only
 * safe surrounding whitespace trimming and placeholder/distractor rejection.
 */
export function normalizeNationalityDemonym(raw: string | null | undefined): string {
  const trimmed = cleanWhitespaceOnly(raw, 256)
    .replace(/^(?:NATIONALITY|NAT|COUNTRY)\s*[:：-]+\s*/i, '')
    .replace(ARABIC_NATIONALITY_LABELS, '')
    .trim();

  if (!trimmed || isPlaceholderOrBlocked(trimmed)) return '';

  const upper = trimmed.toUpperCase();
  if (LATIN_NON_NATIONALITY_DISTRACTORS.has(upper) || upper.startsWith('NON ') || upper.startsWith('NON-')) {
    return '';
  }

  const arNorm = normalizeArabicKey(trimmed);
  if (arNorm && (ARABIC_BOILERPLATE_NORM.has(arNorm) || arNorm.startsWith('غير '))) {
    return '';
  }

  return trimmed;
}

/**
 * Extracts a passport/ID document number from ICAO 9303 MRZ lines for cross-checking only.
 * Supports TD3 (2-line 44-char passport MRZ: line 2 positions 0..8) and TD1 (3-line ID MRZ:
 * line 1 positions 5..13), falling back to an explicit `mrz_document_number` if provided.
 */
export function extractMrzDocumentNumber(raw: {
  mrz_line1?: string | null;
  mrz_line2?: string | null;
  mrz_document_number?: string | null;
}): string {
  const line2 = cleanWhitespaceOnly(raw.mrz_line2, 128).replace(/\s+/g, '').toUpperCase();
  if (line2.length >= 10 && /^[A-Z0-9<]{10,}$/.test(line2)) {
    const candidate = line2.slice(0, 9).replace(/</g, '').trim();
    if (candidate.length >= 4 && /\d/.test(candidate)) {
      return candidate;
    }
  }

  const line1 = cleanWhitespaceOnly(raw.mrz_line1, 128).replace(/\s+/g, '').toUpperCase();
  if (line1.length >= 15 && /^[IAC][A-Z0-9<]{14,}$/.test(line1)) {
    const candidate = line1.slice(5, 14).replace(/</g, '').trim();
    if (candidate.length >= 4 && /\d/.test(candidate)) {
      return candidate;
    }
  }

  const explicit = cleanWhitespaceOnly(raw.mrz_document_number, 64)
    .replace(/</g, '')
    .replace(/\s+/g, '')
    .trim();
  if (explicit.length >= 4 && /\d/.test(normalizeEasternArabicDigits(explicit))) {
    return explicit;
  }

  return '';
}

export function normalizeExtractedDocument(raw: RawGeminiExtractedDoc): NormalizedExtractedDoc {
  const { idNumber, idType } = pickPriorityId(raw);
  const confidence =
    typeof raw.confidence === 'number' && Number.isFinite(raw.confidence)
      ? Math.max(0, Math.min(1, Number(raw.confidence.toFixed(2))))
      : null;
  const pageNumber =
    typeof raw.page_number === 'number' && Number.isInteger(raw.page_number) && raw.page_number > 0
      ? raw.page_number
      : null;

  const primaryName = normalizeExtractedName(raw.name);
  const originalScriptName = normalizeExtractedName(raw.original_script_name ?? raw.arabic_name);
  const resolvedName = primaryName || originalScriptName;
  const extraScriptName =
    primaryName && originalScriptName && originalScriptName !== primaryName ? originalScriptName : '';

  const primaryNat = normalizeNationalityDemonym(raw.nationality);
  const originalScriptNat = normalizeNationalityDemonym(
    raw.original_script_nationality ?? raw.arabic_nationality
  );
  const resolvedNationality = primaryNat || originalScriptNat;
  const extraScriptNat =
    primaryNat && originalScriptNat && originalScriptNat !== primaryNat ? originalScriptNat : '';

  // Passport MRZ cross-check: warn without ever silently overwriting the printed value
  const mrzDoc = extractMrzDocumentNumber(raw);
  const printedComparable = normalizeIdForComparison(idNumber);
  const mrzComparable = normalizeIdForComparison(mrzDoc);
  const hasMrzDisagreement = Boolean(
    idNumber && mrzDoc && printedComparable && mrzComparable && printedComparable !== mrzComparable
  );

  const warnings: string[] = [];
  if (hasMrzDisagreement) {
    warnings.push(`Printed ID (${idNumber}) disagrees with MRZ (${mrzDoc})`);
  }

  return {
    pageNumber,
    name: resolvedName,
    ...(extraScriptName ? { originalScriptName: extraScriptName } : {}),
    idNumber,
    idType,
    nationality: resolvedNationality,
    ...(extraScriptNat ? { originalScriptNationality: extraScriptNat } : {}),
    ...(hasMrzDisagreement ? { mrzMismatch: true, mrzDocumentNumber: mrzDoc } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
    confidence,
  };
}
