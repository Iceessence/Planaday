import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, storeBlob, updateSettings } from '../src/core/db';
import { createRecord, performRedo, performUndo, updateRecord } from '../src/core/repository';
import { createBlankPdfBytes } from '../src/core/pdfEngine';
import { reconcileFinishedShopping } from '../src/core/kitchenActions';
import { runSyncCycle } from '../src/core/sync';
import {
  allocateSplitCategoriesExact,
  formatCents,
  sumCents,
  toCents,
} from '../src/core/receiptMoney';
import {
  extractReceiptFromPdfBytes,
  parsePrintedExpirationDate,
  parseReceiptText,
  preprocessReceiptRgba,
  reduceReceiptNoiseRgba,
  sanitizeReceiptTextForPrivacy,
} from '../src/core/receiptParser';
import {
  analyzeRecipesWithPantryAndPrices,
  classifyProductAndStorage,
  computeComparableUnitPrice,
  computeProductPriceStats,
  computeSpendingAnalytics,
  enrichReceiptLines,
  generateShoppingRecommendations,
  normalizeReceiptProductName,
} from '../src/core/productCatalog';
import {
  buildReceiptImportPreview,
  confirmReceiptImport,
  type ConfirmReceiptImportOptions,
  detectReceiptDuplicates,
  recordReceiptReturn,
  reverseReceiptImport,
} from '../src/core/receiptReconciliation';
import { buildDayplanaServer } from '../server/index';
import type {
  ExpensePayload,
  GroceryItemPayload,
  LifeRecord,
  PantryLotPayload,
  ProductAliasPayload,
  ProductCatalogPayload,
  ReceiptPayload,
  RecipePayload,
} from '../src/core/types';

async function resetDb() {
  await db.records.clear();
  await db.blobs.clear();
  await db.outbox.clear();
  await db.undoStack.clear();
  await db.redoStack.clear();
  await db.revisions.clear();
  await db.syncConflicts.clear();
  await db.settings.clear();
}

describe('Planaday Intelligent Receipt Scanning, Reconciliation & Inventory Management (§1–§21)', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('reads the photographed register columns and separates item count and payment details', () => {
    const original = fs.readFileSync(path.join('tests', 'fixtures', 'trader-joes-0272-original-layout.txt'), 'utf8');
    const collapsed = original.replace(/0272[ \t]+4[ \t]+110944[ \t]+11-28-2026[ \t]+15:08/, '0272 4 110944 11-28-2026 15:08');
    for (const text of [original, collapsed, collapsed.replace('15:08', '|')]) {
      const receipt = parseReceiptText(text);
      expect(receipt.metadata).toMatchObject({ storeNumber: '0272', transactionId: '110944',
        transactionDate: '2026-11-28', printedItemCount: 31, printedTaxCents: 11, printedTotalCents: 7224 });
      expect(receipt.computedSubtotalCents).toBe(7213);
      expect(receipt.computedTotalCents).toBe(7224);
      expect(receipt.lines.reduce((sum, row) => sum + row.quantity, 0)).toBe(31);
    }
    expect(parseReceiptText(collapsed).metadata.transactionTime).toBe('15:08');
    expect(parseReceiptText("TRADER JOE'S\nItems in Transaction:31").metadata.transactionId).toBeUndefined();
    const sanitized = sanitizeReceiptTextForPrivacy(`${collapsed}\nCard 4000 0000 0000 0002\nCVV: 123\nType: Contactless  Auth Code: 135790`);
    expect(sanitized).toContain('0272 4 110944 11-28-2026 15:08');
    expect(sanitized).toContain('Card ****0002');
    expect(sanitized).toContain('CVV: [MASKED]');
    expect(sanitized).toContain('Auth Code: [MASKED]');
  });

  it.each(['11 / 29 / 26', '29 NOV 2026', '20261129'])('recognizes a Trader Joe’s footer with date %s', footerDate => {
    const receipt = parseReceiptText([
      "TRADER JOE'S #0272", 'ORDER #A9042', 'ORGANIC OATS 3.99 F',
      'TOTAL 3.99', 'DATE: ' + footerDate + '  TIME 9:03 PM  TRAN. #0047', 'THANK YOU',
    ].join('\n'));
    expect(receipt.metadata).toMatchObject({
      transactionDate: '2026-11-29', transactionTime: '21:03', transactionId: '0047',
      printedTotalCents: 399,
    });
    expect(receipt.lines.map(line => line.normalizedName)).toEqual(['Organic Oats']);
    expect(receipt.computedTotalCents).toBe(399);
  });

  it('reconciles and saves the reported Trader Joe’s amounts without treating payment and receipt metadata as inventory', async () => {
    const reconstructed = fs.readFileSync(path.join('tests', 'fixtures', 'trader-joes-0272-reconstructed.txt'), 'utf8');
    const parsed = parseReceiptText(reconstructed);
    expect(parsed.metadata).toMatchObject({
      merchant: "Trader Joe's", storeNumber: '0272', transactionId: '110944',
      transactionDate: '2026-11-28', transactionTime: '15:08', printedItemCount: 31,
      printedSubtotalCents: 7213, printedTaxCents: 11, printedTotalCents: 7224,
    });
    expect(parsed.computedTotalCents).toBe(7224);
    expect(parsed.reconciliationStatus).toBe('balanced');
    expect(parsed.lines.map(line => line.normalizedName)).toEqual([
      'Tomato Basil Marinara', 'Bananas', 'Fusilli', 'Yogurt', 'Frozen Vegetables', 'Oats', 'Dates',
    ]);
    expect(parsed.lines.reduce((total, line) => total + line.quantity, 0)).toBe(31);
    expect(parsed.lines[0]).toMatchObject({ quantity: 4, unitPriceCents: 199 });
    expect(parsed.lines[1]).toMatchObject({ quantity: 6, unitPriceCents: 23 });
    const noTotal = parseReceiptText(reconstructed.replace(/^Total (?:72\.24|Paid 20\.00)\r?\n/gm, ''));
    expect(noTotal.metadata.printedTotalCents).toBe(7224);
    expect(noTotal.lines).toHaveLength(parsed.lines.length);
    const saved = await confirmReceiptImport(importOptions({
      storeNumber: parsed.metadata.storeNumber, transactionId: parsed.metadata.transactionId,
      subtotalCents: 7213, totalCents: 7224, taxCents: 11, lines: parsed.lines,
    }));
    expect(saved.totalUnitsPurchased).toBe(31);
    expect((await db.records.get(saved.receiptId))?.payload).toMatchObject({ itemCount: 31, totalCents: 7224 });
  });

  const importOptions = (overrides: Partial<ConfirmReceiptImportOptions> = {}): ConfirmReceiptImportOptions => {
    const parsed = parseReceiptText("TRADER JOE'S\n11/28/2026\nORGANIC OATS 3.99\nTOTAL 3.99");
    return {
      merchant: "Trader Joe's", transactionDate: '2026-11-28', currency: 'USD',
      subtotalCents: 399, taxCents: 0, discountCents: 0, depositCents: 0, totalCents: 399,
      computedSubtotalCents: 399, computedTotalCents: 399, discrepancyCents: 0, reconciliationStatus: 'balanced',
      fieldConfidence: { merchant: 99, date: 99, total: 99, overall: 99 }, pages: [], rawOcrText: '',
      lines: parsed.lines, createExpense: true, ...overrides,
    };
  };

  it('checks the actual lines before saving and requires a recorded reason for a materially different receipt total', async () => {
    const options = importOptions({ totalCents: 799 });
    await expect(confirmReceiptImport(options)).rejects.toThrow(/record a reason/i);
    expect(await db.records.count()).toBe(0);
    expect(await db.outbox.count()).toBe(0);
    const result = await confirmReceiptImport({ ...options, discrepancyOverrideReason: 'A packaging fee is missing from the scan.' });
    const receipt = await db.records.get(result.receiptId);
    expect(receipt?.payload).toMatchObject({ computedTotalCents: 399, totalCents: 799, discrepancyCents: 400, reconciliationStatus: 'discrepancy' });
    expect((receipt?.payload as unknown as ReceiptPayload).auditHistory.at(-1)?.warnings)
      .toContain('Total discrepancy override: A packaging fee is missing from the scan.');
  });

  it('treats reconfirming an unchanged receipt as a no-op for current and legacy receipts', async () => {
    const options = importOptions();
    const [line] = options.lines;
    options.lines = [{ ...line, action: 'create_lot', rememberMapping: true }];
    const first = await confirmReceiptImport(options);
    expect(first.lotsCreated).toBe(1);
    for (const legacy of [false, true]) {
      if (legacy) {
        const receipt = (await db.records.get(first.receiptId)) as LifeRecord<ReceiptPayload>;
        delete receipt.payload.lineEffects;
        await db.records.put(receipt);
      }
      const records = await db.records.toArray();
      const pending = await db.outbox.toArray();
      const undo = await db.undoStack.toArray();
      const repeated = await confirmReceiptImport({ ...options, receiptId: first.receiptId });
      expect(repeated).toMatchObject({ changed: false, undoEntryId: null, lotsCreated: 0, expenseId: first.expenseId });
      expect(await db.records.toArray()).toEqual(records);
      expect(await db.outbox.toArray()).toEqual(pending);
      expect(await db.undoStack.toArray()).toEqual(undo);
    }
  });

  it('corrects stock, grocery fulfillment, purchase history and the same expense while preserving consumption and refunds', async () => {
    const grocery = await createRecord<GroceryItemPayload>('grocery_item', 'Organic Oats', {
      canonicalName: 'organic oats', quantity: 5, unit: 'item', aisle: '', store: '', checked: false,
      plannedQuantity: 5, fulfilledQty: 1,
    });
    const options = importOptions({ subtotalCents: 1596, totalCents: 1596 });
    const [line] = options.lines;
    options.lines = [{ ...line, quantity: 4, extendedPriceCents: 1596, action: 'create_lot', matchedGroceryId: grocery.id }];
    const first = await confirmReceiptImport(options);
    const receipt = (await db.records.get(first.receiptId)) as LifeRecord<ReceiptPayload>;
    const [lotId] = receipt.payload.createdLotIds;
    await updateRecord<PantryLotPayload>(lotId, lot => ({
      ...lot, payload: { ...lot.payload, quantity: 3, consumedHistory: [{ date: '2026-11-28', qty: 1, source: 'cooking' }] },
    }));
    const returned = await recordReceiptReturn({
      originalReceiptId: receipt.id, returnDate: '2026-11-29', returnReceiptBlobHash: 'original-return-photo',
      returnedItems: [{ lineId: line.id, returnQty: 1, refundCents: 399 }],
    });
    const afterReturn = (await db.records.get(receipt.id)) as LifeRecord<ReceiptPayload>;
    const [savedLine] = afterReturn.payload.lines;
    const change = {
      ...options, receiptId: receipt.id, receiptRevision: afterReturn.rev, totalCents: 1197, subtotalCents: 1197,
      lines: [{ ...savedLine, quantity: 3, extendedPriceCents: 1197 }], notes: 'Corrected the purchase quantity',
    };
    const beforeRecords = await db.records.toArray();
    const beforeOutbox = await db.outbox.toArray();
    await expect(confirmReceiptImport({ ...change, __injectFaultAfterStaging: true })).rejects.toThrow(/injected atomic/i);
    expect(await db.records.toArray()).toEqual(beforeRecords);
    expect(await db.outbox.toArray()).toEqual(beforeOutbox);
    const amended = await confirmReceiptImport(change);
    expect(amended).toMatchObject({ changed: true, lotsCreated: 0, lotsUpdated: 1, expenseId: first.expenseId });
    const corrected = (await db.records.get(receipt.id)) as LifeRecord<ReceiptPayload>;
    expect(corrected.payload).toMatchObject({
      status: 'partially_returned', totalCents: 1197, createdLotIds: [lotId],
      expenseId: first.expenseId, originalBlobHashes: ['original-return-photo'],
      lines: [{ id: line.id, quantity: 3, returnedQty: 1 }],
    });
    expect(corrected.payload.auditHistory.map(entry => entry.action)).toEqual(['imported', 'returned', 'reprocessed']);
    expect((await db.records.get(lotId))?.payload).toMatchObject({
      quantity: 1, purchasedQuantity: 3, consumedHistory: [{ source: 'cooking', qty: 1 }, { source: 'return', qty: 1 }],
    });
    expect(await db.records.get(grocery.id)).toMatchObject({ status: 'active', payload: { quantity: 1, fulfilledQty: 4 } });
    expect((await db.records.get(first.expenseId!))?.payload).toMatchObject({ amountCents: 1197, receiptId: receipt.id });
    expect((await db.records.get(returned.refundExpenseId!))?.payload).toMatchObject({ amountCents: -399 });
    expect((await db.records.get(savedLine.matchedProductId!))?.payload.purchaseHistory)
      .toEqual([expect.objectContaining({ receiptId: receipt.id, quantity: 3, extendedPriceCents: 1197 })]);
    await expect(confirmReceiptImport(change)).rejects.toThrow(/changed while you were editing/i);
    const unsafe = { ...change, receiptRevision: corrected.rev, totalCents: 399,
      lines: [{ ...savedLine, quantity: 1, extendedPriceCents: 399 }] };
    await expect(confirmReceiptImport(unsafe)).rejects.toThrow(/exceeds remaining pantry stock/i);
    expect(await performUndo(amended.undoEntryId!)).toMatchObject({ ok: true });
    expect((await db.records.get(lotId))?.payload).toMatchObject({ quantity: 2, purchasedQuantity: 4 });
    expect((await db.records.get(first.expenseId!))?.payload).toMatchObject({ amountCents: 1596 });
    expect(await performRedo()).toMatchObject({ ok: true });
    expect((await db.records.get(lotId))?.payload).toMatchObject({ quantity: 1, purchasedQuantity: 3 });
    const laterLot = await db.records.get(lotId);
    await db.records.put({ ...laterLot!, rev: laterLot!.rev + 1 });
    expect(await performUndo(amended.undoEntryId!)).toMatchObject({ ok: false });
  });

  it('updates household records and increments an existing lot only by the corrected quantity difference', async () => {
    const pantry = await createRecord<PantryLotPayload>('pantry_lot', 'Organic Oats', {
      ingredientName: 'Organic Oats', canonicalName: 'organic oats', quantity: 4, purchasedQuantity: 4,
      unit: 'item', zone: 'Dry Pantry',
    });
    const options = importOptions({ subtotalCents: 1297, totalCents: 1297, createExpense: false });
    const [base] = options.lines;
    options.lines = [
      { ...base, quantity: 2, extendedPriceCents: 798, action: 'add_existing_lot', matchedPantryLotId: pantry.id },
      { ...base, id: 'soap', normalizedName: 'Hand Soap', canonicalIngredient: 'hand soap', rawDescriptions: ['HAND SOAP'],
        action: 'household_supply', targetZone: 'Household Storage', quantity: 1, unitPriceCents: 499, extendedPriceCents: 499 },
    ];
    const first = await confirmReceiptImport(options);
    const receipt = (await db.records.get(first.receiptId)) as LifeRecord<ReceiptPayload>;
    const [stockId] = receipt.payload.createdStorageItemIds;
    const unrelated = await confirmReceiptImport(importOptions({ transactionDate: '2026-11-30', createExpense: false }));
    const corrected = await confirmReceiptImport({
      ...options, receiptId: receipt.id, subtotalCents: 2195, totalCents: 2195, createExpense: true,
      lines: receipt.payload.lines.map(line => {
        const quantity = line.id === 'soap' ? 2 : 3;
        return { ...line, quantity, extendedPriceCents: quantity * line.unitPriceCents };
      }),
    });
    expect(corrected).toMatchObject({ expenseId: null, householdSuppliesAdded: 0, lotsCreated: 0, lotsUpdated: 1 });
    expect((await db.records.get(stockId))?.payload).toMatchObject({ quantity: 2, purchasePriceCents: 998 });
    expect((await db.records.get(pantry.id))?.payload).toMatchObject({ quantity: 7, purchasedQuantity: 7 });
    expect((await db.records.get(receipt.id))?.payload.updatedLotAdjustments).toEqual([{ lotId: pantry.id, addedQty: 3 }]);
    const productId = receipt.payload.lines[0].matchedProductId!;
    expect((await db.records.get(productId))?.payload.purchaseHistory).toEqual([
      expect.objectContaining({ receiptId: receipt.id, quantity: 3 }),
      expect.objectContaining({ receiptId: unrelated.receiptId, quantity: 1 }),
    ]);
  });

  it('rejects private receipt links and excludes private catalog records from automatic matching', async () => {
    await updateSettings({ activeProfileId: 'profile-b' });
    const privateExpense = await createRecord('expense', 'Private grocery bill', { amount: 3.99 });
    const privateCatalog = await createRecord('product_catalog', 'Organic Oats', {
      canonicalName: 'Organic Oats', retailer: "Trader Joe's", purchaseHistory: [],
    });
    const privateReceipt = await confirmReceiptImport(importOptions({ linkExistingExpenseId: privateExpense.id }));
    await expect(confirmReceiptImport(importOptions({ transactionId: 'second-receipt', linkExistingExpenseId: privateExpense.id })))
      .rejects.toThrow(/expense is already linked to another receipt/i);
    await updateSettings({ activeProfileId: 'profile-a' });
    const snapshot = await db.records.toArray();
    const queued = await db.outbox.count();
    await expect(confirmReceiptImport(importOptions({ linkExistingExpenseId: privateExpense.id }))).rejects.toThrow(/current workspace and profile/i);
    await expect(reverseReceiptImport(privateReceipt.receiptId)).rejects.toThrow(/current workspace and profile/i);
    await expect(recordReceiptReturn({ originalReceiptId: privateReceipt.receiptId, returnDate: '2026-11-29', returnedItems: [] }))
      .rejects.toThrow(/current workspace and profile/i);
    expect(await db.records.toArray()).toEqual(snapshot);
    expect(await db.outbox.count()).toBe(queued);
    const privateBefore = await db.records.get(privateCatalog.id);
    const result = await confirmReceiptImport(importOptions());
    expect(await db.records.get(privateCatalog.id)).toEqual(privateBefore);
    expect((await db.records.get(result.receiptId))?.ownerProfileId).toBe('profile-a');
  });

  it('§2, §3, §5, §17: parses multi-retailer receipts, normalizes all 7 abbreviations, consolidates repeated lines, masks payment PAN/CVV, and verifies exact cent totals', () => {
    const t0 = performance.now();
    const tjReceipt = [
      "TRADER JOE'S #142",
      '1234 NE SANDY BLVD, PORTLAND, OR 97212',
      'DATE: 11/28/2026 04:18 PM   TRANS# 884210',
      'TOFU FIRM ORGANIC 14 OZ           2.49 F',
      'TOMATO BASIL MARINARA             1.99 F',
      'TOMATO BASIL MARINARA             1.99 F',
      'TOMATO BASIL MARINARA             1.99 F',
      'TOMATO BASIL MARINARA             1.99 F',
      'HOL CANDY CANE GREEN TEA          2.99 F',
      'CHICKEN BREAKFAST SAUSAG          4.49 F',
      'CHIA SEED ORGANIC BLACK           4.99 F',
      'PASTA RIGATONI                    1.29 F',
      'UNSALTED DRY ROASTED PEC          6.99 F',
      'BANANAS',
      '6 @ 0.23                          1.38 F',
      'MINI CINNAMON BROOM               1.49 T',
      'BOTTLE DEPOSIT CRV                0.10',
      'COUPON LOYALTY DISC              -1.00',
      'SUBTOTAL                         33.17',
      'TAX                               0.15',
      'TOTAL                            33.32',
      'VISA 4532 1234 5678 9012 CVV 842',
    ].join('\n');

    const parsed = parseReceiptText(tjReceipt, { defaultCurrency: 'USD', fallbackDate: '2026-11-28' });
    const parseMs = performance.now() - t0;

    // Privacy masking (§17): full card number and CVV stripped
    expect(parsed.rawSanitizedText).not.toContain('4532 1234 5678 9012');
    expect(parsed.rawSanitizedText).not.toContain('CVV 842');
    expect(parsed.rawSanitizedText).toContain('CVV: [MASKED]');
    expect(parsed.rawSanitizedText).toContain('****9012');
    expect(parsed.metadata.paymentMethod).toBe('Visa');
    expect(parsed.metadata.paymentMaskedId).toBe('****9012');

    // Metadata extraction
    expect(parsed.metadata.merchant).toBe("Trader Joe's");
    expect(parsed.metadata.storeNumber).toBe('142');
    expect(parsed.metadata.transactionDate).toBe('2026-11-28');
    expect(parsed.metadata.transactionTime).toBe('16:18');
    expect(parsed.metadata.transactionId).toBe('884210');

    // Exact cent reconciliation (§5)
    expect(parsed.reconciliationStatus).toBe('balanced');
    expect(parsed.discrepancyCents).toBe(0);
    expect(parsed.computedTotalCents).toBe(3332);
    expect(parsed.metadata.printedTotalCents).toBe(3332);

    // Enrich with built-in normalization & storage classification
    const enriched = enrichReceiptLines(parsed.lines, {
      merchant: parsed.metadata.merchant,
      transactionDate: parsed.metadata.transactionDate,
      aliases: [],
      catalog: [],
      pantryLots: [],
      groceryItems: [],
    });

    // All 7 §3 product normalization examples verified verbatim
    const names = enriched.map((l) => l.normalizedName);
    expect(names).toContain('Organic Firm Tofu, 14 oz');
    expect(names).toContain('Tomato Basil Marinara Sauce');
    expect(names).toContain('Candy Cane Green Tea');
    expect(names).toContain('Chicken Breakfast Sausage');
    expect(names).toContain('Organic Black Chia Seeds');
    expect(names).toContain('Rigatoni Pasta');
    expect(names).toContain('Unsalted Dry Roasted Pecans');

    // Consolidated 4x Tomato Basil Marinara @ $1.99 -> qty 4, $7.96 (preserving 4 raw lines!)
    const marinara = enriched.find((l) => l.normalizedName === 'Tomato Basil Marinara Sauce')!;
    expect(marinara.quantity).toBe(4);
    expect(marinara.unitPriceCents).toBe(199);
    expect(marinara.extendedPriceCents).toBe(796);
    expect(marinara.rawDescriptions).toHaveLength(4);

    // Combined multi-unit bananas (6 @ $0.23 = $1.38)
    const bananas = enriched.find((l) => /bananas/i.test(l.normalizedName))!;
    expect(bananas.quantity).toBe(6);
    expect(bananas.unitPriceCents).toBe(23);
    expect(bananas.extendedPriceCents).toBe(138);

    // Non-food household item (Mini Cinnamon Broom) routed to Household Supplies, NOT food pantry (§10)
    const broom = enriched.find((l) => /cinnamon broom/i.test(l.normalizedName))!;
    expect(broom.expenseCategory).toBe('Household');
    expect(broom.action).toBe('household_supply');
    expect(broom.expirationDateKind).toBe('unknown');

    // Organic Firm Tofu explicitly has 14 oz from receipt, while Rigatoni Pasta has NO invented package size (§3)
    const tofu = enriched.find((l) => l.normalizedName === 'Organic Firm Tofu, 14 oz')!;
    expect(tofu.packageSize).toBe(14);
    expect(tofu.packageUnit).toBe('oz');
    const pasta = enriched.find((l) => l.normalizedName === 'Rigatoni Pasta')!;
    expect(pasta.packageSize).toBeUndefined();
    expect(pasta.expirationDateKind).toBe('unknown');

    // Performance check
    expect(parseMs).toBeLessThan(150);
    console.log(`[BENCH-RECEIPT-PARSE] 22-line TJ receipt parsed in ${parseMs.toFixed(2)}ms`);
  });

  it('§2, §5: parses Costco SKUs/multipacks/discounts, weighted produce, returns, and surfaces exact total discrepancy without fudging', () => {
    const costcoWeighted = [
      'COSTCO WHOLESALE #0091',
      '2026-11-28 11:05',
      '1234567 KS SPARKLING WATER 24 PK     10.99 N',
      'INSTANT SAVINGS                      -2.00',
      'HONEYCRISP APPLES 1.42 lb @ 2.99/lb   4.25 N',
      '4455661 PAPER TOWELS 12 CT           19.99 T',
      'RETURN ITEM BROKEN MUG               -6.00 T',
      'SUBTOTAL                             27.23',
      'TAX                                   1.40',
      'TOTAL                                30.63', // Deliberate $2.00 discrepancy to prove zero silent fudging!
    ].join('\n');

    const parsed = parseReceiptText(costcoWeighted);
    expect(parsed.metadata.merchant).toBe('Costco Wholesale');
    expect(parsed.metadata.storeNumber).toBe('0091');
    expect(parsed.reconciliationStatus).toBe('discrepancy');
    expect(parsed.computedTotalCents).toBe(2863);
    expect(parsed.metadata.printedTotalCents).toBe(3063);
    expect(parsed.discrepancyCents).toBe(200);
    expect(parsed.warnings.some((w) => /differ/i.test(w))).toBe(true);

    const water = parsed.lines.find((l) => l.sku === '1234567')!;
    expect(water.kind).toBe('multipack');
    const apples = parsed.lines.find((l) => l.kind === 'weighted')!;
    expect(apples.quantity).toBeCloseTo(1.42, 2);
    expect(apples.unit).toBe('lb');
    expect(apples.extendedPriceCents).toBe(425);
    const retLine = parsed.lines.find((l) => l.kind === 'return')!;
    expect(retLine.extendedPriceCents).toBe(-600);
    const towels = parsed.lines.find((l) => l.sku === '4455661')!;
    expect(towels.taxable).toBe(true);
    expect(classifyProductAndStorage(towels.normalizedName).expenseCategory).toBe('Household');

    // Exact split category allocation always sums to exact integer cents
    const splits = allocateSplitCategoriesExact(
      [
        { category: 'Groceries', baseCents: 1324, itemCount: 2 },
        { category: 'Household', baseCents: 1999, itemCount: 1 },
      ],
      3463
    );
    expect(sumCents(splits.map((s) => s.amountCents))).toBe(3463);
    expect(toCents('(1.50)')).toBe(-150);
    expect(toCents('2.49-')).toBe(-249);
    expect(formatCents(3331, 'USD')).toBe('$33.31');
    expect(sanitizeReceiptTextForPrivacy('CARD 5111-2222-3333-4444 PIN: 9988')).toContain('****4444');
  });

  it('§1, §8, §21: preprocesses synthetic shadowed/noisy/cropped receipt images, extracts digital PDF receipts, and parses printed packaging expiration dates', async () => {
    // 1. Synthetic 96x120 receipt with dark border (cropped), heavy top shadow, and ISO salt-pepper noise
    const w = 96;
    const h = 120;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const inPaper = x >= 10 && x <= 85 && y >= 10 && y <= 109;
        let lum = inPaper ? (y < 50 ? 115 : 235) : 30; // heavy shadow on upper half
        if (inPaper && y % 12 === 0 && x >= 18 && x <= 74) lum = 28; // crisp printed receipt line
        if ((x * 31 + y * 17) % 19 === 0) lum = Math.max(0, Math.min(255, lum + 35)); // noise
        rgba[idx] = lum;
        rgba[idx + 1] = lum;
        rgba[idx + 2] = lum;
        rgba[idx + 3] = 255;
      }
    }

    const t0 = performance.now();
    const denoised = reduceReceiptNoiseRgba(rgba, w, h);
    expect(denoised.length).toBe(rgba.length);
    const enhanced = preprocessReceiptRgba(rgba, w, h, {
      autoDetectBounds: true,
      noiseReduction: true,
      shadowReduction: true,
      contrastBoost: 38,
    });
    const imgMs = performance.now() - t0;
    expect(enhanced.width).toBeGreaterThan(20);
    expect(enhanced.height).toBeGreaterThan(20);
    expect(enhanced.rgba.length).toBe(enhanced.width * enhanced.height * 4);
    console.log(`[BENCH-RECEIPT-PREPROCESS] 96x120 shadowed+noisy receipt preprocessed in ${imgMs.toFixed(2)}ms`);

    // 2. Digital PDF receipt extraction via pdf-lib + pdfjs-dist
    const pdfBytes = await createBlankPdfBytes('Safeway Digital Receipt', [
      'SAFEWAY #2210',
      '2026-11-28 09:30',
      'ORGANIC OAT MILK 64 OZ   4.50 F',
      'SOURDOUGH BREAD          5.00 F',
      'SUBTOTAL                 9.50',
      'TAX                      0.00',
      'TOTAL                    9.50',
    ]);
    const pdfExtract = await extractReceiptFromPdfBytes(pdfBytes);
    expect(pdfExtract.engineUsed).toBe('pdf-text');
    expect(pdfExtract.text).toContain('SAFEWAY');
    const pdfParsed = parseReceiptText(pdfExtract.text);
    expect(pdfParsed.metadata.merchant).toBe('Safeway');
    expect(pdfParsed.reconciliationStatus).toBe('balanced');
    expect(pdfParsed.computedTotalCents).toBe(950);

    // 3. Packaging printed expiration date parsing (§8)
    const exp1 = parsePrintedExpirationDate('BEST BY OCT 14 2026 LOT 44A');
    expect(exp1?.date).toBe('2026-10-14');
    expect(exp1?.kind).toBe('best_by');
    const exp2 = parsePrintedExpirationDate('USE BY 12/05/2026');
    expect(exp2?.date).toBe('2026-12-05');
    expect(exp2?.kind).toBe('use_by');
    const exp3 = parsePrintedExpirationDate('EXP 2027-03-01');
    expect(exp3?.date).toBe('2027-03-01');
    expect(exp3?.kind).toBe('manufacturer_exp');
  });

  it('§3, §4, §7, §9, §10, §11, §12, §13: end-to-end atomic import updates Pantry FEFO lots, reconciles full & partial Groceries, splits Finance expense, learns offline alias, refreshes Recipes + Cost, and powers Price Intelligence', async () => {
    // Seed pre-existing pantry (2 jars of Marinara), active grocery list (3 items: full, partial, unrelated), and a recipe
    await createRecord<PantryLotPayload>('pantry_lot', 'Tomato Basil Marinara Sauce', {
      ingredientName: 'Tomato Basil Marinara Sauce',
      canonicalName: 'marinara sauce',
      quantity: 2,
      purchasedQuantity: 2,
      unit: 'item',
      zone: 'Dry Pantry',
      purchaseDate: '2026-10-01',
      bestByDate: '2027-01-01',
      expirationDateKind: 'best_by',
    });

    const grocMarinara = await createRecord<GroceryItemPayload>('grocery_item', 'Marinara Sauce', {
      canonicalName: 'marinara sauce',
      quantity: 4,
      unit: 'item',
      aisle: 'Pantry',
      store: "Trader Joe's",
      checked: false,
    });
    const grocBananas = await createRecord<GroceryItemPayload>('grocery_item', 'Bananas', {
      canonicalName: 'bananas',
      quantity: 10,
      unit: 'item',
      aisle: 'Produce',
      store: "Trader Joe's",
      checked: false,
    });
    const grocUnrelated = await createRecord<GroceryItemPayload>('grocery_item', 'Dishwasher Pods', {
      canonicalName: 'dishwasher pods',
      quantity: 1,
      unit: 'box',
      aisle: 'Household',
      store: 'Costco',
      checked: false,
    });

    const pastaRecipe = await createRecord<RecipePayload>('recipe', 'Weeknight Marinara Rigatoni', {
      cuisine: 'Italian',
      mealTypes: ['Dinner'],
      dietaryBadges: ['Vegetarian'],
      allergens: ['Wheat'],
      servings: 4,
      prepMin: 5,
      cookMin: 15,
      restMin: 0,
      difficulty: 'easy',
      rating: 5,
      madeCount: 0,
      equipment: ['Pot'],
      ingredients: [
        { id: 'i1', quantity: 1, unit: 'item', name: 'Marinara Sauce', canonicalName: 'marinara sauce' },
        { id: 'i2', quantity: 8, unit: 'oz', name: 'Rigatoni Pasta', canonicalName: 'rigatoni pasta' },
      ],
      steps: [{ id: 's1', order: 1, text: 'Boil pasta and simmer with marinara.' }],
    });

    const receiptText = [
      "TRADER JOE'S #142",
      '11/28/2026 17:10',
      'TOMATO BASIL MARINARA 24 OZ   1.99 F',
      'TOMATO BASIL MARINARA 24 OZ   1.99 F',
      'TOMATO BASIL MARINARA 24 OZ   1.99 F',
      'TOMATO BASIL MARINARA 24 OZ   1.99 F',
      'PASTA RIGATONI 16 OZ          1.60 F',
      'BANANAS 6 @ 0.25              1.50 F',
      'TJ SPICY MANGO CHUT           3.49 F',
      'MINI CINNAMON BROOM           1.49 T',
      'SUBTOTAL                     16.04',
      'TAX                           0.15',
      'TOTAL                        16.19',
    ].join('\n');

    const imgBlob = await storeBlob(new Blob(['fake-receipt-jpeg-bytes'], { type: 'image/jpeg' }), 'tj-receipt.jpg');
    const parsed = parseReceiptText(receiptText);
    const allRecsBefore = await db.records.toArray();
    const enriched = enrichReceiptLines(parsed.lines, {
      merchant: parsed.metadata.merchant,
      transactionDate: parsed.metadata.transactionDate,
      aliases: [],
      catalog: [],
      pantryLots: allRecsBefore.filter((r) => r.type === 'pantry_lot') as Array<LifeRecord<PantryLotPayload>>,
      groceryItems: allRecsBefore.filter((r) => r.type === 'grocery_item') as Array<LifeRecord<GroceryItemPayload>>,
    });

    // User manually identifies custom abbreviation "TJ SPICY MANGO CHUT" -> "Spicy Mango Chutney"
    const chutneyLine = enriched.find((l) => /MANGO/i.test(l.rawDescriptions[0]))!;
    chutneyLine.normalizedName = 'Spicy Mango Chutney';
    chutneyLine.canonicalIngredient = 'mango chutney';
    chutneyLine.rememberMapping = true;

    // Preview before mutation
    const preview = buildReceiptImportPreview({ totalCents: 1619, lines: enriched }, allRecsBefore);
    expect(preview.inventoryLotsToCreate.length).toBe(4);
    expect(preview.householdSuppliesToAdd.length).toBe(1);
    expect(sumCents(preview.splitCategories.map((s) => s.amountCents))).toBe(1619);

    // Atomic confirm (§20)
    const summary = await confirmReceiptImport({
      merchant: parsed.metadata.merchant,
      storeNumber: parsed.metadata.storeNumber,
      transactionDate: parsed.metadata.transactionDate,
      transactionTime: parsed.metadata.transactionTime,
      currency: 'USD',
      subtotalCents: 1604,
      taxCents: 15,
      discountCents: 0,
      depositCents: 0,
      totalCents: 1619,
      computedSubtotalCents: parsed.computedSubtotalCents,
      computedTotalCents: parsed.computedTotalCents,
      discrepancyCents: 0,
      reconciliationStatus: 'balanced',
      fieldConfidence: { merchant: 95, date: 95, total: 95, overall: 95 },
      pages: [
        {
          id: 'pg1',
          pageNumber: 1,
          originalBlobHash: imgBlob.hash,
          sourceKind: 'camera',
          corners: [[0, 0], [1, 0], [1, 1], [0, 1]],
          rotationDeg: 0,
          contrastBoost: 35,
          noiseReduction: true,
          shadowReduction: true,
          bwMode: false,
          extractedText: receiptText,
          confidence: 95,
          engineUsed: 'tesseract-local',
        },
      ],
      rawOcrText: parsed.rawSanitizedText,
      lines: enriched,
      createExpense: true,
    });

    expect(summary.lotsCreated).toBe(4);
    expect(summary.householdSuppliesAdded).toBe(1);
    expect(summary.groceryCompletedCount).toBe(1); // Marinara fully fulfilled
    expect(summary.groceryPartialCount).toBe(1); // Bananas 6 of 10 -> 4 remaining
    expect(summary.expenseId).toBeTruthy();

    // Verify FEFO pantry lots: existing 2 jars + new 4 jars = 6 jars across 2 distinct lots (§7)
    const allAfter = await db.records.toArray();
    const marinaraLots = allAfter.filter(
      (r) => r.type === 'pantry_lot' && !r.deletedAt && (r.payload as PantryLotPayload).canonicalName === 'marinara sauce'
    ) as Array<LifeRecord<PantryLotPayload>>;
    expect(marinaraLots).toHaveLength(2);
    expect(marinaraLots.reduce((s, l) => s + l.payload.quantity, 0)).toBe(6);

    // Verify household broom was routed to storage_item, NOT food pantry
    const storageItems = allAfter.filter((r) => r.type === 'storage_item' && !r.deletedAt);
    expect(storageItems.some((s) => /broom/i.test(s.title))).toBe(true);
    expect(allAfter.some((r) => r.type === 'pantry_lot' && /broom/i.test(r.title))).toBe(false);

    // Verify Grocery List reconciliation (§9): Marinara done, Bananas partial (4 remaining), Dishwasher Pods untouched!
    const gMar = (await db.records.get(grocMarinara.id)) as LifeRecord<GroceryItemPayload>;
    const gBan = (await db.records.get(grocBananas.id)) as LifeRecord<GroceryItemPayload>;
    const gUnr = (await db.records.get(grocUnrelated.id)) as LifeRecord<GroceryItemPayload>;
    expect(gMar.status).toBe('done');
    expect(gBan.status).toBe('active');
    expect(gBan.payload.fulfilledQty).toBe(6);
    expect(gBan.payload.quantity).toBe(4);
    expect(gUnr.status).toBe('active');
    expect(gUnr.payload.checked).toBe(false);

    // Verify Finance split expense sums to exact 1619 cents (§10)
    const exp = (await db.records.get(summary.expenseId!)) as LifeRecord<ExpensePayload>;
    expect(exp.payload.amountCents).toBe(1619);
    expect(sumCents((exp.payload.splitCategories ?? []).map((s) => s.amountCents))).toBe(1619);
    expect(exp.payload.splitCategories?.some((s) => s.category === 'Household')).toBe(true);

    // Verify learned offline product dictionary remembers "TJ SPICY MANGO CHUT" on future receipts (§3)
    const savedAliases = allAfter.filter((r) => r.type === 'product_alias') as Array<LifeRecord<ProductAliasPayload>>;
    const futureNorm = normalizeReceiptProductName('TJ SPICY MANGO CHUT', {
      merchant: "Trader Joe's",
      aliases: savedAliases,
    });
    expect(futureNorm.source).toBe('learned_alias');
    expect(futureNorm.normalizedName).toBe('Spicy Mango Chutney');

    // Verify non-destructive multi-retailer product linking (§4): second retailer's marinara stays distinct while sharing canonicalIngredient
    await createRecord<ProductCatalogPayload>('product_catalog', "Rao's Homemade Marinara, 24 oz", {
      canonicalName: "Rao's Homemade Marinara, 24 oz",
      canonicalIngredient: 'marinara sauce',
      brand: "Rao's",
      retailer: 'Safeway',
      category: 'Pantry',
      packageSize: 24,
      packageUnit: 'oz',
      purchaseHistory: [
        {
          date: '2026-11-20',
          retailer: 'Safeway',
          quantity: 1,
          unit: 'item',
          packageSize: 24,
          packageUnit: 'oz',
          unitPriceCents: 699,
          extendedPriceCents: 699,
          currency: 'USD',
          priceSource: 'receipt_history',
        },
      ],
    });
    const catalogNow = (await db.records.where('type').equals('product_catalog').toArray()) as Array<LifeRecord<ProductCatalogPayload>>;
    const marinaraProducts = catalogNow.filter((p) => p.payload.canonicalIngredient === 'marinara sauce');
    expect(marinaraProducts).toHaveLength(2);

    // Verify Recipe availability + strictly unit-matched cost estimation (§12):
    // Marinara (1 item @ $1.99) + Rigatoni (8 oz of 16 oz @ $1.60 = $0.80) => $2.79 exact!
    const lotsNow = (await db.records.where('type').equals('pantry_lot').toArray()) as Array<LifeRecord<PantryLotPayload>>;
    const ranked = analyzeRecipesWithPantryAndPrices([pastaRecipe], lotsNow, catalogNow, '2026-11-28');
    expect(ranked[0].matchPct).toBe(100);
    expect(ranked[0].usesRecentlyPurchasedCount).toBe(2);
    expect(ranked[0].estimatedCostCents).toBe(279);

    // Verify Price Intelligence & Comparable Unit Prices (§11 & §13)
    const tjMarinaraProd = marinaraProducts.find((p) => p.payload.retailer === "Trader Joe's")!;
    const stats = computeProductPriceStats(tjMarinaraProd);
    expect(stats.avgPriceCents).toBe(199);
    const unitComp = computeComparableUnitPrice(199, 24, 'oz');
    expect(unitComp.basisUnit).toBe('oz');
    expect(unitComp.centsPerUnit).toBe(8);

    const receiptsNow = (await db.records.where('type').equals('receipt').toArray()) as Array<LifeRecord<ReceiptPayload>>;
    const spending = computeSpendingAnalytics(receiptsNow, 'USD');
    expect(spending.receiptCount).toBe(1);
    expect(spending.byRetailer[0].retailer).toBe("Trader Joe's");
    const recs = generateShoppingRecommendations(catalogNow, lotsNow, receiptsNow, '2026-11-28');
    expect(Array.isArray(recs)).toBe(true);
  });

  it('§9, §14, §16, §20: blocks duplicate imports, reconciles existing Finished Shopping sessions without doubling inventory, rolls back atomically on failure, and safely reverses partially consumed receipts', async () => {
    // 1. Atomic rollback test (§20): fault injected mid-transaction must leave ZERO records written
    await expect(
      confirmReceiptImport({
        merchant: 'Fault Store',
        transactionDate: '2026-11-28',
        currency: 'USD',
        subtotalCents: 500,
        taxCents: 0,
        discountCents: 0,
        depositCents: 0,
        totalCents: 500,
        computedSubtotalCents: 500,
        computedTotalCents: 500,
        discrepancyCents: 0,
        reconciliationStatus: 'balanced',
        fieldConfidence: { merchant: 90, date: 90, total: 90, overall: 90 },
        pages: [],
        rawOcrText: 'MILK 5.00',
        lines: [
          {
            id: 'f1',
            rawDescriptions: ['MILK'],
            rawLineNumbers: [1],
            normalizedName: 'Whole Milk',
            canonicalIngredient: 'milk',
            kind: 'item',
            quantity: 1,
            unit: 'item',
            unitPriceCents: 500,
            extendedPriceCents: 500,
            discountCents: 0,
            category: 'Dairy & Eggs',
            expenseCategory: 'Groceries',
            confidence: 95,
            uncertain: false,
            action: 'create_product_and_lot',
            targetZone: 'Fridge',
            expirationDateKind: 'unknown',
            rememberMapping: false,
          },
        ],
        createExpense: true,
        __injectFaultAfterStaging: true,
      })
    ).rejects.toThrow(/Injected atomic transaction failure/);
    expect(await db.records.count()).toBe(0);

    // 2. Finished Shopping Session reconciliation prevents double inventory (§9 & §14)
    const gItem = await createRecord<GroceryItemPayload>('grocery_item', 'Organic Eggs', {
      canonicalName: 'eggs',
      quantity: 1,
      unit: 'dozen',
      aisle: 'Dairy & Eggs',
      store: 'Safeway',
      checked: true,
      boughtQty: 1,
      price: 5.99,
      targetZone: 'Fridge',
    });
    const finished = await reconcileFinishedShopping({ todayIso: '2026-11-28', createExpense: true });
    expect(finished.lotsCreated).toBe(1);
    expect(finished.shoppingSessionId).toBeTruthy();

    const allAfterShop = await db.records.toArray();
    const eggsLine = {
      id: 'e1',
      rawDescriptions: ['ORG EGGS DZ'],
      rawLineNumbers: [1],
      normalizedName: 'Organic Eggs',
      canonicalIngredient: 'eggs',
      kind: 'item' as const,
      quantity: 1,
      unit: 'dozen',
      unitPriceCents: 599,
      extendedPriceCents: 599,
      discountCents: 0,
      category: 'Dairy & Eggs',
      expenseCategory: 'Groceries',
      confidence: 95,
      uncertain: false,
      action: 'create_product_and_lot' as const,
      targetZone: 'Fridge',
      expirationDateKind: 'unknown' as const,
      rememberMapping: false,
    };
    const dupWarnings = detectReceiptDuplicates(
      {
        merchant: 'Safeway',
        transactionDate: '2026-11-28',
        totalCents: 599,
        originalBlobHashes: [],
        lines: [eggsLine],
      },
      allAfterShop
    );
    expect(dupWarnings.some((w) => w.kind === 'shopping_session')).toBe(true);
    expect(dupWarnings.some((w) => w.kind === 'existing_expense')).toBe(true);

    // Confirm receipt linked to the existing shopping session -> still ONLY 1 pantry lot & 1 expense!
    const reconciledSummary = await confirmReceiptImport({
      merchant: 'Safeway',
      transactionDate: '2026-11-28',
      transactionId: 'SF-9001',
      currency: 'USD',
      subtotalCents: 599,
      taxCents: 0,
      discountCents: 0,
      depositCents: 0,
      totalCents: 599,
      computedSubtotalCents: 599,
      computedTotalCents: 599,
      discrepancyCents: 0,
      reconciliationStatus: 'balanced',
      fieldConfidence: { merchant: 95, date: 95, total: 95, overall: 95 },
      pages: [],
      rawOcrText: 'SAFEWAY ORG EGGS DZ 5.99',
      lines: [eggsLine],
      createExpense: true,
      reconcileShoppingSessionId: finished.shoppingSessionId,
    });
    expect(reconciledSummary.lotsCreated).toBe(0);
    expect(reconciledSummary.expenseLinkedExisting).toBe(true);
    expect((await db.records.where('type').equals('pantry_lot').toArray()).filter((r) => !r.deletedAt)).toHaveLength(1);
    expect((await db.records.where('type').equals('expense').toArray()).filter((r) => !r.deletedAt)).toHaveLength(1);

    // 3. Duplicate receipt import is blocked transactionally (§14)
    await expect(
      confirmReceiptImport({
        merchant: 'Safeway',
        transactionDate: '2026-11-28',
        transactionId: 'SF-9001',
        currency: 'USD',
        subtotalCents: 599,
        taxCents: 0,
        discountCents: 0,
        depositCents: 0,
        totalCents: 599,
        computedSubtotalCents: 599,
        computedTotalCents: 599,
        discrepancyCents: 0,
        reconciliationStatus: 'balanced',
        fieldConfidence: { merchant: 95, date: 95, total: 95, overall: 95 },
        pages: [],
        rawOcrText: 'SAFEWAY ORG EGGS DZ 5.99',
        lines: [eggsLine],
        createExpense: true,
      })
    ).rejects.toThrow(/Duplicate receipt detected/);

    const sessionReceipt = (await db.records.get(reconciledSummary.receiptId)) as LifeRecord<ReceiptPayload>;
    const shoppingSessionId = finished.shoppingSessionId!;
    const previousSession = (await db.records.get(shoppingSessionId))!;
    const [sessionLotId] = previousSession.payload.createdLotIds;
    const previousQuantity = (await db.records.get(sessionLotId))!.payload.quantity;
    const correctedSession = await confirmReceiptImport(importOptions({
      receiptId: sessionReceipt.id, merchant: 'Safeway', transactionId: 'SF-9001', totalCents: 649, subtotalCents: 649,
      lines: [{ ...sessionReceipt.payload.lines[0], unitPriceCents: 649, extendedPriceCents: 649 }],
    }));
    expect(correctedSession).toMatchObject({
      lotsCreated: 0, expenseId: reconciledSummary.expenseId, expenseLinkedExisting: true,
      reconciledShoppingSessionId: shoppingSessionId,
    });
    expect((await db.records.get(sessionLotId))?.payload).toMatchObject({ quantity: previousQuantity, purchasePriceCents: 649 });
    expect((await db.records.get(shoppingSessionId))?.payload).toMatchObject({ totalSpentCents: 649, reconciledReceiptId: sessionReceipt.id });
    expect((await db.records.get(reconciledSummary.expenseId!))?.payload).toMatchObject({ amountCents: 649 });
    expect(await db.records.where('type').equals('expense').count()).toBe(1);

    // 4. Partial Return & Safe Compensating Reversal after consumption (§16)
    const imp = await confirmReceiptImport({
      merchant: 'Target',
      transactionDate: '2026-11-28',
      transactionId: 'TGT-441',
      currency: 'USD',
      subtotalCents: 1200,
      taxCents: 0,
      discountCents: 0,
      depositCents: 0,
      totalCents: 1200,
      computedSubtotalCents: 1200,
      computedTotalCents: 1200,
      discrepancyCents: 0,
      reconciliationStatus: 'balanced',
      fieldConfidence: { merchant: 95, date: 95, total: 95, overall: 95 },
      pages: [],
      rawOcrText: 'PASTA SAUCE 4 @ 3.00 12.00',
      lines: [
        {
          id: 'tgt-ln1',
          rawDescriptions: ['PASTA SAUCE'],
          rawLineNumbers: [1],
          normalizedName: 'Pasta Sauce',
          canonicalIngredient: 'pasta sauce',
          kind: 'item',
          quantity: 4,
          unit: 'jar',
          unitPriceCents: 300,
          extendedPriceCents: 1200,
          discountCents: 0,
          category: 'Pantry',
          expenseCategory: 'Groceries',
          confidence: 95,
          uncertain: false,
          action: 'create_product_and_lot',
          targetZone: 'Dry Pantry',
          expirationDateKind: 'unknown',
          rememberMapping: false,
        },
      ],
      createExpense: true,
    });

    const targetRcpt = (await db.records.get(imp.receiptId)) as LifeRecord<ReceiptPayload>;
    const lotId = targetRcpt.payload.createdLotIds[0];

    // User consumes 1 jar before returning 1 jar and then reversing remaining 2 jars
    await updateRecord<PantryLotPayload>(lotId, (c) => ({
      ...c,
      payload: {
        ...c.payload,
        quantity: 3,
        consumedHistory: [{ date: '2026-11-28', qty: 1, source: 'cooking' }],
      },
    }));

    const retRes = await recordReceiptReturn({
      originalReceiptId: imp.receiptId,
      returnDate: '2026-11-28',
      returnedItems: [{ lineId: 'tgt-ln1', returnQty: 1, refundCents: 300, reason: 'Dented lid' }],
    });
    expect(retRes.totalRefundCents).toBe(300);
    expect(retRes.refundExpenseId).toBeTruthy();
    const afterRetLot = (await db.records.get(lotId)) as LifeRecord<PantryLotPayload>;
    expect(afterRetLot.payload.quantity).toBe(2);

    // Safe compensating reversal reduces remaining 2 jars to 0 (NEVER negative, preserves consumption warning!)
    const revRes = await reverseReceiptImport(imp.receiptId);
    expect(revRes.lotsCompensated).toBe(1);
    expect(revRes.warnings.length).toBeGreaterThan(0);
    const afterRevLot = (await db.records.get(lotId)) as LifeRecord<PantryLotPayload>;
    expect(afterRevLot.payload.quantity).toBe(0);
    expect(afterRevLot.deletedAt).toBeNull(); // Modified lot preserved with compensating audit trail
    const afterRevRcpt = (await db.records.get(imp.receiptId)) as LifeRecord<ReceiptPayload>;
    expect(afterRevRcpt.payload.status).toBe('reversed');

    // Verify 1-click Undo restores reversal cleanly
    await performUndo();
    const afterUndoRcpt = (await db.records.get(imp.receiptId)) as LifeRecord<ReceiptPayload>;
    expect(afterUndoRcpt.payload.status).toBe('partially_returned');
    void gItem;
  });

  it('§18, §21: syncs offline-imported receipt, pantry lots, learned product alias, and SHA-256 original image blob across devices via live SQLite server', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-rcpt-sync-'));
    const { app } = await buildDayplanaServer({ dataDir: tmpDir, requireAuth: false });
    const baseUrl = await app.listen({ port: 0, host: '127.0.0.1' });

    try {
      // Device A imports a receipt while offline
      await updateSettings({
        operatingMode: 'docker-sync',
        syncServerUrl: baseUrl,
        syncPolicy: {
          mode: 'continuous',
          inactivityDelaySec: 10,
          maxDelaySec: 120,
          scheduledIntervalMin: 15,
          wifiOnly: false,
          chargingOnly: false,
          selectiveWorkspaceIds: [],
        },
      });

      const receiptImg = await storeBlob(new Blob(['PNG_RECEIPT_BYTES_2026'], { type: 'image/png' }), 'costco.png');
      const imp = await confirmReceiptImport({
        merchant: 'Costco Wholesale',
        transactionDate: '2026-11-28',
        transactionId: 'SYNC-777',
        currency: 'USD',
        subtotalCents: 1499,
        taxCents: 0,
        discountCents: 0,
        depositCents: 0,
        totalCents: 1499,
        computedSubtotalCents: 1499,
        computedTotalCents: 1499,
        discrepancyCents: 0,
        reconciliationStatus: 'balanced',
        fieldConfidence: { merchant: 98, date: 98, total: 98, overall: 98 },
        pages: [
          {
            id: 'sp1',
            pageNumber: 1,
            originalBlobHash: receiptImg.hash,
            sourceKind: 'camera',
            corners: [[0, 0], [1, 0], [1, 1], [0, 1]],
            rotationDeg: 0,
            contrastBoost: 30,
            noiseReduction: true,
            shadowReduction: true,
            bwMode: false,
            extractedText: 'KS OLIVE OIL 2 L  14.99',
            confidence: 96,
            engineUsed: 'tesseract-local',
          },
        ],
        rawOcrText: 'KS OLIVE OIL 2 L  14.99',
        lines: [
          {
            id: 'sync-l1',
            rawDescriptions: ['KS OLIVE OIL 2 L'],
            rawLineNumbers: [1],
            normalizedName: 'Kirkland Olive Oil, 2 L',
            canonicalIngredient: 'olive oil',
            kind: 'item',
            quantity: 1,
            unit: 'bottle',
            packageSize: 2,
            packageUnit: 'L',
            unitPriceCents: 1499,
            extendedPriceCents: 1499,
            discountCents: 0,
            category: 'Pantry',
            expenseCategory: 'Groceries',
            confidence: 96,
            uncertain: false,
            action: 'create_product_and_lot',
            targetZone: 'Dry Pantry',
            expirationDateKind: 'unknown',
            rememberMapping: true,
          },
        ],
        createExpense: true,
      });

      const syncA = await runSyncCycle(fetch, { manual: true });
      expect(syncA.status).toBe('synced');

      // Simulate clean Device B pulling from the same SQLite server
      await resetDb();
      await updateSettings({
        operatingMode: 'docker-sync',
        syncServerUrl: baseUrl,
        lastSyncSeq: 0,
      });
      const syncB = await runSyncCycle(fetch, { manual: true });
      expect(syncB.status).toBe('synced');

      const pulledReceipt = (await db.records.get(imp.receiptId)) as LifeRecord<ReceiptPayload> | undefined;
      expect(pulledReceipt).toBeDefined();
      expect(pulledReceipt!.payload.merchant).toBe('Costco Wholesale');
      const pulledAliases = await db.records.where('type').equals('product_alias').toArray();
      expect(pulledAliases.length).toBe(1);
      const pulledBlob = await db.blobs.get(receiptImg.hash);
      expect(pulledBlob).toBeDefined();
      expect(pulledBlob!.size).toBe('PNG_RECEIPT_BYTES_2026'.length);
    } finally {
      await app.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
