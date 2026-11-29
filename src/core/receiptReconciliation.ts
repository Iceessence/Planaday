/**
 * Atomic Receipt Reconciliation, Multi-Signal Duplicate Prevention, Shopping Session Linking,
 * Expense Splitting, Partial Returns, and Safe Compensating Reversal (§5, §7, §9, §10, §14, §16, §20).
 *
 * All confirmations, returns, and reversals execute atomically via `batchApplyChanges` inside ONE
 * Dexie read-write transaction with stale-snapshot checks, durable idempotency keys, outbox enqueue,
 * and 1-click Undo — NEVER leaving half-imported inventory or orphaned expenses.
 */

import { createId, db, getOrInitSettings } from './db';
import { batchApplyChanges } from './repository';
import { canonicalizeIngredientName } from './kitchenActions';
import { makeRawReceiptKey } from './productCatalog';
import { isRecordVisibleForProfile } from './recordVisibility';
import { allocateSplitCategoriesExact, calculateReceiptTotals, countReceiptUnits, fromCents, sumCents, toCents } from './receiptMoney';
import { diffDaysIso } from './temporal';
import type {
  AppSettings,
  EntityLink,
  ExpensePayload,
  GroceryItemPayload,
  LifeRecord,
  PantryLotPayload,
  ProductAliasPayload,
  ProductCatalogPayload,
  ReceiptImagePage,
  ReceiptLineItem,
  ReceiptPayload,
  RecordType,
  ShoppingSessionPayload,
  UndoEntry,
} from './types';

type ReceiptScope = Pick<AppSettings, 'activeWorkspaceId' | 'activeProfileId'>;

function inReceiptScope(record: LifeRecord, scope: ReceiptScope): boolean {
  return record.workspaceId === scope.activeWorkspaceId && isRecordVisibleForProfile(record, scope.activeProfileId);
}

async function getReceiptRelatedRecord<T>(id: string, type: RecordType, scope: ReceiptScope): Promise<LifeRecord<T> | undefined> {
  const record = await db.records.get(id);
  if (!record || record.deletedAt) return undefined;
  if (record.type !== type || !inReceiptScope(record, scope)) {
    throw new Error('A linked record is unavailable in the current workspace and profile.');
  }
  return record as LifeRecord<T>;
}

// --- §14 Multi-Signal Durable Fingerprinting & Duplicate Detection ---

export function computeReceiptFingerprints(input: {
  merchant: string;
  storeNumber?: string;
  transactionId?: string;
  transactionDate: string;
  transactionTime?: string;
  totalCents: number;
  lines: Array<{ normalizedName: string; rawDescriptions?: string[]; extendedPriceCents: number; quantity: number }>;
}): { importFingerprint: string; lineFingerprint: string } {
  const m = (input.merchant || 'unknown').toLowerCase().replace(/[^a-z0-9]/g, '');
  const sn = (input.storeNumber || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const tid = (input.transactionId || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const dt = (input.transactionDate || '').trim();
  const tm = (input.transactionTime || '').trim();
  const tot = Math.round(input.totalCents || 0);

  const importFingerprint = tid
    ? `tx:${m}:${sn}:${tid}:${dt}:${tot}`
    : `md:${m}:${sn}:${dt}:${tm}:${tot}`;

  const sortedLineKeys = input.lines
    .map((l) => {
      const desc = makeRawReceiptKey(l.rawDescriptions?.[0] || l.normalizedName)
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, 20);
      return `${desc}:${Math.round(l.quantity * 100)}:${Math.round(l.extendedPriceCents)}`;
    })
    .sort();
  const lineFingerprint = sortedLineKeys.join('|');
  return { importFingerprint, lineFingerprint };
}

function lineFingerprintSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const sa = new Set(a.split('|').filter(Boolean));
  const sb = new Set(b.split('|').filter(Boolean));
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const k of sa) if (sb.has(k)) inter++;
  return inter / (sa.size + sb.size - inter);
}

export interface DuplicateMatchWarning {
  kind: 'receipt_image' | 'receipt_transaction' | 'receipt_lines' | 'shopping_session' | 'existing_expense';
  severity: 'high' | 'medium';
  recordId: string;
  title: string;
  date: string;
  amountCents: number;
  reason: string;
}

export function detectReceiptDuplicates(
  candidate: {
    merchant: string;
    storeNumber?: string;
    transactionId?: string;
    transactionDate: string;
    transactionTime?: string;
    totalCents: number;
    originalBlobHashes: string[];
    lines: ReceiptLineItem[];
    excludeReceiptId?: string | null;
  },
  existingRecords: LifeRecord[]
): DuplicateMatchWarning[] {
  const warnings: DuplicateMatchWarning[] = [];
  const { importFingerprint, lineFingerprint } = computeReceiptFingerprints(candidate);
  const blobSet = new Set(candidate.originalBlobHashes.map((h) => h.toLowerCase()));
  const candMerchantLow = (candidate.merchant || '').trim().toLowerCase();

  for (const rec of existingRecords) {
    if (rec.deletedAt) continue;

    if (rec.type === 'receipt') {
      if (candidate.excludeReceiptId && rec.id === candidate.excludeReceiptId) continue;
      const p = rec.payload as ReceiptPayload;
      if (p.status === 'reversed' || p.status === 'draft') continue;

      // 1. Exact image SHA-256 hash match
      const sharedHash = (p.originalBlobHashes ?? []).find((h) => blobSet.has(h.toLowerCase()));
      if (sharedHash) {
        warnings.push({
          kind: 'receipt_image',
          severity: 'high',
          recordId: rec.id,
          title: rec.title,
          date: p.transactionDate,
          amountCents: p.totalCents,
          reason: `Identical receipt image (SHA-256 ${sharedHash.slice(0, 10)}…) was already imported.`,
        });
        continue;
      }

      // 2. Exact transaction ID or merchant+date+time+total fingerprint
      if (p.importFingerprint && p.importFingerprint === importFingerprint) {
        warnings.push({
          kind: 'receipt_transaction',
          severity: 'high',
          recordId: rec.id,
          title: rec.title,
          date: p.transactionDate,
          amountCents: p.totalCents,
          reason: `Matching merchant (${p.merchant}), date (${p.transactionDate}), and total (${(p.totalCents / 100).toFixed(2)})${p.transactionId ? ` · Tx #${p.transactionId}` : ''}.`,
        });
        continue;
      }

      // 3. Same merchant + close date (±1d) + identical total OR high product-line fingerprint overlap
      const sameMerchant =
        candMerchantLow.length > 2 &&
        (p.merchant || '').trim().toLowerCase() === candMerchantLow;
      const dayDelta =
        candidate.transactionDate && p.transactionDate
          ? Math.abs(diffDaysIso(candidate.transactionDate, p.transactionDate))
          : 99;
      const sim = lineFingerprintSimilarity(lineFingerprint, p.lineFingerprint || '');

      if ((sameMerchant && dayDelta <= 1 && Math.abs(p.totalCents - candidate.totalCents) <= 5) || (dayDelta <= 2 && sim >= 0.72)) {
        warnings.push({
          kind: 'receipt_lines',
          severity: sim >= 0.8 ? 'high' : 'medium',
          recordId: rec.id,
          title: rec.title,
          date: p.transactionDate,
          amountCents: p.totalCents,
          reason:
            sim >= 0.72
              ? `${Math.round(sim * 100)}% identical product lines found in prior receipt "${rec.title}" (${p.transactionDate}).`
              : `Same merchant & total (${(p.totalCents / 100).toFixed(2)}) within ${dayDelta} day(s) of "${rec.title}".`,
        });
      }
      continue;
    }

    // 4. Existing Finished Shopping Session (prevents double-adding inventory when user already tapped Finished Shopping! — §9 & §14)
    if (rec.type === 'shopping_session') {
      const sp = rec.payload as ShoppingSessionPayload;
      if (sp.reconciledReceiptId) continue;
      const dayDelta =
        candidate.transactionDate && sp.date ? Math.abs(diffDaysIso(candidate.transactionDate, sp.date)) : 99;
      if (dayDelta <= 2) {
        const sessionCanons = new Set(sp.itemSummaries.map((s) => s.canonicalName));
        const overlap = candidate.lines.filter((l) => sessionCanons.has(l.canonicalIngredient)).length;
        const storeMatch =
          sp.store &&
          candMerchantLow &&
          (sp.store.toLowerCase().includes(candMerchantLow) || candMerchantLow.includes(sp.store.toLowerCase()));
        if (overlap >= 1 || storeMatch) {
          warnings.push({
            kind: 'shopping_session',
            severity: 'high',
            recordId: rec.id,
            title: rec.title,
            date: sp.date,
            amountCents: sp.totalSpentCents,
            reason: `Finished Shopping session on ${sp.date} already stocked ${sp.createdLotIds.length} pantry lot(s) (${overlap} overlapping product(s)). Choose "Reconcile Shopping Session" to attach this receipt without doubling inventory.`,
          });
        }
      }
      continue;
    }

    // 5. Existing Finance Expense (prevents duplicate expense creation — §10 & §14)
    if (rec.type === 'expense') {
      const ep = rec.payload as ExpensePayload;
      if (ep.receiptId) continue;
      const expCents = ep.amountCents ?? toCents(ep.amount);
      const dayDelta =
        candidate.transactionDate && ep.date ? Math.abs(diffDaysIso(candidate.transactionDate, ep.date)) : 99;
      if (dayDelta <= 2 && Math.abs(expCents - candidate.totalCents) <= 5 && candidate.totalCents !== 0) {
        warnings.push({
          kind: 'existing_expense',
          severity: 'medium',
          recordId: rec.id,
          title: rec.title,
          date: ep.date,
          amountCents: expCents,
          reason: `Existing Finance expense "${rec.title}" (${(expCents / 100).toFixed(2)} on ${ep.date}) matches this receipt total. Link to it instead of creating a duplicate expense.`,
        });
      }
    }
  }

  return warnings;
}

// --- §6 Stage 4 Change Preview Builder (Pure Read-Only) ---

export interface ReceiptImportPreview {
  inventoryLotsToCreate: Array<{ lineId: string; name: string; quantity: number; unit: string; zone: string; expirationDate?: string; expirationDateKind: string }>;
  inventoryLotsToIncrement: Array<{ lineId: string; lotId: string; name: string; previousQty: number; addQty: number; nextQty: number; unit: string; zone: string }>;
  householdSuppliesToAdd: Array<{ lineId: string; name: string; quantity: number; zone: string }>;
  groceryCompletions: Array<{ groceryId: string; title: string; plannedQty: number; boughtQty: number; fullyCompleted: boolean; remainingQty: number; isSubstitution: boolean }>;
  unmatchedNewItemsCount: number;
  splitCategories: Array<{ category: string; amountCents: number; itemCount: number }>;
  aliasesToLearnCount: number;
  productsToCreateCount: number;
  skippedDueToShoppingSessionCount: number;
  totalSpentCents: number;
  totalUnitsPurchased: number;
  uncertainLinesCount: number;
}

export function buildReceiptImportPreview(
  draft: {
    totalCents: number;
    lines: ReceiptLineItem[];
    reconcileShoppingSessionId?: string | null;
  },
  existingRecords: LifeRecord[]
): ReceiptImportPreview {
  const lotsById = new Map(
    existingRecords
      .filter((r) => r.type === 'pantry_lot' && !r.deletedAt)
      .map((r) => [r.id, r as LifeRecord<PantryLotPayload>])
  );
  const groceriesById = new Map(
    existingRecords
      .filter((r) => r.type === 'grocery_item' && !r.deletedAt && r.status === 'active')
      .map((r) => [r.id, r as LifeRecord<GroceryItemPayload>])
  );
  const session = draft.reconcileShoppingSessionId
    ? (existingRecords.find((r) => r.id === draft.reconcileShoppingSessionId && r.type === 'shopping_session') as
        | LifeRecord<ShoppingSessionPayload>
        | undefined)
    : undefined;
  const sessionCanons = new Set(session?.payload.itemSummaries.map((s) => s.canonicalName) ?? []);

  const inventoryLotsToCreate: ReceiptImportPreview['inventoryLotsToCreate'] = [];
  const inventoryLotsToIncrement: ReceiptImportPreview['inventoryLotsToIncrement'] = [];
  const householdSuppliesToAdd: ReceiptImportPreview['householdSuppliesToAdd'] = [];
  const groceryCompletions: ReceiptImportPreview['groceryCompletions'] = [];
  const splitInput: Array<{ category: string; baseCents: number; itemCount: number }> = [];

  let unmatchedNewItemsCount = 0;
  let aliasesToLearnCount = 0;
  let productsToCreateCount = 0;
  let skippedDueToShoppingSessionCount = 0;
  const totalUnitsPurchased = countReceiptUnits(draft.lines);
  let uncertainLinesCount = 0;

  for (const line of draft.lines) {
    if (line.action === 'exclude') continue;
    if (line.uncertain) uncertainLinesCount++;

    splitInput.push({
      category: line.expenseCategory || 'Groceries',
      baseCents: line.extendedPriceCents,
      itemCount: line.kind === 'discount' || line.kind === 'coupon' || line.kind === 'deposit' ? 0 : 1,
    });

    if (line.rememberMapping && line.rawDescriptions[0]) aliasesToLearnCount++;
    if (line.action === 'create_product_and_lot' || (!line.matchedProductId && line.action !== 'record_only')) {
      productsToCreateCount++;
    }

    // If reconciling an existing Finished Shopping session, items already stocked by that session are updated in-place rather than duplicated!
    if (session && sessionCanons.has(line.canonicalIngredient)) {
      skippedDueToShoppingSessionCount++;
      continue;
    }

    if (line.action === 'household_supply') {
      householdSuppliesToAdd.push({
        lineId: line.id,
        name: line.normalizedName,
        quantity: line.quantity,
        zone: line.targetZone || 'Household Storage',
      });
    } else if (line.action === 'add_existing_lot' && line.matchedPantryLotId && lotsById.has(line.matchedPantryLotId)) {
      const lot = lotsById.get(line.matchedPantryLotId)!;
      inventoryLotsToIncrement.push({
        lineId: line.id,
        lotId: lot.id,
        name: line.normalizedName,
        previousQty: lot.payload.quantity,
        addQty: line.quantity,
        nextQty: Number((lot.payload.quantity + line.quantity).toFixed(2)),
        unit: lot.payload.unit,
        zone: lot.payload.zone,
      });
    } else if (line.action === 'create_lot' || line.action === 'create_product_and_lot') {
      inventoryLotsToCreate.push({
        lineId: line.id,
        name: line.normalizedName,
        quantity: line.quantity,
        unit: line.unit || 'item',
        zone: line.targetZone || 'Dry Pantry',
        expirationDate: line.expirationDate,
        expirationDateKind: line.expirationDateKind,
      });
    }

    if (line.matchedGroceryId && groceriesById.has(line.matchedGroceryId)) {
      const g = groceriesById.get(line.matchedGroceryId)!;
      const planned = g.payload.plannedQuantity ?? g.payload.quantity;
      const priorFulfilled = g.payload.fulfilledQty ?? 0;
      const bought = line.quantity;
      const remaining = Math.max(0, Number((planned - (priorFulfilled + bought)).toFixed(2)));
      groceryCompletions.push({
        groceryId: g.id,
        title: g.title,
        plannedQty: planned,
        boughtQty: bought,
        fullyCompleted: remaining <= 0.01,
        remainingQty: remaining,
        isSubstitution: Boolean(line.isSubstitution),
      });
    } else if (line.action !== 'record_only') {
      unmatchedNewItemsCount++;
    }
  }

  return {
    inventoryLotsToCreate,
    inventoryLotsToIncrement,
    householdSuppliesToAdd,
    groceryCompletions,
    unmatchedNewItemsCount,
    splitCategories: allocateSplitCategoriesExact(splitInput, draft.totalCents),
    aliasesToLearnCount,
    productsToCreateCount,
    skippedDueToShoppingSessionCount,
    totalSpentCents: draft.totalCents,
    totalUnitsPurchased,
    uncertainLinesCount,
  };
}

// --- §20 Atomic Receipt Confirmation Engine ---

export interface ConfirmReceiptImportOptions {
  receiptId?: string;
  idempotencyKey?: string;
  merchant: string;
  storeLocation?: string;
  storeNumber?: string;
  transactionDate: string;
  transactionTime?: string;
  transactionId?: string;
  currency: string;
  subtotalCents: number;
  taxCents: number;
  discountCents: number;
  depositCents: number;
  totalCents: number;
  computedSubtotalCents: number;
  computedTotalCents: number;
  discrepancyCents: number;
  reconciliationStatus: 'balanced' | 'discrepancy' | 'incomplete';
  discrepancyOverrideReason?: string;
  paymentMethod?: string;
  paymentMaskedId?: string;
  fieldConfidence: ReceiptPayload['fieldConfidence'];
  pages: ReceiptImagePage[];
  rawOcrText: string;
  lines: ReceiptLineItem[];
  sourcePdfDocId?: string | null;
  sourceScannedDocId?: string | null;
  isReturnReceipt?: boolean;
  originalReceiptId?: string | null;
  // Integration controls
  createExpense: boolean;
  linkExistingExpenseId?: string | null;
  reconcileShoppingSessionId?: string | null;
  allowDuplicateOverride?: boolean;
  warrantyUntil?: string;
  returnDeadline?: string;
  notes?: string;
  // Testing hook to verify rollback on mid-transaction failure
  __injectFaultAfterStaging?: boolean;
}

export interface ConfirmReceiptImportResult {
  receiptId: string;
  totalSpentCents: number;
  productsRecognized: number;
  totalUnitsPurchased: number;
  lotsCreated: number;
  lotsUpdated: number;
  householdSuppliesAdded: number;
  groceryCompletedCount: number;
  groceryPartialCount: number;
  groceryRemainingActiveCount: number;
  expenseId: string | null;
  expenseLinkedExisting: boolean;
  reconciledShoppingSessionId: string | null;
  aliasesSaved: number;
  productsNeedsReviewCount: number;
}

export async function confirmReceiptImport(
  opts: ConfirmReceiptImportOptions
): Promise<ConfirmReceiptImportResult> {
  const totalInputs = [opts.totalCents, opts.taxCents, opts.discountCents, opts.depositCents,
    ...opts.lines.filter(line => line.action !== 'exclude').map(line => line.extendedPriceCents)];
  if (totalInputs.some(value => !Number.isSafeInteger(value))) throw new Error('Receipt amounts must be valid integer cents.');
  const totals = calculateReceiptTotals(opts.lines, {
    taxCents: opts.taxCents, discountCents: opts.discountCents, depositCents: opts.depositCents,
    printedTotalCents: opts.totalCents,
  });
  if (totals.status === 'incomplete') throw new Error('Add at least one receipt line before confirming.');
  const overrideReason = totals.status === 'discrepancy' ? opts.discrepancyOverrideReason?.trim() : undefined;
  if (totals.status === 'discrepancy' && !overrideReason) {
    throw new Error('Correct the receipt totals or record a reason for confirming the discrepancy.');
  }
  const startingScope = await getOrInitSettings();
  const now = new Date().toISOString();
  const receiptId = opts.receiptId || createId('rcpt');
  const originalBlobHashes = Array.from(new Set(opts.pages.map((p) => p.originalBlobHash).filter(Boolean)));
  const enhancedBlobHashes = Array.from(
    new Set(opts.pages.map((p) => p.enhancedBlobHash).filter((h): h is string => Boolean(h)))
  );
  const { importFingerprint, lineFingerprint } = computeReceiptFingerprints({
    merchant: opts.merchant,
    storeNumber: opts.storeNumber,
    transactionId: opts.transactionId,
    transactionDate: opts.transactionDate,
    transactionTime: opts.transactionTime,
    totalCents: opts.totalCents,
    lines: opts.lines,
  });
  const idempotencyKey = opts.idempotencyKey || `${importFingerprint}:${originalBlobHashes[0] || 'noimg'}`;

  let result: ConfirmReceiptImportResult | null = null;

  await batchApplyChanges(`Imported receipt: ${opts.merchant} (${opts.transactionDate})`, async () => {
    const settings = await getOrInitSettings();
    if (settings.activeWorkspaceId !== startingScope.activeWorkspaceId || settings.activeProfileId !== startingScope.activeProfileId) {
      throw new Error('The workspace or profile changed. Review the receipt again.');
    }
    const wsId = settings.activeWorkspaceId;
    const ownerProfileId =
      settings.activeProfileId && settings.activeProfileId !== 'all' ? settings.activeProfileId : null;

    const allWsRecords = await db.records
      .where('workspaceId')
      .equals(wsId)
      .filter(r => !r.deletedAt && inReceiptScope(r, settings))
      .toArray();

    // Detect duplicates already present in the visible local snapshot.
    if (!opts.allowDuplicateOverride) {
      const dupReceipt = allWsRecords.find((r) => {
        if (r.type !== 'receipt' || r.id === receiptId) return false;
        const rp = r.payload as ReceiptPayload;
        if (rp.status === 'reversed' || rp.status === 'draft') return false;
        if (rp.idempotencyKey === idempotencyKey) return true;
        if (rp.importFingerprint === importFingerprint) return true;
        if (originalBlobHashes.length > 0 && (rp.originalBlobHashes ?? []).some((h) => originalBlobHashes.includes(h))) {
          return true;
        }
        return false;
      });
      if (dupReceipt) {
        throw new Error(
          `Duplicate receipt detected ("${dupReceipt.title}"). Inspect the previous import or explicitly confirm duplicate override.`
        );
      }
    }

    const changes: UndoEntry['changes'] = [];
    const byId = new Map(allWsRecords.map((r) => [r.id, r]));
    const staged = new Map<string, LifeRecord>();
    const stageUpdate = (before: LifeRecord, after: LifeRecord) => {
      const existingChange = changes.find((c) => c.recordId === before.id);
      if (existingChange) existingChange.after = after;
      else changes.push({ recordId: before.id, before, after });
      staged.set(before.id, after);
    };
    const stageCreate = (rec: LifeRecord) => {
      changes.push({ recordId: rec.id, before: null, after: rec });
      staged.set(rec.id, rec);
    };
    const getLatest = <T,>(id: string): LifeRecord<T> | undefined =>
      (staged.get(id) ?? byId.get(id)) as LifeRecord<T> | undefined;
    const requireVisible = (id: string | null | undefined, type: RecordType) => {
      if (!id) return;
      const record = byId.get(id);
      if (!record || record.type !== type) throw new Error('A linked record is unavailable in the current workspace and profile.');
    };

    if (opts.receiptId) requireVisible(receiptId, 'receipt');
    requireVisible(opts.sourcePdfDocId, 'pdf_doc');
    requireVisible(opts.sourceScannedDocId, 'scanned_doc');
    requireVisible(opts.originalReceiptId, 'receipt');
    requireVisible(opts.reconcileShoppingSessionId, 'shopping_session');
    requireVisible(opts.linkExistingExpenseId, 'expense');

    const catalogList = allWsRecords.filter((r) => r.type === 'product_catalog') as Array<
      LifeRecord<ProductCatalogPayload>
    >;
    const aliasList = allWsRecords.filter((r) => r.type === 'product_alias') as Array<LifeRecord<ProductAliasPayload>>;

    const sessionRec = opts.reconcileShoppingSessionId
      ? (getLatest<ShoppingSessionPayload>(opts.reconcileShoppingSessionId) ?? null)
      : null;
    if (sessionRec?.payload.reconciledReceiptId && sessionRec.payload.reconciledReceiptId !== receiptId) {
      throw new Error('The shopping session is already linked to another receipt.');
    }
    if (!opts.linkExistingExpenseId) requireVisible(sessionRec?.payload.expenseId, 'expense');
    const sessionItemByCanon = new Map(
      (sessionRec?.payload.itemSummaries ?? []).map((s) => [s.canonicalName, s])
    );

    const createdLotIds: string[] = [];
    const updatedLotAdjustments: Array<{ lotId: string; addedQty: number }> = [];
    const createdStorageItemIds: string[] = [];
    const linkedGroceryIds: string[] = [];
    const linkedProductIds = new Set<string>();
    const splitInput: Array<{ category: string; baseCents: number; itemCount: number }> = [];

    let groceryCompletedCount = 0;
    let groceryPartialCount = 0;
    let aliasesSaved = 0;
    const totalUnitsPurchased = countReceiptUnits(opts.lines);
    let productsNeedsReviewCount = 0;
    const updatedLines: ReceiptLineItem[] = [];

    for (const rawLine of opts.lines) {
      const line = structuredClone(rawLine);
      if (line.action === 'exclude') {
        updatedLines.push(line);
        continue;
      }
      requireVisible(line.matchedProductId, 'product_catalog');
      requireVisible(line.matchedGroceryId, 'grocery_item');
      if (line.action === 'add_existing_lot') requireVisible(line.matchedPantryLotId, 'pantry_lot');
      if (line.uncertain) productsNeedsReviewCount++;

      const isProductLine = line.kind !== 'discount' && line.kind !== 'coupon' && line.kind !== 'deposit';
      splitInput.push({
        category: line.expenseCategory || 'Groceries',
        baseCents: line.extendedPriceCents,
        itemCount: isProductLine ? 1 : 0,
      });

      // 1. Upsert Centralized Product Catalog entry (without destructively merging distinct retailer products! — §4)
      let productId = line.matchedProductId ?? null;
      if (isProductLine) {
        let productRec = productId ? getLatest<ProductCatalogPayload>(productId) : undefined;
        if (!productRec) {
          // Look for exact retailer-specific product match before creating a new distinct product
          productRec = catalogList.find(
            (c) =>
              c.payload.canonicalName.toLowerCase() === line.normalizedName.toLowerCase() &&
              (!c.payload.retailer || c.payload.retailer.toLowerCase() === opts.merchant.toLowerCase())
          );
        }

        const purchaseEntry = {
          receiptId,
          date: opts.transactionDate,
          retailer: opts.merchant,
          quantity: line.quantity,
          unit: line.unit || 'item',
          packageSize: line.packageSize,
          packageUnit: line.packageUnit,
          unitPriceCents: Math.abs(line.unitPriceCents),
          extendedPriceCents: line.extendedPriceCents,
          currency: opts.currency,
          rawDescription: line.rawDescriptions[0],
          priceSource: 'receipt_history' as const,
        };

        if (productRec) {
          const cur = getLatest<ProductCatalogPayload>(productRec.id) ?? productRec;
          const nextProd: LifeRecord<ProductCatalogPayload> = {
            ...cur,
            updatedAt: now,
            rev: cur.rev + 1,
            deviceId: settings.deviceId,
            payload: {
              ...cur.payload,
              sku: cur.payload.sku || line.sku,
              upc: cur.payload.upc || line.upc,
              packageSize: cur.payload.packageSize ?? line.packageSize,
              packageUnit: cur.payload.packageUnit ?? line.packageUnit,
              typicalZone: cur.payload.typicalZone || line.targetZone,
              purchaseHistory: [...(cur.payload.purchaseHistory ?? []), purchaseEntry],
            },
          };
          stageUpdate(byId.get(cur.id) ?? cur, nextProd);
          productId = cur.id;
        } else {
          productId = createId('prod');
          const newProd: LifeRecord<ProductCatalogPayload> = {
            id: productId,
            workspaceId: wsId,
            ownerProfileId,
            type: 'product_catalog',
            title: line.normalizedName,
            status: 'active',
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
            category: line.category,
            tags: ['product', opts.merchant.toLowerCase().replace(/[^a-z0-9]+/g, '-')].filter(Boolean),
            links: [{ targetId: receiptId, targetType: 'receipt', relation: 'receipt', label: opts.merchant }],
            payload: {
              canonicalName: line.normalizedName,
              canonicalIngredient: line.canonicalIngredient || canonicalizeIngredientName(line.normalizedName),
              retailer: opts.merchant,
              retailerDescription: line.rawDescriptions[0],
              sku: line.sku,
              upc: line.upc,
              category: line.category,
              packageSize: line.packageSize,
              packageUnit: line.packageUnit,
              typicalZone: line.targetZone,
              preferredRetailer: opts.merchant,
              purchaseHistory: [purchaseEntry],
            },
            rev: 1,
            deviceId: settings.deviceId,
          };
          stageCreate(newProd);
          catalogList.push(newProd);
        }
        line.matchedProductId = productId;
        linkedProductIds.add(productId);
      }

      // 2. Persist Learned Product Alias Mapping offline (§3)
      if (isProductLine && line.rememberMapping && line.rawDescriptions[0]) {
        const rawKey = makeRawReceiptKey(line.rawDescriptions[0]);
        if (rawKey.length >= 2) {
          const existingAlias = aliasList.find(
            (a) =>
              a.payload.rawKey === rawKey &&
              (a.payload.merchantScope || '').toLowerCase() === opts.merchant.toLowerCase()
          );
          if (existingAlias) {
            const cur = getLatest<ProductAliasPayload>(existingAlias.id) ?? existingAlias;
            stageUpdate(byId.get(cur.id) ?? cur, {
              ...cur,
              title: `${rawKey} → ${line.normalizedName}`,
              updatedAt: now,
              rev: cur.rev + 1,
              deviceId: settings.deviceId,
              payload: {
                ...cur.payload,
                normalizedName: line.normalizedName,
                canonicalIngredient: line.canonicalIngredient || canonicalizeIngredientName(line.normalizedName),
                productId,
                category: line.category,
                expenseCategory: line.expenseCategory,
                defaultZone: line.targetZone,
                defaultUnit: line.unit,
                packageSize: line.packageSize,
                packageUnit: line.packageUnit,
                useCount: (cur.payload.useCount || 0) + 1,
                lastUsedAt: now,
              },
            });
          } else {
            const aliasId = createId('palias');
            const newAlias: LifeRecord<ProductAliasPayload> = {
              id: aliasId,
              workspaceId: wsId,
              ownerProfileId,
              type: 'product_alias',
              title: `${rawKey} → ${line.normalizedName}`,
              status: 'active',
              createdAt: now,
              updatedAt: now,
              deletedAt: null,
              category: line.category,
              tags: ['product-alias'],
              links: productId ? [{ targetId: productId, targetType: 'product_catalog', relation: 'product' }] : [],
              payload: {
                rawKey,
                rawExample: line.rawDescriptions[0],
                merchantScope: opts.merchant,
                normalizedName: line.normalizedName,
                canonicalIngredient: line.canonicalIngredient || canonicalizeIngredientName(line.normalizedName),
                productId,
                category: line.category,
                expenseCategory: line.expenseCategory,
                defaultZone: line.targetZone,
                defaultUnit: line.unit,
                packageSize: line.packageSize,
                packageUnit: line.packageUnit,
                source: 'user',
                useCount: 1,
                lastUsedAt: now,
              },
              rev: 1,
              deviceId: settings.deviceId,
            };
            stageCreate(newAlias);
            aliasList.push(newAlias);
          }
          aliasesSaved++;
        }
      }

      // 3. Reconcile Existing Finished Shopping Session without duplicating lots! (§9 & §14)
      const sessionSummary = sessionRec ? sessionItemByCanon.get(line.canonicalIngredient) : undefined;
      if (sessionSummary) {
        await getReceiptRelatedRecord<PantryLotPayload>(sessionSummary.lotId, 'pantry_lot', settings);
        const existingLot = getLatest<PantryLotPayload>(sessionSummary.lotId);
        if (existingLot) {
          stageUpdate(byId.get(existingLot.id) ?? existingLot, {
            ...existingLot,
            updatedAt: now,
            rev: existingLot.rev + 1,
            deviceId: settings.deviceId,
            links: [
              ...existingLot.links,
              { targetId: receiptId, targetType: 'receipt', relation: 'receipt', label: opts.merchant },
            ],
            payload: {
              ...existingLot.payload,
              receiptId,
              productId: productId ?? existingLot.payload.productId,
              purchasePriceCents: line.extendedPriceCents,
              unitPriceCents: line.unitPriceCents,
              currency: opts.currency,
              retailer: opts.merchant,
              packageSize: line.packageSize ?? existingLot.payload.packageSize,
              packageUnit: line.packageUnit ?? existingLot.payload.packageUnit,
            },
          });
        }
        updatedLines.push(line);
        continue;
      }

      // 4. Inventory Routing (Pantry Lots / Household Supplies / Record Only — §6, §7, §8)
      if (line.action === 'household_supply') {
        const storageId = createId('stor');
        const binLabel = `${line.targetZone || 'Household Storage'}${line.shelfBin ? ` / ${line.shelfBin}` : ''} · Qty ${line.quantity} (${opts.merchant}, ${opts.transactionDate})`;
        stageCreate({
          id: storageId,
          workspaceId: wsId,
          ownerProfileId,
          type: 'storage_item',
          title: line.normalizedName,
          status: 'active',
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
          category: line.category || 'Household',
          tags: ['household-supply', 'receipt'],
          links: [
            { targetId: receiptId, targetType: 'receipt', relation: 'receipt', label: opts.merchant },
            ...(productId ? [{ targetId: productId, targetType: 'product_catalog' as const, relation: 'product' as const }] : []),
          ],
          payload: {
            binLocation: binLabel,
            quantity: line.quantity,
            unit: line.unit || 'item',
            receiptId,
            productId,
            purchaseDate: opts.transactionDate,
            purchasePriceCents: line.extendedPriceCents,
            retailer: opts.merchant,
          },
          rev: 1,
          deviceId: settings.deviceId,
        });
        createdStorageItemIds.push(storageId);
      } else if (line.action === 'add_existing_lot' && line.matchedPantryLotId) {
        const curLot = getLatest<PantryLotPayload>(line.matchedPantryLotId);
        if (curLot && curLot.type === 'pantry_lot') {
          const addQty = Math.max(0, line.quantity);
          stageUpdate(byId.get(curLot.id) ?? curLot, {
            ...curLot,
            updatedAt: now,
            rev: curLot.rev + 1,
            deviceId: settings.deviceId,
            links: [
              ...curLot.links,
              { targetId: receiptId, targetType: 'receipt', relation: 'receipt', label: opts.merchant },
            ],
            payload: {
              ...curLot.payload,
              quantity: Number((curLot.payload.quantity + addQty).toFixed(2)),
              purchasedQuantity: Number(((curLot.payload.purchasedQuantity ?? curLot.payload.quantity) + addQty).toFixed(2)),
              purchasePriceCents: line.extendedPriceCents,
              unitPriceCents: line.unitPriceCents,
              retailer: opts.merchant,
              productId: productId ?? curLot.payload.productId,
            },
          });
          updatedLotAdjustments.push({ lotId: curLot.id, addedQty: addQty });
        } else {
          // Fallback safely to creating a new lot if target lot disappeared
          line.action = 'create_lot';
        }
      }

      if (line.action === 'create_lot' || line.action === 'create_product_and_lot') {
        const lotId = createId('lot');
        const links: EntityLink[] = [
          { targetId: receiptId, targetType: 'receipt', relation: 'receipt', label: opts.merchant },
        ];
        if (productId) links.push({ targetId: productId, targetType: 'product_catalog', relation: 'product' });
        if (line.matchedGroceryId) links.push({ targetId: line.matchedGroceryId, targetType: 'grocery_item', relation: 'supply' });

        const lotRec: LifeRecord<PantryLotPayload> = {
          id: lotId,
          workspaceId: wsId,
          ownerProfileId,
          type: 'pantry_lot',
          title: line.normalizedName,
          status: 'active',
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
          category: line.targetZone || 'Dry Pantry',
          tags: ['receipt-import', line.category.toLowerCase().replace(/[^a-z0-9]+/g, '-')].filter(Boolean),
          links,
          payload: {
            ingredientName: line.normalizedName,
            canonicalName: line.canonicalIngredient || canonicalizeIngredientName(line.normalizedName),
            quantity: line.quantity,
            purchasedQuantity: line.quantity,
            unit: line.unit || 'item',
            zone: line.targetZone || 'Dry Pantry',
            shelfBin: line.shelfBin || undefined,
            purchaseDate: opts.transactionDate,
            bestByDate: line.expirationDate || undefined,
            expirationDateKind: line.expirationDate ? line.expirationDateKind : 'unknown',
            packagingDateBlobHash: line.packagingDateBlobHash,
            barcode: line.upc || line.sku,
            productId: productId ?? undefined,
            receiptId,
            packageSize: line.packageSize,
            packageUnit: line.packageUnit,
            purchasePriceCents: line.extendedPriceCents,
            unitPriceCents: line.unitPriceCents,
            currency: opts.currency,
            retailer: opts.merchant,
            consumedHistory: [],
          },
          rev: 1,
          deviceId: settings.deviceId,
        };
        stageCreate(lotRec);
        createdLotIds.push(lotId);
      }

      // 5. Reconcile Matched Grocery List Item (Full completion or partial remaining! — §9)
      if (line.matchedGroceryId) {
        const gRec = getLatest<GroceryItemPayload>(line.matchedGroceryId);
        if (gRec && gRec.type === 'grocery_item' && gRec.status === 'active') {
          const planned = gRec.payload.plannedQuantity ?? gRec.payload.quantity;
          const prevFulfilled = gRec.payload.fulfilledQty ?? 0;
          const newFulfilled = Number((prevFulfilled + line.quantity).toFixed(2));
          const remaining = Number(Math.max(0, planned - newFulfilled).toFixed(2));
          const fullyDone = remaining <= 0.01;

          stageUpdate(byId.get(gRec.id) ?? gRec, {
            ...gRec,
            status: fullyDone ? 'done' : 'active',
            updatedAt: now,
            rev: gRec.rev + 1,
            deviceId: settings.deviceId,
            links: [
              ...gRec.links,
              { targetId: receiptId, targetType: 'receipt', relation: 'receipt', label: opts.merchant },
            ],
            payload: {
              ...gRec.payload,
              plannedQuantity: planned,
              fulfilledQty: newFulfilled,
              quantity: fullyDone ? planned : remaining,
              boughtQty: newFulfilled,
              checked: fullyDone,
              price: fromCents(line.extendedPriceCents),
              actualPriceCents: line.extendedPriceCents,
              currency: opts.currency,
              store: opts.merchant || gRec.payload.store,
              substitutedWith: line.isSubstitution ? line.normalizedName : gRec.payload.substitutedWith,
              receiptId,
              productId: productId ?? gRec.payload.productId,
            },
          });
          linkedGroceryIds.push(gRec.id);
          if (fullyDone) groceryCompletedCount++;
          else groceryPartialCount++;
        }
      }

      updatedLines.push(line);
    }

    // 6. Update Reconciled Shopping Session record if linked
    let reconciledShoppingSessionId: string | null = null;
    if (sessionRec) {
      reconciledShoppingSessionId = sessionRec.id;
      stageUpdate(byId.get(sessionRec.id) ?? sessionRec, {
        ...sessionRec,
        updatedAt: now,
        rev: sessionRec.rev + 1,
        deviceId: settings.deviceId,
        links: [
          ...sessionRec.links,
          { targetId: receiptId, targetType: 'receipt', relation: 'receipt', label: opts.merchant },
        ],
        payload: {
          ...sessionRec.payload,
          reconciledReceiptId: receiptId,
          totalSpentCents: opts.totalCents,
        },
      });
    }

    // 7. Create or Link ONE Finance Expense Transaction with exact split categories (§10)
    const splitCategories = allocateSplitCategoriesExact(splitInput, opts.totalCents);
    const primaryExpenseCat =
      [...splitCategories].sort((a, b) => Math.abs(b.amountCents) - Math.abs(a.amountCents))[0]?.category ||
      'Groceries';

    let expenseId: string | null = null;
    let expenseLinkedExisting = false;
    const targetExistingExpenseId = opts.linkExistingExpenseId || sessionRec?.payload.expenseId || null;

    if (targetExistingExpenseId) {
      const existingExp = getLatest<ExpensePayload>(targetExistingExpenseId);
      if (existingExp && existingExp.type === 'expense') {
        if (existingExp.payload.receiptId && existingExp.payload.receiptId !== receiptId) {
          throw new Error('The expense is already linked to another receipt.');
        }
        expenseId = existingExp.id;
        expenseLinkedExisting = true;
        stageUpdate(byId.get(existingExp.id) ?? existingExp, {
          ...existingExp,
          category: primaryExpenseCat,
          updatedAt: now,
          rev: existingExp.rev + 1,
          deviceId: settings.deviceId,
          links: [
            ...existingExp.links,
            { targetId: receiptId, targetType: 'receipt', relation: 'receipt', label: opts.merchant },
          ],
          payload: {
            ...existingExp.payload,
            amount: fromCents(opts.totalCents),
            amountCents: opts.totalCents,
            subtotalCents: opts.subtotalCents,
            taxCents: opts.taxCents,
            discountCents: totals.discountCents,
            depositCents: totals.depositCents,
            currency: opts.currency,
            merchant: opts.merchant,
            paymentMethod: opts.paymentMethod,
            paymentMaskedId: opts.paymentMaskedId,
            receiptId,
            receiptBlobHashes: originalBlobHashes,
            splitCategories,
            linkedProductIds: Array.from(linkedProductIds),
          },
        });
      }
    } else if (opts.createExpense && opts.totalCents !== 0) {
      expenseId = createId('exp');
      const expRec: LifeRecord<ExpensePayload> = {
        id: expenseId,
        workspaceId: wsId,
        ownerProfileId,
        type: 'expense',
        title: `${opts.isReturnReceipt ? 'Return: ' : ''}${opts.merchant} (${updatedLines.filter((l) => l.action !== 'exclude').length} items)`,
        status: 'active',
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        category: primaryExpenseCat,
        tags: ['receipt', ...(opts.isReturnReceipt ? ['refund'] : []), ...splitCategories.map((s) => s.category.toLowerCase())],
        links: [{ targetId: receiptId, targetType: 'receipt', relation: 'receipt', label: opts.merchant }],
        payload: {
          amount: fromCents(opts.totalCents),
          amountCents: opts.totalCents,
          subtotalCents: opts.subtotalCents,
          taxCents: opts.taxCents,
          discountCents: totals.discountCents,
          depositCents: totals.depositCents,
          currency: opts.currency,
          date: opts.transactionDate,
          category: primaryExpenseCat,
          merchant: opts.merchant,
          paymentMethod: opts.paymentMethod,
          paymentMaskedId: opts.paymentMaskedId,
          receiptId,
          receiptBlobHashes: originalBlobHashes,
          shoppingSessionId: reconciledShoppingSessionId ?? undefined,
          splitCategories,
          linkedProductIds: Array.from(linkedProductIds),
          isRefund: Boolean(opts.isReturnReceipt || opts.totalCents < 0),
        },
        rev: 1,
        deviceId: settings.deviceId,
      };
      stageCreate(expRec);
    }

    // 8. Save Canonical Receipt Record linking everything bidirectionally (§15 & §20)
    const receiptLinks: EntityLink[] = [];
    if (expenseId) receiptLinks.push({ targetId: expenseId, targetType: 'expense', relation: 'expense', label: 'Finance Expense' });
    if (reconciledShoppingSessionId) {
      receiptLinks.push({ targetId: reconciledShoppingSessionId, targetType: 'shopping_session', relation: 'shopping_session', label: 'Shopping Session' });
    }
    if (opts.originalReceiptId) {
      receiptLinks.push({ targetId: opts.originalReceiptId, targetType: 'receipt', relation: 'return_of', label: 'Original Receipt' });
    }
    if (opts.sourcePdfDocId) {
      receiptLinks.push({ targetId: opts.sourcePdfDocId, targetType: 'pdf_doc', relation: 'scanned_from', label: 'PDF Receipt' });
    }

    const existingReceipt = getLatest<ReceiptPayload>(receiptId);
    const receiptPayload: ReceiptPayload = {
      status: 'imported',
      isReturnReceipt: opts.isReturnReceipt,
      originalReceiptId: opts.originalReceiptId ?? null,
      merchant: opts.merchant,
      storeLocation: opts.storeLocation,
      storeNumber: opts.storeNumber,
      transactionDate: opts.transactionDate,
      transactionTime: opts.transactionTime,
      transactionId: opts.transactionId,
      currency: opts.currency,
      subtotalCents: opts.subtotalCents,
      taxCents: opts.taxCents,
      discountCents: totals.discountCents,
      depositCents: totals.depositCents,
      totalCents: opts.totalCents,
      computedSubtotalCents: totals.subtotalCents,
      computedTotalCents: totals.totalCents,
      discrepancyCents: totals.discrepancyCents,
      reconciliationStatus: totals.status,
      paymentMethod: opts.paymentMethod,
      paymentMaskedId: opts.paymentMaskedId,
      itemCount: totalUnitsPurchased,
      fieldConfidence: opts.fieldConfidence,
      pages: opts.pages,
      originalBlobHashes,
      enhancedBlobHashes,
      sourcePdfDocId: opts.sourcePdfDocId ?? null,
      sourceScannedDocId: opts.sourceScannedDocId ?? null,
      rawOcrText: opts.rawOcrText,
      lines: updatedLines,
      importFingerprint,
      lineFingerprint,
      idempotencyKey,
      createdLotIds,
      updatedLotAdjustments,
      createdStorageItemIds,
      linkedGroceryIds,
      linkedProductIds: Array.from(linkedProductIds),
      expenseId,
      expenseWasPreExisting: expenseLinkedExisting,
      reconciledShoppingSessionId,
      warrantyUntil: opts.warrantyUntil,
      returnDeadline: opts.returnDeadline,
      notes: opts.notes,
      auditHistory: [
        ...(existingReceipt?.payload.auditHistory ?? []),
        {
          at: now,
          action: reconciledShoppingSessionId ? 'linked_session' : expenseLinkedExisting ? 'linked_expense' : 'imported',
          warnings: overrideReason ? [`Total discrepancy override: ${overrideReason}`] : undefined,
          summary: `Imported ${updatedLines.filter((l) => l.action !== 'exclude').length} line(s); created ${createdLotIds.length} lot(s), updated ${updatedLotAdjustments.length} lot(s), reconciled ${linkedGroceryIds.length} grocery item(s).`,
        },
      ],
    };

    const receiptTitle = `${opts.merchant} — ${opts.transactionDate} (${(opts.totalCents / 100).toFixed(2)} ${opts.currency})`;
    if (existingReceipt) {
      stageUpdate(byId.get(existingReceipt.id) ?? existingReceipt, {
        ...existingReceipt,
        title: receiptTitle,
        updatedAt: now,
        rev: existingReceipt.rev + 1,
        deviceId: settings.deviceId,
        links: receiptLinks,
        payload: receiptPayload,
      });
    } else {
      stageCreate({
        id: receiptId,
        workspaceId: wsId,
        ownerProfileId,
        type: 'receipt',
        title: receiptTitle,
        status: 'active',
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        category: primaryExpenseCat,
        tags: ['receipt', opts.merchant.toLowerCase().replace(/[^a-z0-9]+/g, '-')].filter(Boolean),
        links: receiptLinks,
        payload: receiptPayload,
        rev: 1,
        deviceId: settings.deviceId,
      });
    }

    // Optional fault injection exclusively for testing atomic rollback invariants (§20 & §21)
    if (opts.__injectFaultAfterStaging) {
      throw new Error('Injected atomic transaction failure before commit');
    }

    const remainingActiveGroceries = allWsRecords
      .filter((r) => r.type === 'grocery_item' && r.status === 'active')
      .map((r) => getLatest<GroceryItemPayload>(r.id) ?? r)
      .filter((r) => r.status === 'active').length;

    result = {
      receiptId,
      totalSpentCents: opts.totalCents,
      productsRecognized: updatedLines.filter((l) => l.action !== 'exclude' && l.kind !== 'discount' && l.kind !== 'coupon' && l.kind !== 'deposit').length,
      totalUnitsPurchased,
      lotsCreated: createdLotIds.length,
      lotsUpdated: updatedLotAdjustments.length,
      householdSuppliesAdded: createdStorageItemIds.length,
      groceryCompletedCount,
      groceryPartialCount,
      groceryRemainingActiveCount: remainingActiveGroceries,
      expenseId,
      expenseLinkedExisting,
      reconciledShoppingSessionId,
      aliasesSaved,
      productsNeedsReviewCount,
    };

    return changes;
  });

  if (!result) throw new Error('Receipt confirmation produced no result.');
  return result;
}

// --- §16 Safe Compensating Reversal & Partial Returns ---

export interface ReverseReceiptResult {
  receiptId: string;
  lotsDeleted: number;
  lotsCompensated: number;
  storageItemsRemoved: number;
  groceriesReopened: number;
  expenseReversed: boolean;
  warnings: string[];
}

/**
 * Safely reverses a previously imported receipt using compensating transactions (§16).
 * NEVER blindly overwrites newer user consumption/transfers — calculates remaining delta and
 * emits explicit conflict warnings whenever a lot was already partially or fully consumed.
 */
export async function reverseReceiptImport(
  receiptId: string,
  reason = 'User reversed receipt import'
): Promise<ReverseReceiptResult> {
  const now = new Date().toISOString();
  const warnings: string[] = [];
  let lotsDeleted = 0;
  let lotsCompensated = 0;
  let storageItemsRemoved = 0;
  let groceriesReopened = 0;
  let expenseReversed = false;

  await batchApplyChanges(`Reversed receipt import`, async () => {
    const settings = await getOrInitSettings();
    const receipt = await getReceiptRelatedRecord<ReceiptPayload>(receiptId, 'receipt', settings);
    if (!receipt) {
      throw new Error('Receipt not found.');
    }
    if (receipt.payload.status === 'reversed') {
      throw new Error('Receipt has already been reversed.');
    }

    const p = receipt.payload;
    const changes: UndoEntry['changes'] = [];

    // 1. Safely handle newly created Pantry Lots (respecting consumption & edits since import!)
    for (const lotId of p.createdLotIds ?? []) {
      const lot = await getReceiptRelatedRecord<PantryLotPayload>(lotId, 'pantry_lot', settings);
      if (!lot || lot.deletedAt) {
        warnings.push(`Lot ${lotId} was already deleted prior to reversal.`);
        continue;
      }
      const purchasedQty = lot.payload.purchasedQuantity ?? lot.payload.quantity;
      const currentQty = lot.payload.quantity;
      const wasModified =
        lot.rev > 1 ||
        Math.abs(currentQty - purchasedQty) > 0.001 ||
        (lot.payload.consumedHistory?.length ?? 0) > 0;

      if (!wasModified) {
        // Untouched lot: safe soft-delete to Trash
        changes.push({
          recordId: lot.id,
          before: lot,
          after: {
            ...lot,
            deletedAt: now,
            updatedAt: now,
            rev: lot.rev + 1,
            deviceId: settings.deviceId,
          },
        });
        lotsDeleted++;
      } else {
        // Lot was consumed or edited since import — apply safe compensating deduction without clobbering history!
        const consumedSinceImport = Math.max(0, Number((purchasedQty - currentQty).toFixed(2)));
        const removable = Math.min(currentQty, purchasedQty);
        const nextQty = Math.max(0, Number((currentQty - removable).toFixed(2)));
        warnings.push(
          `"${lot.title}" was modified after import (${consumedSinceImport} ${lot.payload.unit} already consumed/adjusted). Applied compensating reduction of ${removable} ${lot.payload.unit}; ${nextQty} ${lot.payload.unit} remaining.`
        );
        changes.push({
          recordId: lot.id,
          before: lot,
          after: {
            ...lot,
            updatedAt: now,
            rev: lot.rev + 1,
            deviceId: settings.deviceId,
            payload: {
              ...lot.payload,
              quantity: nextQty,
              consumedHistory: [
                ...(lot.payload.consumedHistory ?? []),
                {
                  date: now.slice(0, 10),
                  qty: removable,
                  source: 'adjustment',
                  note: `Receipt reversal (${receipt.title})`,
                },
              ],
            },
          },
        });
        lotsCompensated++;
      }
    }

    // 2. Safely compensate incremented existing Pantry Lots
    for (const adj of p.updatedLotAdjustments ?? []) {
      const lot = await getReceiptRelatedRecord<PantryLotPayload>(adj.lotId, 'pantry_lot', settings);
      if (!lot || lot.deletedAt) continue;
      const removable = Math.min(lot.payload.quantity, adj.addedQty);
      const nextQty = Math.max(0, Number((lot.payload.quantity - removable).toFixed(2)));
      if (removable < adj.addedQty) {
        warnings.push(
          `"${lot.title}" had only ${lot.payload.quantity} remaining of ${adj.addedQty} added by this receipt — reduced to 0 without going negative.`
        );
      }
      changes.push({
        recordId: lot.id,
        before: lot,
        after: {
          ...lot,
          updatedAt: now,
          rev: lot.rev + 1,
          deviceId: settings.deviceId,
          payload: {
            ...lot.payload,
            quantity: nextQty,
            consumedHistory: [
              ...(lot.payload.consumedHistory ?? []),
              {
                date: now.slice(0, 10),
                qty: removable,
                source: 'adjustment',
                note: `Receipt reversal (${receipt.title})`,
              },
            ],
          },
        },
      });
      lotsCompensated++;
    }

    // 3. Soft-delete household storage items created by this receipt
    for (const sid of p.createdStorageItemIds ?? []) {
      const si = await getReceiptRelatedRecord(sid, 'storage_item', settings);
      if (!si || si.deletedAt) continue;
      changes.push({
        recordId: si.id,
        before: si,
        after: { ...si, deletedAt: now, updatedAt: now, rev: si.rev + 1, deviceId: settings.deviceId },
      });
      storageItemsRemoved++;
    }

    // 4. Reopen linked grocery items cleanly
    for (const gid of p.linkedGroceryIds ?? []) {
      const g = await getReceiptRelatedRecord<GroceryItemPayload>(gid, 'grocery_item', settings);
      if (!g || g.deletedAt || g.payload.receiptId !== receipt.id) continue;
      const planned = g.payload.plannedQuantity ?? g.payload.quantity;
      changes.push({
        recordId: g.id,
        before: g,
        after: {
          ...g,
          status: 'active',
          updatedAt: now,
          rev: g.rev + 1,
          deviceId: settings.deviceId,
          payload: {
            ...g.payload,
            quantity: planned,
            fulfilledQty: 0,
            checked: false,
            receiptId: undefined,
          },
        },
      });
      groceriesReopened++;
    }

    // 5. Reverse created Finance expense OR unlink pre-existing expense without deleting it!
    if (p.expenseId) {
      const exp = await getReceiptRelatedRecord<ExpensePayload>(p.expenseId, 'expense', settings);
      if (exp && !exp.deletedAt) {
        if (p.expenseWasPreExisting) {
          changes.push({
            recordId: exp.id,
            before: exp,
            after: {
              ...exp,
              updatedAt: now,
              rev: exp.rev + 1,
              deviceId: settings.deviceId,
              links: exp.links.filter((l) => l.targetId !== receipt.id),
              payload: { ...exp.payload, receiptId: undefined },
            },
          });
        } else {
          changes.push({
            recordId: exp.id,
            before: exp,
            after: { ...exp, deletedAt: now, updatedAt: now, rev: exp.rev + 1, deviceId: settings.deviceId },
          });
        }
        expenseReversed = true;
      }
    }

    // 6. Unlink reconciled shopping session if any
    if (p.reconciledShoppingSessionId) {
      const sess = await getReceiptRelatedRecord<ShoppingSessionPayload>(p.reconciledShoppingSessionId, 'shopping_session', settings);
      if (sess && !sess.deletedAt) {
        changes.push({
          recordId: sess.id,
          before: sess,
          after: {
            ...sess,
            updatedAt: now,
            rev: sess.rev + 1,
            deviceId: settings.deviceId,
            payload: { ...sess.payload, reconciledReceiptId: null },
          },
        });
      }
    }

    // 7. Mark receipt as reversed with full audit trail (never deletes original receipt image!)
    changes.push({
      recordId: receipt.id,
      before: receipt,
      after: {
        ...receipt,
        status: 'archived',
        updatedAt: now,
        rev: receipt.rev + 1,
        deviceId: settings.deviceId,
        payload: {
          ...p,
          status: 'reversed',
          auditHistory: [
            ...(p.auditHistory ?? []),
            {
              at: now,
              action: 'reversed',
              summary: `${reason}. Deleted ${lotsDeleted} untouched lot(s), compensated ${lotsCompensated} modified lot(s), reopened ${groceriesReopened} grocery item(s).`,
              warnings: warnings.length > 0 ? warnings : undefined,
            },
          ],
        },
      },
    });

    return changes;
  });

  return {
    receiptId,
    lotsDeleted,
    lotsCompensated,
    storageItemsRemoved,
    groceriesReopened,
    expenseReversed,
    warnings,
  };
}

export interface RecordPartialReturnOptions {
  originalReceiptId: string;
  returnDate: string;
  returnedItems: Array<{
    lineId: string;
    returnQty: number;
    refundCents: number;
    reason?: string;
  }>;
  returnReceiptBlobHash?: string;
  notes?: string;
}

/**
 * Records a partial or full return linked to an original receipt:
 * safely reduces remaining lot quantities, logs a compensating refund expense in Finance,
 * and preserves full audit history on the original receipt (§16).
 */
export async function recordReceiptReturn(
  opts: RecordPartialReturnOptions
): Promise<{ refundExpenseId: string | null; totalRefundCents: number; lotsAdjusted: number; warnings: string[] }> {
  const now = new Date().toISOString();
  const warnings: string[] = [];
  let refundExpenseId: string | null = null;
  let lotsAdjusted = 0;
  const totalRefundCents = sumCents(opts.returnedItems.map((i) => Math.abs(i.refundCents)));

  await batchApplyChanges(`Recorded receipt return`, async () => {
    const settings = await getOrInitSettings();
    const receipt = await getReceiptRelatedRecord<ReceiptPayload>(opts.originalReceiptId, 'receipt', settings);
    if (!receipt) {
      throw new Error('Original receipt not found.');
    }

    const p = receipt.payload;
    const changes: UndoEntry['changes'] = [];
    const byLineId = new Map(opts.returnedItems.map((r) => [r.lineId, r]));

    // Load lots created by this receipt
    const lots: Array<LifeRecord<PantryLotPayload>> = [];
    for (const lid of p.createdLotIds ?? []) {
      const lot = await getReceiptRelatedRecord<PantryLotPayload>(lid, 'pantry_lot', settings);
      if (lot && !lot.deletedAt) lots.push(lot);
    }

    const nextLines = p.lines.map((line) => {
      const ret = byLineId.get(line.id);
      if (!ret || ret.returnQty <= 0) return line;
      const prevRet = line.returnedQty ?? 0;
      const nextRet = Math.min(line.quantity, Number((prevRet + ret.returnQty).toFixed(2)));

      // Find matching lot from this receipt to deduct returned quantity safely
      const targetLot = lots.find(
        (l) =>
          l.payload.canonicalName === line.canonicalIngredient ||
          l.title.toLowerCase() === line.normalizedName.toLowerCase()
      );
      if (targetLot) {
        const deduct = Math.min(targetLot.payload.quantity, ret.returnQty);
        if (deduct < ret.returnQty) {
          warnings.push(
            `Returned ${ret.returnQty} of "${line.normalizedName}" but only ${targetLot.payload.quantity} remained in pantry lot — reduced remaining lot to 0.`
          );
        }
        const updatedLot: LifeRecord<PantryLotPayload> = {
          ...targetLot,
          updatedAt: now,
          rev: targetLot.rev + 1,
          deviceId: settings.deviceId,
          payload: {
            ...targetLot.payload,
            quantity: Math.max(0, Number((targetLot.payload.quantity - deduct).toFixed(2))),
            consumedHistory: [
              ...(targetLot.payload.consumedHistory ?? []),
              {
                date: opts.returnDate,
                qty: deduct,
                source: 'return',
                note: ret.reason || `Returned to ${p.merchant}`,
              },
            ],
          },
        };
        const existingCh = changes.find((c) => c.recordId === targetLot.id);
        if (existingCh) existingCh.after = updatedLot;
        else changes.push({ recordId: targetLot.id, before: targetLot, after: updatedLot });
        lotsAdjusted++;
      }

      return { ...line, returnedQty: nextRet };
    });

    if (totalRefundCents > 0) {
      refundExpenseId = createId('exp');
      const refundRec: LifeRecord<ExpensePayload> = {
        id: refundExpenseId,
        workspaceId: receipt.workspaceId,
        ownerProfileId: receipt.ownerProfileId,
        type: 'expense',
        title: `Refund: ${p.merchant} (${opts.returnedItems.length} item(s))`,
        status: 'active',
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        category: receipt.category || 'Groceries',
        tags: ['refund', 'receipt-return'],
        links: [{ targetId: receipt.id, targetType: 'receipt', relation: 'return_of', label: receipt.title }],
        payload: {
          amount: -fromCents(totalRefundCents),
          amountCents: -totalRefundCents,
          currency: p.currency || 'USD',
          date: opts.returnDate,
          category: receipt.category || 'Groceries',
          merchant: p.merchant,
          receiptId: receipt.id,
          receiptBlobHashes: opts.returnReceiptBlobHash ? [opts.returnReceiptBlobHash] : undefined,
          isRefund: true,
          notes: opts.notes,
        },
        rev: 1,
        deviceId: settings.deviceId,
      };
      changes.push({ recordId: refundExpenseId, before: null, after: refundRec });
    }

    const allReturned = nextLines
      .filter((l) => l.action !== 'exclude' && l.kind !== 'discount' && l.kind !== 'coupon' && l.kind !== 'deposit')
      .every((l) => (l.returnedQty ?? 0) >= l.quantity);

    changes.push({
      recordId: receipt.id,
      before: receipt,
      after: {
        ...receipt,
        updatedAt: now,
        rev: receipt.rev + 1,
        deviceId: settings.deviceId,
        payload: {
          ...p,
          status: allReturned ? 'returned' : 'partially_returned',
          originalBlobHashes: opts.returnReceiptBlobHash
            ? Array.from(new Set([...p.originalBlobHashes, opts.returnReceiptBlobHash]))
            : p.originalBlobHashes,
          lines: nextLines,
          auditHistory: [
            ...(p.auditHistory ?? []),
            {
              at: now,
              action: 'returned',
              summary: `Recorded return of ${opts.returnedItems.length} item(s), refund ${(totalRefundCents / 100).toFixed(2)} ${p.currency}.`,
              warnings: warnings.length > 0 ? warnings : undefined,
            },
          ],
        },
      },
    });

    return changes;
  });

  return { refundExpenseId, totalRefundCents, lotsAdjusted, warnings };
}
