import type { ReceiptLineItem } from './types';

/**
 * Decimal-safe integer-cent monetary arithmetic utilities for Planaday Receipts,
 * Product Price Intelligence, and Split Expense Reconciliation (§5, §10, §11).
 *
 * Avoids IEEE-754 floating-point drift (e.g. 0.1 + 0.2 !== 0.3, 4 * 1.99).
 */

export function toCents(amount: number | string | null | undefined): number {
  if (amount === null || amount === undefined || amount === '') return 0;
  if (typeof amount === 'number') {
    if (!Number.isFinite(amount)) return 0;
    return Math.round(amount * 100);
  }
  const cleaned = String(amount).trim();
  if (!cleaned) return 0;
  // Support accounting negatives like (1.50), trailing minus 1.50-, leading -$1.50
  const isParenNeg = cleaned.startsWith('(') && cleaned.endsWith(')');
  const isTrailingNeg = cleaned.endsWith('-');
  const isLeadingNeg = cleaned.startsWith('-') || cleaned.includes('-$') || cleaned.includes('$-');
  const neg = isParenNeg || isTrailingNeg || isLeadingNeg;
  const digits = cleaned.replace(/[^0-9.]/g, '');
  if (!digits) return 0;
  const parts = digits.split('.');
  const whole = parseInt(parts[0] || '0', 10);
  if (!Number.isFinite(whole)) return 0;
  const fracRaw = (parts[1] || '').padEnd(3, '0');
  const fracTwo = parseInt(fracRaw.slice(0, 2), 10) || 0;
  const thirdDigit = parseInt(fracRaw.slice(2, 3), 10) || 0;
  const cents = whole * 100 + fracTwo + (thirdDigit >= 5 ? 1 : 0);
  return neg ? -cents : cents;
}

export function fromCents(cents: number): number {
  if (!Number.isFinite(cents)) return 0;
  return Math.round(cents) / 100;
}

export function sumCents(values: number[]): number {
  let total = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (Number.isFinite(v)) total += Math.round(v);
  }
  return total;
}

export function calculateReceiptTotals(
  lines: readonly Pick<ReceiptLineItem, 'action' | 'kind' | 'extendedPriceCents'>[],
  amounts: { taxCents: number; discountCents: number; depositCents: number; printedTotalCents: number | null }
) {
  let merchandiseCents = 0;
  let lineDiscountCents = 0;
  let lineDepositCents = 0;
  let hasDiscount = false;
  let hasDeposit = false;
  let includedLines = 0;
  for (const line of lines) {
    if (line.action === 'exclude') continue;
    includedLines++;
    const cents = Math.round(line.extendedPriceCents);
    if (line.kind === 'discount' || line.kind === 'coupon') {
      lineDiscountCents += Math.abs(cents);
      hasDiscount = true;
    } else if (line.kind === 'deposit') {
      lineDepositCents += cents;
      hasDeposit = true;
    } else {
      merchandiseCents += cents;
    }
  }
  const discountCents = hasDiscount ? lineDiscountCents : amounts.discountCents;
  const depositCents = hasDeposit ? lineDepositCents : amounts.depositCents;
  const subtotalCents = merchandiseCents - discountCents + depositCents;
  const totalCents = subtotalCents + amounts.taxCents;
  const discrepancyCents = amounts.printedTotalCents === null ? 0 : amounts.printedTotalCents - totalCents;
  const status = includedLines === 0 || amounts.printedTotalCents === null ? 'incomplete'
    : Math.abs(discrepancyCents) > 1 ? 'discrepancy' : 'balanced';
  return { merchandiseCents, includedLines, discountCents, depositCents, subtotalCents, totalCents, discrepancyCents, status } as const;
}

export function countReceiptUnits(lines: readonly Pick<ReceiptLineItem, 'action' | 'kind' | 'quantity'>[]): number {
  return lines.reduce((count, line) => {
    if (line.action === 'exclude' || line.kind === 'discount' || line.kind === 'coupon' || line.kind === 'deposit') return count;
    if (!Number.isFinite(line.quantity) || line.quantity <= 0) return count;
    // A weighed purchase is one entry on the receipt. Its amount remains on the inventory line.
    return count + (line.kind === 'weighted' ? 1 : Math.round(line.quantity));
  }, 0);
}

export function multiplyCents(unitCents: number, quantity: number): number {
  if (!Number.isFinite(unitCents) || !Number.isFinite(quantity)) return 0;
  return Math.round(unitCents * quantity);
}

export function divideCents(totalCents: number, quantity: number): number {
  if (!Number.isFinite(totalCents) || !Number.isFinite(quantity) || quantity === 0) return 0;
  return Math.round(totalCents / quantity);
}

export function formatCents(cents: number, currency = 'USD'): string {
  const safe = Number.isFinite(cents) ? Math.round(cents) : 0;
  const neg = safe < 0;
  const abs = Math.abs(safe);
  const dollars = Math.floor(abs / 100);
  const rem = abs % 100;
  const formatted = `${dollars.toLocaleString('en-US')}.${String(rem).padStart(2, '0')}`;
  const cur = (currency || 'USD').toUpperCase();
  const sym = cur === 'USD' ? '$' : cur === 'EUR' ? '€' : cur === 'GBP' ? '£' : cur === 'CAD' ? 'CA$' : cur === 'AUD' ? 'A$' : `${cur} `;
  return `${neg ? '-' : ''}${sym}${formatted}`;
}

/**
 * Proportionally allocates tax/discounts/rounding across expense categories in exact integer cents
 * so the split categories ALWAYS sum to the exact receipt `targetTotalCents` (§10).
 */
export function allocateSplitCategoriesExact(
  entries: Array<{ category: string; baseCents: number; itemCount: number }>,
  targetTotalCents: number
): Array<{ category: string; amountCents: number; itemCount: number }> {
  const grouped = new Map<string, { baseCents: number; itemCount: number }>();
  for (const e of entries) {
    const cat = (e.category || 'Groceries').trim() || 'Groceries';
    const cur = grouped.get(cat) ?? { baseCents: 0, itemCount: 0 };
    cur.baseCents += Math.round(e.baseCents);
    cur.itemCount += e.itemCount;
    grouped.set(cat, cur);
  }

  const list = Array.from(grouped.entries()).map(([category, v]) => ({
    category,
    baseCents: v.baseCents,
    itemCount: v.itemCount,
    amountCents: v.baseCents,
  }));

  if (list.length === 0) {
    return targetTotalCents !== 0
      ? [{ category: 'Groceries', amountCents: Math.round(targetTotalCents), itemCount: 0 }]
      : [];
  }

  const target = Math.round(targetTotalCents);
  const baseSum = sumCents(list.map((l) => l.baseCents));
  if (baseSum === target) {
    return list.map(({ category, amountCents, itemCount }) => ({ category, amountCents, itemCount }));
  }

  const delta = target - baseSum;
  const weightSum = list.reduce((s, l) => s + Math.abs(l.baseCents), 0);

  if (weightSum === 0) {
    // Distribute evenly with remainder on first category
    const each = Math.trunc(delta / list.length);
    let rem = delta - each * list.length;
    return list.map((l, idx) => ({
      category: l.category,
      amountCents: l.baseCents + each + (idx === 0 ? rem : 0),
      itemCount: l.itemCount,
    }));
  }

  // Largest-remainder (Hamilton) method guarantees exact cent sum
  const shares = list.map((l, idx) => {
    const exact = (delta * Math.abs(l.baseCents)) / weightSum;
    const floored = Math.trunc(exact);
    return { idx, floored, frac: Math.abs(exact - floored) };
  });

  let allocated = shares.reduce((s, sh) => s + sh.floored, 0);
  let remainder = delta - allocated;
  const step = remainder >= 0 ? 1 : -1;
  const ordered = [...shares].sort((a, b) => b.frac - a.frac || a.idx - b.idx);
  let cursor = 0;
  while (remainder !== 0 && ordered.length > 0) {
    ordered[cursor % ordered.length].floored += step;
    remainder -= step;
    cursor++;
  }

  const adjustmentByIdx = new Map(shares.map((s) => [s.idx, s.floored]));
  return list.map((l, idx) => ({
    category: l.category,
    amountCents: l.baseCents + (adjustmentByIdx.get(idx) ?? 0),
    itemCount: l.itemCount,
  }));
}
