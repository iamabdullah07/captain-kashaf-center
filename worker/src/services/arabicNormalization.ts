const ARABIC_SCRIPT_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const NON_LATIN_SCRIPT_RE =
  /[\u0370-\u03FF\u0400-\u04FF\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u0900-\u097F\u0980-\u09FF\u0A00-\u0D7F\u0D80-\u109F\u1200-\u137F\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const ARABIC_DIACRITICS_RE = /[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
const EASTERN_ARABIC_DIGITS_RE = /[\u0660-\u0669\u06F0-\u06F9\u09E6-\u09EF\u0966-\u096F]/;
const BIDI_CONTROL_RE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

export function containsArabicScript(value: string): boolean {
  return ARABIC_SCRIPT_RE.test(value);
}

export function containsNonLatinScript(value: string): boolean {
  return NON_LATIN_SCRIPT_RE.test(value);
}

export function stripLatinDiacritics(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC');
}

export function containsEasternArabicDigits(value: string): boolean {
  return EASTERN_ARABIC_DIGITS_RE.test(value);
}

export function stripBidiControlChars(value: string): string {
  return value.replace(BIDI_CONTROL_RE, '');
}

/**
 * Converts Eastern Arabic (٠-٩), Persian/Urdu (۰-۹), Bengali (০-৯), and Devanagari (०-९) digits into ASCII 0-9.
 */
export function normalizeEasternArabicDigits(input: string): string {
  return input
    .replace(/[\u0660-\u0669]/g, (ch) => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0))
    .replace(/[\u09E6-\u09EF]/g, (ch) => String(ch.charCodeAt(0) - 0x09e6))
    .replace(/[\u0966-\u096F]/g, (ch) => String(ch.charCodeAt(0) - 0x0966));
}

function extractDigitSequence(value: string): number[] {
  const digits: number[] = [];
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0x30 && code <= 0x39) {
      digits.push(code - 0x30);
    } else if (code >= 0x0660 && code <= 0x0669) {
      digits.push(code - 0x0660);
    } else if (code >= 0x06f0 && code <= 0x06f9) {
      digits.push(code - 0x06f0);
    } else if (code >= 0x09e6 && code <= 0x09ef) {
      digits.push(code - 0x09e6);
    } else if (code >= 0x0966 && code <= 0x096f) {
      digits.push(code - 0x0966);
    }
  }
  return digits;
}

/**
 * Verifies that a digit-converted string keeps exact character length, non-digit layout,
 * and identical left-to-right numeric digit sequence with zero unconverted Arabic digits.
 */
export function verifyDigitConversionIntegrity(
  original: string,
  converted: string
): { ok: boolean; reason?: string } {
  const cleanOriginal = stripBidiControlChars(original);
  if (cleanOriginal.length !== converted.length) {
    return {
      ok: false,
      reason: `Length changed during digit conversion (${cleanOriginal.length} -> ${converted.length})`,
    };
  }
  if (EASTERN_ARABIC_DIGITS_RE.test(converted)) {
    return { ok: false, reason: 'Converted value still contains non-ASCII digits' };
  }

  const origDigits = extractDigitSequence(cleanOriginal);
  const convDigits = extractDigitSequence(converted);
  if (
    origDigits.length !== convDigits.length ||
    origDigits.some((digit, idx) => digit !== convDigits[idx])
  ) {
    return { ok: false, reason: 'Digit order or count changed during conversion' };
  }

  for (let i = 0; i < cleanOriginal.length; i++) {
    const code = cleanOriginal.charCodeAt(i);
    const origIsDigit =
      (code >= 0x30 && code <= 0x39) ||
      (code >= 0x0660 && code <= 0x0669) ||
      (code >= 0x06f0 && code <= 0x06f9) ||
      (code >= 0x09e6 && code <= 0x09ef) ||
      (code >= 0x0966 && code <= 0x096f);
    const convIsDigit = converted.charCodeAt(i) >= 0x30 && converted.charCodeAt(i) <= 0x39;
    if (origIsDigit !== convIsDigit) {
      return { ok: false, reason: `Character position ${i} altered during conversion` };
    }
    if (!origIsDigit && cleanOriginal[i] !== converted[i]) {
      return { ok: false, reason: `Non-digit separator at index ${i} altered` };
    }
  }

  return { ok: true };
}

export interface DigitConversionResult {
  converted: string;
  changed: boolean;
  integrityOk: boolean;
  originalLength: number;
  convertedLength: number;
  reason?: string;
}

/**
 * Converts Eastern Arabic / Persian digits into ASCII 0-9 while verifying
 * exact string length and digit order preservation.
 */
export function convertEasternArabicDigitsChecked(input: string): DigitConversionResult {
  const cleanOriginal = stripBidiControlChars(input);
  const converted = normalizeEasternArabicDigits(cleanOriginal);
  const check = verifyDigitConversionIntegrity(cleanOriginal, converted);
  return {
    converted,
    changed: cleanOriginal !== converted,
    integrityOk: check.ok,
    originalLength: cleanOriginal.length,
    convertedLength: converted.length,
    ...(check.reason ? { reason: check.reason } : {}),
  };
}

/**
 * Normalizes Arabic text for fixed-dictionary lookups: removes tashkeel/tatweel,
 * unifies Alef/Ya/Ta-marbuta forms, removes punctuation, and collapses spaces.
 */
export function normalizeArabicKey(input: string): string {
  return stripBidiControlChars(input)
    .replace(ARABIC_DIACRITICS_RE, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ک/g, 'ك')
    .replace(/[یے]/g, 'ي')
    .replace(/[:.\-/\\()[\]{}،؛؟!@#$%^&*_+="']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface CountryDictionarySpec {
  readonly country: string;
  readonly arabic: ReadonlyArray<string>;
  readonly english: ReadonlyArray<string>;
}

/**
 * Fixed master lookup table covering UN / ISO countries & territories.
 * Always maps to the canonical English country name (never demonyms).
 */
const COUNTRY_SPECS: ReadonlyArray<CountryDictionarySpec> = [
  // South Asia
  {
    country: 'Pakistan',
    arabic: [
      'باكستان',
      'الباكستان',
      'جمهورية باكستان الإسلامية',
      'باكستاني',
      'باكستانية',
      'الباكستاني',
      'الباكستانية',
      'البكستاني',
      'البكستانية',
      'بكستان',
      'بكستاني',
    ],
    english: ['Pakistan', 'Pakistani', 'PK', 'PAK'],
  },
  {
    country: 'India',
    arabic: ['الهند', 'هند', 'جمهورية الهند', 'هندي', 'هندية', 'الهندي', 'الهندية'],
    english: ['India', 'Indian', 'IND'],
  },
  {
    country: 'Bangladesh',
    arabic: [
      'بنجلاديش',
      'بنغلاديش',
      'بنقلاديش',
      'بنجلادش',
      'بنغلادش',
      'جمهورية بنغلاديش',
      'جمهورية بنغلاديش الشعبية',
      'بنغلاديشي',
      'بنغلاديشية',
      'بنجلاديشي',
      'بنجلاديشية',
      'بنقلاديشي',
      'بنقلاديشية',
      'بنغالي',
      'بنغالية',
      'بنجالي',
      'بنجالية',
    ],
    english: ['Bangladesh', 'Bangladeshi', 'Bengali', 'BGD'],
  },
  {
    country: 'Nepal',
    arabic: ['نيبال', 'النيبال', 'جمهورية نيبال', 'نيبالي', 'نيبالية', 'النيبالي', 'النيبالية'],
    english: ['Nepal', 'Nepali', 'Nepalese', 'NPL'],
  },
  {
    country: 'Sri Lanka',
    arabic: [
      'سريلانكا',
      'سري لانكا',
      'سيريلانكا',
      'سريلانكي',
      'سريلانكية',
      'سيريلانكي',
      'سيريلانكية',
    ],
    english: ['Sri Lanka', 'Sri Lankan', 'LKA'],
  },
  {
    country: 'Afghanistan',
    arabic: ['أفغانستان', 'افغانستان', 'أفغاني', 'أفغانية', 'افغاني', 'افغانية'],
    english: ['Afghanistan', 'Afghan', 'AFG'],
  },
  {
    country: 'Bhutan',
    arabic: ['بوتان', 'بوتاني', 'بوتانية'],
    english: ['Bhutan', 'Bhutanese'],
  },
  {
    country: 'Maldives',
    arabic: ['المالديف', 'جزر المالديف', 'مالديفي', 'مالديفية'],
    english: ['Maldives', 'Maldivian'],
  },

  // Saudi, GCC & Middle East
  {
    country: 'Saudi Arabia',
    arabic: [
      'السعودية',
      'المملكة العربية السعودية',
      'سعودي',
      'سعودية',
      'عربي سعودي',
      'عربية سعودية',
      'سعودي الجنسية',
    ],
    english: ['Saudi Arabia', 'Saudi', 'Saudi Arabian', 'KSA'],
  },
  {
    country: 'United Arab Emirates',
    arabic: [
      'الإمارات',
      'الامارات',
      'الإمارات العربية المتحدة',
      'إماراتي',
      'إماراتية',
      'اماراتي',
      'اماراتية',
    ],
    english: ['United Arab Emirates', 'UAE', 'U.A.E.', 'Emirati'],
  },
  {
    country: 'Kuwait',
    arabic: ['الكويت', 'دولة الكويت', 'كويتي', 'كويتية'],
    english: ['Kuwait', 'Kuwaiti', 'KWT'],
  },
  {
    country: 'Qatar',
    arabic: ['قطر', 'دولة قطر', 'قطري', 'قطرية'],
    english: ['Qatar', 'Qatari', 'QAT'],
  },
  {
    country: 'Bahrain',
    arabic: ['البحرين', 'مملكة البحرين', 'بحريني', 'بحرينية'],
    english: ['Bahrain', 'Bahraini', 'BHR'],
  },
  {
    country: 'Oman',
    arabic: ['عمان', 'سلطنة عمان', 'عماني', 'عمانية'],
    english: ['Oman', 'Omani', 'OMN'],
  },
  {
    country: 'Yemen',
    arabic: ['اليمن', 'يمن', 'الجمهورية اليمنية', 'يمني', 'يمنية', 'اليماني'],
    english: ['Yemen', 'Yemeni', 'YEM'],
  },
  {
    country: 'Egypt',
    arabic: ['مصر', 'جمهورية مصر العربية', 'مصري', 'مصرية', 'المصري', 'المصرية'],
    english: ['Egypt', 'Egyptian', 'EGY'],
  },
  {
    country: 'Jordan',
    arabic: ['الأردن', 'الاردن', 'المملكة الأردنية الهاشمية', 'أردني', 'أردنية', 'اردني', 'اردنية'],
    english: ['Jordan', 'Jordanian', 'JOR'],
  },
  {
    country: 'Syria',
    arabic: ['سوريا', 'سورية', 'الجمهورية العربية السورية', 'سوري'],
    english: ['Syria', 'Syrian', 'Syrian Arab Republic', 'SYR'],
  },
  {
    country: 'Lebanon',
    arabic: ['لبنان', 'الجمهورية اللبنانية', 'لبناني', 'لبنانية'],
    english: ['Lebanon', 'Lebanese', 'LBN'],
  },
  {
    country: 'Palestine',
    arabic: ['فلسطين', 'دولة فلسطين', 'فلسطيني', 'فلسطينية'],
    english: ['Palestine', 'Palestinian', 'PSE'],
  },
  {
    country: 'Iraq',
    arabic: ['العراق', 'عراق', 'جمهورية العراق', 'عراقي', 'عراقية'],
    english: ['Iraq', 'Iraqi', 'IRQ'],
  },
  {
    country: 'Iran',
    arabic: ['إيران', 'ايران', 'إيراني', 'إيرانية', 'ايراني', 'ايرانية'],
    english: ['Iran', 'Iranian', 'IRN'],
  },
  {
    country: 'Turkey',
    arabic: ['تركيا', 'الجمهورية التركية', 'تركي', 'تركية'],
    english: ['Turkey', 'Turkiye', 'Türkiye', 'Turkish', 'TUR'],
  },
  {
    country: 'Israel',
    arabic: ['إسرائيل', 'اسرائيل', 'إسرائيلي', 'إسرائيلية'],
    english: ['Israel', 'Israeli'],
  },

  // Southeast & East Asia
  {
    country: 'Philippines',
    arabic: ['الفلبين', 'فلبين', 'جمهورية الفلبين', 'فلبيني', 'فلبينية', 'الفلبيني', 'الفلبينية'],
    english: ['Philippines', 'The Philippines', 'Philippine', 'Filipino', 'Filipina', 'PHL'],
  },
  {
    country: 'Indonesia',
    arabic: [
      'إندونيسيا',
      'أندونيسيا',
      'اندونيسيا',
      'إندونيسي',
      'إندونيسية',
      'أندونيسي',
      'أندونيسية',
      'اندونيسي',
    ],
    english: ['Indonesia', 'Indonesian', 'IDN'],
  },
  {
    country: 'Malaysia',
    arabic: ['ماليزيا', 'ماليزي', 'ماليزية'],
    english: ['Malaysia', 'Malaysian', 'MYS'],
  },
  {
    country: 'Singapore',
    arabic: ['سنغافورة', 'سنغافوري', 'سنغافورية'],
    english: ['Singapore', 'Singaporean'],
  },
  {
    country: 'Thailand',
    arabic: ['تايلاند', 'تايلند', 'تايلاندي', 'تايلاندية', 'تايلندي', 'تايلندية'],
    english: ['Thailand', 'Thai', 'THA'],
  },
  {
    country: 'Vietnam',
    arabic: ['فيتنام', 'فيتنامي', 'فيتنامية'],
    english: ['Vietnam', 'Viet Nam', 'Vietnamese', 'VNM'],
  },
  {
    country: 'Myanmar',
    arabic: ['ميانمار', 'مينمار', 'بورما', 'بورمي', 'بورمية', 'ميانماري', 'ميانمارية'],
    english: ['Myanmar', 'Burma', 'Burmese', 'Myanmarese', 'MMR'],
  },
  {
    country: 'Cambodia',
    arabic: ['كمبوديا', 'كمبودي', 'كمبودية'],
    english: ['Cambodia', 'Cambodian'],
  },
  {
    country: 'Laos',
    arabic: ['لاوس', 'لاوسي', 'لاوسية'],
    english: ['Laos', 'Lao', 'Laotian'],
  },
  {
    country: 'Brunei',
    arabic: ['بروناي', 'بروناي دار السلام', 'بروني', 'برونية'],
    english: ['Brunei', 'Brunei Darussalam', 'Bruneian'],
  },
  {
    country: 'Timor-Leste',
    arabic: ['تيمور الشرقية', 'تيمور ليشتي', 'تيموري'],
    english: ['Timor-Leste', 'East Timor', 'Timorese'],
  },
  {
    country: 'China',
    arabic: ['الصين', 'صين', 'جمهورية الصين الشعبية', 'صيني', 'صينية'],
    english: ['China', 'Chinese', 'CHN'],
  },
  {
    country: 'Taiwan',
    arabic: ['تايوان', 'تايواني', 'تايوانية'],
    english: ['Taiwan', 'Taiwanese', 'TWN'],
  },
  {
    country: 'Hong Kong',
    arabic: ['هونغ كونغ', 'هونج كونج'],
    english: ['Hong Kong', 'Hongkonger', 'HKG'],
  },
  {
    country: 'Macau',
    arabic: ['ماكاو'],
    english: ['Macau', 'Macao', 'Macanese'],
  },
  {
    country: 'Japan',
    arabic: ['اليابان', 'يابان', 'ياباني', 'يابانية'],
    english: ['Japan', 'Japanese', 'JPN'],
  },
  {
    country: 'South Korea',
    arabic: ['كوريا الجنوبية', 'جمهورية كوريا', 'كوريا', 'كوري', 'كورية', 'كوري جنوبي'],
    english: ['South Korea', 'Republic of Korea', 'Korea', 'South Korean', 'Korean', 'KOR'],
  },
  {
    country: 'North Korea',
    arabic: ['كوريا الشمالية', 'كوري شمالي'],
    english: ['North Korea', 'North Korean', 'PRK'],
  },
  {
    country: 'Mongolia',
    arabic: ['منغوليا', 'منغولي', 'منغولية'],
    english: ['Mongolia', 'Mongolian'],
  },

  // Central Asia & Caucasus
  {
    country: 'Uzbekistan',
    arabic: ['أوزبكستان', 'اوزبكستان', 'أوزبكي', 'أوزبكية', 'أوزبكستاني'],
    english: ['Uzbekistan', 'Uzbek', 'Uzbekistani', 'UZB'],
  },
  {
    country: 'Kazakhstan',
    arabic: ['كازاخستان', 'كازاخستاني', 'كازاخستانية', 'كازاخي'],
    english: ['Kazakhstan', 'Kazakh', 'Kazakhstani', 'KAZ'],
  },
  {
    country: 'Kyrgyzstan',
    arabic: ['قرغيزستان', 'قيرغيزستان', 'قرغيزي', 'قرغيزية', 'قيرغيزي'],
    english: ['Kyrgyzstan', 'Kyrgyz', 'Kyrgyzstani', 'KGZ'],
  },
  {
    country: 'Tajikistan',
    arabic: ['طاجيكستان', 'طاجيكي', 'طاجيكية', 'طاجيكستاني'],
    english: ['Tajikistan', 'Tajik', 'Tajikistani', 'TJK'],
  },
  {
    country: 'Turkmenistan',
    arabic: ['تركمانستان', 'تركمانستاني', 'تركماني'],
    english: ['Turkmenistan', 'Turkmen'],
  },
  {
    country: 'Azerbaijan',
    arabic: ['أذربيجان', 'اذربيجان', 'أذربيجاني', 'أذربيجانية', 'أذري'],
    english: ['Azerbaijan', 'Azerbaijani', 'Azeri'],
  },
  {
    country: 'Georgia',
    arabic: ['جورجيا', 'جورجي', 'جورجية'],
    english: ['Georgia', 'Georgian'],
  },
  {
    country: 'Armenia',
    arabic: ['أرمينيا', 'ارمينيا', 'أرميني', 'أرمينية'],
    english: ['Armenia', 'Armenian'],
  },

  // Africa
  {
    country: 'Sudan',
    arabic: ['السودان', 'سودان', 'جمهورية السودان', 'سوداني', 'سودانية'],
    english: ['Sudan', 'Sudanese', 'SDN'],
  },
  {
    country: 'South Sudan',
    arabic: ['جنوب السودان', 'سوداني جنوبي'],
    english: ['South Sudan', 'South Sudanese', 'SSD'],
  },
  {
    country: 'Ethiopia',
    arabic: ['إثيوبيا', 'أثيوبيا', 'اثيوبيا', 'الحبشة', 'إثيوبي', 'إثيوبية', 'أثيوبي', 'أثيوبية', 'اثيوبي'],
    english: ['Ethiopia', 'Ethiopian', 'ETH'],
  },
  {
    country: 'Eritrea',
    arabic: ['إريتريا', 'إرتريا', 'اريتريا', 'إريتري', 'إريترية', 'إرتري', 'إرترية', 'اريتري'],
    english: ['Eritrea', 'Eritrean', 'ERI'],
  },
  {
    country: 'Somalia',
    arabic: ['الصومال', 'صومال', 'صومالي', 'صومالية'],
    english: ['Somalia', 'Somali', 'Somalian', 'SOM'],
  },
  {
    country: 'Djibouti',
    arabic: ['جيبوتي', 'جيبوتية'],
    english: ['Djibouti', 'Djiboutian', 'DJI'],
  },
  {
    country: 'Kenya',
    arabic: ['كينيا', 'كيني', 'كينية'],
    english: ['Kenya', 'Kenyan', 'KEN'],
  },
  {
    country: 'Uganda',
    arabic: ['أوغندا', 'اوغندا', 'أوغندي', 'أوغندية', 'اوغندي'],
    english: ['Uganda', 'Ugandan', 'UGA'],
  },
  {
    country: 'Tanzania',
    arabic: ['تنزانيا', 'تنزاني', 'تنزانية'],
    english: ['Tanzania', 'Tanzanian', 'TZA'],
  },
  {
    country: 'Rwanda',
    arabic: ['رواندا', 'رواندي', 'رواندية'],
    english: ['Rwanda', 'Rwandan'],
  },
  {
    country: 'Burundi',
    arabic: ['بوروندي', 'بروندي'],
    english: ['Burundi', 'Burundian'],
  },
  {
    country: 'Nigeria',
    arabic: ['نيجيريا', 'نيجيري', 'نيجيرية'],
    english: ['Nigeria', 'Nigerian', 'NGA'],
  },
  {
    country: 'Ghana',
    arabic: ['غانا', 'غاني', 'غانية'],
    english: ['Ghana', 'Ghanaian', 'GHA'],
  },
  {
    country: 'Morocco',
    arabic: ['المغرب', 'مغرب', 'المملكة المغربية', 'مغربي', 'مغربية'],
    english: ['Morocco', 'Moroccan', 'MAR'],
  },
  {
    country: 'Tunisia',
    arabic: ['تونس', 'الجمهورية التونسية', 'تونسي', 'تونسية'],
    english: ['Tunisia', 'Tunisian', 'TUN'],
  },
  {
    country: 'Algeria',
    arabic: ['الجزائر', 'جزائر', 'الجمهورية الجزائرية', 'جزائري', 'جزائرية'],
    english: ['Algeria', 'Algerian', 'DZA'],
  },
  {
    country: 'Libya',
    arabic: ['ليبيا', 'ليبي', 'ليبية'],
    english: ['Libya', 'Libyan', 'LBY'],
  },
  {
    country: 'Mauritania',
    arabic: ['موريتانيا', 'موريتاني', 'موريتانية'],
    english: ['Mauritania', 'Mauritanian', 'MRT'],
  },
  {
    country: 'South Africa',
    arabic: ['جنوب أفريقيا', 'جنوب افريقيا', 'جنوب أفريقي', 'جنوب أفريقية'],
    english: ['South Africa', 'South African', 'ZAF'],
  },
  {
    country: 'Chad',
    arabic: ['تشاد', 'تشادي', 'تشادية'],
    english: ['Chad', 'Chadian', 'TCD'],
  },
  {
    country: 'Niger',
    arabic: ['النيجر', 'نيجر', 'نيجري', 'نيجرية'],
    english: ['Niger', 'Nigerien', 'NER'],
  },
  {
    country: 'Mali',
    arabic: ['مالي'],
    english: ['Mali', 'Malian', 'MLI'],
  },
  {
    country: 'Senegal',
    arabic: ['السنغال', 'سنغال', 'سنغالي', 'سنغالية'],
    english: ['Senegal', 'Senegalese', 'SEN'],
  },
  {
    country: 'Gambia',
    arabic: ['غامبيا', 'جامبيا', 'غامبي', 'جامبي', 'غامبية', 'جامبية'],
    english: ['Gambia', 'The Gambia', 'Gambian', 'GMB'],
  },
  {
    country: 'Guinea',
    arabic: ['غينيا', 'غيني', 'غينية'],
    english: ['Guinea', 'Guinean', 'GIN'],
  },
  {
    country: 'Guinea-Bissau',
    arabic: ['غينيا بيساو'],
    english: ['Guinea-Bissau', 'Bissau-Guinean'],
  },
  {
    country: 'Equatorial Guinea',
    arabic: ['غينيا الاستوائية'],
    english: ['Equatorial Guinea', 'Equatoguinean'],
  },
  {
    country: 'Sierra Leone',
    arabic: ['سيراليون', 'سيراليوني'],
    english: ['Sierra Leone', 'Sierra Leonean'],
  },
  {
    country: 'Liberia',
    arabic: ['ليبيريا', 'ليبيري'],
    english: ['Liberia', 'Liberian'],
  },
  {
    country: 'Ivory Coast',
    arabic: ['ساحل العاج', 'كوت ديفوار', 'إيفواري'],
    english: ['Ivory Coast', "Cote d'Ivoire", "Côte d'Ivoire", 'Ivorian'],
  },
  {
    country: 'Burkina Faso',
    arabic: ['بوركينا فاسو', 'بوركيني'],
    english: ['Burkina Faso', 'Burkinabe', 'Burkinabé'],
  },
  {
    country: 'Togo',
    arabic: ['توغو', 'توجو', 'توغولي'],
    english: ['Togo', 'Togolese'],
  },
  {
    country: 'Benin',
    arabic: ['بنين', 'بنيني'],
    english: ['Benin', 'Beninese'],
  },
  {
    country: 'Cameroon',
    arabic: ['الكاميرون', 'كاميرون', 'كاميروني', 'كاميرونية'],
    english: ['Cameroon', 'Cameroonian', 'CMR'],
  },
  {
    country: 'Central African Republic',
    arabic: ['أفريقيا الوسطى', 'جمهورية أفريقيا الوسطى'],
    english: ['Central African Republic', 'Central African'],
  },
  {
    country: 'Congo',
    arabic: ['الكونغو', 'جمهورية الكونغو', 'كونغولي'],
    english: ['Congo', 'Republic of the Congo', 'Congolese'],
  },
  {
    country: 'Democratic Republic of the Congo',
    arabic: ['الكونغو الديمقراطية', 'جمهورية الكونغو الديمقراطية'],
    english: ['Democratic Republic of the Congo', 'DR Congo', 'DRC'],
  },
  {
    country: 'Gabon',
    arabic: ['الغابون', 'غابون', 'غابوني'],
    english: ['Gabon', 'Gabonese'],
  },
  {
    country: 'Angola',
    arabic: ['أنغولا', 'انغولا', 'أنجولا', 'أنغولي'],
    english: ['Angola', 'Angolan'],
  },
  {
    country: 'Zambia',
    arabic: ['زامبيا', 'زامبي'],
    english: ['Zambia', 'Zambian'],
  },
  {
    country: 'Zimbabwe',
    arabic: ['زيمبابوي', 'زيمبابوي الجنسية'],
    english: ['Zimbabwe', 'Zimbabwean'],
  },
  {
    country: 'Malawi',
    arabic: ['مالاوي', 'ملاوي'],
    english: ['Malawi', 'Malawian'],
  },
  {
    country: 'Mozambique',
    arabic: ['موزمبيق', 'موزمبيقي'],
    english: ['Mozambique', 'Mozambican'],
  },
  {
    country: 'Madagascar',
    arabic: ['مدغشقر', 'مدغشقري'],
    english: ['Madagascar', 'Malagasy'],
  },
  {
    country: 'Mauritius',
    arabic: ['موريشيوس', 'موريشيوسي'],
    english: ['Mauritius', 'Mauritian'],
  },
  {
    country: 'Comoros',
    arabic: ['جزر القمر', 'القمر', 'قمري', 'قمرية'],
    english: ['Comoros', 'Comorian'],
  },
  {
    country: 'Seychelles',
    arabic: ['سيشل', 'سيشلي'],
    english: ['Seychelles', 'Seychellois'],
  },
  {
    country: 'Cape Verde',
    arabic: ['الرأس الأخضر', 'كاب فيردي'],
    english: ['Cape Verde', 'Cabo Verde', 'Cape Verdean'],
  },
  {
    country: 'Sao Tome and Principe',
    arabic: ['ساو تومي وبرينسيب'],
    english: ['Sao Tome and Principe', 'São Tomé and Príncipe'],
  },
  {
    country: 'Namibia',
    arabic: ['ناميبيا', 'ناميبي'],
    english: ['Namibia', 'Namibian'],
  },
  {
    country: 'Botswana',
    arabic: ['بوتسوانا', 'بوتسواني'],
    english: ['Botswana', 'Motswana', 'Batswana'],
  },
  {
    country: 'Lesotho',
    arabic: ['ليسوتو', 'ليسوتي'],
    english: ['Lesotho', 'Basotho'],
  },
  {
    country: 'Eswatini',
    arabic: ['إسواتيني', 'اسواتيني', 'سوازيلاند'],
    english: ['Eswatini', 'Swaziland', 'Swazi'],
  },

  // Europe
  {
    country: 'United Kingdom',
    arabic: [
      'بريطانيا',
      'المملكة المتحدة',
      'إنجلترا',
      'انجلترا',
      'بريطاني',
      'بريطانية',
      'إنجليزي',
      'إنجليزية',
    ],
    english: ['United Kingdom', 'UK', 'U.K.', 'Great Britain', 'Britain', 'British', 'English', 'GBR'],
  },
  {
    country: 'Ireland',
    arabic: ['أيرلندا', 'ايرلندا', 'أيرلندي', 'أيرلندية'],
    english: ['Ireland', 'Irish', 'IRL'],
  },
  {
    country: 'France',
    arabic: ['فرنسا', 'فرنسي', 'فرنسية'],
    english: ['France', 'French', 'FRA'],
  },
  {
    country: 'Germany',
    arabic: ['ألمانيا', 'المانيا', 'ألماني', 'ألمانية', 'الماني'],
    english: ['Germany', 'German', 'DEU'],
  },
  {
    country: 'Italy',
    arabic: ['إيطاليا', 'ايطاليا', 'إيطالي', 'إيطالية'],
    english: ['Italy', 'Italian', 'ITA'],
  },
  {
    country: 'Spain',
    arabic: ['إسبانيا', 'اسبانيا', 'إسباني', 'إسبانية'],
    english: ['Spain', 'Spanish', 'ESP'],
  },
  {
    country: 'Portugal',
    arabic: ['البرتغال', 'برتغال', 'برتغالي', 'برتغالية'],
    english: ['Portugal', 'Portuguese', 'PRT'],
  },
  {
    country: 'Netherlands',
    arabic: ['هولندا', 'هولندي', 'هولندية'],
    english: ['Netherlands', 'The Netherlands', 'Holland', 'Dutch', 'NLD'],
  },
  {
    country: 'Belgium',
    arabic: ['بلجيكا', 'بلجيكي', 'بلجيكية'],
    english: ['Belgium', 'Belgian', 'BEL'],
  },
  {
    country: 'Luxembourg',
    arabic: ['لوكسمبورغ', 'لوكسمبورج'],
    english: ['Luxembourg', 'Luxembourgish'],
  },
  {
    country: 'Switzerland',
    arabic: ['سويسرا', 'سويسري', 'سويسرية'],
    english: ['Switzerland', 'Swiss', 'CHE'],
  },
  {
    country: 'Austria',
    arabic: ['النمسا', 'نمساوي', 'نمساوية'],
    english: ['Austria', 'Austrian', 'AUT'],
  },
  {
    country: 'Poland',
    arabic: ['بولندا', 'بولندي', 'بولندية'],
    english: ['Poland', 'Polish', 'POL'],
  },
  {
    country: 'Czech Republic',
    arabic: ['التشيك', 'جمهورية التشيك', 'تشيكي', 'تشيكية'],
    english: ['Czech Republic', 'Czechia', 'Czech', 'CZE'],
  },
  {
    country: 'Slovakia',
    arabic: ['سلوفاكيا', 'سلوفاكي'],
    english: ['Slovakia', 'Slovak'],
  },
  {
    country: 'Hungary',
    arabic: ['المجر', 'هنغاريا', 'مجري', 'هنغاري'],
    english: ['Hungary', 'Hungarian'],
  },
  {
    country: 'Romania',
    arabic: ['رومانيا', 'روماني', 'رومانية'],
    english: ['Romania', 'Romanian', 'ROU'],
  },
  {
    country: 'Bulgaria',
    arabic: ['بلغاريا', 'بلغاري', 'بلغارية'],
    english: ['Bulgaria', 'Bulgarian'],
  },
  {
    country: 'Greece',
    arabic: ['اليونان', 'يوناني', 'يونانية'],
    english: ['Greece', 'Greek', 'GRC'],
  },
  {
    country: 'Cyprus',
    arabic: ['قبرص', 'قبرصي', 'قبرصية'],
    english: ['Cyprus', 'Cypriot'],
  },
  {
    country: 'Malta',
    arabic: ['مالطا', 'مالطي', 'مالطية'],
    english: ['Malta', 'Maltese'],
  },
  {
    country: 'Sweden',
    arabic: ['السويد', 'سويدي', 'سويدية'],
    english: ['Sweden', 'Swedish', 'SWE'],
  },
  {
    country: 'Norway',
    arabic: ['النرويج', 'نرويجي', 'نرويجية'],
    english: ['Norway', 'Norwegian', 'NOR'],
  },
  {
    country: 'Denmark',
    arabic: ['الدنمارك', 'دنماركي', 'دنماركية'],
    english: ['Denmark', 'Danish', 'DNK'],
  },
  {
    country: 'Finland',
    arabic: ['فنلندا', 'فنلندي', 'فنلندية'],
    english: ['Finland', 'Finnish', 'FIN'],
  },
  {
    country: 'Iceland',
    arabic: ['أيسلندا', 'ايسلندا', 'أيسلندي'],
    english: ['Iceland', 'Icelandic'],
  },
  {
    country: 'Russia',
    arabic: ['روسيا', 'الاتحاد الروسي', 'روسي', 'روسية'],
    english: ['Russia', 'Russian Federation', 'Russian', 'RUS'],
  },
  {
    country: 'Ukraine',
    arabic: ['أوكرانيا', 'اوكرانيا', 'أوكراني', 'أوكرانية'],
    english: ['Ukraine', 'Ukrainian', 'UKR'],
  },
  {
    country: 'Belarus',
    arabic: ['بيلاروسيا', 'روسيا البيضاء', 'بيلاروسي'],
    english: ['Belarus', 'Belarusian'],
  },
  {
    country: 'Moldova',
    arabic: ['مولدوفا', 'مولدوفي'],
    english: ['Moldova', 'Moldovan'],
  },
  {
    country: 'Lithuania',
    arabic: ['ليتوانيا', 'ليتواني'],
    english: ['Lithuania', 'Lithuanian'],
  },
  {
    country: 'Latvia',
    arabic: ['لاتفيا', 'لاتفي'],
    english: ['Latvia', 'Latvian'],
  },
  {
    country: 'Estonia',
    arabic: ['إستونيا', 'استونيا', 'إستوني'],
    english: ['Estonia', 'Estonian'],
  },
  {
    country: 'Croatia',
    arabic: ['كرواتيا', 'كرواتي', 'كرواتية'],
    english: ['Croatia', 'Croatian'],
  },
  {
    country: 'Serbia',
    arabic: ['صربيا', 'صربي', 'صربية'],
    english: ['Serbia', 'Serbian'],
  },
  {
    country: 'Bosnia and Herzegovina',
    arabic: ['البوسنة', 'البوسنة والهرسك', 'بوسني', 'بوسنية'],
    english: ['Bosnia and Herzegovina', 'Bosnia', 'Bosnian'],
  },
  {
    country: 'Slovenia',
    arabic: ['سلوفينيا', 'سلوفيني'],
    english: ['Slovenia', 'Slovenian', 'Slovene'],
  },
  {
    country: 'Montenegro',
    arabic: ['الجبل الأسود', 'مونتينيغرو'],
    english: ['Montenegro', 'Montenegrin'],
  },
  {
    country: 'North Macedonia',
    arabic: ['مقدونيا', 'مقدونيا الشمالية', 'مقدوني'],
    english: ['North Macedonia', 'Macedonia', 'Macedonian'],
  },
  {
    country: 'Albania',
    arabic: ['ألبانيا', 'البانيا', 'ألباني', 'ألبانية'],
    english: ['Albania', 'Albanian'],
  },
  {
    country: 'Kosovo',
    arabic: ['كوسوفو', 'كوسوفي'],
    english: ['Kosovo', 'Kosovar'],
  },
  {
    country: 'Andorra',
    arabic: ['أندورا', 'اندورا'],
    english: ['Andorra', 'Andorran'],
  },
  {
    country: 'Monaco',
    arabic: ['موناكو'],
    english: ['Monaco', 'Monégasque', 'Monegasque'],
  },
  {
    country: 'Liechtenstein',
    arabic: ['ليختنشتاين'],
    english: ['Liechtenstein'],
  },
  {
    country: 'San Marino',
    arabic: ['سان مارينو'],
    english: ['San Marino', 'Sammarinese'],
  },
  {
    country: 'Vatican City',
    arabic: ['الفاتيكان', 'مدينة الفاتيكان'],
    english: ['Vatican City', 'Holy See'],
  },

  // Americas
  {
    country: 'United States',
    arabic: [
      'أمريكا',
      'امريكا',
      'الولايات المتحدة',
      'الولايات المتحدة الأمريكية',
      'أمريكي',
      'أمريكية',
      'امريكي',
    ],
    english: ['United States', 'United States of America', 'USA', 'U.S.A.', 'US', 'American'],
  },
  {
    country: 'Canada',
    arabic: ['كندا', 'كندي', 'كندية'],
    english: ['Canada', 'Canadian', 'CAN'],
  },
  {
    country: 'Mexico',
    arabic: ['المكسيك', 'مكسيك', 'مكسيكي', 'مكسيكية'],
    english: ['Mexico', 'Mexican', 'MEX'],
  },
  {
    country: 'Brazil',
    arabic: ['البرازيل', 'برازيل', 'برازيلي', 'برازيلية'],
    english: ['Brazil', 'Brazilian', 'BRA'],
  },
  {
    country: 'Argentina',
    arabic: ['الأرجنتين', 'الارجنتين', 'أرجنتيني', 'أرجنتينية', 'ارجنتيني'],
    english: ['Argentina', 'Argentine', 'Argentinian', 'ARG'],
  },
  {
    country: 'Chile',
    arabic: ['تشيلي', 'شيلي'],
    english: ['Chile', 'Chilean'],
  },
  {
    country: 'Colombia',
    arabic: ['كولومبيا', 'كولومبي', 'كولومبية'],
    english: ['Colombia', 'Colombian'],
  },
  {
    country: 'Peru',
    arabic: ['بيرو', 'البيرو', 'بيروفي'],
    english: ['Peru', 'Peruvian'],
  },
  {
    country: 'Venezuela',
    arabic: ['فنزويلا', 'فنزويلي', 'فنزويلية'],
    english: ['Venezuela', 'Venezuelan'],
  },
  {
    country: 'Ecuador',
    arabic: ['الإكوادور', 'الاكوادور', 'إكوادوري'],
    english: ['Ecuador', 'Ecuadorian'],
  },
  {
    country: 'Bolivia',
    arabic: ['بوليفيا', 'بوليفي'],
    english: ['Bolivia', 'Bolivian'],
  },
  {
    country: 'Paraguay',
    arabic: ['باراغواي', 'باراجواي'],
    english: ['Paraguay', 'Paraguayan'],
  },
  {
    country: 'Uruguay',
    arabic: ['أوروغواي', 'اوروغواي', 'أوروغوياني'],
    english: ['Uruguay', 'Uruguayan'],
  },
  {
    country: 'Guyana',
    arabic: ['غيانا', 'جويانا'],
    english: ['Guyana', 'Guyanese'],
  },
  {
    country: 'Suriname',
    arabic: ['سورينام'],
    english: ['Suriname', 'Surinamese'],
  },
  {
    country: 'Cuba',
    arabic: ['كوبا', 'كوبي', 'كوبية'],
    english: ['Cuba', 'Cuban'],
  },
  {
    country: 'Dominican Republic',
    arabic: ['الدومينيكان', 'جمهورية الدومينيكان', 'دومينيكاني'],
    english: ['Dominican Republic', 'Dominican'],
  },
  {
    country: 'Haiti',
    arabic: ['هايتي'],
    english: ['Haiti', 'Haitian'],
  },
  {
    country: 'Jamaica',
    arabic: ['جامايكا', 'جامايكي'],
    english: ['Jamaica', 'Jamaican'],
  },
  {
    country: 'Trinidad and Tobago',
    arabic: ['ترينيداد وتوباغو', 'ترينيداد'],
    english: ['Trinidad and Tobago', 'Trinidadian'],
  },
  {
    country: 'Bahamas',
    arabic: ['الباهاما', 'جزر الباهاما'],
    english: ['Bahamas', 'The Bahamas', 'Bahamian'],
  },
  {
    country: 'Barbados',
    arabic: ['باربادوس'],
    english: ['Barbados', 'Barbadian'],
  },
  {
    country: 'Belize',
    arabic: ['بليز'],
    english: ['Belize', 'Belizean'],
  },
  {
    country: 'Costa Rica',
    arabic: ['كوستاريكا', 'كوستاريكي'],
    english: ['Costa Rica', 'Costa Rican'],
  },
  {
    country: 'Panama',
    arabic: ['بنما', 'بنمي'],
    english: ['Panama', 'Panamanian'],
  },
  {
    country: 'Guatemala',
    arabic: ['غواتيمالا', 'جواتيمالا', 'غواتيمالي'],
    english: ['Guatemala', 'Guatemalan'],
  },
  {
    country: 'Honduras',
    arabic: ['هندوراس', 'هندوراسي'],
    english: ['Honduras', 'Honduran'],
  },
  {
    country: 'El Salvador',
    arabic: ['السلفادور', 'سلفادوري'],
    english: ['El Salvador', 'Salvadoran'],
  },
  {
    country: 'Nicaragua',
    arabic: ['نيكاراغوا', 'نيكاراغوي'],
    english: ['Nicaragua', 'Nicaraguan'],
  },
  {
    country: 'Antigua and Barbuda',
    arabic: ['أنتيغوا وباربودا'],
    english: ['Antigua and Barbuda'],
  },
  {
    country: 'Dominica',
    arabic: ['دومينيكا'],
    english: ['Dominica'],
  },
  {
    country: 'Grenada',
    arabic: ['غرينادا'],
    english: ['Grenada', 'Grenadian'],
  },
  {
    country: 'Saint Kitts and Nevis',
    arabic: ['سانت كيتس ونيفيس'],
    english: ['Saint Kitts and Nevis'],
  },
  {
    country: 'Saint Lucia',
    arabic: ['سانت لوسيا'],
    english: ['Saint Lucia', 'Saint Lucian'],
  },
  {
    country: 'Saint Vincent and the Grenadines',
    arabic: ['سانت فنسنت والغرينادين'],
    english: ['Saint Vincent and the Grenadines'],
  },

  // Oceania
  {
    country: 'Australia',
    arabic: ['أستراليا', 'استراليا', 'أسترالي', 'أسترالية', 'استرالي'],
    english: ['Australia', 'Australian', 'AUS'],
  },
  {
    country: 'New Zealand',
    arabic: ['نيوزيلندا', 'نيوزيلندي', 'نيوزيلندية'],
    english: ['New Zealand', 'New Zealander', 'NZL'],
  },
  {
    country: 'Fiji',
    arabic: ['فيجي'],
    english: ['Fiji', 'Fijian'],
  },
  {
    country: 'Papua New Guinea',
    arabic: ['بابوا غينيا الجديدة'],
    english: ['Papua New Guinea', 'Papua New Guinean'],
  },
  {
    country: 'Samoa',
    arabic: ['ساموا'],
    english: ['Samoa', 'Samoan'],
  },
  {
    country: 'Tonga',
    arabic: ['تونغا'],
    english: ['Tonga', 'Tongan'],
  },
  {
    country: 'Solomon Islands',
    arabic: ['جزر سليمان'],
    english: ['Solomon Islands'],
  },
  {
    country: 'Vanuatu',
    arabic: ['فانواتو'],
    english: ['Vanuatu', 'Ni-Vanuatu'],
  },
  {
    country: 'Kiribati',
    arabic: ['كيريباتي'],
    english: ['Kiribati'],
  },
  {
    country: 'Micronesia',
    arabic: ['ميكرونيسيا'],
    english: ['Micronesia', 'Micronesian'],
  },
  {
    country: 'Marshall Islands',
    arabic: ['جزر مارشال'],
    english: ['Marshall Islands'],
  },
  {
    country: 'Palau',
    arabic: ['بالاو'],
    english: ['Palau', 'Palauan'],
  },
  {
    country: 'Nauru',
    arabic: ['ناورو'],
    english: ['Nauru', 'Nauruan'],
  },
  {
    country: 'Tuvalu',
    arabic: ['توفالو'],
    english: ['Tuvalu', 'Tuvaluan'],
  },
];

const ARABIC_COUNTRY_MAP = new Map<string, string>();
const ENGLISH_COUNTRY_MAP = new Map<string, string>();

for (const spec of COUNTRY_SPECS) {
  for (const arForm of spec.arabic) {
    const key = normalizeArabicKey(arForm);
    if (key && !ARABIC_COUNTRY_MAP.has(key)) {
      ARABIC_COUNTRY_MAP.set(key, spec.country);
    }
  }
  for (const enForm of spec.english) {
    const key = enForm.trim().toUpperCase().replace(/\s+/g, ' ');
    if (key && !ENGLISH_COUNTRY_MAP.has(key)) {
      ENGLISH_COUNTRY_MAP.set(key, spec.country);
    }
  }
}

export const FIXED_COUNTRY_COUNT = COUNTRY_SPECS.length;

const ARABIC_NATIONALITY_DISTRACTORS = new Set<string>(
  [
    'الرياض',
    'جدة',
    'الدمام',
    'مكة',
    'مكة المكرمة',
    'المدينة',
    'المدينة المنورة',
    'الخبر',
    'تبوك',
    'أبها',
    'الطائف',
    'القصيم',
    'حائل',
    'جازان',
    'نجران',
    'الجبيل',
    'ينبع',
    'الإسلام',
    'مسلم',
    'غير مسلم',
    'مسيحي',
    'هندوسي',
    'غير سعودي',
    'مقيم',
    'إقامة',
    'هوية مقيم',
    'الهوية الوطنية',
    'جواز سفر',
    'غير محدد',
    'غير معروف',
    'لا يوجد',
  ].map((s) => normalizeArabicKey(s))
);

export const LATIN_NON_NATIONALITY_DISTRACTORS = new Set<string>([
  'RIYADH',
  'AL RIYADH',
  'AL-RIYADH',
  'JEDDAH',
  'DAMMAM',
  'MAKKAH',
  'MAKKAH AL MUKARRAMAH',
  'MECCA',
  'MADINAH',
  'AL MADINAH',
  'AL-MADINAH',
  'MEDINA',
  'KHOBAR',
  'AL KHOBAR',
  'AL-KHOBAR',
  'TABUK',
  'ABHA',
  'TAIF',
  'QASSIM',
  'HAIL',
  'JAZAN',
  'NAJRAN',
  'JUBAIL',
  'AL JUBAIL',
  'YANBU',
  'ISLAM',
  'MUSLIM',
  'NON MUSLIM',
  'CHRISTIAN',
  'HINDU',
  'MOI',
  'IQAMA',
  'PASSPORT',
  'VISA',
  'RESIDENT',
  'RESIDENT IDENTITY',
  'NATIONALITY',
  'COUNTRY',
  'NON SAUDI',
  'NON-SAUDI',
  'CONSTRUCTOR',
  'PROTO',
  'PROTOTYPE',
  'TOSTRING',
  'VALUEOF',
]);

export const ARABIC_NAME_BOILERPLATE = new Set<string>(
  [
    'المملكة العربية السعودية',
    'وزارة الداخلية',
    'المديرية العامة للجوازات',
    'الجوازات',
    'هوية مقيم',
    'الهوية الوطنية',
    'بطاقة الأحوال المدنية',
    'إقامة',
    'رقم الإقامة',
    'جواز سفر',
    'تأشيرة',
    'الإسلام',
    'مسلم',
    'غير مسلم',
    'مسيحي',
    'هندوسي',
    'الديانة',
    'المهنة',
    'صاحب العمل',
    'الكفيل',
    'اسم الكفيل',
    'مكان الإصدار',
    'مكان الميلاد',
    'تاريخ الميلاد',
    'تاريخ الانتهاء',
    'الجنسية',
    'الاسم',
    'الاسم الكامل',
    'غير محدد',
    'غير معروف',
    'لا يوجد',
  ].map((s) => normalizeArabicKey(s))
);

export const LATIN_NAME_BOILERPLATE = new Set<string>([
  'KINGDOM OF SAUDI ARABIA',
  'MINISTRY OF INTERIOR',
  'GENERAL DIRECTORATE OF PASSPORTS',
  'RESIDENT IDENTITY',
  'IDENTITY CARD',
  'NATIONAL IDENTITY',
  'NATIONAL ID',
  'IQAMA',
  'PASSPORT',
  'VISA',
  'ISLAM',
  'MUSLIM',
  'NON MUSLIM',
  'CHRISTIAN',
  'HINDU',
  'RELIGION',
  'OCCUPATION',
  'PROFESSION',
  'SPONSOR',
  'EMPLOYER',
  'DATE OF BIRTH',
  'DATE OF ISSUE',
  'DATE OF EXPIRY',
  'PLACE OF ISSUE',
  'PLACE OF BIRTH',
  'NATIONALITY',
  'FULL NAME',
  'NAME',
  'MUQEEM',
  'ABSHER',
  'QIWA',
  'TAWAKKALNA',
  'MINISTRY OF HUMAN RESOURCES',
]);

export type ArabicCountryLookupResult =
  | { matched: true; country: string; originalArabic: string }
  | { matched: false; isDistractor: boolean; originalArabic: string };

/**
 * Resolves an Arabic nationality/country string using ONLY the fixed country lookup table.
 * Never guesses: unknown Arabic entries return matched=false with the cleaned Arabic string.
 */
export function lookupArabicCountryName(raw: string): ArabicCountryLookupResult {
  const bounded = stripBidiControlChars(raw).slice(0, 256).trim();
  const stripped = bounded
    .replace(/^(?:الجنسية|جنسية|البلد|الدولة)\s*[:：-]+\s*/i, '')
    .trim();

  if (!stripped || !containsArabicScript(stripped)) {
    return { matched: false, isDistractor: false, originalArabic: '' };
  }

  const segments = stripped
    .split(/[/|,،؛]+/)
    .map((s) => ({
      rawSeg: s.replace(/^(?:الجنسية|جنسية|البلد|الدولة)\s*[:：-]*\s*/i, '').trim(),
      norm: normalizeArabicKey(s),
    }))
    .filter((item) => Boolean(item.norm));

  let firstUnknownArabic = '';

  for (const { rawSeg, norm } of segments) {
    const cleaned = norm.replace(/^(?:الجنسيه|جنسيه|الجنس|البلد|الدوله)\s+/, '').trim();
    if (!cleaned) continue;
    if (cleaned.startsWith('غير ') || ARABIC_NATIONALITY_DISTRACTORS.has(cleaned)) {
      continue;
    }

    const direct = ARABIC_COUNTRY_MAP.get(cleaned);
    if (direct) {
      return {
        matched: true,
        country: direct,
        originalArabic: rawSeg || stripped,
      };
    }

    if (!firstUnknownArabic && containsArabicScript(rawSeg)) {
      firstUnknownArabic = rawSeg;
    }
  }

  if (!firstUnknownArabic) {
    return { matched: false, isDistractor: true, originalArabic: '' };
  }
  return { matched: false, isDistractor: false, originalArabic: firstUnknownArabic };
}

/**
 * Looks up an English country name or demonym in the fixed table, returning
 * the canonical English country name (e.g. "Indian" -> "India").
 */
export function lookupEnglishCountryName(raw: string): string | null {
  const cleaned = stripBidiControlChars(raw)
    .slice(0, 256)
    .replace(/^(?:NATIONALITY|NAT|COUNTRY)\s*[:：-]+\s*/i, '')
    .trim();
  if (!cleaned) return null;

  const segments = cleaned
    .split(/[/|,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const seg of segments) {
    const key = seg.toUpperCase().replace(/\s+/g, ' ');
    if (LATIN_NON_NATIONALITY_DISTRACTORS.has(key)) continue;
    const mapped = ENGLISH_COUNTRY_MAP.get(key);
    if (mapped) return mapped;
  }

  return null;
}

/**
 * Backwards-compatible wrapper returning English country name (never demonym) for Arabic nationality inputs.
 */
export function lookupArabicNationalityDemonym(raw: string): string | null {
  const res = lookupArabicCountryName(raw);
  return res.matched ? res.country : null;
}

const COMPOUND_ARABIC_NAMES_LIST: ReadonlyArray<readonly [string, string]> = [
  ['عبد الله', 'Abdullah'],
  ['عبد الرحمن', 'Abdul Rahman'],
  ['عبد الرحمان', 'Abdul Rahman'],
  ['عبد العزيز', 'Abdul Aziz'],
  ['عبد الرحيم', 'Abdul Rahim'],
  ['عبد الكريم', 'Abdul Karim'],
  ['عبد الرزاق', 'Abdul Razzaq'],
  ['عبد المجيد', 'Abdul Majeed'],
  ['عبد القادر', 'Abdul Qadir'],
  ['عبد الوهاب', 'Abdul Wahab'],
  ['عبد السلام', 'Abdul Salam'],
  ['عبد الغفار', 'Abdul Ghaffar'],
  ['عبد الغفور', 'Abdul Ghafoor'],
  ['عبد الستار', 'Abdul Sattar'],
  ['عبد الجبار', 'Abdul Jabbar'],
  ['عبد الجليل', 'Abdul Jaleel'],
  ['عبد الخالق', 'Abdul Khaliq'],
  ['عبد الحميد', 'Abdul Hamid'],
  ['عبد الباسط', 'Abdul Basit'],
  ['عبد اللطيف', 'Abdul Latif'],
  ['عبد الملك', 'Abdul Malik'],
  ['عبد الفتاح', 'Abdul Fattah'],
  ['عبد الصمد', 'Abdul Samad'],
  ['عبد الإله', 'Abdul Ilah'],
  ['عبد المنعم', 'Abdul Munim'],
  ['عبد الغني', 'Abdul Ghani'],
  ['عبد الودود', 'Abdul Wadood'],
  ['عبد الحفيظ', 'Abdul Hafeez'],
  ['عبد الحليم', 'Abdul Haleem'],
  ['عبد الباري', 'Abdul Bari'],
  ['عبد الرؤوف', 'Abdul Rauf'],
  ['عبد السلام', 'Abdul Salam'],
  ['نور الدين', 'Noor Al Din'],
  ['صلاح الدين', 'Salah Al Din'],
  ['سيف الدين', 'Saif Al Din'],
  ['شمس الدين', 'Shams Al Din'],
  ['بدر الدين', 'Badr Al Din'],
  ['علاء الدين', 'Alaa Al Din'],
  ['فخر الدين', 'Fakhr Al Din'],
  ['عز الدين', 'Izz Al Din'],
  ['نجم الدين', 'Najm Al Din'],
  ['زين العابدين', 'Zain Al Abideen'],
  ['محيي الدين', 'Mohiuddin'],
  ['فضل الرحمن', 'Fazal Ur Rahman'],
  ['عطاء الله', 'Ataullah'],
  ['عزيز الله', 'Azizullah'],
  ['حبيب الله', 'Habibullah'],
  ['رحمة الله', 'Rahmatullah'],
  ['أمان الله', 'Amanullah'],
  ['كلام الله', 'Kalamullah'],
  ['أبو بكر', 'Abu Bakr'],
];

const COMPOUND_ARABIC_NAMES = new Map<string, string>(
  COMPOUND_ARABIC_NAMES_LIST.map(([ar, en]) => [normalizeArabicKey(ar), en])
);

const SINGLE_ARABIC_NAMES = new Map<string, string>(
  (
    [
      // Include spaceless variants of compound names automatically
      ...COMPOUND_ARABIC_NAMES_LIST.map(([ar, en]) => [ar.replace(/\s+/g, ''), en] as const),
      ['محمد', 'Muhammad'],
      ['أحمد', 'Ahmad'],
      ['علي', 'Ali'],
      ['حسن', 'Hasan'],
      ['حسين', 'Husain'],
      ['عمر', 'Omar'],
      ['عثمان', 'Uthman'],
      ['إبراهيم', 'Ibrahim'],
      ['إسماعيل', 'Ismail'],
      ['إسحاق', 'Ishaq'],
      ['إدريس', 'Idris'],
      ['إلياس', 'Ilyas'],
      ['أيوب', 'Ayoub'],
      ['يونس', 'Yunus'],
      ['يعقوب', 'Yaqoob'],
      ['يوسف', 'Yousuf'],
      ['موسى', 'Musa'],
      ['عيسى', 'Isa'],
      ['يحيى', 'Yahya'],
      ['زكريا', 'Zakariya'],
      ['سليمان', 'Sulaiman'],
      ['داود', 'Dawood'],
      ['آدم', 'Adam'],
      ['نوح', 'Nuh'],
      ['خالد', 'Khalid'],
      ['خليل', 'Khalil'],
      ['سعد', 'Saad'],
      ['سعيد', 'Saeed'],
      ['سالم', 'Salim'],
      ['سلمان', 'Salman'],
      ['سليم', 'Saleem'],
      ['سلطان', 'Sultan'],
      ['فهد', 'Fahd'],
      ['فيصل', 'Faisal'],
      ['طارق', 'Tariq'],
      ['ناصر', 'Nasir'],
      ['ناظر', 'Nazir'],
      ['منصور', 'Mansour'],
      ['منظور', 'Manzoor'],
      ['مصطفى', 'Mustafa'],
      ['مرتضى', 'Murtaza'],
      ['مجتبى', 'Mujtaba'],
      ['محمود', 'Mahmoud'],
      ['مسعود', 'Masood'],
      ['مقصود', 'Maqsood'],
      ['مقبول', 'Maqbool'],
      ['ياسر', 'Yasir'],
      ['وليد', 'Walid'],
      ['صالح', 'Salih'],
      ['عادل', 'Adil'],
      ['عارف', 'Arif'],
      ['عاطف', 'Atif'],
      ['عاصم', 'Asim'],
      ['آصف', 'Asif'],
      ['كاشف', 'Kashif'],
      ['كريم', 'Karim'],
      ['رحمن', 'Rahman'],
      ['رحمان', 'Rahman'],
      ['رحيم', 'Rahim'],
      ['نور', 'Noor'],
      ['خان', 'Khan'],
      ['شاه', 'Shah'],
      ['بلال', 'Bilal'],
      ['حمزة', 'Hamza'],
      ['حبيب', 'Habib'],
      ['حسيب', 'Haseeb'],
      ['نجيب', 'Najeeb'],
      ['رقيب', 'Raqeeb'],
      ['ثاقب', 'Saqib'],
      ['رشيد', 'Rashid'],
      ['راشد', 'Rashid'],
      ['شريف', 'Sharif'],
      ['شفيق', 'Shafiq'],
      ['رفيق', 'Rafiq'],
      ['توفيق', 'Tawfiq'],
      ['عتيق', 'Atiq'],
      ['صديق', 'Siddiq'],
      ['طاهر', 'Tahir'],
      ['طيب', 'Tayyab'],
      ['عمران', 'Imran'],
      ['عرفان', 'Irfan'],
      ['عدنان', 'Adnan'],
      ['فرحان', 'Farhan'],
      ['ريحان', 'Rehan'],
      ['سفيان', 'Sufyan'],
      ['نعمان', 'Noman'],
      ['لقمان', 'Luqman'],
      ['رمضان', 'Ramadan'],
      ['شعبان', 'Shaaban'],
      ['ذيشان', 'Zeeshan'],
      ['زيشان', 'Zeeshan'],
      ['فيض', 'Faiz'],
      ['فارس', 'Faris'],
      ['ماجد', 'Majid'],
      ['واجد', 'Wajid'],
      ['ساجد', 'Sajid'],
      ['سجاد', 'Sajjad'],
      ['شاهد', 'Shahid'],
      ['زاهد', 'Zahid'],
      ['حامد', 'Hamid'],
      ['مجاهد', 'Mujahid'],
      ['عابد', 'Abid'],
      ['نايف', 'Naif'],
      ['نواف', 'Nawaf'],
      ['تركي', 'Turki'],
      ['بندر', 'Bandar'],
      ['مشعل', 'Mishal'],
      ['متعب', 'Muteb'],
      ['زياد', 'Ziad'],
      ['عزام', 'Azzam'],
      ['هشام', 'Hisham'],
      ['جمال', 'Jamal'],
      ['كمال', 'Kamal'],
      ['جلال', 'Jalal'],
      ['سمير', 'Samir'],
      ['منير', 'Munir'],
      ['بشير', 'Bashir'],
      ['نذير', 'Nazir'],
      ['شبير', 'Shabbir'],
      ['تنوير', 'Tanveer'],
      ['توقير', 'Tauqeer'],
      ['زبير', 'Zubair'],
      ['سهيل', 'Sohail'],
      ['طفيل', 'Tufail'],
      ['شكيل', 'Shakeel'],
      ['عقيل', 'Aqeel'],
      ['جميل', 'Jameel'],
      ['جليل', 'Jaleel'],
      ['كليم', 'Kaleem'],
      ['فهيم', 'Faheem'],
      ['حليم', 'Haleem'],
      ['نعيم', 'Naeem'],
      ['وسيم', 'Wasim'],
      ['نديم', 'Nadim'],
      ['عظيم', 'Azim'],
      ['أعظم', 'Azam'],
      ['اعظم', 'Azam'],
      ['زهير', 'Zohair'],
      ['أسامة', 'Osama'],
      ['أمين', 'Amin'],
      ['أنس', 'Anas'],
      ['أيمن', 'Ayman'],
      ['بدر', 'Badr'],
      ['ثامر', 'Thamer'],
      ['حسام', 'Hussam'],
      ['حمد', 'Hamad'],
      ['راكان', 'Rakan'],
      ['سعود', 'Saud'],
      ['شهاب', 'Shihab'],
      ['عصام', 'Issam'],
      ['غسان', 'Ghassan'],
      ['فؤاد', 'Fuad'],
      ['قاسم', 'Qasim'],
      ['كامل', 'Kamil'],
      ['ماهر', 'Maher'],
      ['مبارك', 'Mubarak'],
      ['مختار', 'Mukhtar'],
      ['مراد', 'Murad'],
      ['مروان', 'Marwan'],
      ['نادر', 'Nader'],
      ['نبيل', 'Nabil'],
      ['هاشم', 'Hashim'],
      ['هاني', 'Hani'],
      ['وائل', 'Wael'],
      ['ياسين', 'Yasin'],
      ['رامي', 'Rami'],
      ['سامي', 'Sami'],
      ['تامر', 'Tamer'],
      ['باسم', 'Bassem'],
      ['حازم', 'Hazem'],
      ['حاتم', 'Hatem'],
      ['مازن', 'Mazen'],
      ['أشرف', 'Ashraf'],
      ['أكرم', 'Akram'],
      ['أسلم', 'Aslam'],
      ['أكمل', 'Akmal'],
      ['أرشد', 'Arshad'],
      ['أكبر', 'Akbar'],
      ['أنور', 'Anwar'],
      ['أصغر', 'Asghar'],
      ['أزهر', 'Azhar'],
      ['مظهر', 'Mazhar'],
      ['ظفر', 'Zafar'],
      ['ظهور', 'Zahoor'],
      ['ألطاف', 'Altaf'],
      ['إشفاق', 'Ishfaq'],
      ['أشفاق', 'Ashfaq'],
      ['امتياز', 'Imtiaz'],
      ['ممتاز', 'Mumtaz'],
      ['مشتاق', 'Mushtaq'],
      ['نواز', 'Nawaz'],
      ['شهباز', 'Shahbaz'],
      ['سرفراز', 'Sarfraz'],
      ['إعجاز', 'Ijaz'],
      ['رياض', 'Riyaz'],
      ['وقاص', 'Waqas'],
      ['جاويد', 'Javed'],
      ['پرويز', 'Parvez'],
      ['برويز', 'Parvez'],
      ['غلام', 'Ghulam'],
      ['حيدر', 'Haider'],
      ['عباس', 'Abbas'],
      ['صفدر', 'Safdar'],
      ['سكندر', 'Sikandar'],
      ['شهزاد', 'Shahzad'],
      ['خرم', 'Khurram'],
      ['كامران', 'Kamran'],
      ['عالم', 'Alam'],
      ['إسلام', 'Islam'],
      ['اسلام', 'Islam'],
      ['سردار', 'Sardar'],
      ['مير', 'Mir'],
      ['ميا', 'Mia'],
      ['مياه', 'Miah'],
      ['بخت', 'Bakht'],
      ['شير', 'Sher'],
      ['ولي', 'Wali'],
      ['رضا', 'Reda'],
      ['طه', 'Taha'],
      ['فهمي', 'Fahmi'],
      ['مجدي', 'Magdy'],
      ['فتحي', 'Fathy'],
      ['شوقي', 'Shawky'],
      ['فوزي', 'Fawzy'],
      ['حمدي', 'Hamdy'],
      ['محسن', 'Mohsin'],
      ['فريد', 'Fareed'],
      ['وحيد', 'Waheed'],
      ['مجيد', 'Majeed'],
      ['حميد', 'Hameed'],
      ['لطيف', 'Latif'],
      ['حنيف', 'Hanif'],
      ['صادق', 'Sadiq'],
      ['رؤوف', 'Rauf'],
      ['معين', 'Mueen'],
      ['زين', 'Zain'],
      ['سراج', 'Siraj'],
      ['غالب', 'Ghalib'],
      ['باقر', 'Baqir'],
      ['صغير', 'Sagheer'],
      ['كبير', 'Kabeer'],
      ['فاطمة', 'Fatima'],
      ['عائشة', 'Aisha'],
      ['زينب', 'Zainab'],
      ['مريم', 'Maryam'],
      ['سارة', 'Sara'],
      ['آمنة', 'Amina'],
      ['خديجة', 'Khadija'],
      ['حفصة', 'Hafsa'],
      ['سمية', 'Sumaya'],
      ['أسماء', 'Asma'],
      ['نورة', 'Noura'],
      ['منى', 'Mona'],
      ['هدى', 'Huda'],
      ['سلمى', 'Salma'],
      ['ليلى', 'Layla'],
      ['ريم', 'Reem'],
      ['دلال', 'Dalal'],
      ['قحطاني', 'Qahtani'],
      ['دوسري', 'Dosari'],
      ['غامدي', 'Ghamdi'],
      ['زهراني', 'Zahrani'],
      ['حربي', 'Harbi'],
      ['عتيبي', 'Otaibi'],
      ['مطيري', 'Mutairi'],
      ['شمري', 'Shammari'],
      ['سبيعي', 'Subaie'],
      ['شهراني', 'Shahrani'],
      ['عنزي', 'Anazi'],
      ['رشيدي', 'Rashidi'],
      ['شهري', 'Shehri'],
      ['قريشي', 'Qureshi'],
      ['أنصاري', 'Ansari'],
      ['صديقي', 'Siddiqui'],
      ['فاروق', 'Farooq'],
      ['شيخ', 'Sheikh'],
      ['ملك', 'Malik'],
      ['سياب', 'Siyab'],
      ['زادة', 'Zada'],
      ['زاده', 'Zada'],
      ['گل', 'Gul'],
      ['جل', 'Gul'],
      ['گلزار', 'Gulzar'],
      ['جلزار', 'Gulzar'],
      ['الله', 'Allah'],
      ['عبد', 'Abd'],
      ['ابن', 'Ibn'],
      ['بن', 'Bin'],
      ['بنت', 'Bint'],
      ['أبو', 'Abu'],
      ['آل', 'Al'],
    ] as const
  ).map(([ar, en]) => [normalizeArabicKey(ar), en])
);

const ARABIC_CHAR_TO_LATIN: Record<string, string> = {
  ا: 'a',
  أ: 'a',
  إ: 'i',
  آ: 'a',
  ٱ: 'a',
  ب: 'b',
  ت: 't',
  ث: 'th',
  ج: 'j',
  ح: 'h',
  خ: 'kh',
  د: 'd',
  ذ: 'dh',
  ر: 'r',
  ز: 'z',
  س: 's',
  ش: 'sh',
  ص: 's',
  ض: 'd',
  ط: 't',
  ظ: 'z',
  ع: 'a',
  غ: 'gh',
  ف: 'f',
  ق: 'q',
  ك: 'k',
  ک: 'k',
  ل: 'l',
  م: 'm',
  ن: 'n',
  ه: 'h',
  ة: 'a',
  و: 'w',
  ؤ: 'u',
  ي: 'i',
  ى: 'a',
  ئ: 'i',
  ی: 'i',
  ے: 'e',
  ء: '',
  پ: 'p',
  چ: 'ch',
  ژ: 'zh',
  گ: 'g',
  ٹ: 't',
  ڈ: 'd',
  ڑ: 'r',
  ں: 'n',
  ھ: 'h',
};

function toTitleCaseWord(word: string): string {
  const lower = word.toLowerCase();
  if (!lower) return '';
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

function transliterateArabicChars(word: string): string {
  let out = '';
  for (let i = 0; i < word.length; i++) {
    const ch = word[i];
    if (ch === '\u064E') {
      out += 'a';
      continue;
    }
    if (ch === '\u0650') {
      out += 'i';
      continue;
    }
    if (ch === '\u064F') {
      out += 'u';
      continue;
    }
    if (ch === '\u0651' && out.length > 0) {
      out += out.slice(-1);
      continue;
    }
    if (ARABIC_DIACRITICS_RE.test(ch)) {
      ARABIC_DIACRITICS_RE.lastIndex = 0;
      continue;
    }
    if (ch === 'و' && i > 0 && i < word.length - 1) {
      out += 'o';
      continue;
    }
    if ((ch === 'ي' || ch === 'ى') && i === 0) {
      out += 'y';
      continue;
    }
    if (Object.hasOwn(ARABIC_CHAR_TO_LATIN, ch)) {
      out += ARABIC_CHAR_TO_LATIN[ch];
    }
  }
  const collapsed = out.replace(/(.)\1{2,}/g, '$1$1').trim();
  return toTitleCaseWord(collapsed);
}

function transliterateArabicWord(rawWord: string): string {
  const trimmed = rawWord.trim().slice(0, 80);
  const cleaned = trimmed.replace(ARABIC_DIACRITICS_RE, '').trim();
  if (!cleaned) return '';

  const lookup = SINGLE_ARABIC_NAMES.get(normalizeArabicKey(cleaned));
  if (lookup) return lookup;

  // Handle unspaced "عبدال..." compound forms dynamically
  if (cleaned.startsWith('عبدال') && cleaned.length > 5) {
    const stem = cleaned.slice(5);
    const stemMapped =
      SINGLE_ARABIC_NAMES.get(normalizeArabicKey(stem)) ?? transliterateArabicChars(stem);
    return stemMapped ? `Abdul ${stemMapped}` : 'Abdul';
  }

  if (cleaned.startsWith('ال') && cleaned.length > 3) {
    const stem = cleaned.slice(2);
    const stemMapped =
      SINGLE_ARABIC_NAMES.get(normalizeArabicKey(stem)) ?? transliterateArabicChars(stem);
    return stemMapped ? `Al ${stemMapped}` : '';
  }

  // Fallback uses original tashkeel if present to preserve short vowels accurately
  return transliterateArabicChars(trimmed);
}

/**
 * Strips common Arabic name labels and carefully transliterates Arabic person names into
 * Title-Case English letters (preserving any mixed Latin words & ASCII digits) when no printed
 * English name was found on the document.
 */
export function transliterateArabicNameToLatin(raw: string): string | null {
  const bounded = stripBidiControlChars(raw).slice(0, 512).trim();
  if (!bounded) return null;
  if (!containsArabicScript(bounded)) {
    return normalizeEasternArabicDigits(bounded);
  }

  const strippedLabel = bounded
    .replace(
      /^\s*(?:الاسم\s+الكامل|الاسم\s+الرباعي|الاسم\s+الثلاثي|الاسم|الإسم|اسم\s+المقيم|اسم\s+العامل|اسم\s+الموظف|اسم\s+المسافر|اسم\s+حامل\s+الجواز|اسم)\s*[:：-]?\s*/i,
      ''
    )
    .trim();

  const keyCheck = normalizeArabicKey(strippedLabel);
  if (!keyCheck || ARABIC_NAME_BOILERPLATE.has(keyCheck)) return null;

  const tokens = strippedLabel
    .replace(/[،؛:]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  if (tokens.length === 0) return null;

  const resultParts: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (!containsArabicScript(tok)) {
      const cleanToken = normalizeEasternArabicDigits(tok);
      if (cleanToken) resultParts.push(cleanToken);
      continue;
    }

    if (i + 1 < tokens.length && containsArabicScript(tokens[i + 1])) {
      const pairKey = normalizeArabicKey(`${tok} ${tokens[i + 1]}`);
      const compound = COMPOUND_ARABIC_NAMES.get(pairKey);
      if (compound) {
        resultParts.push(compound);
        i += 1;
        continue;
      }
    }
    const word = transliterateArabicWord(tok);
    if (word) resultParts.push(word);
  }

  const joined = resultParts.join(' ').replace(/\s+/g, ' ').trim();
  if (!joined || !/[A-Za-z]{2,}/.test(joined) || LATIN_NAME_BOILERPLATE.has(joined.toUpperCase())) {
    return null;
  }
  return joined;
}

const NON_LATIN_COUNTRY_MAP: Record<string, string> = {
  // Bengali
  'বাংলাদেশ': 'Bangladeshi',
  'বাংলাদেশী': 'Bangladeshi',
  'বাংলাদেশি': 'Bangladeshi',
  'ভারত': 'Indian',
  'ভারতীয়': 'Indian',
  'ভারতীয়': 'Indian',
  'পাকিস্তান': 'Pakistani',
  'পাকিস্তানী': 'Pakistani',
  'সৌদি আরব': 'Saudi',
  'আফগানিস্তান': 'Afghan',
  'ইয়েমেন': 'Yemeni',
  'ইয়েমেন': 'Yemeni',
  'নেপাল': 'Nepalese',
  'মিশর': 'Egyptian',
  'ইন্দোনেশিয়া': 'Indonesian',
  'ফিলিপাইন': 'Filipino',
  'শ্রীলঙ্কা': 'Sri Lankan',
  // Hindi / Devanagari
  'भारत': 'Indian',
  'भारतीय': 'Indian',
  'बांग्लादेश': 'Bangladeshi',
  'पाकिस्तान': 'Pakistani',
  'नेपाल': 'Nepalese',
  'अफ़ग़ानिस्तान': 'Afghan',
  'अफगानिस्तान': 'Afghan',
  'यमन': 'Yemeni',
  'सऊदी अरब': 'Saudi',
  // Urdu / Persian variants not in Arabic table
  'بھارت': 'Indian',
  'ہندوستان': 'Indian',
  'بنگلہ دیش': 'Bangladeshi',
  'سعودی عرب': 'Saudi',
  'پاکستانی': 'Pakistani',
  'یمنی': 'Yemeni',
};

export function lookupNonLatinCountryName(raw: string): string | null {
  const cleaned = stripBidiControlChars(raw).replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  if (Object.hasOwn(NON_LATIN_COUNTRY_MAP, cleaned)) {
    return NON_LATIN_COUNTRY_MAP[cleaned];
  }
  const arLookup = lookupArabicCountryName(cleaned);
  if (arLookup.matched) {
    return arLookup.country;
  }
  return null;
}

const BENGALI_CHAR_MAP: Record<string, string> = {
  'অ': 'o', 'আ': 'a', 'ই': 'i', 'ঈ': 'i', 'উ': 'u', 'ঊ': 'u', 'ঋ': 'ri',
  'এ': 'e', 'ঐ': 'oi', 'ও': 'o', 'ঔ': 'ou',
  'া': 'a', 'ি': 'i', 'ী': 'i', 'ু': 'u', 'ূ': 'u', 'ৃ': 'ri',
  'ে': 'e', 'ৈ': 'oi', 'ো': 'o', 'ৌ': 'ou', 'ং': 'ng', 'ঃ': 'h', 'ঁ': 'n', '্': '',
  'ক': 'k', 'খ': 'kh', 'গ': 'g', 'ঘ': 'gh', 'ঙ': 'ng',
  'চ': 'ch', 'ছ': 'chh', 'জ': 'j', 'ঝ': 'jh', 'ঞ': 'n',
  'ট': 't', 'ঠ': 'th', 'ড': 'd', 'ঢ': 'dh', 'ণ': 'n',
  'ত': 't', 'থ': 'th', 'দ': 'd', 'ধ': 'dh', 'ন': 'n',
  'প': 'p', 'ফ': 'f', 'ব': 'b', 'ভ': 'bh', 'ম': 'm',
  'য': 'j', 'র': 'r', 'ল': 'l', 'শ': 'sh', 'ষ': 'sh', 'স': 's', 'হ': 'h',
  'ড়': 'r', 'ঢ়': 'rh', 'য়': 'y', 'ড়': 'r', 'ঢ়': 'rh', 'য়': 'y', 'ৎ': 't',
};

const DEVANAGARI_CHAR_MAP: Record<string, string> = {
  'अ': 'a', 'आ': 'a', 'इ': 'i', 'ई': 'i', 'उ': 'u', 'ऊ': 'u', 'ऋ': 'ri',
  'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au',
  'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'ृ': 'ri',
  'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ं': 'n', 'ः': 'h', 'ँ': 'n', '्': '',
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'ng',
  'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n',
  'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n',
  'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
  'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm',
  'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h',
};

/**
 * Last-resort code transliteration to guarantee zero non-Latin characters remain in output.
 */
export function transliterateNonLatinToLatinFallback(raw: string): string {
  const bounded = stripBidiControlChars(raw).slice(0, 512).trim();
  if (!bounded) return '';
  if (containsArabicScript(bounded)) {
    const ar = transliterateArabicNameToLatin(bounded);
    if (ar) return stripLatinDiacritics(ar);
  }
  let out = '';
  for (const ch of bounded) {
    if (Object.hasOwn(BENGALI_CHAR_MAP, ch)) {
      out += BENGALI_CHAR_MAP[ch];
    } else if (Object.hasOwn(DEVANAGARI_CHAR_MAP, ch)) {
      out += DEVANAGARI_CHAR_MAP[ch];
    } else if (Object.hasOwn(ARABIC_CHAR_TO_LATIN, ch)) {
      out += ARABIC_CHAR_TO_LATIN[ch];
    } else if (!NON_LATIN_SCRIPT_RE.test(ch)) {
      out += ch;
    }
  }
  return stripLatinDiacritics(normalizeEasternArabicDigits(out))
    .replace(/\s+/g, ' ')
    .trim();
}
