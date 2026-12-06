import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  BookMarked,
  Calendar,
  Camera,
  CheckCheck,
  CheckCircle2,
  Clipboard,
  FileText,
  FolderOpen,
  Package,
  Plus,
  Receipt,
  RotateCw,
  ScanLine,
  ShoppingCart,
  Sliders,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import { useApp, useSyncState } from '../../core/AppContext';
import { createId, db, storeBlob } from '../../core/db';
import { useBlobUrl } from '../../core/useBlobUrl';
import { detectDocumentBounds, runHybridOcr, type Point2D } from '../../core/documentScanner';
import {
  extractReceiptFromPdfBytes,
  parsePrintedExpirationDate,
  parseReceiptText,
  preprocessReceiptRgba,
  sanitizeReceiptTextForPrivacy,
} from '../../core/receiptParser';
import { enrichReceiptLines } from '../../core/productCatalog';
import { canonicalizeIngredientName } from '../../core/kitchenActions';
import { calculateReceiptTotals, formatCents, fromCents, multiplyCents, sumCents, toCents } from '../../core/receiptMoney';
import {
  buildReceiptImportPreview,
  confirmReceiptImport,
  detectReceiptDuplicates,
  type ConfirmReceiptImportResult,
} from '../../core/receiptReconciliation';
import { normalizeServerUrl } from '../../core/sync';
import { performUndo } from '../../core/repository';
import { ModalDialog } from '../../components/Common/ModalDialog';
import { CurrencyInput, DecimalInput } from '../../components/Common/Fields';
import { useViewActionGuard } from '../../components/Common/viewSafety';
import {
  PriceIntelligencePanel,
  ProductCatalogPanel,
  ReceiptLibraryPanel,
} from './ReceiptLibraryAndAnalytics';
import type {
  ExpensePayload,
  ExpirationDateKind,
  GroceryItemPayload,
  LifeRecord,
  PantryLotPayload,
  PdfDocPayload,
  ProductAliasPayload,
  ProductCatalogPayload,
  ReceiptImagePage,
  ReceiptLineAction,
  ReceiptLineItem,
  ReceiptPayload,
  ScannedDocPayload,
  ScannedOcrWord,
} from '../../core/types';

type TopTab = 'scan' | 'library' | 'catalog' | 'analytics';
type ScanStage = 1 | 2 | 3 | 4 | 5;

const EXPENSE_CATEGORIES = [
  'Groceries',
  'Household',
  'Pet Supplies',
  'Personal Care',
  'Dining',
  'Hardware',
  'Health',
  'Other',
];

const DEFAULT_STORAGE_ZONES = [
  'Fridge',
  'Freezer',
  'Dry Pantry',
  'Spice Rack',
  'Countertop',
  'Garage',
  'Household Storage',
  'Unassigned',
];

const EXPIRY_KIND_LABELS: Record<ExpirationDateKind, string> = {
  manufacturer_exp: 'Manufacturer Exp',
  best_by: 'Best By (Printed)',
  use_by: 'Use By (Printed)',
  user_entered: 'User Entered',
  estimated: 'Estimated Freshness',
  unknown: 'Unknown',
};

async function decodeImageBlobToRgba(
  blob: Blob,
  rotationDeg: number,
  maxDim = 1400
): Promise<{ rgba: Uint8ClampedArray; width: number; height: number }> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image format could not be decoded in this browser (if HEIC, convert or use GPU preprocessing).'));
      el.src = url;
    });
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const rot90 = rotationDeg === 90 || rotationDeg === 270;
    const canvas = document.createElement('canvas');
    canvas.width = rot90 ? h : w;
    canvas.height = rot90 ? w : h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    ctx.save();
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((rotationDeg * Math.PI) / 180);
    ctx.drawImage(img, -w / 2, -h / 2, w, h);
    ctx.restore();
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return { rgba: imgData.data, width: canvas.width, height: canvas.height };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function rgbaToPngBlob(rgba: Uint8ClampedArray, width: number, height: number): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  const imgData = ctx.createImageData(width, height);
  imgData.data.set(rgba);
  ctx.putImageData(imgData, 0, 0);
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
  if (!blob) throw new Error('Could not encode enhanced receipt image');
  return blob;
}

export const ReceiptsView: React.FC = () => {
  const {
    settings,
    records,
    logicalToday,
    pushToast,
    setActiveView,
    receiptLaunchRequest,
    clearReceiptLaunchRequest,
  } = useApp();
  const syncState = useSyncState();
  const guardAction = useViewActionGuard((msg) => pushToast(msg, { tone: 'warn' }));

  const progressLabelId = useId();
  const tableCaptionId = useId();

  const [topTab, setTopTab] = useState<TopTab>('scan');
  const [libraryReceiptId, setLibraryReceiptId] = useState<string | null>(null);
  const [stage, setStage] = useState<ScanStage>(1);

  // Stage 1: Captured Pages & Image Enhancement State (NEVER modifies inventory yet!)
  const [pages, setPages] = useState<ReceiptImagePage[]>([]);
  const [activePageIdx, setActivePageIdx] = useState(0);
  const [showEnhanced, setShowEnhanced] = useState(true);
  const [previewDecodeError, setPreviewDecodeError] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [existingFileModalOpen, setExistingFileModalOpen] = useState(false);
  const [sourcePdfDocId, setSourcePdfDocId] = useState<string | null>(null);
  const [sourceScannedDocId, setSourceScannedDocId] = useState<string | null>(null);
  const [reprocessingReceipt, setReprocessingReceipt] = useState<LifeRecord<ReceiptPayload> | null>(null);
  const reprocessingReceiptId = reprocessingReceipt?.id ?? null;

  // Stage 2: OCR & Recognition Progress State
  const [ocrEngineMode, setOcrEngineMode] = useState<'auto' | 'local' | 'gpu' | 'manual'>('auto');
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrProgressPct, setOcrProgressPct] = useState(0);
  const [ocrStatusText, setOcrStatusText] = useState('');
  const [ocrNotice, setOcrNotice] = useState<string | null>(null);
  const cancelRunRef = useRef(false);

  // Stage 3: Editable Receipt Draft State
  const [rawOcrText, setRawOcrText] = useState('');
  const [merchant, setMerchant] = useState('');
  const [storeLocation, setStoreLocation] = useState('');
  const [storeNumber, setStoreNumber] = useState('');
  const [transactionDate, setTransactionDate] = useState(logicalToday);
  const [transactionTime, setTransactionTime] = useState('');
  const [transactionId, setTransactionId] = useState('');
  const [currency, setCurrency] = useState(settings.defaultCurrency || 'USD');
  const [paymentMethod, setPaymentMethod] = useState('');
  const [paymentMaskedId, setPaymentMaskedId] = useState('');
  const [subtotalCents, setSubtotalCents] = useState(0);
  const [taxCents, setTaxCents] = useState(0);
  const [discountCents, setDiscountCents] = useState(0);
  const [depositCents, setDepositCents] = useState(0);
  const [printedTotalCents, setPrintedTotalCents] = useState<number | null>(null);
  const [discrepancyOverrideReason, setDiscrepancyOverrideReason] = useState('');
  const [isReturnReceipt, setIsReturnReceipt] = useState(false);
  const [fieldConfidence, setFieldConfidence] = useState<ReceiptPayload['fieldConfidence']>({
    merchant: 100,
    date: 100,
    total: 100,
    overall: 100,
  });
  const [lines, setLines] = useState<ReceiptLineItem[]>([]);
  const [parseWarnings, setParseWarnings] = useState<string[]>([]);

  // Stage 3 Bulk & Filter controls
  const [selectedLineIds, setSelectedLineIds] = useState<Set<string>>(new Set());
  const [lineCategoryFilter, setLineCategoryFilter] = useState('all');
  const [uncertainOnly, setUncertainOnly] = useState(false);
  const [pkgDateLineId, setPkgDateLineId] = useState<string | null>(null);
  const [pkgDateText, setPkgDateText] = useState('');
  const [pkgDateBusy, setPkgDateBusy] = useState(false);

  // Stage 4 & 5: Reconciliation & Post-Import Summary State
  const [createExpense, setCreateExpense] = useState(true);
  const [linkExistingExpenseId, setLinkExistingExpenseId] = useState<string>('');
  const [reconcileShoppingSessionId, setReconcileShoppingSessionId] = useState<string>('');
  const [allowDuplicateOverride, setAllowDuplicateOverride] = useState(false);
  const [warrantyUntil, setWarrantyUntil] = useState('');
  const [returnDeadline, setReturnDeadline] = useState('');
  const [receiptNotes, setReceiptNotes] = useState('');
  const [importSummary, setImportSummary] = useState<ConfirmReceiptImportResult | null>(null);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const pkgPhotoInputRef = useRef<HTMLInputElement | null>(null);

  // Derived workspace records for matching
  const aliases = useMemo(
    () => records.filter((r) => r.type === 'product_alias' && !r.deletedAt) as Array<LifeRecord<ProductAliasPayload>>,
    [records]
  );
  const catalog = useMemo(
    () => records.filter((r) => r.type === 'product_catalog' && !r.deletedAt) as Array<LifeRecord<ProductCatalogPayload>>,
    [records]
  );
  const pantryLots = useMemo(
    () => records.filter((r) => r.type === 'pantry_lot' && !r.deletedAt) as Array<LifeRecord<PantryLotPayload>>,
    [records]
  );
  const customZones = useMemo(
    () => records.filter((r) => r.type === 'pantry_zone' && !r.deletedAt).map((z) => z.title),
    [records]
  );
  const allZones = useMemo(
    () => Array.from(new Set([...DEFAULT_STORAGE_ZONES, ...customZones])),
    [customZones]
  );
  const activeGroceries = useMemo(
    () => records.filter((r) => r.type === 'grocery_item' && !r.deletedAt && r.status === 'active') as Array<LifeRecord<GroceryItemPayload>>,
    [records]
  );
  const existingExpenses = useMemo(
    () => records.filter((r) => r.type === 'expense' && !r.deletedAt) as Array<LifeRecord<ExpensePayload>>,
    [records]
  );
  const existingPlanadayFiles = useMemo(
    () =>
      records.filter(
        (r) => !r.deletedAt && (r.type === 'photo_asset' || r.type === 'pdf_doc' || r.type === 'scanned_doc')
      ),
    [records]
  );

  const activePage = pages[Math.min(activePageIdx, Math.max(0, pages.length - 1))] ?? null;

  // Reference-counted ObjectURL lease for active captured page (+ HEIC fallback notice)
  const activePageHash = showEnhanced
    ? activePage?.enhancedBlobHash || activePage?.originalBlobHash
    : activePage?.originalBlobHash;
  const { url: previewUrl, isHeic: previewIsHeic } = useBlobUrl(activePageHash, false);
  useEffect(() => { setPreviewDecodeError(false); }, [activePageHash]);

  // Live financial reconciliation calculation (never silently fudged! — §5)
  const financeRecon = useMemo(() => calculateReceiptTotals(lines, {
    discountCents, depositCents, taxCents, printedTotalCents,
  }), [lines, discountCents, depositCents, taxCents, printedTotalCents]);

  // Multi-signal duplicate & shopping-session / expense detection (§14)
  const duplicateWarnings = useMemo(() => {
    if (lines.length === 0 && pages.length === 0) return [];
    return detectReceiptDuplicates(
      {
        merchant,
        storeNumber,
        transactionId,
        transactionDate,
        transactionTime,
        totalCents: printedTotalCents ?? financeRecon.totalCents,
        originalBlobHashes: pages.map((p) => p.originalBlobHash).filter(Boolean),
        lines,
        excludeReceiptId: reprocessingReceiptId,
      },
      records
    ).filter(warning => warning.recordId !== reprocessingReceipt?.payload.expenseId &&
      warning.recordId !== reprocessingReceipt?.payload.reconciledShoppingSessionId);
  }, [
    merchant,
    storeNumber,
    transactionId,
    transactionDate,
    transactionTime,
    printedTotalCents,
    financeRecon.totalCents,
    pages,
    lines,
    reprocessingReceiptId,
    reprocessingReceipt,
    records,
  ]);

  const preview = useMemo(
    () =>
      buildReceiptImportPreview(
        {
          totalCents: printedTotalCents ?? financeRecon.totalCents,
          lines,
          reconcileShoppingSessionId: reconcileShoppingSessionId || null,
        },
        records
      ),
    [printedTotalCents, financeRecon.totalCents, lines, reconcileShoppingSessionId, records]
  );

  // Helper: apply parsed OCR text into editable Stage 3 state
  const applyParsedText = useCallback(
    (text: string, ocrWords: ScannedOcrWord[] = [], overallConf?: number) => {
      const parsed = parseReceiptText(text, {
        ocrWords,
        overallOcrConfidence: overallConf,
        defaultCurrency: settings.defaultCurrency || 'USD',
        fallbackDate: logicalToday,
      });
      const enriched = enrichReceiptLines(parsed.lines, {
        merchant: parsed.metadata.merchant,
        transactionDate: parsed.metadata.transactionDate || logicalToday,
        aliases,
        catalog,
        pantryLots,
        groceryItems: activeGroceries,
      });

      setRawOcrText(parsed.rawSanitizedText);
      setMerchant(parsed.metadata.merchant);
      setStoreLocation(parsed.metadata.storeLocation || '');
      setStoreNumber(parsed.metadata.storeNumber || '');
      setTransactionDate(parsed.metadata.transactionDate || logicalToday);
      setTransactionTime(parsed.metadata.transactionTime || '');
      setTransactionId(parsed.metadata.transactionId || '');
      setCurrency(parsed.metadata.currency || settings.defaultCurrency || 'USD');
      setPaymentMethod(parsed.metadata.paymentMethod || '');
      setPaymentMaskedId(parsed.metadata.paymentMaskedId || '');
      setSubtotalCents(parsed.metadata.printedSubtotalCents ?? parsed.computedSubtotalCents);
      setTaxCents(parsed.metadata.printedTaxCents ?? parsed.computedTaxCents);
      setDiscountCents(parsed.metadata.printedDiscountCents ?? parsed.computedDiscountCents);
      setDepositCents(parsed.metadata.printedDepositCents ?? parsed.computedDepositCents);
      setPrintedTotalCents(parsed.metadata.printedTotalCents);
      setIsReturnReceipt(parsed.metadata.isReturnReceipt);
      setFieldConfidence({
        merchant: parsed.metadata.merchantConfidence,
        date: parsed.metadata.dateConfidence,
        total: parsed.metadata.totalConfidence,
        overall: parsed.overallConfidence,
      });
      setLines(enriched);
      setSelectedLineIds(new Set(enriched.map((l) => l.id)));
      setParseWarnings(parsed.warnings);
    },
    [aliases, catalog, pantryLots, activeGroceries, logicalToday, settings.defaultCurrency]
  );

  // Stage 1: Ingest files (Camera, Photos, HEIC, PDF, Drag & Drop, Clipboard)
  const ingestFiles = useCallback(
    async (fileList: File[] | FileList | null, sourceKind: ReceiptImagePage['sourceKind']) => {
      if (!fileList || fileList.length === 0) return;
      const arr = Array.from(fileList);
      const newPages: ReceiptImagePage[] = [];
      let extractedPdfText = '';
      let pdfConfidence = 98;
      let pdfWords: ScannedOcrWord[] = [];

      for (let i = 0; i < arr.length; i++) {
        const file = arr[i];
        const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
        const isHeic = /\.heic$|\.heif$/i.test(file.name) || /heic|heif/i.test(file.type);
        const stored = await storeBlob(file, file.name || `receipt-page-${pages.length + i + 1}`);

        if (isPdf) {
          const ab = await file.arrayBuffer();
          const pdfRes = await extractReceiptFromPdfBytes(new Uint8Array(ab), {
            mode: ocrEngineMode,
            gpuEnabled: settings.gpuConfig?.enabled,
            gpuPrivacyOptIn: settings.gpuConfig?.privacyOptIn,
            preferredGpuModel: settings.gpuConfig?.preferredModel,
            serverBase: normalizeServerUrl(settings.syncServerUrl),
            settings,
            authToken: settings.syncAuthToken,
          });
          extractedPdfText = [extractedPdfText, pdfRes.text].filter(Boolean).join('\n');
          pdfConfidence = pdfRes.confidence;
          pdfWords = [...pdfWords, ...pdfRes.words];
          if (pdfRes.notice) setOcrNotice(pdfRes.notice);
          newPages.push({
            id: createId('rpg'),
            pageNumber: pages.length + newPages.length + 1,
            originalBlobHash: stored.hash,
            enhancedBlobHash: null,
            sourceKind: 'pdf',
            corners: [[0, 0], [1, 0], [1, 1], [0, 1]],
            rotationDeg: 0,
            contrastBoost: 0,
            noiseReduction: false,
            shadowReduction: false,
            bwMode: false,
            extractedText: pdfRes.text,
            confidence: pdfRes.confidence,
            engineUsed: pdfRes.engineUsed,
          });
          continue;
        }

        let detectedCorners: [Point2D, Point2D, Point2D, Point2D] = [
          [0.03, 0.03],
          [0.97, 0.03],
          [0.97, 0.97],
          [0.03, 0.97],
        ];
        try {
          const decoded = await decodeImageBlobToRgba(file, 0, 480);
          detectedCorners = detectDocumentBounds(decoded.rgba, decoded.width, decoded.height);
        } catch {
          if (isHeic) {
            setOcrNotice(
              'HEIC image preserved safely. If your browser cannot decode HEIC natively, enable self-hosted GPU preprocessing or export as JPG/PNG, or enter items manually.'
            );
          }
        }

        newPages.push({
          id: createId('rpg'),
          pageNumber: pages.length + newPages.length + 1,
          originalBlobHash: stored.hash,
          enhancedBlobHash: null,
          sourceKind,
          corners: detectedCorners,
          rotationDeg: 0,
          contrastBoost: 38,
          noiseReduction: true,
          shadowReduction: true,
          bwMode: false,
          extractedText: '',
          confidence: 0,
          engineUsed: 'manual',
        });
      }

      setPages((prev) => [...prev, ...newPages]);
      setActivePageIdx(pages.length);
      pushToast(`Added ${newPages.length} receipt page(s) (originals preserved)`, { tone: 'ok' });

      if (extractedPdfText.trim()) {
        applyParsedText(extractedPdfText, pdfWords, pdfConfidence);
        setStage(3);
      }
    },
    [pages.length, ocrEngineMode, settings.gpuConfig, settings.syncServerUrl, settings.syncAuthToken, pushToast, applyParsedText]
  );

  // Import existing Planaday file (Photo, PDF, or Scanned Doc)
  const importExistingPlanadayFile = async (rec: LifeRecord) => {
    setExistingFileModalOpen(false);
    if (rec.type === 'pdf_doc') {
      const p = rec.payload as PdfDocPayload;
      setSourcePdfDocId(rec.id);
      const blobRec = await db.blobs.get(p.activeBlobHash || p.originalBlobHash);
      const cachedText = Object.values(p.extractedTextByPage ?? {}).filter(Boolean).join('\n').trim();
      setPages([
        {
          id: createId('rpg'),
          pageNumber: 1,
          originalBlobHash: p.originalBlobHash || p.activeBlobHash,
          enhancedBlobHash: null,
          sourceKind: 'existing_file',
          corners: [[0, 0], [1, 0], [1, 1], [0, 1]],
          rotationDeg: 0,
          contrastBoost: 0,
          noiseReduction: false,
          shadowReduction: false,
          bwMode: false,
          extractedText: cachedText,
          confidence: cachedText ? 96 : 0,
          engineUsed: cachedText ? 'pdf-text' : 'manual',
        },
      ]);
      if (cachedText) {
        applyParsedText(cachedText, [], 96);
        setStage(3);
      } else if (blobRec?.data) {
        const res = await extractReceiptFromPdfBytes(new Uint8Array(blobRec.data));
        applyParsedText(res.text, res.words, res.confidence);
        setStage(3);
      }
      pushToast(`Loaded PDF "${rec.title}" into Receipt Scanner`);
      return;
    }

    if (rec.type === 'scanned_doc') {
      const p = rec.payload as ScannedDocPayload;
      setSourceScannedDocId(rec.id);
      setPages(
        p.pages.map((pg, idx) => ({
          id: createId('rpg'),
          pageNumber: idx + 1,
          originalBlobHash: pg.originalBlobHash,
          enhancedBlobHash: pg.enhancedBlobHash ?? null,
          sourceKind: 'existing_file',
          corners: pg.corners,
          rotationDeg: pg.rotationDeg,
          contrastBoost: pg.contrastBoost,
          noiseReduction: true,
          shadowReduction: pg.shadowReduction,
          bwMode: pg.bwMode,
          extractedText: pg.extractedText,
          confidence: pg.confidence,
          engineUsed: pg.engineUsed,
        }))
      );
      if (p.combinedText?.trim()) {
        applyParsedText(p.combinedText, [], p.avgConfidence || 85);
        setStage(3);
      }
      pushToast(`Loaded scanned document "${rec.title}" into Receipt Scanner`);
      return;
    }

    // photo_asset
    const pp = rec.payload as { originalBlobHash?: string; editedBlobHash?: string; blobHash?: string };
    const hash = pp.originalBlobHash || pp.editedBlobHash || pp.blobHash;
    if (!hash) {
      pushToast('Selected photo has no stored image blob.', { tone: 'warn' });
      return;
    }
    setPages((prev) => [
      ...prev,
      {
        id: createId('rpg'),
        pageNumber: prev.length + 1,
        originalBlobHash: hash,
        enhancedBlobHash: null,
        sourceKind: 'existing_file',
        corners: [[0.03, 0.03], [0.97, 0.03], [0.97, 0.97], [0.03, 0.97]],
        rotationDeg: 0,
        contrastBoost: 38,
        noiseReduction: true,
        shadowReduction: true,
        bwMode: false,
        extractedText: '',
        confidence: 0,
        engineUsed: 'manual',
      },
    ]);
    pushToast(`Added "${rec.title}" to receipt capture queue`);
  };

  // Clipboard image paste support (§1)
  const handleClipboardPaste = useCallback(
    (e: React.ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const files: File[] = [];
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith('image/')) {
          const f = items[i].getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length > 0) {
        e.preventDefault();
        void ingestFiles(files, 'clipboard');
      }
    },
    [ingestFiles]
  );

  // Apply manual preprocessing to active page
  const enhanceActivePage = async () => {
    if (!activePage) return;
    const blobRec = await db.blobs.get(activePage.originalBlobHash);
    if (!blobRec) return;
    const srcBlob = blobRec.blob ?? new Blob([blobRec.data], { type: blobRec.mimeType || 'image/jpeg' });
    try {
      const decoded = await decodeImageBlobToRgba(srcBlob, activePage.rotationDeg, 1500);
      const corners = activePage.corners.length === 4
        ? (activePage.corners as [Point2D, Point2D, Point2D, Point2D])
        : undefined;
      const enhanced = preprocessReceiptRgba(decoded.rgba, decoded.width, decoded.height, {
        corners,
        contrastBoost: activePage.contrastBoost,
        noiseReduction: activePage.noiseReduction,
        shadowReduction: activePage.shadowReduction,
        bwMode: activePage.bwMode,
      });
      const pngBlob = await rgbaToPngBlob(enhanced.rgba, enhanced.width, enhanced.height);
      const stored = await storeBlob(pngBlob, `receipt-enhanced-p${activePage.pageNumber}.png`);
      setPages((prev) =>
        prev.map((pg, idx) =>
          idx === activePageIdx ? { ...pg, enhancedBlobHash: stored.hash, corners: enhanced.corners } : pg
        )
      );
      setShowEnhanced(true);
      pushToast('Enhanced receipt image (perspective, noise, shadow & contrast applied)', { tone: 'ok' });
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Enhancement failed on this image', { tone: 'warn' });
    }
  };

  // Stage 2: Process & Recognize all captured pages
  const runReceiptRecognition = async () => {
    if (pages.length === 0 && !rawOcrText.trim()) {
      pushToast('Capture a receipt image/PDF or paste receipt text first.', { tone: 'warn' });
      return;
    }
    setStage(2);
    setOcrBusy(true);
    setOcrProgressPct(5);
    setOcrNotice(null);
    cancelRunRef.current = false;

    try {
      const allPageTexts: string[] = [];
      const allWords: ScannedOcrWord[] = [];
      const updatedPages = [...pages];

      for (let i = 0; i < updatedPages.length; i++) {
        if (cancelRunRef.current) {
          setOcrStatusText('Recognition canceled.');
          setOcrBusy(false);
          return;
        }
        const pg = updatedPages[i];
        const startedMs = performance.now();

        if (pg.sourceKind === 'pdf' && pg.extractedText.trim().length >= 15) {
          allPageTexts.push(pg.extractedText);
          setOcrProgressPct(Math.round(((i + 1) / updatedPages.length) * 95));
          continue;
        }

        const hashToRead = pg.enhancedBlobHash || pg.originalBlobHash;
        const blobRec = await db.blobs.get(hashToRead);
        if (!blobRec) continue;
        let ocrBlob = blobRec.blob ?? new Blob([blobRec.data], { type: blobRec.mimeType || 'image/png' });

        // Automatically run local enhancement before OCR if not yet enhanced
        if (!pg.enhancedBlobHash && ocrEngineMode !== 'manual') {
          setOcrStatusText(`Enhancing page ${i + 1} of ${updatedPages.length} (edges, perspective, noise, shadows)…`);
          try {
            const decoded = await decodeImageBlobToRgba(ocrBlob, pg.rotationDeg, 1400);
            const pre = preprocessReceiptRgba(decoded.rgba, decoded.width, decoded.height, {
              corners: pg.corners.length === 4 ? (pg.corners as [Point2D, Point2D, Point2D, Point2D]) : undefined,
              contrastBoost: pg.contrastBoost,
              noiseReduction: pg.noiseReduction,
              shadowReduction: pg.shadowReduction,
              bwMode: pg.bwMode,
            });
            const enhBlob = await rgbaToPngBlob(pre.rgba, pre.width, pre.height);
            const storedEnh = await storeBlob(enhBlob, `receipt-enh-${pg.pageNumber}.png`);
            pg.enhancedBlobHash = storedEnh.hash;
            ocrBlob = enhBlob;
          } catch {
            // Proceed with original image blob if canvas preprocessing unavailable
          }
        }

        if (cancelRunRef.current) {
          setOcrStatusText('Recognition canceled.');
          setOcrBusy(false);
          return;
        }

        setOcrStatusText(`Running OCR on page ${i + 1} of ${updatedPages.length}…`);
        const ocrRes = await runHybridOcr(ocrBlob, {
          language: 'eng',
          mode: ocrEngineMode,
          gpuEnabled: settings.gpuConfig?.enabled,
          gpuPrivacyOptIn: settings.gpuConfig?.privacyOptIn,
          preferredGpuModel: settings.gpuConfig?.preferredModel,
          serverBase: normalizeServerUrl(settings.syncServerUrl),
          settings,
          authToken: settings.syncAuthToken,
          onProgress: (pct, status) => {
            const overall = Math.round(((i + pct / 100) / Math.max(1, updatedPages.length)) * 95);
            setOcrProgressPct(overall);
            setOcrStatusText(`Page ${i + 1}/${updatedPages.length}: ${status}`);
          },
        });

        const cleanText = sanitizeReceiptTextForPrivacy(ocrRes.text);
        pg.extractedText = cleanText;
        pg.confidence = ocrRes.confidence;
        pg.engineUsed = ocrRes.engineUsed;
        pg.processingMs = Math.round(performance.now() - startedMs);
        if (ocrRes.fallbackNotice) setOcrNotice(ocrRes.fallbackNotice);

        allPageTexts.push(cleanText);
        allWords.push(...ocrRes.words);
      }

      setPages(updatedPages);
      const combined = allPageTexts.filter(Boolean).join('\n') || rawOcrText;
      const avgConf =
        updatedPages.length > 0
          ? Math.round(updatedPages.reduce((s, p) => s + p.confidence, 0) / updatedPages.length)
          : 85;
      setOcrProgressPct(100);
      setOcrStatusText('Recognition complete — ready for review.');
      applyParsedText(combined, allWords, avgConf);
      setStage(3);
    } finally {
      setOcrBusy(false);
    }
  };

  // Packaging Date Photo Scanner (§8)
  const handlePackageDatePhoto = async (file: File | null) => {
    if (!file || !pkgDateLineId) return;
    setPkgDateBusy(true);
    try {
      const stored = await storeBlob(file, `pkg-date-${file.name || 'photo.jpg'}`);
      const ocr = await runHybridOcr(file, {
        language: 'eng',
        mode: ocrEngineMode === 'manual' ? 'local' : ocrEngineMode,
        gpuEnabled: settings.gpuConfig?.enabled,
        gpuPrivacyOptIn: settings.gpuConfig?.privacyOptIn,
        serverBase: normalizeServerUrl(settings.syncServerUrl),
        settings,
        authToken: settings.syncAuthToken,
      });
      setPkgDateText(ocr.text);
      const parsed = parsePrintedExpirationDate(ocr.text);
      if (parsed) {
        setLines((prev) =>
          prev.map((l) =>
            l.id === pkgDateLineId
              ? {
                  ...l,
                  expirationDate: parsed.date,
                  expirationDateKind: parsed.kind,
                  packagingDateBlobHash: stored.hash,
                }
              : l
          )
        );
        pushToast(`Extracted printed date: ${parsed.date} (${EXPIRY_KIND_LABELS[parsed.kind]})`, { tone: 'ok' });
        setPkgDateLineId(null);
      } else {
        setLines((prev) =>
          prev.map((l) => (l.id === pkgDateLineId ? { ...l, packagingDateBlobHash: stored.hash } : l))
        );
        pushToast('Packaging photo saved — date not clearly detected; type printed text below to parse.', { tone: 'warn' });
      }
    } finally {
      setPkgDateBusy(false);
    }
  };

  // Reprocess an existing receipt from Receipt Library into Stage 3
  const handleReprocessFromLibrary = (rec: LifeRecord<ReceiptPayload>) => {
    const p = rec.payload;
    setReprocessingReceipt(rec);
    setImportSummary(null);
    setAllowDuplicateOverride(false);
    setParseWarnings([]);
    setLineCategoryFilter('all');
    setUncertainOnly(false);
    setDiscrepancyOverrideReason(p.auditHistory.filter(entry => entry.action !== 'returned').at(-1)?.warnings
      ?.find(warning => warning.startsWith('Total discrepancy override: '))?.slice('Total discrepancy override: '.length) ?? '');
    setCreateExpense(Boolean(p.expenseId));
    setLinkExistingExpenseId(p.expenseId ?? '');
    setReconcileShoppingSessionId(p.reconciledShoppingSessionId ?? '');
    setPages(p.pages ?? []);
    setRawOcrText(p.rawOcrText ?? '');
    setMerchant(p.merchant);
    setStoreLocation(p.storeLocation || '');
    setStoreNumber(p.storeNumber || '');
    setTransactionDate(p.transactionDate);
    setTransactionTime(p.transactionTime || '');
    setTransactionId(p.transactionId || '');
    setCurrency(p.currency || 'USD');
    setPaymentMethod(p.paymentMethod || '');
    setPaymentMaskedId(p.paymentMaskedId || '');
    setSubtotalCents(p.subtotalCents);
    setTaxCents(p.taxCents);
    setDiscountCents(p.discountCents);
    setDepositCents(p.depositCents);
    setPrintedTotalCents(p.totalCents);
    setIsReturnReceipt(Boolean(p.isReturnReceipt));
    setWarrantyUntil(p.warrantyUntil || '');
    setReturnDeadline(p.returnDeadline || '');
    setReceiptNotes(p.notes || '');
    setSourcePdfDocId(p.sourcePdfDocId ?? null);
    setSourceScannedDocId(p.sourceScannedDocId ?? null);
    setFieldConfidence(p.fieldConfidence);
    setLines(structuredClone(p.lines));
    setSelectedLineIds(new Set(p.lines.map((l) => l.id)));
    setTopTab('scan');
    setStage(3);
  };

  // Reset scanner for a brand new receipt
  const resetScanner = useCallback(() => {
    setPages([]);
    setActivePageIdx(0);
    setRawOcrText('');
    setMerchant('');
    setStoreLocation('');
    setStoreNumber('');
    setTransactionDate(logicalToday);
    setTransactionTime('');
    setTransactionId('');
    setCurrency(settings.defaultCurrency || 'USD');
    setPaymentMethod('');
    setPaymentMaskedId('');
    setSubtotalCents(0);
    setTaxCents(0);
    setDiscountCents(0);
    setDepositCents(0);
    setPrintedTotalCents(null);
    setDiscrepancyOverrideReason('');
    setIsReturnReceipt(false);
    setWarrantyUntil('');
    setReturnDeadline('');
    setReceiptNotes('');
    setFieldConfidence({ merchant: 0, date: 0, total: 0, overall: 0 });
    setLineCategoryFilter('all');
    setUncertainOnly(false);
    setLines([]);
    setSelectedLineIds(new Set());
    setParseWarnings([]);
    setOcrNotice(null);
    setCreateExpense(true);
    setLinkExistingExpenseId('');
    setReconcileShoppingSessionId('');
    setAllowDuplicateOverride(false);
    setReprocessingReceipt(null);
    setSourcePdfDocId(null);
    setSourceScannedDocId(null);
    setImportSummary(null);
    setStage(1);
  }, [logicalToday, settings.defaultCurrency]);

  // Apply launch requests from Grocery / Pantry / Finance / File Manager.
  useEffect(() => {
    if (!receiptLaunchRequest) return;
    if (receiptLaunchRequest.tab) setTopTab(receiptLaunchRequest.tab);
    if (receiptLaunchRequest.tab === 'scan') resetScanner();
    if (receiptLaunchRequest.receiptId) {
      setLibraryReceiptId(receiptLaunchRequest.receiptId);
      setTopTab('library');
    }
    clearReceiptLaunchRequest();
  }, [receiptLaunchRequest, clearReceiptLaunchRequest, resetScanner]);

  // Update a single line safely
  const updateLine = (lineId: string, updater: (cur: ReceiptLineItem) => ReceiptLineItem) => {
    setLines((prev) => prev.map((l) => (l.id === lineId ? updater(l) : l)));
  };
  // Prompt 2.2 (S25.04): review number fields that hold a draft which cannot be used; Preview and Confirm wait.
  const [reviewInvalid, setReviewInvalid] = useState<Record<string, boolean>>({});
  const markReview = (field: string) => (ok: boolean) => setReviewInvalid((prev) => (prev[field] === !ok ? prev : { ...prev, [field]: !ok }));
  const reviewBlocked = Object.values(reviewInvalid).some(Boolean);

  const visibleLines = useMemo(
    () =>
      lines.filter((l) => {
        if (lineCategoryFilter !== 'all' && l.expenseCategory !== lineCategoryFilter) return false;
        if (uncertainOnly && !l.uncertain) return false;
        return true;
      }),
    [lines, lineCategoryFilter, uncertainOnly]
  );
  const lockedLineIds = useMemo(() => {
    const previous = reprocessingReceipt?.payload;
    return new Set(previous?.lines.filter(line => {
      const effect = previous.lineEffects?.[line.id];
      if (previous.lineEffects) return Boolean(effect?.lotId || effect?.storageItemId || effect?.groceryId || line.returnedQty);
      return line.action !== 'exclude' && (line.action !== 'record_only' || Boolean(line.returnedQty ||
        previous.reconciledShoppingSessionId || (line.matchedGroceryId && previous.linkedGroceryIds.includes(line.matchedGroceryId))));
    }).map(line => line.id));
  }, [reprocessingReceipt]);

  // Stage 5 Atomic Commit
  const handleConfirmImport = guardAction('confirm-receipt', async () => {
    if (printedTotalCents === null) throw new Error('Enter the transaction total before confirming.');
    const res = await confirmReceiptImport({
      receiptId: reprocessingReceiptId ?? undefined,
      receiptRevision: reprocessingReceipt?.rev,
      merchant: merchant.trim() || 'Unknown Merchant',
      storeLocation: storeLocation.trim() || undefined,
      storeNumber: storeNumber.trim() || undefined,
      transactionDate: transactionDate || logicalToday,
      transactionTime: transactionTime.trim() || undefined,
      transactionId: transactionId.trim() || undefined,
      currency: (currency || 'USD').toUpperCase(),
      subtotalCents: subtotalCents || financeRecon.subtotalCents,
      taxCents,
      discountCents,
      depositCents,
      totalCents: printedTotalCents,
      computedSubtotalCents: financeRecon.subtotalCents,
      computedTotalCents: financeRecon.totalCents,
      discrepancyCents: financeRecon.discrepancyCents,
      reconciliationStatus: financeRecon.status,
      discrepancyOverrideReason,
      paymentMethod: paymentMethod.trim() || undefined,
      paymentMaskedId: paymentMaskedId.trim() || undefined,
      fieldConfidence,
      pages,
      rawOcrText,
      lines,
      sourcePdfDocId,
      sourceScannedDocId,
      isReturnReceipt,
      createExpense,
      linkExistingExpenseId: linkExistingExpenseId || null,
      reconcileShoppingSessionId: reconcileShoppingSessionId || null,
      allowDuplicateOverride,
      warrantyUntil: warrantyUntil || undefined,
      returnDeadline: returnDeadline || undefined,
      notes: receiptNotes.trim() || undefined,
    });
    setImportSummary(res);
    setStage(5);
    pushToast(reprocessingReceipt
      ? res.changed ? 'Receipt corrections saved.' : 'Receipt is already up to date.'
      : `Receipt saved. ${res.lotsCreated} lot(s) added and ${res.groceryCompletedCount} grocery item(s) completed.`,
    { tone: 'ok' });
  });

  const highSeverityDuplicate = duplicateWarnings.some(
    (w) => w.kind === 'receipt_image' || w.kind === 'receipt_transaction'
  );

  return (
    <div
      className="dp-paper-sheet dp-stack"
      data-paper={settings.paperMaterial}
      style={{ padding: 'var(--dp-space-5)' }}
      onPaste={topTab === 'scan' && stage === 1 ? handleClipboardPaste : undefined}
    >
      {/* Header & Top Sub-Tabs */}
      <div className="dp-between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2>
            <Receipt size={20} style={{ verticalAlign: '-3px' }} /> Intelligent Receipt Scanner, Catalog & Reconciliation
          </h2>
          <p className="dp-muted" style={{ margin: '4px 0 0', fontSize: '0.84rem' }}>
            Offline-first capture & OCR · Learned product dictionary · Lot-based Pantry FEFO · Grocery, Finance & Recipe integration
          </p>
        </div>
        <div className="dp-row dp-phone-chip-scroll" style={{ flexWrap: 'wrap', gap: 6 }}>
          <button type="button" className={`dp-btn dp-btn-sm ${topTab === 'scan' ? 'dp-btn-primary' : ''}`} onClick={() => setTopTab('scan')}>
            <ScanLine size={14} /> Scan Receipt
          </button>
          <button type="button" className={`dp-btn dp-btn-sm ${topTab === 'library' ? 'dp-btn-primary' : ''}`} onClick={() => setTopTab('library')}>
            <Receipt size={14} /> Receipt Library ({records.filter((r) => r.type === 'receipt' && !r.deletedAt).length})
          </button>
          <button type="button" className={`dp-btn dp-btn-sm ${topTab === 'catalog' ? 'dp-btn-primary' : ''}`} onClick={() => setTopTab('catalog')}>
            <BookMarked size={14} /> Products & Dictionary ({catalog.length})
          </button>
          <button type="button" className={`dp-btn dp-btn-sm ${topTab === 'analytics' ? 'dp-btn-primary' : ''}`} onClick={() => setTopTab('analytics')}>
            <BarChart3 size={14} /> Prices & Tips
          </button>
        </div>
      </div>

      {topTab === 'library' && (
        <ReceiptLibraryPanel
          initialReceiptId={libraryReceiptId}
          onReprocessReceipt={handleReprocessFromLibrary}
        />
      )}

      {topTab === 'catalog' && <ProductCatalogPanel />}

      {topTab === 'analytics' && <PriceIntelligencePanel />}

      {topTab === 'scan' && (
        <div className="dp-stack" style={{ gap: 14 }}>
          {/* 5-Stage Progress Stepper (§19) */}
          <nav aria-label="Receipt import stages" className="dp-receipt-stepper dp-phone-chip-scroll">
            {(
              [
                [1, '1. Capture'],
                [2, '2. Process & OCR'],
                [3, '3. Review & Correct'],
                [4, '4. Preview Changes'],
                [5, '5. Confirm & Summary'],
              ] as const
            ).map(([num, label]) => (
              <button
                key={num}
                type="button"
                className={`dp-btn dp-btn-sm ${stage === num ? 'dp-btn-primary' : ''}`}
                aria-current={stage === num ? 'step' : undefined}
                disabled={(num === 5 && !importSummary) || (num < 5 && Boolean(importSummary)) ||
                  (num < 3 && Boolean(reprocessingReceipt))}
                onClick={() => {
                  if (num <= 4 || importSummary) setStage(num);
                }}
              >
                {label}
              </button>
            ))}
            <span className="dp-pill" style={{ marginLeft: 'auto', fontSize: '0.76rem' }}>
              Sync: {syncState.status} ({syncState.syncMode || 'smart'})
            </span>
          </nav>

          {/* STAGE 1 — CAPTURE RECEIPT (§1) */}
          {stage === 1 && (
            <div className="dp-stack" style={{ gap: 12 }}>
              <div
                className="dp-card dp-stack"
                style={{
                  padding: 16,
                  borderStyle: isDragOver ? 'solid' : 'dashed',
                  borderWidth: 2,
                  borderColor: isDragOver ? 'var(--dp-accent)' : 'var(--dp-border)',
                  gap: 12,
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragOver(true);
                }}
                onDragLeave={() => setIsDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragOver(false);
                  void ingestFiles(e.dataTransfer.files, 'photo');
                }}
              >
                <strong>Capture or Import Receipt (Multiple Photos Supported for Long Receipts)</strong>
                <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <input
                    ref={cameraInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      void ingestFiles(e.target.files, 'camera');
                      e.target.value = '';
                    }}
                  />
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*,.heic,.heif,.pdf"
                    multiple
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      void ingestFiles(e.target.files, 'photo');
                      e.target.value = '';
                    }}
                  />
                  <input
                    ref={pdfInputRef}
                    type="file"
                    accept="application/pdf"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      void ingestFiles(e.target.files, 'pdf');
                      e.target.value = '';
                    }}
                  />
                  <button type="button" className="dp-btn dp-btn-primary" data-action="receipts.create" onClick={() => cameraInputRef.current?.click()}>
                    <Camera size={15} /> Take Photo
                  </button>
                  <button type="button" className="dp-btn" onClick={() => fileInputRef.current?.click()}>
                    <Upload size={15} /> Upload Photos / Screenshots
                  </button>
                  <button type="button" className="dp-btn" onClick={() => pdfInputRef.current?.click()}>
                    <FileText size={15} /> Import PDF Receipt
                  </button>
                  <button type="button" className="dp-btn" onClick={() => setExistingFileModalOpen(true)}>
                    <FolderOpen size={15} /> From Planaday Files ({existingPlanadayFiles.length})
                  </button>
                  <button
                    type="button"
                    className="dp-btn"
                    onClick={async () => {
                      try {
                        const navClip = navigator.clipboard as unknown as { read?: () => Promise<Array<{ types: string[]; getType: (t: string) => Promise<Blob> }>> };
                        if (!navClip?.read) throw new Error('Press Ctrl+V anywhere on this page to paste a screenshot.');
                        const items = await navClip.read();
                        const blobs: File[] = [];
                        for (const item of items) {
                          const imgType = item.types.find((t) => t.startsWith('image/'));
                          if (imgType) {
                            const b = await item.getType(imgType);
                            blobs.push(new File([b], `clipboard-receipt-${Date.now()}.png`, { type: imgType }));
                          }
                        }
                        if (blobs.length === 0) throw new Error('No image found on clipboard — press Ctrl+V or copy a receipt screenshot.');
                        await ingestFiles(blobs, 'clipboard');
                      } catch (err) {
                        pushToast(err instanceof Error ? err.message : 'Press Ctrl+V to paste a receipt image.', { tone: 'info' });
                      }
                    }}
                  >
                    <Clipboard size={15} /> Paste Clipboard
                  </button>
                </div>
                <span className="dp-muted" style={{ fontSize: '0.8rem' }}>
                  Drag & drop JPG, PNG, WebP, HEIC, or PDF receipts here, or press <kbd>Ctrl+V</kbd> to paste a screenshot. Originals are stored content-addressed in IndexedDB without duplication. Inventory is never modified until Stage 5 confirmation.
                </span>
              </div>

              {ocrNotice && (
                <div className="dp-banner" role="status">
                  <span>{ocrNotice}</span>
                </div>
              )}

              {/* Captured Multi-Page Queue & Manual Image Correction Controls */}
              {pages.length > 0 && activePage && (
                <div className="dp-studio-split">
                  <div className="dp-card dp-stack" style={{ padding: 12, gap: 10 }}>
                    <div className="dp-between">
                      <strong>Captured Pages ({pages.length})</strong>
                      <button type="button" className="dp-btn dp-btn-sm" onClick={() => fileInputRef.current?.click()}>
                        <Plus size={13} /> Add Photo (Long Receipt)
                      </button>
                    </div>
                    <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      {pages.map((pg, idx) => (
                        <div key={pg.id} className="dp-row" style={{ gap: 3 }}>
                          <button
                            type="button"
                            className={`dp-btn dp-btn-sm ${idx === activePageIdx ? 'dp-btn-primary' : ''}`}
                            onClick={() => setActivePageIdx(idx)}
                          >
                            Page {idx + 1} ({pg.sourceKind})
                          </button>
                          <button
                            type="button"
                            className="dp-icon-btn"
                            aria-label={`Remove page ${idx + 1}`}
                            onClick={() => {
                              setPages((prev) => prev.filter((_, i) => i !== idx));
                              setActivePageIdx(0);
                            }}
                          >
                            <X size={12} />
                          </button>
                        </div>
                      ))}
                    </div>

                    {activePage.sourceKind !== 'pdf' && (
                      <div className="dp-stack" style={{ gap: 8, fontSize: '0.82rem' }}>
                        <strong><Sliders size={13} /> Manual Image Cleanup Before OCR</strong>
                        <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            onClick={() =>
                              setPages((prev) =>
                                prev.map((pg, idx) =>
                                  idx === activePageIdx
                                    ? { ...pg, rotationDeg: (((pg.rotationDeg + 90) % 360) as 0 | 90 | 180 | 270), enhancedBlobHash: undefined }
                                    : pg
                                )
                              )
                            }
                          >
                            <RotateCw size={13} /> Rotate 90° ({activePage.rotationDeg}°)
                          </button>
                          <label className="dp-row" style={{ gap: 4 }}>
                            <input
                              type="checkbox"
                              checked={activePage.shadowReduction}
                              onChange={(e) =>
                                setPages((prev) =>
                                  prev.map((pg, idx) => (idx === activePageIdx ? { ...pg, shadowReduction: e.target.checked, enhancedBlobHash: undefined } : pg))
                                )
                              }
                            />
                            Shadow Removal
                          </label>
                          <label className="dp-row" style={{ gap: 4 }}>
                            <input
                              type="checkbox"
                              checked={activePage.noiseReduction}
                              onChange={(e) =>
                                setPages((prev) =>
                                  prev.map((pg, idx) => (idx === activePageIdx ? { ...pg, noiseReduction: e.target.checked, enhancedBlobHash: undefined } : pg))
                                )
                              }
                            />
                            Noise Reduction
                          </label>
                          <label className="dp-row" style={{ gap: 4 }}>
                            <input
                              type="checkbox"
                              checked={activePage.bwMode}
                              onChange={(e) =>
                                setPages((prev) =>
                                  prev.map((pg, idx) => (idx === activePageIdx ? { ...pg, bwMode: e.target.checked, enhancedBlobHash: undefined } : pg))
                                )
                              }
                            />
                            High-Contrast B&W
                          </label>
                        </div>
                        <label className="dp-row" style={{ gap: 8 }}>
                          <span>Contrast ({activePage.contrastBoost}%):</span>
                          <input
                            type="range"
                            min={0}
                            max={100}
                            value={activePage.contrastBoost}
                            onChange={(e) =>
                              setPages((prev) =>
                                prev.map((pg, idx) => (idx === activePageIdx ? { ...pg, contrastBoost: Number(e.target.value), enhancedBlobHash: undefined } : pg))
                              )
                            }
                          />
                        </label>
                        <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                          <button type="button" className="dp-btn dp-btn-sm" onClick={() => void enhanceActivePage()}>
                            <Sparkles size={13} /> Apply Crop & Enhancement Preview
                          </button>
                          <button type="button" className="dp-btn dp-btn-sm" onClick={() => setShowEnhanced((v) => !v)}>
                            Showing: {showEnhanced ? 'Enhanced' : 'Original'}
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="dp-row" style={{ gap: 8, flexWrap: 'wrap', paddingTop: 6, borderTop: '1px dotted var(--dp-border)' }}>
                      <label className="dp-row" style={{ gap: 6, fontSize: '0.82rem' }}>
                        <span>OCR Engine:</span>
                        <select
                          aria-label="OCR engine mode"
                          className="dp-select"
                          style={{ width: 'auto' }}
                          value={ocrEngineMode}
                          onChange={(e) => setOcrEngineMode(e.target.value as typeof ocrEngineMode)}
                        >
                          <option value="auto">
                            Auto ({settings.gpuConfig?.enabled && settings.gpuConfig?.privacyOptIn ? 'Self-Hosted GPU → Offline Local' : 'Offline Local Tesseract.js'})
                          </option>
                          <option value="local">Offline Local Only (Tesseract.js)</option>
                          <option value="gpu">Self-Hosted RTX 5050 GPU (Opt-In)</option>
                          <option value="manual">Manual Transcription</option>
                        </select>
                      </label>
                      <button type="button" className="dp-btn dp-btn-primary" onClick={() => void runReceiptRecognition()}>
                        Process & Recognize Receipt <ArrowRight size={14} />
                      </button>
                    </div>
                  </div>

                  <div className="dp-card dp-stack" style={{ padding: 12, gap: 6, alignItems: 'center' }}>
                    {previewUrl && !previewDecodeError ? (
                      <img
                        src={previewUrl}
                        alt={`Receipt page ${activePage.pageNumber}`}
                        onError={() => setPreviewDecodeError(true)}
                        style={{ maxWidth: '100%', maxHeight: 420, objectFit: 'contain', borderRadius: 6 }}
                      />
                    ) : previewIsHeic || previewDecodeError ? (
                      <div className="dp-banner warn" role="status" style={{ fontSize: '0.82rem' }}>
                        <span>
                          Original {previewIsHeic ? 'HEIC/HEIF' : 'image'} file is safely saved in Planaday storage, but this browser cannot natively decode the image preview. Use the optional GPU OCR worker, or convert to JPEG/PNG / paste receipt text below.
                        </span>
                      </div>
                    ) : (
                      <div className="dp-muted" style={{ padding: 24 }}>
                        {activePage.sourceKind === 'pdf' ? 'PDF receipt queued — ready for text extraction.' : 'Loading receipt preview…'}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Direct Text / Paste Digital Receipt Fallback (100% Offline) */}
              <details className="dp-details">
                <summary>Or paste raw digital/email receipt text directly (100% offline parser)</summary>
                <div className="dp-stack" style={{ gap: 8, marginTop: 8 }}>
                  <textarea
                    className="dp-textarea"
                    rows={6}
                    aria-label="Paste receipt text"
                    placeholder={"TRADER JOE'S #123\n11/28/2026 05:14 PM\nTOFU FIRM ORGANIC 14 OZ   2.49\nTOMATO BASIL MARINARA   1.99\nSUBTOTAL   4.48\nTAX   0.00\nTOTAL   4.48"}
                    value={rawOcrText}
                    onChange={(e) => setRawOcrText(e.target.value)}
                  />
                  <div className="dp-row">
                    <button
                      type="button"
                      className="dp-btn dp-btn-primary dp-btn-sm"
                      disabled={!rawOcrText.trim()}
                      onClick={() => {
                        applyParsedText(rawOcrText, [], 95);
                        setStage(3);
                      }}
                    >
                      Parse Pasted Receipt Text <ArrowRight size={13} />
                    </button>
                  </div>
                </div>
              </details>
            </div>
          )}

          {/* STAGE 2 — PROCESS & RECOGNIZE (§2, §17) */}
          {stage === 2 && (
            <div className="dp-card dp-stack" style={{ padding: 16, gap: 12 }}>
              <div className="dp-between">
                <strong id={progressLabelId}>Recognizing Receipt Text & Structure</strong>
                {ocrBusy && (
                  <button
                    type="button"
                    className="dp-btn dp-btn-danger dp-btn-sm"
                    onClick={() => {
                      cancelRunRef.current = true;
                    }}
                  >
                    Cancel Processing
                  </button>
                )}
              </div>
              <progress
                className="dp-receipt-progress"
                max={100}
                value={ocrProgressPct}
                aria-labelledby={progressLabelId}
              />
              <div role="status" aria-live="polite" className="dp-muted" style={{ fontSize: '0.84rem' }}>
                {ocrStatusText || 'Ready to process receipt.'} ({ocrProgressPct}%)
              </div>
              {ocrNotice && <div className="dp-banner">{ocrNotice}</div>}
              {!ocrBusy && (
                <div className="dp-row" style={{ gap: 8 }}>
                  <button type="button" className="dp-btn dp-btn-sm" onClick={() => setStage(1)}>
                    <ArrowLeft size={13} /> Back to Capture
                  </button>
                  <button type="button" className="dp-btn dp-btn-primary dp-btn-sm" onClick={() => setStage(3)}>
                    Continue to Review <ArrowRight size={13} />
                  </button>
                </div>
              )}
            </div>
          )}

          {/* STAGE 3 — INTERACTIVE RECEIPT REVIEW SCREEN (§6) */}
          {stage === 3 && (
            <div className="dp-stack" style={{ gap: 12 }}>
              {reprocessingReceipt && (
                <p className="dp-muted">Correct this saved receipt in place. Keep the destinations for items already added to pantry, household storage, or groceries.</p>
              )}
              {/* Duplicate & Session Reconciliation Alert Banner (§9, §14) */}
              {duplicateWarnings.length > 0 && (
                <div className="dp-banner danger" role="alert" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
                  <strong><AlertTriangle size={15} /> Potential Duplicate / Existing Session Detected ({duplicateWarnings.length})</strong>
                  {duplicateWarnings.map((w, i) => (
                    <div key={i} className="dp-between" style={{ gap: 8, flexWrap: 'wrap', fontSize: '0.83rem' }}>
                      <span>{w.reason}</span>
                      <div className="dp-row" style={{ gap: 6 }}>
                        {(w.kind === 'receipt_image' || w.kind === 'receipt_transaction' || w.kind === 'receipt_lines') && (
                          <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            onClick={() => {
                              setLibraryReceiptId(w.recordId);
                              setTopTab('library');
                            }}
                          >
                            Inspect Prior Import
                          </button>
                        )}
                        {w.kind === 'shopping_session' && !reprocessingReceipt && (
                          <button
                            type="button"
                            className={`dp-btn dp-btn-sm ${reconcileShoppingSessionId === w.recordId ? 'dp-btn-primary' : ''}`}
                            onClick={() =>
                              setReconcileShoppingSessionId((cur) => (cur === w.recordId ? '' : w.recordId))
                            }
                          >
                            {reconcileShoppingSessionId === w.recordId ? '✓ Reconciling Session (No Duplicate Lots)' : 'Reconcile Shopping Session'}
                          </button>
                        )}
                        {w.kind === 'existing_expense' && !reprocessingReceipt && (
                          <button
                            type="button"
                            className={`dp-btn dp-btn-sm ${linkExistingExpenseId === w.recordId ? 'dp-btn-primary' : ''}`}
                            onClick={() =>
                              setLinkExistingExpenseId((cur) => (cur === w.recordId ? '' : w.recordId))
                            }
                          >
                            {linkExistingExpenseId === w.recordId ? '✓ Linked to Existing Expense' : 'Link Existing Expense'}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                  {highSeverityDuplicate && (
                    <label className="dp-row" style={{ gap: 6, fontSize: '0.82rem' }}>
                      <input
                        type="checkbox"
                        checked={allowDuplicateOverride}
                        onChange={(e) => setAllowDuplicateOverride(e.target.checked)}
                      />
                      I inspected the prior import and intentionally want to import this receipt anyway
                    </label>
                  )}
                </div>
              )}

              {/* Totals Reconciliation Warning (§5) */}
              {financeRecon.status === 'discrepancy' && (
                <div className="dp-banner" role="alert" style={{ borderColor: 'var(--dp-warn)' }}>
                  <span>
                    <AlertTriangle size={14} /> <strong>Total Discrepancy Detected:</strong> Extracted items + tax ={' '}
                    <strong>{formatCents(financeRecon.totalCents, currency)}</strong> vs. Printed Total{' '}
                    <strong>{formatCents(printedTotalCents ?? 0, currency)}</strong> (difference{' '}
                    <strong>{formatCents(financeRecon.discrepancyCents, currency)}</strong>). Check quantities, prices, discounts and taxes against the receipt.
                  </span>
                </div>
              )}

              <div className={pages.length > 0 ? 'dp-receipt-review-split' : 'dp-stack'}>
                {/* Left Side-by-Side Receipt Image & Raw OCR Text (Desktop Sticky, Mobile Stacked) */}
                {pages.length > 0 && (
                  <div className="dp-card dp-stack dp-receipt-image-pane" style={{ padding: 10, gap: 8 }}>
                    <div className="dp-between">
                      <strong style={{ fontSize: '0.85rem' }}>Original Receipt ({pages.length}p)</strong>
                      <button type="button" className="dp-btn dp-btn-sm" onClick={() => setShowEnhanced((v) => !v)}>
                        {showEnhanced ? 'Enhanced' : 'Original'}
                      </button>
                    </div>
                    {previewUrl && !previewDecodeError ? (
                      <img
                        src={previewUrl}
                        alt="Scanned receipt reference"
                        onError={() => setPreviewDecodeError(true)}
                        style={{ width: '100%', maxHeight: 460, objectFit: 'contain', borderRadius: 6, border: '1px solid var(--dp-border)' }}
                      />
                    ) : previewIsHeic || previewDecodeError ? (
                      <div className="dp-banner warn" role="status" style={{ fontSize: '0.78rem' }}>
                        HEIC / unsupported browser image preview preserved safely in storage. Use GPU OCR or edit extracted text below.
                      </div>
                    ) : (
                      <div className="dp-muted" style={{ fontSize: '0.8rem' }}>PDF / text receipt reference</div>
                    )}
                    {pages.length > 1 && (
                      <div className="dp-row" style={{ gap: 4, flexWrap: 'wrap' }}>
                        {pages.map((pg, idx) => (
                          <button
                            key={pg.id}
                            type="button"
                            className={`dp-btn dp-btn-sm ${idx === activePageIdx ? 'dp-btn-primary' : ''}`}
                            onClick={() => setActivePageIdx(idx)}
                          >
                            P{idx + 1}
                          </button>
                        ))}
                      </div>
                    )}
                    <details className="dp-details">
                      <summary>Extracted OCR Text (Editable)</summary>
                      <div className="dp-stack" style={{ gap: 6, marginTop: 6 }}>
                        <textarea
                          className="dp-textarea"
                          rows={6}
                          aria-label="Extracted OCR receipt text"
                          value={rawOcrText}
                          onChange={(e) => setRawOcrText(e.target.value)}
                        />
                        <button
                          type="button"
                          className="dp-btn dp-btn-sm"
                          onClick={() => {
                            applyParsedText(rawOcrText, [], fieldConfidence.overall || 85);
                            pushToast('Re-parsed edited receipt text');
                          }}
                        >
                          Re-Parse Edited Text
                        </button>
                      </div>
                    </details>
                  </div>
                )}

                {/* Right Pane: Transaction Metadata + Bulk Controls + Responsive Product Table */}
                <div className="dp-stack" style={{ gap: 12, minWidth: 0 }}>
                  {/* Merchant & Transaction Details */}
                  <div className="dp-card dp-stack" style={{ padding: 12, gap: 8 }}>
                    <div className="dp-between" style={{ flexWrap: 'wrap', gap: 6 }}>
                      <strong>Merchant & Transaction Details</strong>
                      <span className="dp-pill">
                        Confidence: {fieldConfidence.overall}% · Recon:{' '}
                        {financeRecon.status === 'balanced' ? 'Balanced ✓' : financeRecon.status === 'discrepancy' ? 'Discrepancy ⚠️' : 'Incomplete'}
                      </span>
                    </div>
                    <div className="dp-grid-3" style={{ gap: 8, fontSize: '0.82rem' }}>
                      <label className="dp-stack" style={{ gap: 2 }}>
                        <span className="dp-muted">Merchant ({fieldConfidence.merchant}%)</span>
                        <input className="dp-input" value={merchant} onChange={(e) => setMerchant(e.target.value)} placeholder="Merchant name…" />
                      </label>
                      <label className="dp-stack" style={{ gap: 2 }}>
                        <span className="dp-muted">Date ({fieldConfidence.date}%)</span>
                        <input type="date" className="dp-input" value={transactionDate} onChange={(e) => setTransactionDate(e.target.value)} />
                      </label>
                      <label className="dp-stack" style={{ gap: 2 }}>
                        <span className="dp-muted">Time / Store #</span>
                        <div className="dp-row" style={{ gap: 4 }}>
                          <input className="dp-input" style={{ width: 78 }} value={transactionTime} onChange={(e) => setTransactionTime(e.target.value)} placeholder="HH:MM" />
                          <input className="dp-input" style={{ flex: 1 }} value={storeNumber} onChange={(e) => setStoreNumber(e.target.value)} placeholder="Store #" />
                        </div>
                      </label>
                      <label className="dp-stack" style={{ gap: 2 }}>
                        <span className="dp-muted">Transaction ID</span>
                        <input className="dp-input" value={transactionId} onChange={(e) => setTransactionId(e.target.value)} />
                      </label>
                      {/* Prompt 2.2 (S25.04): money is entered as text and committed once valid; a refund total may be negative. */}
                      <CurrencyInput label={`Printed Total (${fieldConfidence.total}%)`} currencySymbol="" allowEmpty allowNegative
                        min={-1_000_000} max={1_000_000}
                        value={printedTotalCents === null ? null : fromCents(printedTotalCents)}
                        onCommit={(next) => setPrintedTotalCents(next === null ? null : toCents(next))}
                        onValidityChange={markReview('total')} />
                      <label className="dp-stack" style={{ gap: 2 }}>
                        <span className="dp-muted">Sales Tax / Currency</span>
                        <div className="dp-row" style={{ gap: 4 }}>
                          <CurrencyInput className="dp-field-compact" label="Sales tax" hideLabel currencySymbol="" allowNegative min={-1_000_000} max={1_000_000}
                            value={fromCents(taxCents)}
                            onCommit={(next) => setTaxCents(toCents(next ?? 0))}
                            onValidityChange={markReview('tax')} />
                          <input
                            className="dp-input"
                            style={{ width: 64 }}
                            value={currency}
                            onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                            aria-label="Receipt currency"
                          />
                        </div>
                      </label>
                      <label className="dp-stack" style={{ gap: 2 }}>
                        <span className="dp-muted">Payment Method (Masked Only)</span>
                        <div className="dp-row" style={{ gap: 4 }}>
                          <input className="dp-input" style={{ flex: 1 }} value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)} placeholder="Visa / Cash" />
                          <input className="dp-input" style={{ width: 78 }} value={paymentMaskedId} onChange={(e) => setPaymentMaskedId(e.target.value.replace(/\d(?=\d{4})/g, '*'))} placeholder="****1234" />
                        </div>
                      </label>
                    </div>
                  </div>

                  {/* Bulk Actions & Filter Bar */}
                  <div className="dp-card dp-row" style={{ padding: 10, gap: 6, flexWrap: 'wrap', fontSize: '0.8rem' }}>
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm"
                      onClick={() => setSelectedLineIds(new Set(visibleLines.map((l) => l.id)))}
                    >
                      Select All ({visibleLines.length})
                    </button>
                    <button type="button" className="dp-btn dp-btn-sm" onClick={() => setSelectedLineIds(new Set())}>
                      Deselect All
                    </button>
                    <select
                      aria-label="Filter lines by category"
                      className="dp-select"
                      style={{ width: 'auto' }}
                      value={lineCategoryFilter}
                      onChange={(e) => setLineCategoryFilter(e.target.value)}
                    >
                      <option value="all">All Categories</option>
                      {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                    <label className="dp-row" style={{ gap: 4 }}>
                      <input type="checkbox" checked={uncertainOnly} onChange={(e) => setUncertainOnly(e.target.checked)} />
                      Uncertain Only ({lines.filter((l) => l.uncertain).length})
                    </label>
                    <select
                      aria-label="Bulk action for selected lines"
                      className="dp-select"
                      style={{ width: 'auto' }}
                      defaultValue=""
                      onChange={(e) => {
                        const act = e.target.value as ReceiptLineAction | '';
                        if (!act || selectedLineIds.size === 0) return;
                        setLines((prev) => prev.map(l => selectedLineIds.has(l.id) && !lockedLineIds.has(l.id) ? { ...l, action: act } : l));
                        e.target.value = '';
                      }}
                    >
                      <option value="">Bulk Action ({selectedLineIds.size})…</option>
                      <option value="create_lot">Create Separate Pantry Lot</option>
                      <option value="household_supply">Route to Household Supplies</option>
                      <option value="record_only">Record Purchase Only</option>
                      <option value="exclude">Exclude from Processing</option>
                    </select>
                    <select
                      aria-label="Bulk storage location for selected lines"
                      className="dp-select"
                      style={{ width: 'auto' }}
                      defaultValue=""
                      onChange={(e) => {
                        const zone = e.target.value;
                        if (!zone || selectedLineIds.size === 0) return;
                        setLines((prev) => prev.map((l) => (selectedLineIds.has(l.id) ? { ...l, targetZone: zone } : l)));
                        e.target.value = '';
                      }}
                    >
                      <option value="">Bulk Zone…</option>
                      {allZones.map((z) => <option key={z} value={z}>{z}</option>)}
                    </select>
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm"
                      onClick={() => {
                        const id = createId('rln');
                        setLines((prev) => [
                          ...prev,
                          {
                            id,
                            rawDescriptions: ['MANUAL ENTRY'],
                            rawLineNumbers: [],
                            normalizedName: 'New Item',
                            canonicalIngredient: 'new item',
                            kind: 'item',
                            quantity: 1,
                            unit: 'item',
                            unitPriceCents: 0,
                            extendedPriceCents: 0,
                            discountCents: 0,
                            taxable: false,
                            category: 'Pantry',
                            expenseCategory: 'Groceries',
                            confidence: 100,
                            uncertain: false,
                            action: 'create_product_and_lot',
                            targetZone: 'Dry Pantry',
                            expirationDateKind: 'unknown',
                            rememberMapping: false,
                          },
                        ]);
                        setSelectedLineIds((prev) => new Set([...prev, id]));
                      }}
                    >
                      <Plus size={13} /> Add Line
                    </button>
                  </div>

                  {/* Responsive Semantic Product Review Table (container-query stacked on narrow screens) */}
                  <div
                    tabIndex={0}
                    role="region"
                    aria-labelledby={tableCaptionId}
                    className="dp-receipt-table-wrap"
                  >
                    <table className="dp-receipt-table">
                      <caption id={tableCaptionId} style={{ padding: '6px 10px', textAlign: 'left', fontWeight: 600 }}>
                        Extracted Receipt Products ({visibleLines.length} shown of {lines.length})
                      </caption>
                      <thead>
                        <tr>
                          <th>Sel</th>
                          <th>Product &amp; Raw Receipt Text</th>
                          <th>Qty &amp; Size</th>
                          <th>Price</th>
                          <th>Category &amp; Storage</th>
                          <th>Freshness / Expiry</th>
                          <th>Action &amp; Matches</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleLines.map((line) => (
                          <tr
                            key={line.id}
                            className={`${line.uncertain ? 'is-uncertain' : ''} ${line.action === 'exclude' ? 'is-excluded' : ''}`}
                          >
                            <td>
                              <input
                                type="checkbox"
                                aria-label={`Select ${line.normalizedName}`}
                                checked={selectedLineIds.has(line.id)}
                                onChange={(e) => {
                                  setSelectedLineIds((prev) => {
                                    const next = new Set(prev);
                                    if (e.target.checked) next.add(line.id);
                                    else next.delete(line.id);
                                    return next;
                                  });
                                }}
                              />
                            </td>
                            <td>
                              <input
                                aria-label={`Normalized product name for ${line.rawDescriptions[0] || 'item'}`}
                                className="dp-input"
                                style={{ width: '100%', padding: '3px 6px', fontWeight: 600 }}
                                value={line.normalizedName}
                                onChange={(e) =>
                                  updateLine(line.id, (c) => ({
                                    ...c,
                                    normalizedName: e.target.value,
                                    canonicalIngredient: canonicalizeIngredientName(e.target.value),
                                    rememberMapping: true,
                                  }))
                                }
                              />
                              <div className="dp-muted" style={{ fontSize: '0.73rem', marginTop: 3 }}>
                                Raw: <code>{line.rawDescriptions.join(' + ')}</code>{' '}
                                <span className="dp-pill" style={{ fontSize: '0.68rem' }}>
                                  {line.confidence}%{line.uncertain ? ' ⚠️' : ''}
                                </span>
                                {line.kind !== 'item' && (
                                  <span className="dp-pill" style={{ fontSize: '0.68rem', marginLeft: 4 }}>
                                    {line.kind}
                                  </span>
                                )}
                              </div>
                              <label className="dp-row" style={{ gap: 4, fontSize: '0.72rem', marginTop: 3 }}>
                                <input
                                  type="checkbox"
                                  checked={line.rememberMapping}
                                  onChange={(e) => updateLine(line.id, (c) => ({ ...c, rememberMapping: e.target.checked }))}
                                />
                                Remember mapping offline
                              </label>
                            </td>
                            <td>
                              <div className="dp-row" style={{ gap: 3 }}>
                                <DecimalInput className="dp-field-xs" label={`Quantity for ${line.normalizedName}`} hideLabel precision={3}
                                  min={0} max={100000} value={line.quantity}
                                  onCommit={(q) => {
                                    if (q === null) return;
                                    updateLine(line.id, (c) => ({
                                      ...c,
                                      quantity: q,
                                      extendedPriceCents: multiplyCents(c.unitPriceCents, q),
                                    }));
                                  }}
                                  onValidityChange={markReview(`qty:${line.id}`)} />
                                <input
                                  aria-label={`Unit for ${line.normalizedName}`}
                                  disabled={lockedLineIds.has(line.id)}
                                  className="dp-input"
                                  style={{ width: 54, padding: '3px 4px' }}
                                  value={line.unit}
                                  onChange={(e) => updateLine(line.id, (c) => ({ ...c, unit: e.target.value }))}
                                />
                              </div>
                              <div className="dp-row" style={{ gap: 3, marginTop: 3 }}>
                                <DecimalInput className="dp-field-xs" label={`Package size for ${line.normalizedName}`} hideLabel precision={3}
                                  allowEmpty min={0} max={100000} placeholder="Size" value={line.packageSize ?? null}
                                  onCommit={(size) => updateLine(line.id, (c) => ({ ...c, packageSize: size ?? undefined }))}
                                  onValidityChange={markReview(`size:${line.id}`)} />
                                <input
                                  aria-label={`Package unit for ${line.normalizedName}`}
                                  className="dp-input"
                                  style={{ width: 56, padding: '2px 4px', fontSize: '0.75rem' }}
                                  placeholder="oz/g"
                                  value={line.packageUnit ?? ''}
                                  onChange={(e) =>
                                    updateLine(line.id, (c) => ({
                                      ...c,
                                      packageUnit: e.target.value.trim() || undefined,
                                    }))
                                  }
                                />
                              </div>
                            </td>
                            <td>
                              <div className="dp-stack" style={{ gap: 3 }}>
                                {/* Discount and coupon lines are negative, as before. */}
                                <CurrencyInput className="dp-field-compact" label={`Extended total for ${line.normalizedName}`} hideLabel currencySymbol=""
                                  allowNegative min={-1_000_000} max={1_000_000} value={fromCents(line.extendedPriceCents)}
                                  onCommit={(next) => {
                                    if (next === null) return;
                                    const ext = toCents(next);
                                    updateLine(line.id, (c) => ({
                                      ...c,
                                      extendedPriceCents: ext,
                                      unitPriceCents: c.quantity > 0 ? Math.round(ext / c.quantity) : ext,
                                    }));
                                  }}
                                  onValidityChange={markReview(`ext:${line.id}`)} />
                                <span className="dp-muted" style={{ fontSize: '0.72rem' }}>
                                  {formatCents(line.unitPriceCents, currency)}/u
                                  {line.taxable === true ? ' · Tax' : line.taxable === false ? ' · Non-tax' : ''}
                                </span>
                              </div>
                            </td>
                            <td>
                              <div className="dp-stack" style={{ gap: 3 }}>
                                <select
                                  aria-label={`Expense category for ${line.normalizedName}`}
                                  className="dp-select"
                                  style={{ padding: '3px 5px', fontSize: '0.78rem' }}
                                  value={line.expenseCategory}
                                  onChange={(e) => updateLine(line.id, (c) => ({ ...c, expenseCategory: e.target.value }))}
                                >
                                  {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                                </select>
                                <select
                                  aria-label={`Storage zone for ${line.normalizedName}`}
                                  className="dp-select"
                                  style={{ padding: '3px 5px', fontSize: '0.78rem' }}
                                  value={line.targetZone}
                                  onChange={(e) => updateLine(line.id, (c) => ({ ...c, targetZone: e.target.value }))}
                                >
                                  {allZones.map((z) => <option key={z} value={z}>{z}</option>)}
                                </select>
                              </div>
                            </td>
                            <td>
                              <div className="dp-stack" style={{ gap: 3 }}>
                                <input
                                  aria-label={`Expiration date for ${line.normalizedName}`}
                                  type="date"
                                  className="dp-input"
                                  style={{ padding: '2px 5px', fontSize: '0.76rem' }}
                                  value={line.expirationDate || ''}
                                  onChange={(e) =>
                                    updateLine(line.id, (c) => ({
                                      ...c,
                                      expirationDate: e.target.value || undefined,
                                      expirationDateKind: e.target.value ? 'user_entered' : 'unknown',
                                    }))
                                  }
                                />
                                <select
                                  aria-label={`Date certainty type for ${line.normalizedName}`}
                                  className="dp-select"
                                  style={{ padding: '2px 4px', fontSize: '0.72rem' }}
                                  value={line.expirationDateKind}
                                  onChange={(e) =>
                                    updateLine(line.id, (c) => ({
                                      ...c,
                                      expirationDateKind: e.target.value as ExpirationDateKind,
                                    }))
                                  }
                                >
                                  {Object.entries(EXPIRY_KIND_LABELS).map(([k, lbl]) => (
                                    <option key={k} value={k}>{lbl}</option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  className="dp-btn dp-btn-sm"
                                  style={{ fontSize: '0.7rem', padding: '2px 5px' }}
                                  onClick={() => {
                                    setPkgDateLineId(line.id);
                                    setPkgDateText('');
                                  }}
                                >
                                  <Calendar size={11} /> Scan Date Photo
                                </button>
                              </div>
                            </td>
                            <td>
                              <div className="dp-stack" style={{ gap: 3 }}>
                                <select
                                  aria-label={`Import action for ${line.normalizedName}`}
                                  disabled={lockedLineIds.has(line.id)}
                                  className="dp-select"
                                  style={{ padding: '3px 5px', fontSize: '0.76rem' }}
                                  value={line.action}
                                  onChange={(e) =>
                                    updateLine(line.id, (c) => ({ ...c, action: e.target.value as ReceiptLineAction }))
                                  }
                                >
                                  <option value="create_product_and_lot">Create New Product &amp; Lot</option>
                                  <option value="create_lot">Create Separate Pantry Lot (FEFO)</option>
                                  <option value="add_existing_lot" disabled={!line.matchedPantryLotId}>
                                    Add to Existing Pantry Lot
                                  </option>
                                  <option value="household_supply">Route to Household Supplies</option>
                                  <option value="record_only">Record Purchase Only</option>
                                  <option value="exclude">Exclude from Processing</option>
                                </select>
                                {(activeGroceries.length > 0 || line.matchedGroceryId) && (
                                  <select
                                    aria-label={`Match grocery list item for ${line.normalizedName}`}
                                    disabled={lockedLineIds.has(line.id)}
                                    className="dp-select"
                                    style={{ padding: '2px 4px', fontSize: '0.72rem' }}
                                    value={line.matchedGroceryId || ''}
                                    onChange={(e) => {
                                      const gid = e.target.value || null;
                                      const g = activeGroceries.find((it) => it.id === gid);
                                      updateLine(line.id, (c) => ({
                                        ...c,
                                        matchedGroceryId: gid,
                                        matchedGroceryTitle: g?.title ?? null,
                                        matchedGroceryPlannedQty: g?.payload.quantity ?? null,
                                      }));
                                    }}
                                  >
                                    <option value="">No Grocery List Match</option>
                                    {line.matchedGroceryId && !activeGroceries.some(g => g.id === line.matchedGroceryId) && (
                                      <option value={line.matchedGroceryId}>{line.matchedGroceryTitle || 'Saved grocery item'}</option>
                                    )}
                                    {activeGroceries.map((g) => (
                                      <option key={g.id} value={g.id}>
                                        Grocery: {g.title} ({g.payload.quantity} {g.payload.unit})
                                      </option>
                                    ))}
                                  </select>
                                )}
                                {line.matchedGroceryId && (
                                  <label className="dp-row" style={{ gap: 4, fontSize: '0.7rem' }}>
                                    <input
                                      type="checkbox"
                                      checked={Boolean(line.isSubstitution)}
                                      onChange={(e) => updateLine(line.id, (c) => ({ ...c, isSubstitution: e.target.checked }))}
                                    />
                                    Substitution
                                  </label>
                                )}
                                <button
                                  type="button"
                                  className="dp-icon-btn"
                                  aria-label={`Remove line ${line.normalizedName}`}
                                  disabled={lockedLineIds.has(line.id)}
                                  style={{ alignSelf: 'flex-end', width: 24, height: 24 }}
                                  onClick={() => setLines((prev) => prev.filter((l) => l.id !== line.id))}
                                >
                                  <Trash2 size={12} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {parseWarnings.length > 0 && (
                    <div className="dp-card" style={{ padding: 10, fontSize: '0.8rem', borderColor: 'var(--dp-warn)' }}>
                      <strong>Parser Notes:</strong>
                      <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                        {parseWarnings.map((w, idx) => <li key={idx}>{w}</li>)}
                      </ul>
                    </div>
                  )}

                  <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
                    <button type="button" className="dp-btn" onClick={() => {
                      if (reprocessingReceipt) {
                        resetScanner();
                        setTopTab('library');
                      } else setStage(1);
                    }}>
                      <ArrowLeft size={14} /> {reprocessingReceipt ? 'Cancel correction' : 'Back to Capture'}
                    </button>
                    <button
                      type="button"
                      className="dp-btn dp-btn-primary"
                      disabled={lines.filter((l) => l.action !== 'exclude').length === 0 || reviewBlocked}
                      title={reviewBlocked ? 'Fix the highlighted number first' : undefined}
                      onClick={() => setStage(4)}
                    >
                      Preview Inventory &amp; Finance Changes <ArrowRight size={14} />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* STAGE 4 — PREVIEW INVENTORY & FINANCIAL CHANGES (§6, §10, §19) */}
          {stage === 4 && (
            <div className="dp-stack" style={{ gap: 12 }}>
              <div className="dp-card dp-stack" style={{ padding: 14, gap: 8 }}>
                <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <strong>Transaction &amp; Total Reconciliation Check</strong>
                  <span
                    className="dp-pill"
                    style={{
                      borderColor: financeRecon.status === 'balanced' ? 'var(--dp-ok)' : 'var(--dp-warn)',
                      color: financeRecon.status === 'balanced' ? 'var(--dp-ok)' : 'var(--dp-warn)',
                    }}
                  >
                    {financeRecon.status === 'balanced'
                      ? 'Totals Reconciled ✓'
                      : financeRecon.status === 'incomplete' ? 'Total or receipt line missing'
                        : `Difference ${formatCents(financeRecon.discrepancyCents, currency)}`}
                  </span>
                </div>
                <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8, fontSize: '0.85rem' }}>
                  <span>Merchant: <strong>{merchant || 'Unknown'}</strong></span>
                  <span>Date: <strong>{transactionDate}</strong></span>
                  <span>Merchandise subtotal <strong>{formatCents(financeRecon.merchandiseCents, currency)}</strong></span>
                  <span>Tax: <strong>{formatCents(taxCents, currency)}</strong></span>
                  {financeRecon.discountCents > 0 && (
                    <span>Discounts <strong>−{formatCents(financeRecon.discountCents, currency)}</strong></span>
                  )}
                  {financeRecon.depositCents !== 0 && (
                    <span>Deposits <strong>{formatCents(financeRecon.depositCents, currency)}</strong></span>
                  )}
                  <span>Calculated total <strong>{formatCents(financeRecon.totalCents, currency)}</strong></span>
                  <span>Receipt total <strong>{printedTotalCents === null ? 'Enter in Review' : formatCents(printedTotalCents, currency)}</strong></span>
                </div>
                {financeRecon.status === 'discrepancy' && (
                  <div className="dp-stack" style={{ gap: 6 }}>
                    <p className="dp-muted">Check for missing or repeated items, misread prices and tax, or discounts reported separately.</p>
                    {lines.some(line => line.action !== 'exclude' && line.uncertain) && (
                      <ul>
                        {lines.filter(line => line.action !== 'exclude' && line.uncertain).map(line => (
                          <li key={line.id}>{line.normalizedName}{line.uncertainReasons?.length ? ` — ${line.uncertainReasons.join(', ')}` : ''}</li>
                        ))}
                      </ul>
                    )}
                    <label className="dp-stack">
                      <span>Reason for confirming with a difference</span>
                      <textarea className="dp-textarea" rows={2} value={discrepancyOverrideReason}
                        onChange={e => setDiscrepancyOverrideReason(e.target.value)} />
                    </label>
                  </div>
                )}
              </div>

              <div className="dp-grid-2" style={{ gap: 12 }}>
                {reprocessingReceipt ? (
                  <div className="dp-card dp-stack" style={{ padding: 14, gap: 6 }}>
                    <strong><Package size={15} /> Saved Inventory &amp; Grocery Items</strong>
                    <p className="dp-muted">Quantity edits adjust the remaining stock for the original purchase and preserve recorded consumption and returns.</p>
                  </div>
                ) : (
                <div className="dp-card dp-stack" style={{ padding: 14, gap: 6 }}>
                  <strong><Package size={15} /> Pantry &amp; Household Changes</strong>
                  <span className="dp-muted" style={{ fontSize: '0.8rem' }}>
                    Creating {preview.inventoryLotsToCreate.length} new FEFO lot(s), incrementing {preview.inventoryLotsToIncrement.length} existing lot(s), routing {preview.householdSuppliesToAdd.length} household supply item(s).
                  </span>
                  {preview.skippedDueToShoppingSessionCount > 0 && (
                    <span className="dp-pill highlight">
                      Reconciling Shopping Session: {preview.skippedDueToShoppingSessionCount} already-stocked item(s) updated in place (zero duplicate lots!)
                    </span>
                  )}
                  {preview.inventoryLotsToCreate.map((l) => (
                    <div key={l.lineId} style={{ fontSize: '0.82rem', padding: '4px 6px', background: 'var(--dp-surface-2)', borderRadius: 4 }}>
                      + <strong>{l.quantity} {l.unit}</strong> {l.name} → <em>{l.zone}</em>
                      {l.expirationDate ? ` (${EXPIRY_KIND_LABELS[l.expirationDateKind as ExpirationDateKind]}: ${l.expirationDate})` : ''}
                    </div>
                  ))}
                  {preview.inventoryLotsToIncrement.map((l) => (
                    <div key={l.lineId} style={{ fontSize: '0.82rem', padding: '4px 6px', background: 'var(--dp-surface-2)', borderRadius: 4 }}>
                      ↑ <strong>{l.name}</strong>: {l.previousQty} → <strong>{l.nextQty} {l.unit}</strong> ({l.zone})
                    </div>
                  ))}
                  {preview.householdSuppliesToAdd.map((h) => (
                    <div key={h.lineId} style={{ fontSize: '0.82rem', padding: '4px 6px', background: 'var(--dp-surface-2)', borderRadius: 4 }}>
                      🧹 Household: <strong>{h.quantity}× {h.name}</strong> → {h.zone} (kept out of food pantry)
                    </div>
                  ))}
                </div>
                )}

                <div className="dp-card dp-stack" style={{ padding: 14, gap: 8 }}>
                  <strong><Wallet size={15} /> {reprocessingReceipt ? 'Finance & Receipt Details' : 'Grocery List & Finance Preview'}</strong>
                  {reprocessingReceipt ? (
                    <span className="dp-muted">{reprocessingReceipt.payload.expenseId
                      ? 'The original linked expense stays with this receipt.'
                      : 'This receipt has no linked expense.'}</span>
                  ) : preview.groceryCompletions.length > 0 ? (
                    <div className="dp-stack" style={{ gap: 4 }}>
                      {preview.groceryCompletions.map((g) => (
                        <div key={g.groceryId} style={{ fontSize: '0.82rem', padding: '4px 6px', background: 'var(--dp-surface-2)', borderRadius: 4 }}>
                          {g.fullyCompleted ? '✅ Complete:' : '◐ Partial:'} <strong>{g.title}</strong> (bought {g.boughtQty} / planned {g.plannedQty}
                          {!g.fullyCompleted ? ` · ${g.remainingQty} remaining` : ''}
                          {g.isSubstitution ? ' · Substitution' : ''})
                        </div>
                      ))}
                    </div>
                  ) : (
                    <span className="dp-muted" style={{ fontSize: '0.8rem' }}>
                      No matching active grocery list items — purchased items will be added directly to inventory.
                    </span>
                  )}

                  <div style={{ borderTop: '1px dotted var(--dp-border)', paddingTop: 8 }} className="dp-stack">
                    {!reprocessingReceipt && <label className="dp-row" style={{ gap: 6, fontSize: '0.84rem' }}>
                      <input type="checkbox" checked={createExpense} onChange={(e) => setCreateExpense(e.target.checked)} />
                      <strong>Record Finance Expense Transaction</strong>
                    </label>}
                    {!reprocessingReceipt && existingExpenses.length > 0 && (
                      <label className="dp-stack" style={{ gap: 2, fontSize: '0.8rem' }}>
                        <span className="dp-muted">Or link to an existing Finance expense (prevents duplicates):</span>
                        <select
                          className="dp-select"
                          value={linkExistingExpenseId}
                          onChange={(e) => setLinkExistingExpenseId(e.target.value)}
                        >
                          <option value="">Create 1 new linked expense transaction</option>
                          {existingExpenses.slice(0, 20).map((ex) => (
                            <option key={ex.id} value={ex.id}>
                              {ex.title} ({formatCents(ex.payload.amountCents ?? toCents(ex.payload.amount), ex.payload.currency)} · {ex.payload.date})
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <div className="dp-stack" style={{ gap: 3, fontSize: '0.82rem' }}>
                      <span className="dp-muted">Itemized Split Categories (reconciled to exact total):</span>
                      {preview.splitCategories.map((sc) => (
                        <div key={sc.category} className="dp-between">
                          <span>{sc.category} ({sc.itemCount} item(s))</span>
                          <strong>{formatCents(sc.amountCents, currency)}</strong>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="dp-grid-2" style={{ gap: 6, fontSize: '0.8rem', borderTop: '1px dotted var(--dp-border)', paddingTop: 8 }}>
                    <label className="dp-stack" style={{ gap: 2 }}>
                      <span className="dp-muted">Return Deadline (optional)</span>
                      <input type="date" className="dp-input" value={returnDeadline} onChange={(e) => setReturnDeadline(e.target.value)} />
                    </label>
                    <label className="dp-stack" style={{ gap: 2 }}>
                      <span className="dp-muted">Warranty Until (optional)</span>
                      <input type="date" className="dp-input" value={warrantyUntil} onChange={(e) => setWarrantyUntil(e.target.value)} />
                    </label>
                  </div>
                  <input
                    className="dp-input"
                    aria-label="Receipt notes"
                    placeholder="Optional notes for Receipt Library…"
                    value={receiptNotes}
                    onChange={(e) => setReceiptNotes(e.target.value)}
                  />
                </div>
              </div>

              <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
                <button type="button" className="dp-btn" onClick={() => setStage(3)}>
                  <ArrowLeft size={14} /> Back to Review
                </button>
                <button
                  type="button"
                  className="dp-btn dp-btn-primary"
                  disabled={reviewBlocked || (highSeverityDuplicate && !allowDuplicateOverride) || financeRecon.status === 'incomplete' ||
                    (financeRecon.status === 'discrepancy' && !discrepancyOverrideReason.trim())}
                  onClick={() => void handleConfirmImport()}
                >
                  <CheckCheck size={15} /> {financeRecon.status === 'discrepancy' ? 'Confirm with difference'
                    : reprocessingReceipt ? 'Save corrections' : 'Confirm & Reconcile Atomically'}
                </button>
              </div>
            </div>
          )}

          {/* STAGE 5 — POST-IMPORT SUMMARY (§19) */}
          {stage === 5 && importSummary && (
            <div className="dp-card dp-stack" style={{ padding: 18, gap: 12 }}>
              <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
                <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <CheckCircle2 size={20} style={{ color: 'var(--dp-ok)' }} /> {reprocessingReceipt
                    ? importSummary.changed ? 'Receipt corrections saved' : 'Receipt is already up to date'
                    : 'Receipt Reconciled & Saved Atomically'}
                </h3>
                {importSummary.undoEntryId && <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={async () => {
                    const result = await performUndo(importSummary.undoEntryId ?? undefined);
                    if (!result.ok) {
                      pushToast('This receipt action is no longer the most recent change, or its records have changed.', { tone: 'warn' });
                      return;
                    }
                    resetScanner();
                    setTopTab('library');
                    pushToast(reprocessingReceipt ? 'Receipt correction undone.' : 'Receipt import undone.');
                  }}
                >
                  <Undo2 size={14} /> {reprocessingReceipt ? 'Undo correction' : 'Undo import'}
                </button>}
              </div>

              <div className="dp-grid-3" style={{ gap: 10 }}>
                <div className="dp-card dp-stack" style={{ padding: 10, gap: 2 }}>
                  <span className="dp-muted" style={{ fontSize: '0.76rem' }}>Total Amount Spent</span>
                  <strong>{formatCents(importSummary.totalSpentCents, currency)}</strong>
                </div>
                <div className="dp-card dp-stack" style={{ padding: 10, gap: 2 }}>
                  <span className="dp-muted" style={{ fontSize: '0.76rem' }}>Products Recognized / Total Units</span>
                  <strong>{importSummary.productsRecognized} product(s) · {importSummary.totalUnitsPurchased} unit(s)</strong>
                </div>
                <div className="dp-card dp-stack" style={{ padding: 10, gap: 2 }}>
                  <span className="dp-muted" style={{ fontSize: '0.76rem' }}>Inventory Lots Updated</span>
                  <strong>{importSummary.lotsCreated} created · {importSummary.lotsUpdated} updated{importSummary.householdSuppliesAdded > 0 ? ` · ${importSummary.householdSuppliesAdded} household` : ''}</strong>
                </div>
                <div className="dp-card dp-stack" style={{ padding: 10, gap: 2 }}>
                  <span className="dp-muted" style={{ fontSize: '0.76rem' }}>Grocery List Reconciliation</span>
                  <strong>{importSummary.groceryCompletedCount} completed · {importSummary.groceryPartialCount} partial · {importSummary.groceryRemainingActiveCount} still needed</strong>
                </div>
                <div className="dp-card dp-stack" style={{ padding: 10, gap: 2 }}>
                  <span className="dp-muted" style={{ fontSize: '0.76rem' }}>Finance Transaction</span>
                  <strong>
                    {importSummary.expenseId
                      ? reprocessingReceipt ? 'Original linked expense'
                        : importSummary.expenseLinkedExisting
                        ? 'Linked to existing expense ✓'
                        : 'Created itemized expense ✓'
                      : 'Not recorded'}
                  </strong>
                </div>
                <div className="dp-card dp-stack" style={{ padding: 10, gap: 2 }}>
                  <span className="dp-muted" style={{ fontSize: '0.76rem' }}>Needs Review / Sync Status</span>
                  <strong>
                    {importSummary.productsNeedsReviewCount} flagged · Sync: {syncState.status} ({syncState.syncDeferredReason ? 'queued for inactivity sync' : syncState.syncMode || 'smart'})
                  </strong>
                </div>
              </div>

              <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                <button type="button" className="dp-btn dp-btn-primary dp-btn-sm" onClick={resetScanner}>
                  <ScanLine size={14} /> Scan Another Receipt
                </button>
                <button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveView('pantry')}>
                  <Package size={14} /> View Pantry Lots
                </button>
                <button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveView('shopping')}>
                  <ShoppingCart size={14} /> View Grocery List
                </button>
                <button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveView('recipes')}>
                  <Sparkles size={14} /> What Can I Make Now?
                </button>
                <button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveView('finance')}>
                  <Wallet size={14} /> View Finance Expense
                </button>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={() => {
                    setLibraryReceiptId(importSummary.receiptId);
                    setTopTab('library');
                  }}
                >
                  Open in Receipt Library
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Import From Existing Planaday Files Modal (§1) */}
      <ModalDialog
        open={existingFileModalOpen}
        onClose={() => setExistingFileModalOpen(false)}
        title="Import Existing Document from Planaday"
        wide
      >
        <div className="dp-stack" style={{ gap: 8 }}>
          {existingPlanadayFiles.length === 0 ? (
            <p className="dp-muted">No photos, PDFs, or scanned documents stored in this workspace yet.</p>
          ) : (
            existingPlanadayFiles.slice(0, 40).map((f) => (
              <div key={f.id} className="dp-between" style={{ padding: 8, background: 'var(--dp-surface-2)', borderRadius: 6 }}>
                <div>
                  <strong>{f.title}</strong> <span className="dp-pill">{f.type.replace('_', ' ')}</span>
                </div>
                <button type="button" className="dp-btn dp-btn-primary dp-btn-sm" onClick={() => void importExistingPlanadayFile(f)}>
                  Import
                </button>
              </div>
            ))
          )}
        </div>
      </ModalDialog>

      {/* Packaging Printed Expiration Date Scanner Modal (§8) */}
      <ModalDialog
        open={Boolean(pkgDateLineId)}
        onClose={() => setPkgDateLineId(null)}
        title="Scan Printed Packaging Expiration Date"
      >
        <div className="dp-stack" style={{ gap: 10 }}>
          <p className="dp-muted" style={{ margin: 0, fontSize: '0.84rem' }}>
            Photograph the printed EXP / BEST BY / USE BY date on the product package, or type the printed stamp below. Planaday distinguishes printed manufacturer dates from estimated freshness dates.
          </p>
          <input
            ref={pkgPhotoInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            style={{ display: 'none' }}
            onChange={(e) => {
              void handlePackageDatePhoto(e.target.files?.[0] ?? null);
              e.target.value = '';
            }}
          />
          <button type="button" className="dp-btn dp-btn-primary" disabled={pkgDateBusy} onClick={() => pkgPhotoInputRef.current?.click()}>
            <Camera size={14} /> {pkgDateBusy ? 'Reading Packaging Photo…' : 'Photograph Packaging Date'}
          </button>
          <div className="dp-row" style={{ gap: 6 }}>
            <input
              className="dp-input"
              style={{ flex: 1 }}
              placeholder="Or type printed stamp (e.g., BEST BY OCT 14 2026)…"
              value={pkgDateText}
              onChange={(e) => setPkgDateText(e.target.value)}
            />
            <button
              type="button"
              className="dp-btn dp-btn-sm"
              onClick={() => {
                if (!pkgDateLineId) return;
                const parsed = parsePrintedExpirationDate(pkgDateText);
                if (!parsed) {
                  pushToast('Could not parse a date from that text — try e.g. "BEST BY 12/15/2026".', { tone: 'warn' });
                  return;
                }
                updateLine(pkgDateLineId, (c) => ({
                  ...c,
                  expirationDate: parsed.date,
                  expirationDateKind: parsed.kind,
                }));
                pushToast(`Set ${EXPIRY_KIND_LABELS[parsed.kind]}: ${parsed.date}`, { tone: 'ok' });
                setPkgDateLineId(null);
              }}
            >
              Apply Printed Date
            </button>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
};
