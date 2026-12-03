import {
  containsArabicScript,
  containsEasternArabicDigits,
  convertEasternArabicDigitsChecked,
  LATIN_NAME_BOILERPLATE,
  LATIN_NON_NATIONALITY_DISTRACTORS,
  lookupArabicCountryName,
  lookupEnglishCountryName,
  normalizeArabicKey,
  normalizeEasternArabicDigits,
  stripBidiControlChars,
  transliterateArabicNameToLatin,
  ARABIC_NAME_BOILERPLATE,
} from './arabicNormalization';

export type ExtractedIdType = 'passport' | 'iqama' | 'national_id' | 'visa';

export interface RawGeminiExtractedDoc {
  page_number?: number | null;
  is_arabic_document?: boolean | null;
  name?: string | null;
  given_name?: string | null;
  surname?: string | null;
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
  dates?: string[] | null;
  date_of_birth?: string | null;
  issue_date?: string | null;
  expiry_date?: string | null;
  unclear_fields?: string[] | null;
  confidence?: number | null;
}

export interface NormalizedExtractedDoc {
  pageNumber: number | null;
  isArabicDocument?: boolean;
  name: string;
  originalScriptName?: string;
  idNumber: string;
  idType: ExtractedIdType | null;
  nationality: string;
  originalScriptNationality?: string;
  dates?: string[];
  mrzMismatch?: boolean;
  mrzDocumentNumber?: string;
  needsReview?: boolean;
  unclearFields?: string[];
  unknownNationality?: boolean;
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
  'UNCLEAR',
  'ILLEGIBLE',
  'NOT APPLICABLE',
  'غير واضح',
  'غير مقروء',
]);

const PROTOTYPE_GUARD_KEYS = new Set(['CONSTRUCTOR', '__PROTO__', 'PROTOTYPE', 'TOSTRING', 'VALUEOF']);

const ARABIC_NAME_LABELS =
  /^\s*(?:الاسم\s+الكامل|الاسم\s+الرباعي|الاسم\s+الثلاثي|الاسم|الإسم|اسم\s+المقيم|اسم\s+العامل|اسم\s+الموظف|اسم\s+المسافر|اسم\s+حامل\s+الجواز)\s*[:：-]+\s*/i;

const ARABIC_ID_LABELS =
  /^\s*(?:رقم\s+الإقامة|رقم\s+الهوية\s+الوطنية|رقم\s+الهوية|رقم\s+الجواز|رقم\s+التأشيرة|رقم\s+البطاقة|الإقامة|الهوية)\s*[:：.#-]+\s*/i;

const ARABIC_NATIONALITY_LABELS = /^(?:الجنسية|جنسية|البلد|الدولة)\s*[:：-]+\s*/i;

const ARABIC_BOILERPLATE_NORM = new Set([
  ...ARABIC_NAME_BOILERPLATE,
  normalizeArabicKey('مسلم'),
  normalizeArabicKey('الإسلام'),
  normalizeArabicKey('غير سعودي'),
  normalizeArabicKey('غير محدد'),
  normalizeArabicKey('غير معروف'),
  normalizeArabicKey('لا يوجد'),
  normalizeArabicKey('غير واضح'),
  normalizeArabicKey('غير مقروء'),
]);

function isPlaceholderOrBlocked(val: string): boolean {
  const upper = val.trim().toUpperCase();
  return PLACEHOLDER_VALUES.has(upper) || PROTOTYPE_GUARD_KEYS.has(upper);
}

function cleanWhitespaceOnly(raw: string | null | undefined, maxLen = 512): string {
  if (typeof raw !== 'string') return '';
  return stripBidiControlChars(raw).slice(0, maxLen).replace(/[\r\n\t]+/g, ' ').trim();
}

function cleanNationalityLabel(raw: string | null | undefined): string {
  const trimmed = cleanWhitespaceOnly(raw, 256)
    .replace(/^(?:NATIONALITY|NAT|COUNTRY)\s*[:：-]+\s*/i, '')
    .replace(ARABIC_NATIONALITY_LABELS, '')
    .trim();

  if (!trimmed || isPlaceholderOrBlocked(trimmed)) return '';

  const upper = normalizeEasternArabicDigits(trimmed).toUpperCase();
  if (LATIN_NON_NATIONALITY_DISTRACTORS.has(upper) || upper.startsWith('NON ') || upper.startsWith('NON-')) {
    return '';
  }

  const arNorm = normalizeArabicKey(trimmed);
  if (arNorm && (ARABIC_BOILERPLATE_NORM.has(arNorm) || arNorm.startsWith('غير '))) {
    return '';
  }

  return normalizeEasternArabicDigits(trimmed);
}

function normalizeUnclearFieldName(rawField: string): string | null {
  const lower = rawField.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (lower === 'name' || lower === 'holder_name' || lower === 'full_name') return 'name';
  if (
    lower === 'id' ||
    lower === 'id_number' ||
    lower === 'iqama' ||
    lower === 'iqama_number' ||
    lower === 'national_id' ||
    lower === 'national_id_number' ||
    lower === 'passport_number' ||
    lower === 'visa_number'
  ) {
    return 'id_number';
  }
  if (lower === 'nationality' || lower === 'country') return 'nationality';
  return null;
}

/**
 * Cleans an extracted holder name without dropping valid Arabic letters or case,
 * converting any stray Eastern Arabic digits to ASCII 0-9 while rejecting placeholders
 * and obvious card-header boilerplate.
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

  if (!/\p{L}{2,}/u.test(trimmed)) return '';

  return normalizeEasternArabicDigits(trimmed);
}

const GENERATIONAL_NAME_SUFFIXES = new Set(['JR', 'JR.', 'SR', 'SR.', 'II', 'III', 'IV', 'V']);

function tokenizeNameWords(value: string): string[] {
  return value
    .replace(/,/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function tokensEqualIgnoreCase(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].toUpperCase() !== b[i].toUpperCase()) return false;
  }
  return true;
}

/**
 * Parses surname and given name tokens from a valid ICAO 9303 TD3 passport MRZ line 1
 * (`P<CCCSURNAME<<GIVEN<NAMES...`). Returns null if MRZ line 1 is missing or invalid.
 */
function parseMrzLine1NameParts(rawLine1: string | null | undefined): {
  surnameTokens: string[];
  givenTokens: string[];
} | null {
  if (!isValidPassportMrzLine1(rawLine1)) return null;
  const line1 = normalizeEasternArabicDigits(cleanWhitespaceOnly(rawLine1, 128))
    .replace(/\s+/g, '')
    .toUpperCase();
  const nameField = line1.slice(5);
  const sepIdx = nameField.indexOf('<<');
  if (sepIdx <= 0) return null;

  const surnameTokens = nameField
    .slice(0, sepIdx)
    .split('<')
    .filter(Boolean);
  const givenTokens = nameField
    .slice(sepIdx + 2)
    .split('<')
    .filter(Boolean);

  if (surnameTokens.length === 0 || givenTokens.length === 0) return null;
  return { surnameTokens, givenTokens };
}

/**
 * Ensures an extracted Latin/English holder name is ordered as `<Given Name(s)> <Surname>`
 * rather than `<Surname> <Given Name(s)>` or `<Surname>, <Given Name(s)>`.
 */
export function resolveGivenFirstNameOrder(params: {
  rawName: string;
  givenName?: string | null;
  surname?: string | null;
  mrzLine1?: string | null;
}): string {
  const cleanName = normalizeExtractedName(params.rawName);
  const cleanGiven = normalizeExtractedName(params.givenName);
  const cleanSurname = normalizeExtractedName(params.surname);

  const latinGiven = cleanGiven && !containsArabicScript(cleanGiven) ? cleanGiven : '';
  const latinSurname = cleanSurname && !containsArabicScript(cleanSurname) ? cleanSurname : '';

  // 1. If Gemini provided separate given_name and surname, prefer `<Given> <Surname>`
  // unless `cleanName` already matches `<Given> <Surname>` (preserving its casing).
  if (latinGiven && latinSurname) {
    const givenFirstTokens = [...tokenizeNameWords(latinGiven), ...tokenizeNameWords(latinSurname)];
    if (cleanName && tokensEqualIgnoreCase(tokenizeNameWords(cleanName), givenFirstTokens)) {
      return cleanName.replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
    }
    if (tokensEqualIgnoreCase([latinGiven], [latinSurname])) {
      return cleanName || latinGiven;
    }
    return `${latinGiven} ${latinSurname}`.replace(/\s+/g, ' ').trim();
  }

  if (!cleanName) {
    return latinGiven || latinSurname || '';
  }

  // 2. Handle explicit "SURNAME, GIVEN NAME" comma format (excluding generational suffixes like ", Jr.")
  const commaParts = cleanName.split(',').map((p) => p.trim()).filter(Boolean);
  if (commaParts.length === 2) {
    const [firstPart, secondPart] = commaParts;
    if (!GENERATIONAL_NAME_SUFFIXES.has(secondPart.toUpperCase())) {
      return `${secondPart} ${firstPart}`.replace(/\s+/g, ' ').trim();
    }
  }

  // 3. Cross-check against passport MRZ line 1 (which encodes SURNAME<<GIVEN<NAMES)
  const mrzParts = parseMrzLine1NameParts(params.mrzLine1);
  if (mrzParts && !tokensEqualIgnoreCase(mrzParts.surnameTokens, mrzParts.givenTokens)) {
    const nameTokens = tokenizeNameWords(cleanName);
    const reversedOrder = [...mrzParts.surnameTokens, ...mrzParts.givenTokens];
    if (tokensEqualIgnoreCase(nameTokens, reversedOrder)) {
      const surnameLen = mrzParts.surnameTokens.length;
      const reordered = [...nameTokens.slice(surnameLen), ...nameTokens.slice(0, surnameLen)];
      return reordered.join(' ');
    }
  }

  return cleanName;
}

export interface CheckedIdResult {
  idNumber: string;
  integrityOk: boolean;
  integrityReason?: string;
}

/**
 * Cleans an extracted ID number, converts all Eastern Arabic / Persian digits (٠-٩, ۰-۹)
 * into ASCII 0-9, and verifies exact length and left-to-right digit order integrity.
 */
export function normalizeIdNumberWithCheck(raw: string | null | undefined): CheckedIdResult {
  const stripped = cleanWhitespaceOnly(raw, 256)
    .replace(/^(?:PASSPORT|IQAMA|NATIONAL\s+ID|VISA|NUMBER|NUM|NO|ID)\s*[:.#-]+\s*/i, '')
    .replace(ARABIC_ID_LABELS, '')
    .trim();

  if (!stripped || isPlaceholderOrBlocked(stripped)) {
    return { idNumber: '', integrityOk: true };
  }

  const conversion = convertEasternArabicDigitsChecked(stripped);
  const converted = conversion.converted;
  const comparable = converted.replace(/[\s\-–—_.]+/g, '').toUpperCase();

  if (!comparable || isPlaceholderOrBlocked(comparable)) {
    return { idNumber: '', integrityOk: true };
  }

  const alnum = comparable.replace(/[^A-Z0-9]/g, '');
  if (alnum.length < 4 || !/\d/.test(alnum)) {
    return { idNumber: '', integrityOk: true };
  }

  return {
    idNumber: converted,
    integrityOk: conversion.integrityOk,
    ...(conversion.reason ? { integrityReason: conversion.reason } : {}),
  };
}

/**
 * Cleans an extracted document ID string and converts Eastern Arabic digits into ASCII 0-9.
 */
export function normalizeExtractedIdNumber(raw: string | null | undefined): string {
  return normalizeIdNumberWithCheck(raw).idNumber;
}

/**
 * Normalizes an ID number solely for equality comparison (MRZ cross-check & duplicate detection).
 */
export function normalizeIdForComparison(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return '';
  return normalizeEasternArabicDigits(stripBidiControlChars(raw))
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
  integrityOk: boolean;
  integrityReason?: string;
} {
  const passport = normalizeIdNumberWithCheck(raw.passport_number);
  if (passport.idNumber) {
    return {
      idNumber: passport.idNumber,
      idType: 'passport',
      integrityOk: passport.integrityOk,
      ...(passport.integrityReason ? { integrityReason: passport.integrityReason } : {}),
    };
  }

  const iqama = normalizeIdNumberWithCheck(raw.iqama_number);
  if (iqama.idNumber) {
    return {
      idNumber: iqama.idNumber,
      idType: 'iqama',
      integrityOk: iqama.integrityOk,
      ...(iqama.integrityReason ? { integrityReason: iqama.integrityReason } : {}),
    };
  }

  const nationalId = normalizeIdNumberWithCheck(raw.national_id_number);
  if (nationalId.idNumber) {
    return {
      idNumber: nationalId.idNumber,
      idType: 'national_id',
      integrityOk: nationalId.integrityOk,
      ...(nationalId.integrityReason ? { integrityReason: nationalId.integrityReason } : {}),
    };
  }

  const visa = normalizeIdNumberWithCheck(raw.visa_number);
  if (visa.idNumber) {
    return {
      idNumber: visa.idNumber,
      idType: 'visa',
      integrityOk: visa.integrityOk,
      ...(visa.integrityReason ? { integrityReason: visa.integrityReason } : {}),
    };
  }

  const fallbackId = normalizeIdNumberWithCheck(raw.id_number);
  if (fallbackId.idNumber) {
    const rawType = (raw.id_type ?? '').trim().toLowerCase();
    const mappedType: ExtractedIdType =
      rawType === 'passport' || rawType === 'iqama' || rawType === 'national_id' || rawType === 'visa'
        ? rawType
        : 'national_id';
    return {
      idNumber: fallbackId.idNumber,
      idType: mappedType,
      integrityOk: fallbackId.integrityOk,
      ...(fallbackId.integrityReason ? { integrityReason: fallbackId.integrityReason } : {}),
    };
  }

  return { idNumber: '', idType: null, integrityOk: true };
}

export interface ResolvedNationalityResult {
  nationality: string;
  originalScriptNationality?: string;
  unknownNationality: boolean;
  warning?: string;
}

/**
 * Resolves nationality according to document type:
 * - Arabic documents or Arabic nationality values: uses the fixed all-countries lookup table to return
 *   ONLY the English country name (never demonym). Unlisted Arabic nationalities keep the original
 *   Arabic text and are flagged for review instead of guessing.
 * - Non-Arabic English documents: preserves printed wording verbatim (e.g. "USA", "Pakistani").
 */
export function resolveNationalityForDocument(params: {
  nationality?: string | null;
  originalScriptNationality?: string | null;
  isArabicDocument?: boolean;
}): ResolvedNationalityResult {
  const natClean = cleanNationalityLabel(params.nationality);
  const origNatClean = cleanNationalityLabel(params.originalScriptNationality);
  const hasArabic =
    Boolean(params.isArabicDocument) ||
    containsArabicScript(natClean) ||
    containsArabicScript(origNatClean);

  if (!hasArabic) {
    return {
      nationality: natClean,
      unknownNationality: false,
    };
  }

  const arabicCandidate = containsArabicScript(origNatClean)
    ? origNatClean
    : containsArabicScript(natClean)
    ? natClean
    : '';
  const englishCandidate = !containsArabicScript(natClean) ? natClean : '';

  if (arabicCandidate) {
    const arLookup = lookupArabicCountryName(arabicCandidate);
    if (arLookup.matched) {
      return {
        nationality: arLookup.country,
        originalScriptNationality: arLookup.originalArabic,
        unknownNationality: false,
      };
    }

    if (!arLookup.isDistractor && arLookup.originalArabic) {
      return {
        nationality: arLookup.originalArabic,
        unknownNationality: true,
        warning: `Nationality "${arLookup.originalArabic}" is not in the country lookup table — please review.`,
      };
    }
  }

  if (englishCandidate) {
    const enMapped = lookupEnglishCountryName(englishCandidate);
    if (enMapped) {
      return {
        nationality: enMapped,
        ...(origNatClean && origNatClean !== enMapped ? { originalScriptNationality: origNatClean } : {}),
        unknownNationality: false,
      };
    }
    return {
      nationality: englishCandidate,
      ...(origNatClean && origNatClean !== englishCandidate
        ? { originalScriptNationality: origNatClean }
        : {}),
      unknownNationality: true,
      warning: `Nationality "${englishCandidate}" is not in the country lookup table — please review.`,
    };
  }

  return {
    nationality: '',
    unknownNationality: false,
  };
}

/**
 * Normalizes a nationality string cleanly:
 * - Arabic values resolve via the fixed country lookup table to the English country name (never demonym),
 *   or return the original Arabic text if unknown.
 * - Non-Arabic English values pass through verbatim with safe whitespace/distractor cleanup.
 */
export function normalizeNationalityDemonym(raw: string | null | undefined): string {
  return resolveNationalityForDocument({ nationality: raw }).nationality;
}

function icaoCharValue(ch: string): number {
  if (ch === '<') return 0;
  const code = ch.charCodeAt(0);
  if (code >= 48 && code <= 57) return code - 48; // 0-9
  if (code >= 65 && code <= 90) return code - 55; // A-Z -> 10..35
  return -1;
}

export function computeIcaoCheckDigit(segment: string): number | null {
  const weights = [7, 3, 1];
  let sum = 0;
  for (let i = 0; i < segment.length; i++) {
    const val = icaoCharValue(segment[i]);
    if (val < 0) return null;
    sum += val * weights[i % 3];
  }
  return sum % 10;
}

function isValidMrzYymmdd(yymmdd: string): boolean {
  if (!/^\d{6}$/.test(yymmdd)) return false;
  const month = Number.parseInt(yymmdd.slice(2, 4), 10);
  const day = Number.parseInt(yymmdd.slice(4, 6), 10);
  return month >= 1 && month <= 12 && day >= 1 && day <= 31;
}

export function isValidPassportMrzLine1(rawLine1: string | null | undefined): boolean {
  const line1 = normalizeEasternArabicDigits(cleanWhitespaceOnly(rawLine1, 128))
    .replace(/\s+/g, '')
    .toUpperCase();
  return /^P[A-Z<][A-Z0-9<]{8,42}$/.test(line1) && line1.includes('<<');
}

/**
 * Extracts a passport document number ONLY from valid ICAO 9303 TD3 passport MRZ lines
 * that pass format, date-field, and all three Mod-10 check-digit validations.
 * Returns empty string for non-passports, missing/partial MRZ, or unverified/hallucinated lines.
 */
export function extractMrzDocumentNumber(raw: {
  mrz_line1?: string | null;
  mrz_line2?: string | null;
  mrz_document_number?: string | null;
}): string {
  const rawLine1 = cleanWhitespaceOnly(raw.mrz_line1, 128);
  if (rawLine1 && !isValidPassportMrzLine1(rawLine1)) {
    return '';
  }

  const line2 = normalizeEasternArabicDigits(cleanWhitespaceOnly(raw.mrz_line2, 128))
    .replace(/\s+/g, '')
    .toUpperCase();

  // ICAO 9303 TD3 line 2: 9-char doc# + check + 3-letter nat + 6-digit DOB + check + sex + 6-digit expiry + check (+ optional personal# up to 44 chars)
  if (
    line2.length < 28 ||
    line2.length > 44 ||
    !/^[A-Z0-9<]{9}[0-9][A-Z<]{3}[0-9]{6}[0-9][MFX<][0-9]{6}[0-9][A-Z0-9<]{0,16}$/.test(line2)
  ) {
    return '';
  }

  const docSegment = line2.slice(0, 9);
  const docCheck = Number.parseInt(line2[9], 10);
  const dobSegment = line2.slice(13, 19);
  const dobCheck = Number.parseInt(line2[19], 10);
  const expSegment = line2.slice(21, 27);
  const expCheck = Number.parseInt(line2[27], 10);

  if (!isValidMrzYymmdd(dobSegment) || !isValidMrzYymmdd(expSegment)) {
    return '';
  }
  if (
    computeIcaoCheckDigit(docSegment) !== docCheck ||
    computeIcaoCheckDigit(dobSegment) !== dobCheck ||
    computeIcaoCheckDigit(expSegment) !== expCheck
  ) {
    return '';
  }

  const candidate = docSegment.replace(/</g, '').trim();
  if (candidate.length < 4 || !/\d/.test(candidate)) {
    return '';
  }

  const explicit = normalizeEasternArabicDigits(cleanWhitespaceOnly(raw.mrz_document_number, 64))
    .replace(/</g, '')
    .replace(/\s+/g, '')
    .toUpperCase()
    .trim();
  if (explicit && normalizeIdForComparison(explicit) !== normalizeIdForComparison(candidate)) {
    return '';
  }

  return candidate;
}

export function normalizeExtractedDocument(raw: RawGeminiExtractedDoc): NormalizedExtractedDoc {
  const confidence =
    typeof raw.confidence === 'number' && Number.isFinite(raw.confidence)
      ? Math.max(0, Math.min(1, Number(raw.confidence.toFixed(2))))
      : null;
  const pageNumber =
    typeof raw.page_number === 'number' && Number.isInteger(raw.page_number) && raw.page_number > 0
      ? raw.page_number
      : null;

  const isArabicDocument =
    Boolean(raw.is_arabic_document) ||
    containsArabicScript(raw.name ?? '') ||
    containsArabicScript(raw.original_script_name ?? '') ||
    containsArabicScript(raw.arabic_name ?? '') ||
    containsArabicScript(raw.nationality ?? '') ||
    containsArabicScript(raw.original_script_nationality ?? '') ||
    containsArabicScript(raw.arabic_nationality ?? '') ||
    containsEasternArabicDigits(raw.passport_number ?? '') ||
    containsEasternArabicDigits(raw.iqama_number ?? '') ||
    containsEasternArabicDigits(raw.national_id_number ?? '') ||
    containsEasternArabicDigits(raw.visa_number ?? '') ||
    containsEasternArabicDigits(raw.id_number ?? '');

  const modelUnclearSet = new Set<string>();
  if (Array.isArray(raw.unclear_fields)) {
    for (const item of raw.unclear_fields) {
      if (typeof item !== 'string') continue;
      const mapped = normalizeUnclearFieldName(item);
      if (mapped) modelUnclearSet.add(mapped);
    }
  }

  const warnings: string[] = [];

  // 1. Name resolution: never guess unclear values; use printed English or careful Arabic transliteration + original Arabic below
  let resolvedName = '';
  let extraScriptName = '';
  if (modelUnclearSet.has('name')) {
    warnings.push('Name is unclear on document — please review.');
  } else {
    const cleanPrimaryName = normalizeExtractedName(raw.name);
    const cleanOrigName = normalizeExtractedName(raw.original_script_name ?? raw.arabic_name);

    const primaryIsArabic = Boolean(cleanPrimaryName && containsArabicScript(cleanPrimaryName));
    const englishPrintedName = primaryIsArabic
      ? ''
      : resolveGivenFirstNameOrder({
          rawName: cleanPrimaryName,
          givenName: raw.given_name,
          surname: raw.surname,
          mrzLine1: raw.mrz_line1,
        });
    const arabicName = cleanOrigName || (primaryIsArabic ? cleanPrimaryName : '');

    if (englishPrintedName) {
      resolvedName = englishPrintedName;
      extraScriptName =
        arabicName && arabicName !== englishPrintedName ? arabicName : '';
    } else if (arabicName) {
      if (containsArabicScript(arabicName)) {
        const transliterated = transliterateArabicNameToLatin(arabicName);
        if (transliterated) {
          resolvedName = transliterated;
          extraScriptName = arabicName;
        } else {
          modelUnclearSet.add('name');
          warnings.push('Could not transliterate Arabic name cleanly — please review.');
        }
      } else {
        resolvedName = arabicName;
      }
    }
  }

  if (!resolvedName && !modelUnclearSet.has('name')) {
    modelUnclearSet.add('name');
    warnings.push('Name missing or unreadable — please review.');
  }

  // 2. ID number resolution with Eastern Arabic digit conversion + length/order verification
  let idNumber = '';
  let idType: ExtractedIdType | null = null;
  if (modelUnclearSet.has('id_number')) {
    warnings.push('ID number is unclear on document — please review.');
  } else {
    const picked = pickPriorityId(raw);
    idNumber = picked.idNumber;
    idType = picked.idType;
    if (!picked.integrityOk) {
      warnings.push(`ID digit check warning: ${picked.integrityReason ?? 'digit order mismatch'}.`);
    }
  }

  if (!idNumber && !modelUnclearSet.has('id_number')) {
    modelUnclearSet.add('id_number');
    warnings.push('ID number missing or unreadable — please review.');
  }

  // 3. Nationality resolution: English country name only for Arabic documents, or original Arabic + flag if not in table
  let resolvedNationality = '';
  let extraScriptNationality: string | undefined;
  let unknownNationality = false;

  if (modelUnclearSet.has('nationality')) {
    warnings.push('Nationality is unclear on document — please review.');
  } else {
    const natRes = resolveNationalityForDocument({
      nationality: raw.nationality,
      originalScriptNationality: raw.original_script_nationality ?? raw.arabic_nationality,
      isArabicDocument,
    });
    resolvedNationality = natRes.nationality;
    extraScriptNationality = natRes.originalScriptNationality;
    unknownNationality = natRes.unknownNationality;
    if (natRes.warning) {
      warnings.push(natRes.warning);
    }
  }

  if (!resolvedNationality && !modelUnclearSet.has('nationality')) {
    modelUnclearSet.add('nationality');
    warnings.push('Nationality missing or unreadable — please review.');
  }

  // 4. Optional dates / other numbers digit normalization with length & order verification
  const rawDates = [
    ...(Array.isArray(raw.dates) ? raw.dates : []),
    raw.date_of_birth,
    raw.issue_date,
    raw.expiry_date,
  ];
  const normalizedDates: string[] = [];
  for (const d of rawDates) {
    if (typeof d !== 'string') continue;
    const cleanedDate = cleanWhitespaceOnly(d, 64);
    if (!cleanedDate || isPlaceholderOrBlocked(cleanedDate)) continue;
    const conv = convertEasternArabicDigitsChecked(cleanedDate);
    if (!conv.integrityOk) {
      warnings.push(`Date digit check warning: ${conv.reason ?? 'digit mismatch'}.`);
    }
    normalizedDates.push(conv.converted);
  }

  // 5. Passport MRZ cross-check: ONLY for passports where BOTH real TD3 MRZ lines pass ICAO format & check-digit validation
  const mrzDoc =
    idType === 'passport' && isValidPassportMrzLine1(raw.mrz_line1)
      ? extractMrzDocumentNumber(raw)
      : '';
  const printedComparable = normalizeIdForComparison(idNumber);
  const mrzComparable = normalizeIdForComparison(mrzDoc);
  const hasMrzDisagreement = Boolean(
    idType === 'passport' &&
      idNumber &&
      mrzDoc &&
      printedComparable &&
      mrzComparable &&
      printedComparable !== mrzComparable
  );

  if (hasMrzDisagreement) {
    warnings.push(`Printed ID (${idNumber}) disagrees with MRZ (${mrzDoc})`);
  }

  if (confidence !== null && confidence < 0.65) {
    warnings.push(`Low OCR confidence (${Math.round(confidence * 100)}%) — please review.`);
  }

  const unclearFields = Array.from(modelUnclearSet);
  const needsReview =
    unclearFields.length > 0 || unknownNationality || hasMrzDisagreement || warnings.length > 0;

  return {
    pageNumber,
    ...(isArabicDocument ? { isArabicDocument: true } : {}),
    name: resolvedName,
    ...(extraScriptName ? { originalScriptName: extraScriptName } : {}),
    idNumber,
    idType,
    nationality: resolvedNationality,
    ...(extraScriptNationality ? { originalScriptNationality: extraScriptNationality } : {}),
    ...(normalizedDates.length > 0 ? { dates: normalizedDates } : {}),
    ...(hasMrzDisagreement ? { mrzMismatch: true, mrzDocumentNumber: mrzDoc } : {}),
    ...(needsReview ? { needsReview: true } : {}),
    ...(unclearFields.length > 0 ? { unclearFields } : {}),
    ...(unknownNationality ? { unknownNationality: true } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
    confidence,
  };
}
