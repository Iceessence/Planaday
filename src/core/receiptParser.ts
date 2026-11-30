/**
 * Multi-Retailer Receipt Capture, Preprocessing, Privacy-Safe Payment Masking,
 * Packaging Date Extraction & Structured Line-Item Parser (§1, §2, §5, §8, §17).
 *
 * Reuses Planaday's existing Document Scanner (`documentScanner.ts`) and PDF Engine (`pdfEngine.ts`).
 */

import {
  analyzeOcrConfidence,
  detectDocumentBounds,
  enhanceDocumentScanRgba,
  runHybridOcr,
  warpPerspectiveRgba,
  type HybridOcrResult,
  type Point2D,
} from './documentScanner';
import { extractPdfTextByPage, loadPdfJs } from './pdfEngine';
import { createId } from './db';
import { calculateReceiptTotals, countReceiptUnits, divideCents, multiplyCents, sumCents, toCents } from './receiptMoney';
import type {
  ExpirationDateKind,
  ReceiptLineItem,
  ReceiptLineKind,
  ScannedOcrWord,
} from './types';

export interface ParsedReceiptMetadata {
  merchant: string;
  merchantConfidence: number;
  storeLocation?: string;
  storeNumber?: string;
  transactionDate: string; // YYYY-MM-DD (empty string if unreadable)
  dateConfidence: number;
  transactionTime?: string; // HH:MM
  transactionId?: string;
  currency: string;
  paymentMethod?: string;
  paymentMaskedId?: string;
  printedSubtotalCents: number | null;
  printedTaxCents: number | null;
  printedDiscountCents: number | null;
  printedDepositCents: number | null;
  printedTotalCents: number | null;
  totalConfidence: number;
  printedItemCount: number | null;
  isReturnReceipt: boolean;
}

export interface ParsedReceiptResult {
  metadata: ParsedReceiptMetadata;
  lines: ReceiptLineItem[];
  rawSanitizedText: string;
  computedSubtotalCents: number;
  computedTaxCents: number;
  computedDiscountCents: number;
  computedDepositCents: number;
  computedTotalCents: number;
  discrepancyCents: number;
  reconciliationStatus: 'balanced' | 'discrepancy' | 'incomplete';
  overallConfidence: number;
  warnings: string[];
}

/**
 * Simple 3x3 separable box/median-style noise reduction filter on RGBA buffers (§1).
 * Preserves sharp receipt text edges while smoothing thermal paper grain / camera ISO noise.
 */
export function reduceReceiptNoiseRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): Uint8ClampedArray {
  if (width < 3 || height < 3 || rgba.length < width * height * 4) {
    return new Uint8ClampedArray(rgba);
  }
  const out = new Uint8ClampedArray(rgba.length);
  out.set(rgba);

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const cIdx = (y * width + x) * 4;
      // Edge-preserving weighted 3x3 filter: weights center higher when contrast with neighbors is strong (keeps glyph edges crisp)
      const cLum = 0.299 * rgba[cIdx] + 0.587 * rgba[cIdx + 1] + 0.114 * rgba[cIdx + 2];
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let wSum = 0;

      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nIdx = ((y + dy) * width + (x + dx)) * 4;
          const nLum = 0.299 * rgba[nIdx] + 0.587 * rgba[nIdx + 1] + 0.114 * rgba[nIdx + 2];
          const diff = Math.abs(nLum - cLum);
          // Bilateral-like range weight prevents blurring dark ink into white paper
          const w = dx === 0 && dy === 0 ? 4 : diff < 28 ? 2 : diff < 55 ? 0.5 : 0.05;
          rSum += rgba[nIdx] * w;
          gSum += rgba[nIdx + 1] * w;
          bSum += rgba[nIdx + 2] * w;
          wSum += w;
        }
      }
      out[cIdx] = Math.round(rSum / wSum);
      out[cIdx + 1] = Math.round(gSum / wSum);
      out[cIdx + 2] = Math.round(bSum / wSum);
      out[cIdx + 3] = 255;
    }
  }
  return out;
}

/**
 * Full local receipt image enhancement pipeline reusing DocumentScanner's Sobel edge detection,
 * 4-point homography warp, bilateral noise reduction, and integral-image shadow removal (§1).
 */
export function preprocessReceiptRgba(
  srcRgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  opts: {
    corners?: [Point2D, Point2D, Point2D, Point2D];
    autoDetectBounds?: boolean;
    contrastBoost?: number;
    noiseReduction?: boolean;
    shadowReduction?: boolean;
    bwMode?: boolean;
    maxOutputDim?: number;
  } = {}
): { rgba: Uint8ClampedArray; width: number; height: number; corners: [Point2D, Point2D, Point2D, Point2D] } {
  const corners =
    opts.corners ??
    (opts.autoDetectBounds !== false
      ? detectDocumentBounds(srcRgba, srcW, srcH)
      : ([
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ] as [Point2D, Point2D, Point2D, Point2D]));

  const spanW = Math.max(
    Math.hypot((corners[1][0] - corners[0][0]) * srcW, (corners[1][1] - corners[0][1]) * srcH),
    Math.hypot((corners[2][0] - corners[3][0]) * srcW, (corners[2][1] - corners[3][1]) * srcH)
  );
  const spanH = Math.max(
    Math.hypot((corners[3][0] - corners[0][0]) * srcW, (corners[3][1] - corners[0][1]) * srcH),
    Math.hypot((corners[2][0] - corners[1][0]) * srcW, (corners[2][1] - corners[1][1]) * srcH)
  );
  const maxDim = opts.maxOutputDim ?? 1600;
  const scale = Math.min(1, maxDim / Math.max(1, spanW, spanH));
  const dstW = Math.max(8, Math.round(spanW * scale));
  const dstH = Math.max(8, Math.round(spanH * scale));

  let buf = warpPerspectiveRgba(srcRgba, srcW, srcH, corners, dstW, dstH);
  if (opts.noiseReduction !== false) {
    buf = reduceReceiptNoiseRgba(buf, dstW, dstH);
  }
  buf = enhanceDocumentScanRgba(buf, dstW, dstH, {
    contrastBoost: opts.contrastBoost ?? 38,
    shadowReduction: opts.shadowReduction ?? true,
    bwMode: opts.bwMode ?? false,
  });

  return { rgba: buf, width: dstW, height: dstH, corners };
}

/**
 * Masks full payment card numbers (13–19 digits), CVV/security codes, and sensitive auth/PIN codes
 * before persisting OCR text or payment metadata (§17).
 */
export function sanitizeReceiptTextForPrivacy(rawText: string): string {
  if (!rawText) return '';
  // Keep the complete, validated store/till/transaction/date/time footer. Its adjacent numeric
  // columns otherwise resemble a formatted card number when OCR collapses whitespace.
  let previousLine = '';
  let out = rawText.replace(/[^\r\n]+/g, line => {
    const footer = receiptRegisterFooter(line, previousLine);
    previousLine = line;
    return footer ? line : line.replace(/(?<!\d)(?:\d[ \t-]?){12,18}\d(?!\d)/g, number =>
      `****${number.replace(/\D/g, '').slice(-4)}`);
  });
  // Mask CVV / CVC / CID / PIN values
  out = out.replace(/\b(CVV|CVC|CID|PIN)\s*[:#-]?\s*\d{3,6}\b/gi, '$1: [MASKED]');
  out = out.replace(/\b(AUTH(?:ORIZATION)?\s+(?:CODE|NUMBER)|APPROVAL\s+CODE)\s*[:#-]?\s*[A-Z0-9]{3,20}\b/gi,
    '$1: [MASKED]');
  // Mask explicit payment token and chip-cryptogram values.
  out = out.replace(/\b(TOKEN|AID|TC|TVR|TSI|ARQC)\s*[:#-]?\s*[A-F0-9]{10,}\b/gi, '$1: [MASKED]');
  return out;
}

function receiptRegisterFooter(line: string, previousLine = '') {
  const match = line.match(/^\s*(\d{4})\s+(\d{1,2})\s+(\d{6})\s+(\d{1,2}[/.-]\d{1,2}[/.-]20\d{2})(?:\s+(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?))?\s*\|?\s*$/i);
  if (!match) return null;
  const labeled = /^\s*STORE\s+TILL\s+TRANS[.,]?\s+DATE\s*$/i.test(previousLine);
  if (!match[5] && !labeled) return null;
  const date = normalizeReceiptDate(match[4]);
  const time = match[5] ? normalizeReceiptTime(match[5]) : undefined;
  return date && (!match[5] || time) ? { storeNumber: match[1], transactionId: match[3], date, time } : null;
}

/**
 * Extracts text from a PDF receipt:
 * 1. Uses native selectable PDF text via `extractPdfTextByPage` when present (instant & lossless).
 * 2. For scanned image PDF pages (empty text), renders page to canvas (when browser canvas exists)
 *    and runs Planaday's hybrid OCR pipeline (RTX 5050 GPU opt-in or offline Tesseract.js).
 */
export async function extractReceiptFromPdfBytes(
  bytes: Uint8Array,
  ocrOpts: Parameters<typeof runHybridOcr>[1] = {}
): Promise<{
  text: string;
  pageTexts: string[];
  confidence: number;
  words: ScannedOcrWord[];
  engineUsed: 'pdf-text' | 'tesseract-local' | 'gpu-paddleocr' | 'gpu-vlm' | 'manual';
  notice?: string;
}> {
  const extracted = await extractPdfTextByPage(bytes);
  const pageTexts: string[] = [];
  const allWords: ScannedOcrWord[] = [];
  let usedOcr = false;
  let lastEngine: 'pdf-text' | 'tesseract-local' | 'gpu-paddleocr' | 'gpu-vlm' | 'manual' = 'pdf-text';
  let notice: string | undefined;

  for (let p = 1; p <= extracted.pageCount; p++) {
    const native = (extracted.textByPage[p] || '').trim();
    if (native.length >= 15) {
      pageTexts.push(native);
      for (const tok of native.split(/\s+/).filter(Boolean)) {
        allWords.push({ text: tok, confidence: 98, uncertain: false });
      }
      continue;
    }

    // Scanned PDF page fallback: render to canvas in browser environments and run hybrid OCR
    if (typeof document !== 'undefined') {
      try {
        const pdfjs = await loadPdfJs();
        const loadingTask = pdfjs.getDocument({ data: new Uint8Array(bytes), useWorkerFetch: false, disableFontFace: true });
        try {
          const doc = await loadingTask.promise;
          const page = await doc.getPage(p);
          try {
            const vp = page.getViewport({ scale: 2.0 });
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(vp.width));
            canvas.height = Math.max(1, Math.round(vp.height));
            const ctx = canvas.getContext('2d');
            if (ctx) {
              await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;
              const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
              if (blob) {
                const ocr: HybridOcrResult = await runHybridOcr(blob, ocrOpts);
                usedOcr = true;
                lastEngine = ocr.engineUsed;
                if (ocr.fallbackNotice) notice = ocr.fallbackNotice;
                pageTexts.push(ocr.text);
                allWords.push(...ocr.words);
                continue;
              }
            }
          } finally {
            page.cleanup();
          }
        } finally {
          await loadingTask.destroy().catch(() => undefined);
        }
      } catch {
        notice = 'Scanned PDF page could not be rasterized locally — edit or transcribe text manually.';
      }
    }
    pageTexts.push(native);
  }

  const combined = pageTexts.filter(Boolean).join('\n').trim();
  const report = analyzeOcrConfidence(allWords.map((w) => ({ text: w.text, confidence: w.confidence })));
  return {
    text: sanitizeReceiptTextForPrivacy(combined),
    pageTexts,
    confidence: combined ? (usedOcr ? report.avgConfidence : 98) : 0,
    words: allWords,
    engineUsed: combined ? lastEngine : 'manual',
    notice,
  };
}

/**
 * Extracts a manufacturer-printed expiration / best-by / use-by date from product packaging OCR text (§8).
 * Explicitly tags the date kind so printed dates are NEVER confused with estimated freshness dates.
 */
export function parsePrintedExpirationDate(
  rawText: string
): { date: string; kind: ExpirationDateKind; rawMatch: string; confidence: number } | null {
  if (!rawText || !rawText.trim()) return null;
  const text = rawText.toUpperCase();

  let kind: ExpirationDateKind = 'manufacturer_exp';
  if (/\b(BEST\s*(?:BY|BEFORE|IF\s*USED\s*BY)|BB|BBE)\b/.test(text)) {
    kind = 'best_by';
  } else if (/\b(USE\s*BY|SELL\s*BY|CONSUME\s*BY)\b/.test(text)) {
    kind = 'use_by';
  } else if (/\b(EXP|EXPIRES|EXPIRATION)\b/.test(text)) {
    kind = 'manufacturer_exp';
  }

  const monthMap: Record<string, string> = {
    JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06',
    JUL: '07', AUG: '08', SEP: '09', SEPT: '09', OCT: '10', NOV: '11', DEC: '12',
  };

  // ISO YYYY-MM-DD or YYYY/MM/DD
  const iso = text.match(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (iso) {
    const m = Number(iso[2]);
    const d = Number(iso[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return {
        date: `${iso[1]}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        kind,
        rawMatch: iso[0],
        confidence: 94,
      };
    }
  }

  // Named month: OCT 14 2026 / 14 OCT 2026 / OCT 2026
  const mdy = text.match(/\b(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEPT?|OCT|NOV|DEC)[A-Z]*[\s.-]+(\d{1,2})(?:[\s,.-]+(20\d{2}|\d{2}))?\b/);
  if (mdy) {
    const mon = monthMap[mdy[1].slice(0, 3)];
    const day = Number(mdy[2]);
    const yrRaw = mdy[3];
    const year = yrRaw ? (yrRaw.length === 2 ? `20${yrRaw}` : yrRaw) : String(new Date().getFullYear());
    if (mon && day >= 1 && day <= 31) {
      return {
        date: `${year}-${mon}-${String(day).padStart(2, '0')}`,
        kind,
        rawMatch: mdy[0],
        confidence: yrRaw ? 92 : 76,
      };
    }
  }

  const dmy = text.match(/\b(\d{1,2})[\s.-]+(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEPT?|OCT|NOV|DEC)[A-Z]*[\s.-]+(20\d{2}|\d{2})\b/);
  if (dmy) {
    const day = Number(dmy[1]);
    const mon = monthMap[dmy[2].slice(0, 3)];
    const year = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    if (mon && day >= 1 && day <= 31) {
      return {
        date: `${year}-${mon}-${String(day).padStart(2, '0')}`,
        kind,
        rawMatch: dmy[0],
        confidence: 92,
      };
    }
  }

  // US numeric MM/DD/YYYY or MM/DD/YY
  const us = text.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](20\d{2}|\d{2})\b/);
  if (us) {
    const m = Number(us[1]);
    const d = Number(us[2]);
    const year = us[3].length === 2 ? `20${us[3]}` : us[3];
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return {
        date: `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        kind,
        rawMatch: us[0],
        confidence: 88,
      };
    }
  }

  return null;
}

// --- Known Merchant Signatures (flexible fallback for header cleaning — never limits unknown stores!) ---

const KNOWN_MERCHANT_PATTERNS: Array<[RegExp, string]> = [
  [/TRADER\s*JOE'?S/i, "Trader Joe's"],
  [/COSTCO\s*WHOLESALE|COSTCO/i, 'Costco Wholesale'],
  [/WAL\s*[-]?\s*MART|WALMART/i, 'Walmart'],
  [/SAFEWAY/i, 'Safeway'],
  [/FRED\s*MEYER/i, 'Fred Meyer'],
  [/TARGET/i, 'Target'],
  [/WHOLE\s*FOODS/i, 'Whole Foods Market'],
  [/KROGER/i, 'Kroger'],
  [/ALDI/i, 'Aldi'],
  [/SPROUTS/i, 'Sprouts Farmers Market'],
  [/WINCO/i, 'WinCo Foods'],
  [/QFC/i, 'QFC'],
  [/HOME\s*DEPOT/i, 'The Home Depot'],
  [/LOWE'?S/i, "Lowe's"],
  [/ACE\s*HARDWARE/i, 'Ace Hardware'],
  [/CVS/i, 'CVS Pharmacy'],
  [/WALGREENS/i, 'Walgreens'],
  [/NEW\s*SEASONS/i, 'New Seasons Market'],
  [/NATURAL\s*GROCERS/i, 'Natural Grocers'],
  [/GROCERY\s*OUTLET/i, 'Grocery Outlet'],
];

const CURRENCY_PATTERNS: Array<[RegExp, string]> = [
  [/\bCAD\b|CA\$/i, 'CAD'],
  [/\bEUR\b|€/, 'EUR'],
  [/\bGBP\b|£/, 'GBP'],
  [/\bAUD\b|A\$/i, 'AUD'],
  [/\bUSD\b|\$/, 'USD'],
];

function normalizeReceiptDate(raw: string): string | null {
  const s = raw.trim().replace(/\s*([/.\-])\s*/g, '$1');
  const date = (year: string, month: number, day: number) => {
    const parsed = new Date(Date.UTC(Number(year), month - 1, day));
    if (parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) return null;
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  };
  const compact = s.match(/^(20\d{2})(\d{2})(\d{2})$/);
  if (compact) return date(compact[1], Number(compact[2]), Number(compact[3]));
  const iso = s.match(/^(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (iso) {
    const m = Number(iso[2]);
    const d = Number(iso[3]);
    return date(iso[1], m, d);
  }
  const us = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2}|\d{2})$/);
  if (us) {
    const m = Number(us[1]);
    const d = Number(us[2]);
    const yr = us[3].length === 2 ? `20${us[3]}` : us[3];
    return date(yr, m, d);
  }
  const monMap: Record<string, string> = {
    JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06',
    JUL: '07', AUG: '08', SEP: '09', SEPT: '09', OCT: '10', NOV: '11', DEC: '12',
  };
  const monthFirst = s.toUpperCase().match(/^(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEPT?|OCT|NOV|DEC)[A-Z]*[\s.,-]+(\d{1,2})[\s,.-]+(20\d{2}|\d{2})$/);
  const dayFirst = s.toUpperCase().match(/^(\d{1,2})[\s.,-]+(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEPT?|OCT|NOV|DEC)[A-Z]*[\s,.-]+(20\d{2}|\d{2})$/);
  const named = monthFirst ?? (dayFirst ? [dayFirst[0], dayFirst[2], dayFirst[1], dayFirst[3]] : null);
  if (named) {
    const mon = monMap[named[1].slice(0, 3)];
    const d = Number(named[2]);
    const yr = named[3].length === 2 ? `20${named[3]}` : named[3];
    if (mon) return date(yr, Number(mon), d);
  }
  return null;
}

function normalizeReceiptTime(raw: string): string | null {
  const m = raw.trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/i);
  if (!m) return null;
  let hh = Number(m[1]);
  const mm = Number(m[2]);
  const mer = (m[3] || '').toUpperCase();
  if (mm < 0 || mm > 59 || hh < 0 || hh > 23) return null;
  if (mer === 'PM' && hh < 12) hh += 12;
  if (mer === 'AM' && hh === 12) hh = 0;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function titleCaseLine(s: string): string {
  return s
    .toLowerCase()
    .replace(/\b([a-z])/g, (m) => m.toUpperCase())
    .replace(/\b(And|Of|In|The|For|With|To)\b/g, (m, _g, offset: number) => (offset === 0 ? m : m.toLowerCase()));
}

function extractPackageSizeFromText(text: string): { size?: number; unit?: string } {
  // Match explicit package sizes like "14 OZ", "16 fl oz", "2 L", "500 G", "1.5 LB", "750 ML", "12 CT", "6 PK"
  const m = text.match(
    /\b(\d+(?:\.\d+)?)\s*(fl\.?\s*oz|oz|ounces?|lbs?|pounds?|kg|g|grams?|ml|l|liters?|gal|gallon|qt|pt|ct|count|pk|pack)\b/i
  );
  if (!m) return {};
  const size = Number(m[1]);
  if (!Number.isFinite(size) || size <= 0) return {};
  const rawU = m[2].toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ');
  const normMap: Record<string, string> = {
    'fl oz': 'fl oz',
    oz: 'oz',
    ounce: 'oz',
    ounces: 'oz',
    lb: 'lb',
    lbs: 'lb',
    pound: 'lb',
    pounds: 'lb',
    kg: 'kg',
    g: 'g',
    gram: 'g',
    grams: 'g',
    ml: 'ml',
    l: 'L',
    liter: 'L',
    liters: 'L',
    gal: 'gal',
    gallon: 'gal',
    qt: 'qt',
    pt: 'pt',
    ct: 'ct',
    count: 'ct',
    pk: 'pack',
    pack: 'pack',
  };
  return { size, unit: normMap[rawU] || rawU };
}

function detectMultipackCount(text: string): number | null {
  const m = text.match(/\b(\d{1,2})\s*(?:-?\s*pack|\s*pk\b|\s*ct\b|\s*x\s*\d+)/i);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n >= 2 && n <= 96 ? n : null;
}

const SUMMARY_OR_NON_ITEM_RE =
  /^\s*(?:SUB\s*-?\s*TOTAL|(?:SALES\s*|LOCAL\s*|STATE\s*|COUNTY\s*)?TAX|TOTAL|GRAND\s*TOTAL|CHANGE|CASH\s*TEND(?:ER(?:ED)?)?|TENDER(?:ED)?|VISA|MASTERCARD|MASTER\s*CARD|AMEX|AMERICAN\s*EXPRESS|DISCOVER|DEBIT|CREDIT|EBT|APPLE\s*PAY|GOOGLE\s*PAY|GIFT\s*CARD|APPROVED|APPROVAL|ACCOUNT|CHIP\s*READ|CONTACTLESS|ITEMS\s*SOLD|NUMBER\s*OF\s*ITEMS|YOU\s*SAVED|YOUR\s*SAVINGS|LOYALTY|REWARDS|POINTS|THANK\s*YOU|TEL|PHONE|CASHIER|REGISTER|LANE|TERM(?:INAL)?|INVOICE|DATE|TIME|OPEN\s*DAILY|RETURN\s*POLICY|CUSTOMER\s*COPY|MERCHANT\s*COPY)\b|^\s*(?:WWW\.|HTTPS?:|(?:MEMBER|STORE|CARD|REG|OP|TE|TR|TC|REF|ORDER)\s*#)/i;
const BALANCE_LABEL_RE = /^\s*(?:(?:BALANCE|AMOUNT)\s*(?:DUE|TO\s+PAY)|(?:AMOUNT|TOTAL)\s+PAID)\b/i;
const PAYMENT_DETAIL_RE = /^\s*(?:CARD\s+PAYMENT|PAYMENT(?:\s+AMOUNT)?|CASH\s+(?:PAID|RECEIVED)|AUTH(?:ORIZATION)?\s*(?:CODE|NO\.?|ID)|MERCHANT\s*(?:ID|NUMBER)|APPROVAL\s*CODE|APPLICATION\s*(?:ID|LABEL)|AID|ENTRY\s*MODE)(?=\W|$)|^\s*(?:AUTH(?:ORIZATION)?\s*#|[*X]{2,}\d{4}|CASH\s+[-+$]?\d)/i;
const EXPLICIT_TRANSACTION_ID_RE = /\b(?:TRAN(?:S(?:ACTION)?)?\.?|TXN\.?|TRN\.?|TRX\.?)(?:\s*(?:ID|NO\.?|NUMBER))?(?:\s*[:#]\s*|\s+)([A-Z0-9][A-Z0-9-]{0,23})\b/i;
const TRANSACTION_ID_RE = /\b(?:TR|TC|REC(?:EIPT)?|INV(?:OICE)?|ORDER|REF)\b\s*(?:(?:ID|NO\.?|NUMBER)\s*)?(?:[:#-]\s*|\s+)([A-Z0-9-]{4,24})\b/i;

const DISCOUNT_LINE_RE =
  /\b(COUPON|CPN|MFR\s*CPN|DISCOUNT|DISC|PROMO|BOGO|BUY\s*1\s*GET\s*1|INSTANT\s*SAV|SAVINGS|OFF\b|CLUB\s*SAV|LOYALTY\s*DISC|DIGITAL\s*CPN|SC\b|MINUS|SALE\s*SAV)\b/i;

const DEPOSIT_LINE_RE =
  /\b(CRV|BOTTLE\s*DEP|CAN\s*DEP|CONTAINER\s*DEP|BEV\s*DEP|DEPOSIT|REDEMPTION\s*VAL)\b/i;

const RETURN_LINE_RE =
  /\b(RETURN|REFUND|VOID|CREDIT\s*BACK|RET\b|RFD\b)\b/i;

// Price token at end of a receipt line: e.g. "$1.99", "1.99", "-1.50", "1.50-", "(1.50)", "1.99 T", "1.99 F", "1.99 TX"
const TRAILING_PRICE_RE =
  /^(.*?)\s+(\(?[-+]?\$?\d{1,4}(?:,\d{3})*\.\d{2}-?\)?)\s*([A-Z]{1,3})?\s*$/;

function parseTaxFlag(flag?: string): boolean | null {
  if (!flag) return null;
  const f = flag.trim().toUpperCase();
  if (f === 'T' || f === 'TX' || f === 'TAX' || f === 'X' || f === 'A' || f === 'Y') return true;
  if (f === 'F' || f === 'N' || f === 'NT' || f === 'E' || f === 'O' || f === 'B') return false;
  return null;
}

function isAddressLikeLine(line: string): boolean {
  return (
    /\b\d{1,5}\s+[A-Z0-9.\s]+(?:ST|AVE|RD|BLVD|DR|LN|WAY|HWY|PKWY|PL|CT|CIR)\b/i.test(line) ||
    /\b[A-Z\s]+,\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?\b/i.test(line) ||
    /\b(?:\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4})\b/.test(line)
  );
}

function estimateLineConfidence(
  lineText: string,
  wordConfMap: Map<string, number>,
  baseDefault: number
): number {
  const tokens = lineText
    .toLowerCase()
    .split(/[^a-z0-9.]+/)
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) return Math.min(baseDefault, 55);
  let sum = 0;
  let hits = 0;
  for (const t of tokens) {
    const c = wordConfMap.get(t);
    if (c !== undefined) {
      sum += c;
      hits++;
    }
  }
  const avg = hits > 0 ? sum / hits : baseDefault;
  // Penalize gibberish / high symbol noise ratio
  const alphaNum = (lineText.match(/[a-zA-Z0-9]/g) || []).length;
  const noiseRatio = lineText.length > 0 ? 1 - alphaNum / lineText.length : 1;
  const penalty = noiseRatio > 0.55 ? 25 : noiseRatio > 0.4 ? 10 : 0;
  return Math.max(15, Math.min(99, Math.round(avg - penalty)));
}

/**
 * Parses raw OCR or digital PDF receipt text into structured metadata, consolidated product lines,
 * exact integer-cent totals, reconciliation verification, and confidence scores (§2, §5).
 */
export function parseReceiptText(
  rawTextInput: string,
  opts: {
    ocrWords?: ScannedOcrWord[];
    overallOcrConfidence?: number;
    defaultCurrency?: string;
    fallbackDate?: string;
  } = {}
): ParsedReceiptResult {
  const rawSanitizedText = sanitizeReceiptTextForPrivacy(rawTextInput || '');
  const rawLines = rawSanitizedText
    .split(/\r?\n/)
    .map((l) => l.replace(/\t+/g, '  ').trim())
    .filter((l) => l.length > 0);

  const defaultConf =
    typeof opts.overallOcrConfidence === 'number' && opts.overallOcrConfidence > 0
      ? Math.round(opts.overallOcrConfidence)
      : 86;

  const wordConfMap = new Map<string, number>();
  for (const w of opts.ocrWords ?? []) {
    const key = (w.text || '').toLowerCase().replace(/[^a-z0-9.]/g, '');
    if (!key) continue;
    const prev = wordConfMap.get(key);
    wordConfMap.set(key, prev === undefined ? w.confidence : Math.min(prev, w.confidence));
  }

  const warnings: string[] = [];

  // 1. Detect Currency
  let currency = (opts.defaultCurrency || 'USD').toUpperCase();
  for (const [re, cur] of CURRENCY_PATTERNS) {
    if (re.test(rawSanitizedText)) {
      currency = cur;
      break;
    }
  }

  // 2. Detect Merchant, Store #, Location from top header lines
  let merchant = '';
  let merchantConfidence = 0;
  let storeNumber: string | undefined;
  let storeLocation: string | undefined;

  for (let i = 0; i < Math.min(10, rawLines.length); i++) {
    const line = rawLines[i];
    if (!merchant) {
      for (const [re, canonical] of KNOWN_MERCHANT_PATTERNS) {
        if (re.test(line)) {
          merchant = canonical;
          merchantConfidence = Math.min(98, estimateLineConfidence(line, wordConfMap, defaultConf) + 6);
          break;
        }
      }
    }
    if (!storeNumber) {
      const sn = line.match(/(?:^|\s)(?:(?:STORE|STR|UNIT|LOC|WAREHOUSE|WHSE)\s*(?:NUMBER\b\s*|NO\.?\s*)?)?#\s*([A-Z0-9-]{2,8})\b/i)
        ?? line.match(/^\s*STORE\s+(?:NUMBER|NO\.?)\s*:?\s*([A-Z0-9-]{2,8})\b/i);
      if (sn && !/\b(?:CARD|ACCT|AUTH|REF|TC|ORDER|INV|TRANS)\b/i.test(line)) {
        storeNumber = sn[1];
      }
    }
    if (!storeLocation && isAddressLikeLine(line) && !/TEL|PHONE/i.test(line)) {
      storeLocation = line;
    }
  }

  // Flexible fallback for any local grocery store, restaurant, hardware store, or unknown merchant
  if (!merchant) {
    for (let i = 0; i < Math.min(5, rawLines.length); i++) {
      const line = rawLines[i];
      if (
        line.length >= 3 &&
        line.length <= 54 &&
        /[A-Za-z]{3,}/.test(line) &&
        !TRAILING_PRICE_RE.test(line) &&
        !isAddressLikeLine(line) &&
        !/^(WELCOME|RECEIPT|CUSTOMER|SALE|DATE|TIME|TEL|PHONE|\d)/i.test(line)
      ) {
        merchant = titleCaseLine(line.replace(/[^A-Za-z0-9 '&.-]/g, ' ').replace(/\s+/g, ' ').trim());
        merchantConfidence = Math.min(82, estimateLineConfidence(line, wordConfMap, defaultConf));
        break;
      }
    }
  }
  if (!merchant) {
    merchant = 'Unknown Merchant';
    merchantConfidence = 25;
    warnings.push('Merchant name could not be confidently detected — please verify.');
  }

  // 3. Extract Date, Time, Transaction ID, Payment Method & Masked Last-4, Item Count, Totals
  let transactionDate = '';
  let dateConfidence = 0;
  let transactionTime: string | undefined;
  let transactionId: string | undefined;
  let hasExplicitTransactionId = false;
  let paymentMethod: string | undefined;
  let paymentMaskedId: string | undefined;
  let printedSubtotalCents: number | null = null;
  let printedTaxCents: number | null = null;
  let printedDiscountCents: number | null = null;
  let printedDepositCents: number | null = null;
  let printedTotalCents: number | null = null;
  let totalConfidence = 0;
  let printedItemCount: number | null = null;
  let isReturnReceipt = /\b(RETURN\s*RECEIPT|REFUND\s*RECEIPT|CUSTOMER\s*RETURN)\b/i.test(rawSanitizedText);

  // Track which line indices belong to totals/footer so we don't parse them as products
  const nonItemLineIndices = new Set<number>();

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    const footer = receiptRegisterFooter(line, rawLines[i - 1]);
    if (footer) {
      storeNumber ??= footer.storeNumber;
      transactionId = footer.transactionId;
      hasExplicitTransactionId = true;
      transactionDate = footer.date;
      transactionTime = footer.time ?? transactionTime;
      dateConfidence = estimateLineConfidence(line, wordConfMap, defaultConf);
      nonItemLineIndices.add(i);
      continue;
    }
    const itemCountMatch = line.match(/\b(?:ITEMS\s+IN\s+TRANSACTION|ITEMS\s*SOLD|TOTAL\s*(?:NUMBER\s*OF\s*)?ITEMS|NUMBER\s*OF\s*ITEMS|ITEM\s*COUNT)\s*[:#]?\s*(\d{1,4})\b/i)
      || line.match(/^\s*(\d{1,4})\s+ITEMS?\s*(?:SOLD|PURCHASED)?\s*$/i);
    if (itemCountMatch) {
      printedItemCount = Number(itemCountMatch[1]);
      nonItemLineIndices.add(i);
      continue;
    }

    // Date detection
    if (!transactionDate) {
      const dm =
        line.match(/\b(20\d{2}\s*[-/.]\s*\d{1,2}\s*[-/.]\s*\d{1,2})\b/) ||
        line.match(/\b(\d{1,2}\s*[-/.]\s*\d{1,2}\s*[-/.]\s*(?:20\d{2}|\d{2}))\b/) ||
        line.match(/\b((?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEPT?|OCT|NOV|DEC)[A-Z]*[\s.,-]+\d{1,2}[\s,.-]+(?:20\d{2}|\d{2}))\b/i) ||
        line.match(/\b(\d{1,2}[\s.,-]+(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEPT?|OCT|NOV|DEC)[A-Z]*[\s,.-]+(?:20\d{2}|\d{2}))\b/i) ||
        line.match(/\bDATE\s*[:#]?\s*(20\d{6})\b/i);
      if (dm) {
        const parsed = normalizeReceiptDate(dm[1]);
        if (parsed) {
          transactionDate = parsed;
          dateConfidence = estimateLineConfidence(line, wordConfMap, defaultConf);
          if (dm.index === 0 || /^\s*DATE\b/i.test(line)) nonItemLineIndices.add(i);
        }
      }
    }

    // Time detection
    if (!transactionTime) {
      const tm = line.match(/\b(\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)?)\b/i);
      if (tm) {
        const parsedT = normalizeReceiptTime(tm[1]);
        if (parsedT) transactionTime = parsedT;
      }
    }

    // Transaction / Receipt / Order ID detection
    const explicitTransactionMatch = line.match(EXPLICIT_TRANSACTION_ID_RE);
    const transactionMatch = explicitTransactionMatch ?? line.match(TRANSACTION_ID_RE);
    if (transactionMatch && /\d/.test(transactionMatch[1])) {
      if (explicitTransactionMatch && !hasExplicitTransactionId) {
        transactionId = transactionMatch[1];
        hasExplicitTransactionId = true;
      } else transactionId ??= transactionMatch[1];
      if (transactionMatch.index === 0) nonItemLineIndices.add(i);
    }

    // Payment method + strictly masked last-4
    const pm = line.match(/\b(APPLE\s*PAY|GOOGLE\s*PAY|VISA|MASTERCARD|MASTER\s*CARD|AMEX|AMERICAN\s*EXPRESS|DISCOVER|DEBIT|EBT|CASH|GIFT\s*CARD|CHECK)\b/i);
    if (pm) {
      const methodRaw = pm[1].toUpperCase().replace(/\s+/g, ' ');
      if (!paymentMethod || (paymentMethod === 'DEBIT' && /VISA|MASTER/.test(methodRaw))) {
        paymentMethod =
          methodRaw === 'MASTER CARD'
            ? 'Mastercard'
            : methodRaw === 'AMERICAN EXPRESS'
              ? 'Amex'
              : titleCaseLine(methodRaw);
      }
      const masked = line.match(/(?:\*{2,}|X{2,}|ENDING\s+IN\s*|LAST\s*4\s*[:#]?\s*)(\d{4})\b/i);
      if (masked && !paymentMaskedId) {
        paymentMaskedId = `****${masked[1]}`;
      }
    } else if (!paymentMaskedId) {
      const maskedAny = line.match(/(?:CARD|ACCT|ACCOUNT)\s*[:#]?\s*(?:\*{2,}|X{2,})(\d{4})\b/i);
      if (maskedAny) paymentMaskedId = `****${maskedAny[1]}`;
    }

    // Totals & tax lines
    const priceTail = line.match(/(\(?[-+]?\$?\d{1,4}(?:,\d{3})*\.\d{2}-?\)?)\s*[A-Z]{0,2}\s*$/);
    if (priceTail) {
      const valCents = toCents(priceTail[1]);
      if (/^\s*SUB\s*[-]?\s*TOTAL\b/i.test(line)) {
        printedSubtotalCents = valCents;
        nonItemLineIndices.add(i);
        continue;
      }
      if (/^\s*(?:SALES\s*|STATE\s*|LOCAL\s*|COUNTY\s*)?TAX\b/i.test(line) && !/TAXABLE/i.test(line)) {
        printedTaxCents = (printedTaxCents ?? 0) + valCents;
        nonItemLineIndices.add(i);
        continue;
      }
      if (
        /^\s*(?:GRAND\s*|ORDER\s*|RECEIPT\s*|NET\s*|SALE\s*|REFUND\s*|RETURN\s*)?TOTAL\b/i.test(line) &&
        !/\b(?:SAVINGS|DISCOUNTS?|ITEMS|TAX|DEPOSITS?|PAID)\b/i.test(line)
      ) {
        printedTotalCents = valCents;
        totalConfidence = estimateLineConfidence(line, wordConfMap, defaultConf);
        if (valCents < 0 || /REFUND|RETURN/i.test(line)) isReturnReceipt = true;
        nonItemLineIndices.add(i);
        continue;
      }
      if (BALANCE_LABEL_RE.test(line)) {
        if (printedTotalCents === null) {
          printedTotalCents = valCents;
          totalConfidence = estimateLineConfidence(line, wordConfMap, defaultConf);
        }
        nonItemLineIndices.add(i);
        continue;
      }
      if (/^\s*(?:TOTAL\s*SAVINGS|YOU\s*SAVED|YOUR\s*SAVINGS)\b/i.test(line)) {
        nonItemLineIndices.add(i);
        continue;
      }
      if (/^\s*(?:TOTAL\s*DISCOUNT|ORDER\s*DISCOUNT)\b/i.test(line)) {
        printedDiscountCents = Math.abs(valCents);
        nonItemLineIndices.add(i);
        continue;
      }
      if (/^\s*TOTAL\s+(?:BOTTLE\s+|CONTAINER\s+)?DEPOSITS?\b/i.test(line)) {
        printedDepositCents = valCents;
        nonItemLineIndices.add(i);
        continue;
      }
      if (/^\s*(?:CHANGE|CHANGE\s*DUE|CASH\s*TEND|TENDER|VISA|MASTERCARD|AMEX|DISCOVER|DEBIT|CREDIT|EBT|APPLE\s*PAY)\b/i.test(line)) {
        nonItemLineIndices.add(i);
        continue;
      }
    }
  }

  if (!transactionDate) {
    transactionDate = opts.fallbackDate || '';
    dateConfidence = 20;
    warnings.push('Transaction date was not detected on the receipt — verify before importing.');
  }

  // 4. Parse Product / Discount / Deposit / Return Lines (supporting single-line & multi-line qty/weight patterns)
  interface RawParsedItem {
    rawDescription: string;
    rawLineNumber: number;
    kind: ReceiptLineKind;
    sku?: string;
    upc?: string;
    quantity: number;
    unit: string;
    packageSize?: number;
    packageUnit?: string;
    unitPriceCents: number;
    extendedPriceCents: number;
    discountCents: number;
    taxable: boolean | null;
    confidence: number;
    uncertainReasons: string[];
  }

  const rawItems: RawParsedItem[] = [];
  let pendingStandaloneHeader: { text: string; lineIdx: number; sku?: string; upc?: string } | null = null;

  const QTY_DETAIL_ONLY_RE =
    /^(?:QTY\s*)?(\d+(?:\.\d+)?)\s*(?:(LB|LBS|KG|G|OZ|FL\s*OZ|L|EA|EACH|PC|PCS)\s*)?(?:@|AT|X|FOR)\s*(?:\/?\s*\$?)(\d+(?:\.\d{1,3})?)(?:\s*\/\s*(LB|LBS|KG|G|OZ|EA|EACH))?\s*(\(?[-+]?\$?\d{1,4}\.\d{2}-?\)?)?\s*([A-Z]{1,2})?$/i;

  const INLINE_QTY_RE =
    /^(.*?)\s+(\d+(?:\.\d+)?)\s*(?:(LB|LBS|KG|G|OZ|EA|EACH)\s*)?(?:@|X)\s*\$?(\d+(?:\.\d{1,3})?)(?:\s*\/\s*(LB|LBS|KG|G|OZ|EA|EACH))?\s+(\(?[-+]?\$?\d{1,4}\.\d{2}-?\)?)\s*([A-Z]{1,2})?$/i;

  const INLINE_PREFIX_QTY_RE =
    /^(\d{1,2})\s*(?:X|@)\s+(.+?)\s+(\(?[-+]?\$?\d{1,4}\.\d{2}-?\)?)\s*([A-Z]{1,2})?$/i;

  for (let i = 0; i < rawLines.length; i++) {
    if (nonItemLineIndices.has(i)) {
      pendingStandaloneHeader = null;
      continue;
    }
    const line = rawLines[i];
    if (SUMMARY_OR_NON_ITEM_RE.test(line) || BALANCE_LABEL_RE.test(line) || PAYMENT_DETAIL_RE.test(line) ||
      /^\s*STORE\s+(?:NUMBER|NO\.?)\b/i.test(line) || isAddressLikeLine(line) || /^[-=_*#.]{4,}$/.test(line)) {
      pendingStandaloneHeader = null;
      continue;
    }

    // Check quantity/weight detail line that modifies the previous parsed item OR pairs with pendingStandaloneHeader
    // e.g. "6 @ 0.23   1.38" or "1.42 lb @ 2.99/lb   4.25" or "2 @ $1.99"
    const detailMatch = line.match(QTY_DETAIL_ONLY_RE);
    if (detailMatch) {
      const qVal = Number(detailMatch[1]);
      const qUnitRaw = (detailMatch[2] || detailMatch[4] || '').toLowerCase();
      const unitCents = toCents(detailMatch[3]);
      const extCents = detailMatch[5] ? toCents(detailMatch[5]) : multiplyCents(unitCents, qVal);
      const taxable = parseTaxFlag(detailMatch[6]);
      const isWeight = ['lb', 'lbs', 'kg', 'g', 'oz'].includes(qUnitRaw);
      const unitNorm = qUnitRaw === 'lbs' ? 'lb' : qUnitRaw === 'ea' || qUnitRaw === 'each' || qUnitRaw === '' ? 'item' : qUnitRaw;

      if (pendingStandaloneHeader && Number.isFinite(qVal) && qVal > 0) {
        const pkg = extractPackageSizeFromText(pendingStandaloneHeader.text);
        rawItems.push({
          rawDescription: pendingStandaloneHeader.text,
          rawLineNumber: pendingStandaloneHeader.lineIdx + 1,
          kind: isWeight ? 'weighted' : detectMultipackCount(pendingStandaloneHeader.text) ? 'multipack' : 'item',
          sku: pendingStandaloneHeader.sku,
          upc: pendingStandaloneHeader.upc,
          quantity: qVal,
          unit: unitNorm,
          packageSize: pkg.size,
          packageUnit: pkg.unit,
          unitPriceCents: unitCents,
          extendedPriceCents: extCents,
          discountCents: 0,
          taxable,
          confidence: estimateLineConfidence(`${pendingStandaloneHeader.text} ${line}`, wordConfMap, defaultConf),
          uncertainReasons: [],
        });
        pendingStandaloneHeader = null;
        continue;
      }

      // Otherwise attach quantity/weight breakdown to the immediately preceding item (e.g. Trader Joe's / Walmart style)
      if (rawItems.length > 0 && Number.isFinite(qVal) && qVal > 0) {
        const prev = rawItems[rawItems.length - 1];
        if (Math.abs(extCents - prev.extendedPriceCents) <= 2 || !detailMatch[5]) {
          prev.quantity = qVal;
          prev.unit = unitNorm;
          prev.unitPriceCents = unitCents;
          if (isWeight) prev.kind = 'weighted';
          if (detailMatch[5] && prev.extendedPriceCents === 0) prev.extendedPriceCents = extCents;
          continue;
        }
      }
    }

    // Inline quantity + price: "BANANAS 6 @ 0.23   1.38" or "APPLES HONEYCRISP 1.50 lb @ 2.49/lb   3.74"
    const inlineQty = line.match(INLINE_QTY_RE);
    if (inlineQty && inlineQty[1].trim().length >= 2) {
      pendingStandaloneHeader = null;
      const desc = inlineQty[1].trim();
      const qVal = Number(inlineQty[2]);
      const qUnitRaw = (inlineQty[3] || inlineQty[5] || '').toLowerCase();
      const unitCents = toCents(inlineQty[4]);
      const extCents = toCents(inlineQty[6]);
      const taxable = parseTaxFlag(inlineQty[7]);
      const isWeight = ['lb', 'lbs', 'kg', 'g', 'oz'].includes(qUnitRaw);
      const unitNorm = qUnitRaw === 'lbs' ? 'lb' : qUnitRaw === 'ea' || qUnitRaw === 'each' || qUnitRaw === '' ? 'item' : qUnitRaw;
      const pkg = extractPackageSizeFromText(desc);
      const reasons: string[] = [];
      if (Math.abs(multiplyCents(unitCents, qVal) - extCents) > 2) {
        reasons.push('Quantity × unit price differs from line total');
      }
      rawItems.push({
        rawDescription: desc,
        rawLineNumber: i + 1,
        kind: isWeight ? 'weighted' : detectMultipackCount(desc) ? 'multipack' : 'item',
        quantity: qVal > 0 ? qVal : 1,
        unit: unitNorm,
        packageSize: pkg.size,
        packageUnit: pkg.unit,
        unitPriceCents: unitCents,
        extendedPriceCents: extCents,
        discountCents: 0,
        taxable,
        confidence: estimateLineConfidence(line, wordConfMap, defaultConf),
        uncertainReasons: reasons,
      });
      continue;
    }

    // Inline prefix quantity: "2x ORGANIC MILK 1 GAL   9.98"
    const prefixQty = line.match(INLINE_PREFIX_QTY_RE);
    if (prefixQty && prefixQty[2].trim().length >= 2) {
      pendingStandaloneHeader = null;
      const qVal = Number(prefixQty[1]);
      const desc = prefixQty[2].trim();
      const extCents = toCents(prefixQty[3]);
      const taxable = parseTaxFlag(prefixQty[4]);
      const pkg = extractPackageSizeFromText(desc);
      rawItems.push({
        rawDescription: desc,
        rawLineNumber: i + 1,
        kind: detectMultipackCount(desc) ? 'multipack' : 'item',
        quantity: qVal > 0 ? qVal : 1,
        unit: 'item',
        packageSize: pkg.size,
        packageUnit: pkg.unit,
        unitPriceCents: qVal > 0 ? divideCents(extCents, qVal) : extCents,
        extendedPriceCents: extCents,
        discountCents: 0,
        taxable,
        confidence: estimateLineConfidence(line, wordConfMap, defaultConf),
        uncertainReasons: [],
      });
      continue;
    }

    // Standard trailing price line: "[SKU/UPC] DESCRIPTION   PRICE [TAX_FLAG]"
    const tailMatch = line.match(TRAILING_PRICE_RE);
    if (tailMatch) {
      pendingStandaloneHeader = null;
      let descPart = tailMatch[1].trim();
      const priceCents = toCents(tailMatch[2]);
      const taxFlag = parseTaxFlag(tailMatch[3]);

      if (!descPart || descPart.length < 2 || !/[A-Za-z]/.test(descPart)) continue;
      if (SUMMARY_OR_NON_ITEM_RE.test(descPart) || BALANCE_LABEL_RE.test(descPart) || PAYMENT_DETAIL_RE.test(descPart)) continue;

      // Extract leading SKU (Costco 5-8 digits) or trailing/leading UPC (10-14 digits)
      let sku: string | undefined;
      let upc: string | undefined;
      const leadCode = descPart.match(/^(?:[EA]\s+)?(\d{5,14})\s+(.+)$/);
      if (leadCode) {
        if (leadCode[1].length >= 10) upc = leadCode[1];
        else sku = leadCode[1];
        descPart = leadCode[2].trim();
      }
      const trailUpc = descPart.match(/^(.+?)\s+(\d{10,14})$/);
      if (trailUpc) {
        descPart = trailUpc[1].trim();
        upc = trailUpc[2];
      }

      // Classify discounts, coupons, deposits, returns vs normal products
      const isNegative = priceCents < 0;
      const isDeposit = DEPOSIT_LINE_RE.test(descPart);
      const isReturn = RETURN_LINE_RE.test(descPart) || (isReturnReceipt && isNegative);
      const isCoupon = /\b(COUPON|CPN|MFR|DIGITAL\s*CPN)\b/i.test(descPart);
      const isDiscount = DISCOUNT_LINE_RE.test(descPart) || (isNegative && !isReturn && !isDeposit);

      if (isDeposit) {
        rawItems.push({
          rawDescription: descPart,
          rawLineNumber: i + 1,
          kind: 'deposit',
          sku,
          upc,
          quantity: 1,
          unit: 'item',
          unitPriceCents: priceCents,
          extendedPriceCents: priceCents,
          discountCents: 0,
          taxable: false,
          confidence: estimateLineConfidence(line, wordConfMap, defaultConf),
          uncertainReasons: [],
        });
        continue;
      }

      if (isDiscount || isCoupon) {
        const discAbs = Math.abs(priceCents);
        const signedCents = -discAbs;
        // If this is a line-specific discount immediately after an item (e.g. Costco instant savings / Kroger SC / BOGO), keep as separate discount line for transparent reconciliation
        rawItems.push({
          rawDescription: descPart,
          rawLineNumber: i + 1,
          kind: isCoupon ? 'coupon' : 'discount',
          sku,
          upc,
          quantity: 1,
          unit: 'item',
          unitPriceCents: signedCents,
          extendedPriceCents: signedCents,
          discountCents: discAbs,
          taxable: taxFlag,
          confidence: estimateLineConfidence(line, wordConfMap, defaultConf),
          uncertainReasons: [],
        });
        continue;
      }

      const pkg = extractPackageSizeFromText(descPart);
      const kind: ReceiptLineKind = isReturn
        ? 'return'
        : detectMultipackCount(descPart)
          ? 'multipack'
          : 'item';
      const signedExt = isReturn && priceCents > 0 ? -priceCents : priceCents;

      rawItems.push({
        rawDescription: descPart,
        rawLineNumber: i + 1,
        kind,
        sku,
        upc,
        quantity: 1,
        unit: 'item',
        packageSize: pkg.size,
        packageUnit: pkg.unit,
        unitPriceCents: signedExt,
        extendedPriceCents: signedExt,
        discountCents: 0,
        taxable: taxFlag,
        confidence: estimateLineConfidence(line, wordConfMap, defaultConf),
        uncertainReasons: [],
      });
      continue;
    }

    // Standalone product header awaiting next-line quantity/weight price (e.g. "BANANAS" followed by "6 @ 0.23  1.38")
    if (i > 0 && /[A-Za-z]{3,}/.test(line) && !isAddressLikeLine(line) && line.length <= 54) {
      let cleanText = line;
      let sku: string | undefined;
      let upc: string | undefined;
      const leadCode = cleanText.match(/^(\d{5,14})\s+(.+)$/);
      if (leadCode) {
        if (leadCode[1].length >= 10) upc = leadCode[1];
        else sku = leadCode[1];
        cleanText = leadCode[2].trim();
      }
      pendingStandaloneHeader = { text: cleanText, lineIdx: i, sku, upc };
    } else {
      pendingStandaloneHeader = null;
    }
  }

  // 5. Consolidate repeated identical product lines (Section 5: e.g., 4x TOMATO BASIL MARINARA @ $1.99 -> qty 4, $7.96)
  // Preserves all verbatim `rawDescriptions` and `rawLineNumbers`!
  const consolidatedMap = new Map<string, ReceiptLineItem>();
  const consolidatedOrder: ReceiptLineItem[] = [];

  for (const item of rawItems) {
    const keyDesc = item.rawDescription.toUpperCase().replace(/\s+/g, ' ').trim();
    const canConsolidate = item.kind === 'item' || item.kind === 'multipack';
    const mergeKey = canConsolidate
      ? `${item.kind}|${keyDesc}|${item.unit}|${item.unitPriceCents}|${item.taxable ?? 'u'}`
      : `unique|${item.rawLineNumber}|${keyDesc}`;

    const existing = consolidatedMap.get(mergeKey);
    if (existing && canConsolidate) {
      existing.quantity = Number((existing.quantity + item.quantity).toFixed(3));
      existing.extendedPriceCents = sumCents([existing.extendedPriceCents, item.extendedPriceCents]);
      existing.discountCents = sumCents([existing.discountCents, item.discountCents]);
      existing.rawDescriptions.push(item.rawDescription);
      existing.rawLineNumbers.push(item.rawLineNumber);
      existing.confidence = Math.min(existing.confidence, item.confidence);
      if (item.uncertainReasons.length) {
        existing.uncertainReasons = Array.from(new Set([...(existing.uncertainReasons ?? []), ...item.uncertainReasons]));
      }
      existing.uncertain = existing.confidence < 75 || (existing.uncertainReasons?.length ?? 0) > 0;
    } else {
      const reasons = [...item.uncertainReasons];
      if (item.confidence < 75) reasons.push(`Low OCR confidence (${item.confidence}%)`);
      if (item.extendedPriceCents === 0 && item.kind === 'item') reasons.push('Zero price detected — verify');
      const lineRec: ReceiptLineItem = {
        id: createId('rln'),
        rawDescriptions: [item.rawDescription],
        rawLineNumbers: [item.rawLineNumber],
        normalizedName: titleCaseLine(item.rawDescription),
        canonicalIngredient: item.rawDescription.toLowerCase(),
        kind: item.kind,
        sku: item.sku,
        upc: item.upc,
        quantity: item.quantity,
        unit: item.unit,
        packageSize: item.packageSize,
        packageUnit: item.packageUnit,
        unitPriceCents: item.unitPriceCents,
        extendedPriceCents: item.extendedPriceCents,
        discountCents: item.discountCents,
        taxable: item.taxable,
        category: item.kind === 'deposit' ? 'Deposits' : item.kind === 'discount' || item.kind === 'coupon' ? 'Discounts' : 'Pantry',
        expenseCategory: 'Groceries',
        confidence: item.confidence,
        uncertain: item.confidence < 75 || reasons.length > 0,
        uncertainReasons: reasons,
        action:
          item.kind === 'discount' || item.kind === 'coupon' || item.kind === 'deposit' || item.kind === 'return'
            ? 'record_only'
            : 'create_lot',
        targetZone: 'Dry Pantry',
        expirationDateKind: 'unknown',
        rememberMapping: false,
      };
      consolidatedMap.set(mergeKey, lineRec);
      consolidatedOrder.push(lineRec);
    }
  }

  // 6. Verify Computed Totals vs Printed Totals (NEVER silently fudge numbers! — Section 5)
  const computedTaxCents = printedTaxCents ?? 0;
  const calculated = calculateReceiptTotals(consolidatedOrder, {
    taxCents: computedTaxCents, discountCents: printedDiscountCents ?? 0,
    depositCents: printedDepositCents ?? 0, printedTotalCents,
  });
  const { discountCents: computedDiscountCents, depositCents: computedDepositCents,
    subtotalCents: computedSubtotalCents, totalCents: computedTotalCents, status: reconciliationStatus } = calculated;
  const discrepancyCents = reconciliationStatus === 'balanced' ? 0 : calculated.discrepancyCents;

  if (reconciliationStatus === 'discrepancy' && printedTotalCents !== null) {
    warnings.push(
      `Extracted items + tax (${(computedTotalCents / 100).toFixed(2)}) differ from printed receipt total (${(printedTotalCents / 100).toFixed(2)}) by ${(discrepancyCents / 100).toFixed(2)}. Review missing, misread, or discounted lines before confirming.`
    );
  } else if (printedTotalCents === null && calculated.includedLines > 0) {
    warnings.push('Printed final total was not detected — verify subtotal, tax, and final total manually.');
  } else if (!calculated.includedLines) {
    warnings.push('No product lines could be extracted — adjust scan crop/enhancement or add items manually.');
  }

  // Check subtotal match if both exist
  if (printedSubtotalCents !== null && Math.abs(printedSubtotalCents - computedSubtotalCents) > 1) {
    warnings.push(
      `Computed item subtotal (${(computedSubtotalCents / 100).toFixed(2)}) differs from printed subtotal (${(printedSubtotalCents / 100).toFixed(2)}).`
    );
  }

  const lineAvgConf =
    consolidatedOrder.length > 0
      ? Math.round(consolidatedOrder.reduce((s, l) => s + l.confidence, 0) / consolidatedOrder.length)
      : 0;
  const overallConfidence = Math.round(
    (merchantConfidence * 0.2 + dateConfidence * 0.15 + (totalConfidence || lineAvgConf) * 0.25 + lineAvgConf * 0.4)
  );

  const detectedItemCount = countReceiptUnits(consolidatedOrder);

  return {
    metadata: {
      merchant,
      merchantConfidence,
      storeLocation,
      storeNumber,
      transactionDate,
      dateConfidence,
      transactionTime,
      transactionId,
      currency,
      paymentMethod,
      paymentMaskedId,
      printedSubtotalCents,
      printedTaxCents,
      printedDiscountCents,
      printedDepositCents,
      printedTotalCents,
      totalConfidence: printedTotalCents !== null ? totalConfidence : 25,
      printedItemCount: printedItemCount ?? (detectedItemCount > 0 ? detectedItemCount : null),
      isReturnReceipt,
    },
    lines: consolidatedOrder,
    rawSanitizedText,
    computedSubtotalCents,
    computedTaxCents,
    computedDiscountCents,
    computedDepositCents,
    computedTotalCents,
    discrepancyCents,
    reconciliationStatus,
    overallConfidence,
    warnings,
  };
}
