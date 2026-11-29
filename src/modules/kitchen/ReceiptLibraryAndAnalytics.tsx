import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  BookMarked,
  Download,
  ExternalLink,
  Package,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  RotateCcw,
  ShoppingCart,
  Sparkles,
  Tag,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { createRecord, softDeleteRecord, updateRecord } from '../../core/repository';
import { getBlobObjectUrl } from '../../core/db';
import { triggerBrowserDownload } from '../../core/backup';
import { canonicalizeIngredientName, inferAisle } from '../../core/kitchenActions';
import {
  computeProductPriceStats,
  computeSpendingAnalytics,
  generateShoppingRecommendations,
  makeRawReceiptKey,
} from '../../core/productCatalog';
import { formatCents, sumCents, toCents } from '../../core/receiptMoney';
import { recordReceiptReturn, reverseReceiptImport } from '../../core/receiptReconciliation';
import { ModalDialog } from '../../components/Common/ModalDialog';
import { SortFilterBar } from '../../components/Common/SortFilterBar';
import { useViewActionGuard, useViewFormGuard } from '../../components/Common/viewSafety';
import type {
  GroceryItemPayload,
  LifeRecord,
  PantryLotPayload,
  ProductAliasPayload,
  ProductCatalogPayload,
  ReceiptPayload,
} from '../../core/types';

// --- Owned Thumbnail Hook (safe with BoundedBlobUrlCache, zero memory leaks) ---
const ReceiptThumb: React.FC<{ blobHash?: string; alt: string; size?: number }> = ({ blobHash, alt, size = 56 }) => {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    let owned: string | null = null;
    if (!blobHash) {
      setUrl(null);
      return;
    }
    void getBlobObjectUrl(blobHash, false, true)
      .then((u) => {
        if (!alive) {
          if (u) URL.revokeObjectURL(u);
          return;
        }
        owned = u;
        setUrl(u);
      })
      .catch(() => {
        if (alive) setUrl(null);
      });
    return () => {
      alive = false;
      if (owned) URL.revokeObjectURL(owned);
    };
  }, [blobHash]);

  if (!url) {
    return (
      <div
        style={{
          width: size,
          height: size,
          borderRadius: 6,
          background: 'var(--dp-surface-2)',
          border: '1px solid var(--dp-border)',
          display: 'grid',
          placeItems: 'center',
          flexShrink: 0,
        }}
        aria-hidden="true"
      >
        <Receipt size={18} className="dp-muted" />
      </div>
    );
  }
  return (
    <img
      src={url}
      alt={alt}
      style={{
        width: size,
        height: size,
        objectFit: 'cover',
        borderRadius: 6,
        border: '1px solid var(--dp-border)',
        flexShrink: 0,
      }}
    />
  );
};

// --- §15 Receipt Library Panel ---

export const ReceiptLibraryPanel: React.FC<{
  initialReceiptId?: string | null;
  onReprocessReceipt: (rec: LifeRecord<ReceiptPayload>) => void;
}> = ({ initialReceiptId, onReprocessReceipt }) => {
  const { records, logicalToday, pushToast, setActiveView } = useApp();
  const guardAction = useViewActionGuard((msg) => pushToast(msg, { tone: 'warn' }));

  const receipts = useMemo(
    () =>
      (records.filter((r) => r.type === 'receipt' && !r.deletedAt) as Array<LifeRecord<ReceiptPayload>>).sort((a, b) =>
        (b.payload.transactionDate || b.createdAt).localeCompare(a.payload.transactionDate || a.createdAt)
      ),
    [records]
  );

  const [selectedId, setSelectedId] = useState<string | null>(initialReceiptId ?? null);
  const [search, setSearch] = useState('');
  const [merchantFilter, setMerchantFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'imported' | 'partially_returned' | 'returned' | 'reversed'>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortBy, setSortBy] = useState<'date' | 'total' | 'merchant'>('date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [fullImgUrl, setFullImgUrl] = useState<string | null>(null);

  // Return & Reversal Modals
  const [returnModalReceipt, setReturnModalReceipt] = useState<LifeRecord<ReceiptPayload> | null>(null);
  const [returnQtys, setReturnQtys] = useState<Record<string, number>>({});
  const [returnReason, setReturnReason] = useState('Returned to store');
  const [reverseTarget, setReverseTarget] = useState<LifeRecord<ReceiptPayload> | null>(null);

  useEffect(() => {
    if (initialReceiptId) setSelectedId(initialReceiptId);
  }, [initialReceiptId]);

  const merchants = useMemo(
    () => Array.from(new Set(receipts.map((r) => r.payload.merchant).filter(Boolean))).sort(),
    [receipts]
  );
  const categories = useMemo(
    () =>
      Array.from(
        new Set(receipts.flatMap((r) => r.payload.lines.map((l) => l.expenseCategory)).filter(Boolean))
      ).sort(),
    [receipts]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = receipts.filter((r) => {
      const p = r.payload;
      if (merchantFilter !== 'all' && p.merchant !== merchantFilter) return false;
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (dateFrom && p.transactionDate < dateFrom) return false;
      if (dateTo && p.transactionDate > dateTo) return false;
      if (categoryFilter !== 'all' && !p.lines.some((l) => l.expenseCategory === categoryFilter)) return false;
      if (q) {
        const hay = `${r.title} ${p.merchant} ${p.storeLocation ?? ''} ${p.transactionId ?? ''} ${p.rawOcrText} ${p.lines.map((l) => `${l.normalizedName} ${l.rawDescriptions.join(' ')}`).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sortBy === 'merchant') return a.payload.merchant.localeCompare(b.payload.merchant) * dir;
      if (sortBy === 'total') return (a.payload.totalCents - b.payload.totalCents) * dir;
      return (a.payload.transactionDate || '').localeCompare(b.payload.transactionDate || '') * dir;
    });
  }, [receipts, search, merchantFilter, categoryFilter, statusFilter, dateFrom, dateTo, sortBy, sortDir]);

  const activeReceipt = useMemo(
    () => filtered.find((r) => r.id === selectedId) ?? filtered[0] ?? null,
    [filtered, selectedId]
  );

  const [imgPageIdx, setImgPageIdx] = useState(0);
  useEffect(() => {
    setImgPageIdx(0);
  }, [activeReceipt?.id]);

  useEffect(() => {
    let alive = true;
    let owned: string | null = null;
    const hashes = activeReceipt?.payload.originalBlobHashes ?? [];
    const safeIdx = Math.min(imgPageIdx, Math.max(0, hashes.length - 1));
    const hash = hashes[safeIdx];
    if (!hash) {
      setFullImgUrl(null);
      return;
    }
    void getBlobObjectUrl(hash, false, true)
      .then((u) => {
        if (!alive) {
          if (u) URL.revokeObjectURL(u);
          return;
        }
        owned = u;
        setFullImgUrl(u);
      })
      .catch(() => {
        if (alive) setFullImgUrl(null);
      });
    return () => {
      alive = false;
      if (owned) URL.revokeObjectURL(owned);
    };
  }, [activeReceipt?.id, imgPageIdx, activeReceipt?.payload.originalBlobHashes?.length]);

  const spendingByCurrency = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of filtered) {
      if (r.payload.status === 'reversed') continue;
      const cur = (r.payload.currency || 'USD').toUpperCase();
      map.set(cur, (map.get(cur) ?? 0) + r.payload.totalCents);
    }
    return Array.from(map.entries());
  }, [filtered]);

  const exportCsv = () => {
    const headers = ['Date', 'Merchant', 'Store#', 'Status', 'Total', 'Tax', 'Currency', 'Product', 'Raw Description', 'Qty', 'Unit', 'Unit Price', 'Line Total', 'Category'];
    const esc = (v: unknown) => {
      const s = String(v ?? '');
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const rows: string[][] = [];
    for (const r of filtered) {
      const p = r.payload;
      for (const l of p.lines) {
        if (l.action === 'exclude') continue;
        rows.push([
          p.transactionDate,
          p.merchant,
          p.storeNumber || '',
          p.status,
          (p.totalCents / 100).toFixed(2),
          (p.taxCents / 100).toFixed(2),
          p.currency,
          l.normalizedName,
          l.rawDescriptions[0] || '',
          String(l.quantity),
          l.unit,
          (l.unitPriceCents / 100).toFixed(2),
          (l.extendedPriceCents / 100).toFixed(2),
          l.expenseCategory,
        ]);
      }
    }
    const csv = [headers, ...rows].map((row) => row.map(esc).join(',')).join('\n');
    triggerBrowserDownload(csv, `planaday-receipts-${logicalToday}.csv`, 'text/csv');
    pushToast(`Exported ${rows.length} receipt line(s) to CSV`);
  };

  const exportJson = () => {
    const data = filtered.map((r) => ({ id: r.id, title: r.title, ...r.payload }));
    triggerBrowserDownload(JSON.stringify(data, null, 2), `planaday-receipts-${logicalToday}.json`, 'application/json');
    pushToast(`Exported ${filtered.length} receipt(s) to JSON`);
  };

  return (
    <div className="dp-stack" style={{ gap: 12 }}>
      <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
          {spendingByCurrency.map(([cur, cents]) => (
            <span key={cur} className="dp-pill highlight">
              Filtered Spend: {formatCents(cents, cur)} ({filtered.filter((r) => r.payload.status !== 'reversed').length} receipts)
            </span>
          ))}
        </div>
        <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <input type="date" aria-label="Receipt start date" className="dp-input" style={{ width: 'auto' }} value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
          <span className="dp-muted">to</span>
          <input type="date" aria-label="Receipt end date" className="dp-input" style={{ width: 'auto' }} value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
          <button type="button" className="dp-btn dp-btn-sm" onClick={exportCsv} disabled={filtered.length === 0}>
            <Download size={13} /> CSV
          </button>
          <button type="button" className="dp-btn dp-btn-sm" onClick={exportJson} disabled={filtered.length === 0}>
            <Download size={13} /> JSON
          </button>
          <button type="button" className="dp-btn dp-btn-sm" onClick={() => window.print()} disabled={!activeReceipt}>
            <Printer size={13} /> Print / PDF
          </button>
        </div>
      </div>

      <SortFilterBar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Full-text OCR search across merchants, products, transaction IDs…"
        sortBy={sortBy}
        onSortByChange={(v) => setSortBy(v as typeof sortBy)}
        sortOptions={[
          { value: 'date', label: 'Transaction Date' },
          { value: 'total', label: 'Total Spent' },
          { value: 'merchant', label: 'Merchant (A–Z)' },
        ]}
        sortDir={sortDir}
        onSortDirToggle={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
        chips={[
          { value: 'all', label: 'All' },
          { value: 'imported', label: 'Imported' },
          { value: 'partially_returned', label: 'Partial Return' },
          { value: 'returned', label: 'Returned' },
          { value: 'reversed', label: 'Reversed' },
        ]}
        activeChip={statusFilter}
        onChipChange={(v) => setStatusFilter(v as typeof statusFilter)}
        extraFilters={[
          {
            label: 'Merchant',
            value: merchantFilter,
            onChange: setMerchantFilter,
            options: [{ value: 'all', label: 'All Merchants' }, ...merchants.map((m) => ({ value: m, label: m }))],
          },
          {
            label: 'Expense Category',
            value: categoryFilter,
            onChange: setCategoryFilter,
            options: [{ value: 'all', label: 'All Categories' }, ...categories.map((c) => ({ value: c, label: c }))],
          },
        ]}
        totalCount={receipts.length}
        shownCount={filtered.length}
        onReset={() => {
          setSearch('');
          setMerchantFilter('all');
          setCategoryFilter('all');
          setStatusFilter('all');
          setDateFrom('');
          setDateTo('');
        }}
      />

      {filtered.length === 0 ? (
        <div className="dp-empty">
          <strong>No receipts in your Receipt Library yet</strong>
          <span className="dp-muted">Scan a grocery, household, or PDF receipt to store originals, reconcile inventory, and build price history.</span>
        </div>
      ) : (
        <div className="dp-studio-split">
          <div className="dp-stack" style={{ gap: 8 }}>
            {filtered.map((r) => {
              const p = r.payload;
              return (
                <button
                  key={r.id}
                  type="button"
                  className="dp-card"
                  style={{
                    display: 'flex',
                    gap: 10,
                    alignItems: 'center',
                    textAlign: 'left',
                    padding: 10,
                    cursor: 'pointer',
                    borderColor: r.id === activeReceipt?.id ? 'var(--dp-accent)' : undefined,
                    borderWidth: r.id === activeReceipt?.id ? 2 : 1,
                  }}
                  onClick={() => setSelectedId(r.id)}
                >
                  <ReceiptThumb blobHash={p.originalBlobHashes?.[0]} alt={p.merchant} size={48} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="dp-between" style={{ gap: 6 }}>
                      <strong style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.merchant}</strong>
                      <strong>{formatCents(p.totalCents, p.currency)}</strong>
                    </div>
                    <div className="dp-muted" style={{ fontSize: '0.78rem', marginTop: 2 }}>
                      {p.transactionDate}{p.transactionTime ? ` ${p.transactionTime}` : ''} · {p.itemCount} item(s) ·{' '}
                      <span className="dp-pill" style={{ fontSize: '0.7rem' }}>{p.status.replace('_', ' ')}</span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {activeReceipt && (
            <div className="dp-card dp-stack" style={{ padding: 14, gap: 12 }}>
              <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
                <div>
                  <h3 style={{ margin: 0 }}>{activeReceipt.payload.merchant}</h3>
                  <div className="dp-muted" style={{ fontSize: '0.82rem', marginTop: 3 }}>
                    {activeReceipt.payload.transactionDate}
                    {activeReceipt.payload.transactionTime ? ` at ${activeReceipt.payload.transactionTime}` : ''}
                    {activeReceipt.payload.storeNumber ? ` · Store #${activeReceipt.payload.storeNumber}` : ''}
                    {activeReceipt.payload.transactionId ? ` · Tx #${activeReceipt.payload.transactionId}` : ''}
                    {activeReceipt.payload.paymentMethod
                      ? ` · ${activeReceipt.payload.paymentMethod}${activeReceipt.payload.paymentMaskedId ? ` ${activeReceipt.payload.paymentMaskedId}` : ''}`
                      : ''}
                  </div>
                </div>
                <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  {activeReceipt.payload.status !== 'reversed' && (
                    <>
                      <button type="button" className="dp-btn dp-btn-sm" onClick={() => onReprocessReceipt(activeReceipt)}>
                        <RefreshCw size={13} /> Edit / Reprocess
                      </button>
                      <button
                        type="button"
                        className="dp-btn dp-btn-sm"
                        onClick={() => {
                          setReturnQtys({});
                          setReturnModalReceipt(activeReceipt);
                        }}
                      >
                        <RotateCcw size={13} /> Record Return
                      </button>
                      <button
                        type="button"
                        className="dp-btn dp-btn-danger dp-btn-sm"
                        onClick={() => setReverseTarget(activeReceipt)}
                      >
                        Reverse Import
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                <span className="dp-pill highlight">Total: {formatCents(activeReceipt.payload.totalCents, activeReceipt.payload.currency)}</span>
                <span className="dp-pill">Subtotal: {formatCents(activeReceipt.payload.subtotalCents, activeReceipt.payload.currency)}</span>
                <span className="dp-pill">Tax: {formatCents(activeReceipt.payload.taxCents, activeReceipt.payload.currency)}</span>
                {activeReceipt.payload.discountCents > 0 && (
                  <span className="dp-pill">Savings: −{formatCents(activeReceipt.payload.discountCents, activeReceipt.payload.currency)}</span>
                )}
                <span className="dp-pill">Lots Created: {activeReceipt.payload.createdLotIds.length}</span>
                {activeReceipt.payload.expenseId && (
                  <button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveView('finance')}>
                    <ExternalLink size={12} /> View Linked Expense
                  </button>
                )}
                <button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveView('pantry')}>
                  <Package size={12} /> Open Pantry
                </button>
              </div>

              {(activeReceipt.payload.warrantyUntil || activeReceipt.payload.returnDeadline) && (
                <div className="dp-row" style={{ gap: 8, fontSize: '0.82rem' }}>
                  {activeReceipt.payload.returnDeadline && <span className="dp-pill">Return Deadline: {activeReceipt.payload.returnDeadline}</span>}
                  {activeReceipt.payload.warrantyUntil && <span className="dp-pill">Warranty Until: {activeReceipt.payload.warrantyUntil}</span>}
                </div>
              )}

              {fullImgUrl && (
                <details className="dp-details">
                  <summary>View Original Preserved Receipt Image ({activeReceipt.payload.originalBlobHashes.length} file(s))</summary>
                  <div className="dp-stack" style={{ marginTop: 8, gap: 6 }}>
                    {activeReceipt.payload.originalBlobHashes.length > 1 && (
                      <div className="dp-row" style={{ gap: 6 }}>
                        <button type="button" className="dp-btn dp-btn-sm" disabled={imgPageIdx <= 0} onClick={() => setImgPageIdx((i) => Math.max(0, i - 1))}>← Prev Page</button>
                        <span className="dp-muted" style={{ fontSize: '0.8rem' }}>Page {imgPageIdx + 1} of {activeReceipt.payload.originalBlobHashes.length}</span>
                        <button type="button" className="dp-btn dp-btn-sm" disabled={imgPageIdx >= activeReceipt.payload.originalBlobHashes.length - 1} onClick={() => setImgPageIdx((i) => Math.min(activeReceipt.payload.originalBlobHashes.length - 1, i + 1))}>Next Page →</button>
                      </div>
                    )}
                    <img
                      src={fullImgUrl}
                      alt={`Original receipt from ${activeReceipt.payload.merchant}`}
                      style={{ maxWidth: '100%', maxHeight: 420, objectFit: 'contain', borderRadius: 6, border: '1px solid var(--dp-border)' }}
                    />
                  </div>
                </details>
              )}

              <div className="dp-stack" style={{ gap: 6 }}>
                <strong>Line Items ({activeReceipt.payload.lines.length})</strong>
                {activeReceipt.payload.lines.map((line) => (
                  <div
                    key={line.id}
                    className="dp-between"
                    style={{ padding: '6px 8px', background: 'var(--dp-surface-2)', borderRadius: 6, fontSize: '0.83rem', gap: 8 }}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <strong>{line.normalizedName}</strong>{' '}
                      <span className="dp-muted">
                        ({line.quantity} {line.unit}{line.packageSize ? ` · ${line.packageSize} ${line.packageUnit}` : ''})
                      </span>
                      <div className="dp-muted" style={{ fontSize: '0.75rem' }}>
                        Raw: <code>{line.rawDescriptions.join(' / ')}</code> · {line.expenseCategory} → {line.targetZone}
                        {line.returnedQty ? ` · Returned: ${line.returnedQty}` : ''}
                      </div>
                    </div>
                    <strong>{formatCents(line.extendedPriceCents, activeReceipt.payload.currency)}</strong>
                  </div>
                ))}
              </div>

              {activeReceipt.payload.auditHistory?.length > 0 && (
                <details className="dp-details">
                  <summary>Correction & Audit History ({activeReceipt.payload.auditHistory.length})</summary>
                  <div className="dp-stack" style={{ gap: 6, marginTop: 8, fontSize: '0.8rem' }}>
                    {activeReceipt.payload.auditHistory.map((h, i) => (
                      <div key={i} style={{ padding: 6, borderLeft: '3px solid var(--dp-accent)', background: 'var(--dp-surface-2)' }}>
                        <strong>{h.action}</strong> · {new Date(h.at).toLocaleString()}
                        <div>{h.summary}</div>
                        {h.warnings?.map((w, wi) => (
                          <div key={wi} style={{ color: 'var(--dp-warn)', marginTop: 2 }}>⚠️ {w}</div>
                        ))}
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </div>
          )}
        </div>
      )}

      {/* Partial Return Modal (§16) */}
      <ModalDialog
        open={Boolean(returnModalReceipt)}
        onClose={() => setReturnModalReceipt(null)}
        title={`Record Return — ${returnModalReceipt?.payload.merchant || ''}`}
        wide
      >
        {returnModalReceipt && (
          <div className="dp-stack" style={{ gap: 10 }}>
            <p className="dp-muted" style={{ margin: 0, fontSize: '0.85rem' }}>
              Select quantities to return. Remaining pantry lots are reduced safely without going negative, and a linked refund transaction is logged in Finance.
            </p>
            {returnModalReceipt.payload.lines
              .filter((l) => l.action !== 'exclude' && l.kind !== 'discount' && l.kind !== 'coupon' && l.kind !== 'deposit')
              .map((line) => {
                const maxRet = Math.max(0, Number((line.quantity - (line.returnedQty ?? 0)).toFixed(2)));
                const curRet = returnQtys[line.id] ?? 0;
                return (
                  <div key={line.id} className="dp-between" style={{ padding: 8, background: 'var(--dp-surface-2)', borderRadius: 6 }}>
                    <div>
                      <strong>{line.normalizedName}</strong>
                      <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                        Purchased: {line.quantity} {line.unit} @ {formatCents(line.unitPriceCents, returnModalReceipt.payload.currency)}
                        {line.returnedQty ? ` · Already returned: ${line.returnedQty}` : ''}
                      </div>
                    </div>
                    <label className="dp-row" style={{ gap: 6 }}>
                      <span className="dp-muted" style={{ fontSize: '0.8rem' }}>Return qty:</span>
                      <input
                        type="number"
                        min={0}
                        max={maxRet}
                        step={0.5}
                        className="dp-input"
                        style={{ width: 72 }}
                        value={curRet}
                        onChange={(e) => setReturnQtys((prev) => ({ ...prev, [line.id]: Math.max(0, Math.min(maxRet, Number(e.target.value) || 0)) }))}
                      />
                    </label>
                  </div>
                );
              })}
            <input
              className="dp-input"
              placeholder="Return reason / notes…"
              value={returnReason}
              onChange={(e) => setReturnReason(e.target.value)}
            />
            <div className="dp-row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="dp-btn" onClick={() => setReturnModalReceipt(null)}>Cancel</button>
              <button
                type="button"
                className="dp-btn dp-btn-primary"
                onClick={guardAction('record-return', async () => {
                  const items = returnModalReceipt.payload.lines
                    .filter((l) => (returnQtys[l.id] ?? 0) > 0)
                    .map((l) => ({
                      lineId: l.id,
                      returnQty: returnQtys[l.id],
                      refundCents: Math.round(Math.abs(l.unitPriceCents) * returnQtys[l.id]),
                      reason: returnReason,
                    }));
                  if (items.length === 0) {
                    pushToast('Enter a positive return quantity for at least one item.', { tone: 'warn' });
                    return;
                  }
                  const res = await recordReceiptReturn({
                    originalReceiptId: returnModalReceipt.id,
                    returnDate: logicalToday,
                    returnedItems: items,
                    notes: returnReason,
                  });
                  setReturnModalReceipt(null);
                  pushToast(
                    `Recorded return: refunded ${formatCents(res.totalRefundCents, returnModalReceipt.payload.currency)} across ${res.lotsAdjusted} lot(s)${res.warnings.length ? ` (${res.warnings.length} note(s))` : ''}`,
                    { canUndo: true, tone: 'ok' }
                  );
                })}
              >
                Confirm Return & Refund
              </button>
            </div>
          </div>
        )}
      </ModalDialog>

      {/* Safe Compensating Reversal Modal (§16) */}
      <ModalDialog
        open={Boolean(reverseTarget)}
        onClose={() => setReverseTarget(null)}
        title={`Safely Reverse Receipt Import?`}
      >
        {reverseTarget && (
          <div className="dp-stack" style={{ gap: 10 }}>
            <p style={{ margin: 0, fontSize: '0.88rem' }}>
              Reversing <strong>{reverseTarget.payload.merchant}</strong> ({formatCents(reverseTarget.payload.totalCents, reverseTarget.payload.currency)}) uses safe compensating adjustments:
            </p>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: '0.84rem' }}>
              <li>Untouched pantry lots from this receipt are moved to 30-day Trash.</li>
              <li>Partially consumed or edited lots are reduced only by remaining quantity — newer cooking/edits are preserved and flagged.</li>
              <li>Linked grocery items reopen; created Finance expense moves to Trash (pre-existing expenses are unlinked, not deleted).</li>
              <li>Original receipt image and audit trail remain safely preserved.</li>
            </ul>
            <div className="dp-row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="dp-btn" onClick={() => setReverseTarget(null)}>Cancel</button>
              <button
                type="button"
                className="dp-btn dp-btn-danger"
                onClick={guardAction('reverse-receipt', async () => {
                  const res = await reverseReceiptImport(reverseTarget.id);
                  setReverseTarget(null);
                  pushToast(
                    `Reversed receipt: ${res.lotsDeleted} lot(s) removed, ${res.lotsCompensated} compensated, ${res.groceriesReopened} grocery item(s) reopened${res.warnings.length ? ` · ${res.warnings.length} warning(s) logged` : ''}`,
                    { canUndo: true, tone: res.warnings.length ? 'warn' : 'ok' }
                  );
                })}
              >
                Confirm Safe Reversal
              </button>
            </div>
          </div>
        )}
      </ModalDialog>
    </div>
  );
};

// --- §3 & §4 Centralized Product Catalog & Learned Offline Dictionary Panel ---

export const ProductCatalogPanel: React.FC = () => {
  const { records, pushToast } = useApp();
  const guardForm = useViewFormGuard((msg) => pushToast(msg, { tone: 'warn' }));

  const products = useMemo(
    () =>
      (records.filter((r) => r.type === 'product_catalog' && !r.deletedAt) as Array<LifeRecord<ProductCatalogPayload>>).sort(
        (a, b) => a.title.localeCompare(b.title)
      ),
    [records]
  );
  const aliases = useMemo(
    () =>
      (records.filter((r) => r.type === 'product_alias' && !r.deletedAt) as Array<LifeRecord<ProductAliasPayload>>).sort(
        (a, b) => (b.payload.useCount || 0) - (a.payload.useCount || 0)
      ),
    [records]
  );

  const [subView, setSubView] = useState<'catalog' | 'aliases'>('catalog');
  const [search, setSearch] = useState('');
  const [selectedProdId, setSelectedProdId] = useState<string | null>(null);

  // Quick Add Product form
  const [newName, setNewName] = useState('');
  const [newBrand, setNewBrand] = useState('');
  const [newRetailer, setNewRetailer] = useState('');
  const [newIngredient, setNewIngredient] = useState('');
  const [newZone, setNewZone] = useState('Dry Pantry');

  // Quick Add Alias form
  const [aliasRaw, setAliasRaw] = useState('');
  const [aliasNorm, setAliasNorm] = useState('');
  const [aliasStore, setAliasStore] = useState('');

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return products;
    return products.filter((p) => {
      const d = p.payload;
      return `${p.title} ${d.brand ?? ''} ${d.retailer ?? ''} ${d.canonicalIngredient} ${d.sku ?? ''} ${d.upc ?? ''} ${d.category}`.toLowerCase().includes(q);
    });
  }, [products, search]);

  const activeProduct = useMemo(
    () => filteredProducts.find((p) => p.id === selectedProdId) ?? filteredProducts[0] ?? null,
    [filteredProducts, selectedProdId]
  );

  // Sibling retailer products linked to the same canonical ingredient (§4)
  const siblingProducts = useMemo(() => {
    if (!activeProduct) return [];
    return products.filter(
      (p) => p.id !== activeProduct.id && p.payload.canonicalIngredient === activeProduct.payload.canonicalIngredient
    );
  }, [activeProduct, products]);

  return (
    <div className="dp-stack" style={{ gap: 12 }}>
      <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div className="dp-row" style={{ gap: 6 }}>
          <button type="button" className={`dp-btn dp-btn-sm ${subView === 'catalog' ? 'dp-btn-primary' : ''}`} onClick={() => setSubView('catalog')}>
            <BookMarked size={14} /> Product Catalog ({products.length})
          </button>
          <button type="button" className={`dp-btn dp-btn-sm ${subView === 'aliases' ? 'dp-btn-primary' : ''}`} onClick={() => setSubView('aliases')}>
            <Tag size={14} /> Learned Receipt Mappings ({aliases.length})
          </button>
        </div>
        <input
          className="dp-input"
          style={{ maxWidth: 280 }}
          placeholder="Search products, brands, UPC/SKU, aliases…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {subView === 'aliases' ? (
        <div className="dp-stack" style={{ gap: 10 }}>
          <form
            className="dp-card dp-row"
            style={{ padding: 10, gap: 8, flexWrap: 'wrap' }}
            onSubmit={guardForm('add-alias', async (e) => {
              e.preventDefault();
              if (!aliasRaw.trim() || !aliasNorm.trim()) return;
              const rawKey = makeRawReceiptKey(aliasRaw);
              await createRecord<ProductAliasPayload>('product_alias', `${rawKey} → ${aliasNorm.trim()}`, {
                rawKey,
                rawExample: aliasRaw.trim(),
                merchantScope: aliasStore.trim() || null,
                normalizedName: aliasNorm.trim(),
                canonicalIngredient: canonicalizeIngredientName(aliasNorm),
                source: 'user',
                useCount: 1,
                lastUsedAt: new Date().toISOString(),
              });
              setAliasRaw('');
              setAliasNorm('');
              setAliasStore('');
              pushToast('Saved offline receipt mapping', { canUndo: true });
            })}
          >
            <input className="dp-input" style={{ flex: 2, minWidth: 160 }} placeholder="Receipt abbreviation (e.g., TOFU FIRM ORGANIC 14 OZ)" value={aliasRaw} onChange={(e) => setAliasRaw(e.target.value)} />
            <input className="dp-input" style={{ flex: 2, minWidth: 160 }} placeholder="Normalized name (e.g., Organic Firm Tofu, 14 oz)" value={aliasNorm} onChange={(e) => setAliasNorm(e.target.value)} />
            <input className="dp-input" style={{ flex: 1, minWidth: 120 }} placeholder="Store (blank = all)" value={aliasStore} onChange={(e) => setAliasStore(e.target.value)} />
            <button type="submit" className="dp-btn dp-btn-primary dp-btn-sm"><Plus size={14} /> Add Mapping</button>
          </form>

          {aliases.length === 0 ? (
            <div className="dp-empty">
              <strong>No learned mappings yet</strong>
              <span className="dp-muted">Whenever you correct an abbreviated product name during Receipt Review with "Remember mapping" checked, Planaday saves it offline here.</span>
            </div>
          ) : (
            <div className="dp-stack" style={{ gap: 6 }}>
              {aliases
                .filter((a) => !search.trim() || `${a.payload.rawKey} ${a.payload.normalizedName} ${a.payload.merchantScope ?? ''}`.toLowerCase().includes(search.toLowerCase()))
                .map((a) => (
                  <div key={a.id} className="dp-card dp-between" style={{ padding: 10, gap: 8, flexWrap: 'wrap' }}>
                    <div style={{ flex: 1, minWidth: 200 }}>
                      <code>{a.payload.rawKey}</code> →{' '}
                      <input
                        aria-label={`Normalized name for ${a.payload.rawKey}`}
                        className="dp-input"
                        style={{ display: 'inline-block', width: 220, padding: '2px 6px', fontSize: '0.84rem' }}
                        defaultValue={a.payload.normalizedName}
                        onBlur={(e) => {
                          const next = e.target.value.trim();
                          if (next && next !== a.payload.normalizedName) {
                            void updateRecord<ProductAliasPayload>(a.id, (c) => ({
                              ...c,
                              title: `${c.payload.rawKey} → ${next}`,
                              payload: { ...c.payload, normalizedName: next, canonicalIngredient: canonicalizeIngredientName(next) },
                            }));
                            pushToast('Updated learned mapping');
                          }
                        }}
                      />
                      <div className="dp-muted" style={{ fontSize: '0.76rem', marginTop: 3 }}>
                        Scope: {a.payload.merchantScope || 'All Stores'} · Ingredient: {a.payload.canonicalIngredient} · Used {a.payload.useCount}×
                      </div>
                    </div>
                    <button type="button" className="dp-icon-btn" title="Delete learned mapping" onClick={() => void softDeleteRecord(a.id)}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
            </div>
          )}
        </div>
      ) : (
        <div className="dp-stack" style={{ gap: 10 }}>
          <form
            className="dp-card dp-row"
            style={{ padding: 10, gap: 8, flexWrap: 'wrap' }}
            onSubmit={guardForm('add-product', async (e) => {
              e.preventDefault();
              if (!newName.trim()) return;
              const canonIng = newIngredient.trim() ? canonicalizeIngredientName(newIngredient) : canonicalizeIngredientName(newName);
              const created = await createRecord<ProductCatalogPayload>('product_catalog', newName.trim(), {
                canonicalName: newName.trim(),
                canonicalIngredient: canonIng,
                brand: newBrand.trim() || undefined,
                retailer: newRetailer.trim() || undefined,
                category: inferAisle(newName),
                typicalZone: newZone,
                purchaseHistory: [],
              });
              setSelectedProdId(created.id);
              setNewName('');
              setNewBrand('');
              setNewRetailer('');
              setNewIngredient('');
              pushToast(`Added "${created.title}" to Product Catalog`, { canUndo: true });
            })}
          >
            <input className="dp-input" style={{ flex: 2, minWidth: 150 }} placeholder="Canonical product name…" value={newName} onChange={(e) => setNewName(e.target.value)} />
            <input className="dp-input" style={{ flex: 1, minWidth: 110 }} placeholder="Brand…" value={newBrand} onChange={(e) => setNewBrand(e.target.value)} />
            <input className="dp-input" style={{ flex: 1, minWidth: 110 }} placeholder="Retailer…" value={newRetailer} onChange={(e) => setNewRetailer(e.target.value)} />
            <input className="dp-input" style={{ flex: 1, minWidth: 130 }} placeholder="Common ingredient…" value={newIngredient} onChange={(e) => setNewIngredient(e.target.value)} />
            <select aria-label="Default storage location" className="dp-select" style={{ width: 'auto' }} value={newZone} onChange={(e) => setNewZone(e.target.value)}>
              {['Dry Pantry', 'Fridge', 'Freezer', 'Spice Rack', 'Countertop', 'Garage', 'Household Storage'].map((z) => (
                <option key={z} value={z}>{z}</option>
              ))}
            </select>
            <button type="submit" className="dp-btn dp-btn-primary dp-btn-sm"><Plus size={14} /> Add Product</button>
          </form>

          {filteredProducts.length === 0 ? (
            <div className="dp-empty">
              <strong>Product Catalog is empty</strong>
              <span className="dp-muted">Import a receipt or add products above to track retailer variants, barcodes, storage locations, par levels, and price history.</span>
            </div>
          ) : (
            <div className="dp-studio-split">
              <div className="dp-stack" style={{ gap: 6 }}>
                {filteredProducts.map((p) => {
                  const st = computeProductPriceStats(p);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className="dp-card"
                      style={{
                        textAlign: 'left',
                        padding: 10,
                        cursor: 'pointer',
                        borderColor: p.id === activeProduct?.id ? 'var(--dp-accent)' : undefined,
                        borderWidth: p.id === activeProduct?.id ? 2 : 1,
                      }}
                      onClick={() => setSelectedProdId(p.id)}
                    >
                      <div className="dp-between">
                        <strong>{p.payload.canonicalName || p.title}</strong>
                        {st.mostRecentPriceCents !== null && (
                          <span className="dp-pill">{formatCents(st.mostRecentPriceCents, st.currency)}</span>
                        )}
                      </div>
                      <div className="dp-muted" style={{ fontSize: '0.76rem', marginTop: 2 }}>
                        {p.payload.brand ? `${p.payload.brand} · ` : ''}
                        {p.payload.retailer ? `${p.payload.retailer} · ` : ''}
                        Ingredient: <em>{p.payload.canonicalIngredient}</em> · {st.purchaseCount} purchase(s)
                      </div>
                    </button>
                  );
                })}
              </div>

              {activeProduct && (
                <div className="dp-card dp-stack" style={{ padding: 14, gap: 10 }}>
                  <div className="dp-between">
                    <div>
                      <h3 style={{ margin: 0 }}>{activeProduct.payload.canonicalName || activeProduct.title}</h3>
                      <span className="dp-muted" style={{ fontSize: '0.8rem' }}>
                        Common Ingredient: <strong>{activeProduct.payload.canonicalIngredient}</strong> · Category: {activeProduct.payload.category}
                      </span>
                    </div>
                    <button type="button" className="dp-icon-btn" title="Delete product" onClick={() => void softDeleteRecord(activeProduct.id)}>
                      <Trash2 size={14} />
                    </button>
                  </div>

                  <div className="dp-grid-2" style={{ gap: 8, fontSize: '0.82rem' }}>
                    <label className="dp-stack" style={{ gap: 3 }}>
                      <span className="dp-muted">Product Display Name</span>
                      <input
                        className="dp-input"
                        key={`${activeProduct.id}-title`}
                        defaultValue={activeProduct.payload.canonicalName || activeProduct.title}
                        onBlur={(e) => {
                          const val = e.target.value.trim();
                          if (!val) return;
                          void updateRecord<ProductCatalogPayload>(activeProduct.id, (c) => ({
                            ...c,
                            title: val,
                            payload: { ...c.payload, canonicalName: val },
                          }));
                          pushToast('Updated product name');
                        }}
                      />
                    </label>
                    <label className="dp-stack" style={{ gap: 3 }}>
                      <span className="dp-muted">Category &amp; Typical Storage Zone</span>
                      <div className="dp-row" style={{ gap: 4 }}>
                        <input
                          className="dp-input"
                          style={{ flex: 1 }}
                          key={`${activeProduct.id}-cat`}
                          defaultValue={activeProduct.payload.category || 'Pantry'}
                          onBlur={(e) => {
                            const val = e.target.value.trim() || 'Pantry';
                            void updateRecord<ProductCatalogPayload>(activeProduct.id, (c) => ({ ...c, category: val, payload: { ...c.payload, category: val } }));
                          }}
                        />
                        <input
                          className="dp-input"
                          style={{ flex: 1 }}
                          key={`${activeProduct.id}-zone`}
                          defaultValue={activeProduct.payload.typicalZone || 'Dry Pantry'}
                          onBlur={(e) => {
                            const val = e.target.value.trim() || 'Dry Pantry';
                            void updateRecord<ProductCatalogPayload>(activeProduct.id, (c) => ({ ...c, payload: { ...c.payload, typicalZone: val } }));
                          }}
                        />
                      </div>
                    </label>
                    <label className="dp-stack" style={{ gap: 3 }}>
                      <span className="dp-muted">Brand</span>
                      <input
                        className="dp-input"
                        key={`${activeProduct.id}-brand`}
                        defaultValue={activeProduct.payload.brand || ''}
                        onBlur={(e) => {
                          void updateRecord<ProductCatalogPayload>(activeProduct.id, (c) => ({ ...c, payload: { ...c.payload, brand: e.target.value.trim() || undefined } }));
                          pushToast('Saved brand');
                        }}
                      />
                    </label>
                    <label className="dp-stack" style={{ gap: 3 }}>
                      <span className="dp-muted">Preferred Retailer</span>
                      <input
                        className="dp-input"
                        key={`${activeProduct.id}-ret`}
                        defaultValue={activeProduct.payload.preferredRetailer || activeProduct.payload.retailer || ''}
                        onBlur={(e) => {
                          const val = e.target.value.trim() || undefined;
                          void updateRecord<ProductCatalogPayload>(activeProduct.id, (c) => ({ ...c, payload: { ...c.payload, preferredRetailer: val, retailer: val ?? c.payload.retailer } }));
                          pushToast('Saved preferred retailer');
                        }}
                      />
                    </label>
                    <label className="dp-stack" style={{ gap: 3 }}>
                      <span className="dp-muted">Common Ingredient Link (Non-Destructive)</span>
                      <input
                        className="dp-input"
                        key={`${activeProduct.id}-ing`}
                        defaultValue={activeProduct.payload.canonicalIngredient}
                        onBlur={(e) => void updateRecord<ProductCatalogPayload>(activeProduct.id, (c) => ({ ...c, payload: { ...c.payload, canonicalIngredient: canonicalizeIngredientName(e.target.value || c.title) } }))}
                      />
                    </label>
                    <label className="dp-stack" style={{ gap: 3 }}>
                      <span className="dp-muted">SKU / UPC Barcode</span>
                      <input
                        className="dp-input"
                        key={`${activeProduct.id}-upc`}
                        defaultValue={activeProduct.payload.upc || activeProduct.payload.sku || ''}
                        onBlur={(e) => void updateRecord<ProductCatalogPayload>(activeProduct.id, (c) => ({ ...c, payload: { ...c.payload, upc: e.target.value.trim() || undefined } }))}
                      />
                    </label>
                    <label className="dp-stack" style={{ gap: 3 }}>
                      <span className="dp-muted">Package Size & Unit</span>
                      <div className="dp-row" style={{ gap: 4 }}>
                        <input
                          type="number"
                          step={0.1}
                          className="dp-input"
                          style={{ width: 80 }}
                          key={`${activeProduct.id}-psz`}
                          defaultValue={activeProduct.payload.packageSize ?? ''}
                          onBlur={(e) => void updateRecord<ProductCatalogPayload>(activeProduct.id, (c) => ({ ...c, payload: { ...c.payload, packageSize: e.target.value ? Number(e.target.value) : undefined } }))}
                        />
                        <input
                          className="dp-input"
                          style={{ flex: 1 }}
                          key={`${activeProduct.id}-pu`}
                          placeholder="oz / g / ml / ct"
                          defaultValue={activeProduct.payload.packageUnit || ''}
                          onBlur={(e) => void updateRecord<ProductCatalogPayload>(activeProduct.id, (c) => ({ ...c, payload: { ...c.payload, packageUnit: e.target.value.trim() || undefined } }))}
                        />
                      </div>
                    </label>
                    <label className="dp-stack" style={{ gap: 3 }}>
                      <span className="dp-muted">Min Inventory Level / Preferred Buy Qty</span>
                      <div className="dp-row" style={{ gap: 4 }}>
                        <input
                          type="number"
                          min={0}
                          className="dp-input"
                          placeholder="Min"
                          key={`${activeProduct.id}-min`}
                          defaultValue={activeProduct.payload.minInventoryLevel ?? ''}
                          onBlur={(e) => void updateRecord<ProductCatalogPayload>(activeProduct.id, (c) => ({ ...c, payload: { ...c.payload, minInventoryLevel: e.target.value ? Number(e.target.value) : undefined } }))}
                        />
                        <input
                          type="number"
                          min={1}
                          className="dp-input"
                          placeholder="Buy Qty"
                          key={`${activeProduct.id}-pqty`}
                          defaultValue={activeProduct.payload.preferredPurchaseQty ?? ''}
                          onBlur={(e) => void updateRecord<ProductCatalogPayload>(activeProduct.id, (c) => ({ ...c, payload: { ...c.payload, preferredPurchaseQty: e.target.value ? Number(e.target.value) : undefined } }))}
                        />
                      </div>
                    </label>
                  </div>

                  {siblingProducts.length > 0 && (
                    <div style={{ padding: 8, background: 'var(--dp-surface-2)', borderRadius: 6, fontSize: '0.82rem' }}>
                      <strong>Other Retailer Products Linked to "{activeProduct.payload.canonicalIngredient}" (Distinct Identities Preserved):</strong>
                      <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                        {siblingProducts.map((sp) => (
                          <button key={sp.id} type="button" className="dp-pill highlight" style={{ cursor: 'pointer' }} onClick={() => setSelectedProdId(sp.id)}>
                            {sp.title} ({sp.payload.retailer || sp.payload.brand || 'Variant'})
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {activeProduct.payload.purchaseHistory.length > 0 && (
                    <div className="dp-stack" style={{ gap: 4 }}>
                      <strong style={{ fontSize: '0.84rem' }}>Historical Receipt Purchases ({activeProduct.payload.purchaseHistory.length})</strong>
                      {activeProduct.payload.purchaseHistory.slice(-6).reverse().map((h, idx) => (
                        <div key={idx} className="dp-between" style={{ fontSize: '0.8rem', padding: '4px 6px', background: 'var(--dp-surface-2)', borderRadius: 4 }}>
                          <span>{h.date} · {h.retailer} · {h.quantity} {h.unit}</span>
                          <strong>{formatCents(h.unitPriceCents, h.currency)}/ea (Total {formatCents(h.extendedPriceCents, h.currency)})</strong>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// --- §11 & §13 Price Intelligence, SVG Price Chart & Explainable Shopping Recommendations ---

export const PriceIntelligencePanel: React.FC = () => {
  const { settings, records, logicalToday, pushToast } = useApp();
  const guardAction = useViewActionGuard((msg) => pushToast(msg, { tone: 'warn' }));

  const receipts = useMemo(
    () => records.filter((r) => r.type === 'receipt' && !r.deletedAt) as Array<LifeRecord<ReceiptPayload>>,
    [records]
  );
  const products = useMemo(
    () => records.filter((r) => r.type === 'product_catalog' && !r.deletedAt) as Array<LifeRecord<ProductCatalogPayload>>,
    [records]
  );
  const lots = useMemo(
    () => records.filter((r) => r.type === 'pantry_lot' && !r.deletedAt) as Array<LifeRecord<PantryLotPayload>>,
    [records]
  );

  const currency = settings.defaultCurrency || 'USD';
  const spending = useMemo(() => computeSpendingAnalytics(receipts, currency), [receipts, currency]);
  const recommendations = useMemo(
    () => generateShoppingRecommendations(products, lots, receipts, logicalToday),
    [products, lots, receipts, logicalToday]
  );

  const productsWithHistory = useMemo(
    () => products.map((p) => ({ product: p, stats: computeProductPriceStats(p) })).filter((x) => x.stats.purchaseCount > 0),
    [products]
  );
  const [selectedProdId, setSelectedProdId] = useState<string>('');
  const activeStats = useMemo(
    () => productsWithHistory.find((x) => x.product.id === selectedProdId) ?? productsWithHistory[0] ?? null,
    [productsWithHistory, selectedProdId]
  );

  // Build simple clean SVG polyline points for price history
  const chartSvg = useMemo(() => {
    if (!activeStats || activeStats.stats.historyPoints.length === 0) return null;
    const pts = activeStats.stats.historyPoints;
    const w = 420;
    const h = 130;
    const pad = 22;
    const prices = pts.map((p) => p.priceCents);
    const minP = Math.min(...prices);
    const maxP = Math.max(...prices);
    const span = Math.max(10, maxP - minP);
    const coords = pts.map((pt, i) => {
      const x = pts.length === 1 ? w / 2 : pad + (i / (pts.length - 1)) * (w - pad * 2);
      const y = h - pad - ((pt.priceCents - minP) / span) * (h - pad * 2);
      return { x, y, pt };
    });
    const polyline = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
    return { w, h, coords, polyline };
  }, [activeStats]);

  return (
    <div className="dp-stack" style={{ gap: 14 }}>
      {/* Spending KPI Cards */}
      <div className="dp-grid-3" style={{ gap: 10 }}>
        <div className="dp-card dp-stack" style={{ padding: 12, gap: 4 }}>
          <span className="dp-muted" style={{ fontSize: '0.78rem' }}>Tracked Receipts ({currency})</span>
          <strong style={{ fontSize: '1.15rem' }}>{spending.receiptCount}</strong>
          <span className="dp-muted" style={{ fontSize: '0.76rem' }}>
            {spending.avgShoppingIntervalDays ? `Typical interval: every ~${spending.avgShoppingIntervalDays} days` : 'Scan 2+ trips for interval stats'}
          </span>
        </div>
        <div className="dp-card dp-stack" style={{ padding: 12, gap: 4 }}>
          <span className="dp-muted" style={{ fontSize: '0.78rem' }}>Estimated Next Month Spend (3-Mo Avg)</span>
          <strong style={{ fontSize: '1.15rem' }}>
            {spending.estimatedNextMonthCents !== null ? formatCents(spending.estimatedNextMonthCents, currency) : '—'}
          </strong>
          <span className="dp-muted" style={{ fontSize: '0.76rem' }}>Projection from historical receipt totals</span>
        </div>
        <div className="dp-card dp-stack" style={{ padding: 12, gap: 4 }}>
          <span className="dp-muted" style={{ fontSize: '0.78rem' }}>Top Store by Spend</span>
          <strong style={{ fontSize: '1.15rem' }}>{spending.byRetailer[0]?.retailer || '—'}</strong>
          <span className="dp-muted" style={{ fontSize: '0.76rem' }}>
            {spending.byRetailer[0]
              ? `${formatCents(spending.byRetailer[0].totalCents, currency)} across ${spending.byRetailer[0].receiptCount} trip(s)`
              : 'Import receipts to compare retailers'}
          </span>
        </div>
      </div>

      {/* Product Price History Chart & Cross-Store Comparison */}
      <div className="dp-card dp-stack" style={{ padding: 14, gap: 10 }}>
        <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <strong><TrendingUp size={15} /> Product Price History & Store Comparison (Actual Historical Receipt Prices)</strong>
          {productsWithHistory.length > 0 && (
            <select
              aria-label="Select product for price chart"
              className="dp-select"
              style={{ width: 'auto', maxWidth: 280 }}
              value={activeStats?.product.id || ''}
              onChange={(e) => setSelectedProdId(e.target.value)}
            >
              {productsWithHistory.map((x) => (
                <option key={x.product.id} value={x.product.id}>
                  {x.stats.productName} ({x.stats.purchaseCount}×)
                </option>
              ))}
            </select>
          )}
        </div>

        {!activeStats ? (
          <p className="dp-muted" style={{ margin: 0, fontSize: '0.84rem' }}>
            Import receipts to build verified historical unit-price trends and cross-store comparisons.
          </p>
        ) : (
          <div className="dp-grid-2" style={{ gap: 12 }}>
            <div className="dp-stack" style={{ gap: 8 }}>
              <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                <span className="dp-pill highlight">Avg: {formatCents(activeStats.stats.avgPriceCents, activeStats.stats.currency)}</span>
                <span className="dp-pill">Low: {formatCents(activeStats.stats.minPriceCents, activeStats.stats.currency)}</span>
                <span className="dp-pill">High: {formatCents(activeStats.stats.maxPriceCents, activeStats.stats.currency)}</span>
                {activeStats.stats.avgComparableUnitPrice && (
                  <span className="dp-pill">Unit: {activeStats.stats.avgComparableUnitPrice.displayLabel}</span>
                )}
                {activeStats.stats.priceChangePct !== null && (
                  <span className="dp-pill">
                    Trend: {activeStats.stats.priceChangePct > 0 ? '+' : ''}{activeStats.stats.priceChangePct}%
                  </span>
                )}
              </div>
              {chartSvg && (
                <svg
                  viewBox={`0 0 ${chartSvg.w} ${chartSvg.h}`}
                  role="img"
                  aria-label={`Price history chart for ${activeStats.stats.productName}`}
                  style={{ width: '100%', height: 140, background: 'var(--dp-surface-2)', borderRadius: 6 }}
                >
                  <polyline fill="none" stroke="var(--dp-accent)" strokeWidth="2.5" points={chartSvg.polyline} />
                  {chartSvg.coords.map((c, idx) => (
                    <g key={idx}>
                      <circle cx={c.x} cy={c.y} r="4.5" fill="var(--dp-accent-2)" />
                      <title>{`${c.pt.date} · ${c.pt.retailer}: ${formatCents(c.pt.priceCents, activeStats.stats.currency)}`}</title>
                    </g>
                  ))}
                </svg>
              )}
            </div>

            <div className="dp-stack" style={{ gap: 6 }}>
              <strong style={{ fontSize: '0.84rem' }}>Store-by-Store Comparison</strong>
              {activeStats.stats.byRetailer.map((ret) => (
                <div key={ret.retailer} className="dp-between" style={{ padding: 8, background: 'var(--dp-surface-2)', borderRadius: 6, fontSize: '0.82rem' }}>
                  <div>
                    <strong>{ret.retailer}</strong>
                    <div className="dp-muted" style={{ fontSize: '0.74rem' }}>
                      {ret.purchaseCount} purchase(s) · Last {ret.lastDate}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <strong>{formatCents(ret.avgPriceCents, activeStats.stats.currency)}</strong>
                    {ret.comparableUnitPrice && (
                      <div className="dp-muted" style={{ fontSize: '0.74rem' }}>{ret.comparableUnitPrice.displayLabel}</div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Category & Retailer Breakdown */}
      {spending.byCategory.length > 0 && (
        <div className="dp-grid-2" style={{ gap: 10 }}>
          <div className="dp-card dp-stack" style={{ padding: 12, gap: 6 }}>
            <strong><BarChart3 size={14} /> Spending by Category</strong>
            {spending.byCategory.map((c) => (
              <div key={c.category} className="dp-between" style={{ fontSize: '0.83rem' }}>
                <span>{c.category} ({c.itemCount} items)</span>
                <strong>{formatCents(c.totalCents, currency)}</strong>
              </div>
            ))}
          </div>
          <div className="dp-card dp-stack" style={{ padding: 12, gap: 6 }}>
            <strong>Monthly Spend Trend</strong>
            {spending.monthlyTotals.slice(-6).map((m) => (
              <div key={m.month} className="dp-between" style={{ fontSize: '0.83rem' }}>
                <span>{m.month} ({m.receiptCount} receipt(s))</span>
                <strong>{formatCents(m.totalCents, currency)}</strong>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* §13 Explainable Shopping Recommendations */}
      <div className="dp-card dp-stack" style={{ padding: 14, gap: 8 }}>
        <strong><Sparkles size={15} /> Smart Shopping Recommendations (Predictions Clearly Distinguished from Confirmed Stock)</strong>
        {recommendations.length === 0 ? (
          <p className="dp-muted" style={{ margin: 0, fontSize: '0.83rem' }}>
            No restocking alerts or patterns yet — continue scanning receipts and tracking pantry par levels to unlock personalized recommendations.
          </p>
        ) : (
          <div className="dp-stack" style={{ gap: 6 }}>
            {recommendations.map((rec) => (
              <div key={rec.id} className="dp-between" style={{ padding: 8, background: 'var(--dp-surface-2)', borderRadius: 6, gap: 8, flexWrap: 'wrap' }}>
                <div style={{ flex: 1, minWidth: 200 }}>
                  <div className="dp-row" style={{ gap: 6 }}>
                    <span className="dp-pill highlight">
                      {rec.kind === 'running_low'
                        ? '📉 Likely Low'
                        : rec.kind === 'frequent_staple'
                          ? '⭐ Staple'
                          : rec.kind === 'waste_watch'
                            ? '⚠️ Waste Watch'
                            : '📦 Bulk Opportunity'}
                    </span>
                    <strong>{rec.productName}</strong>
                    <span className="dp-muted" style={{ fontSize: '0.78rem' }}>Confirmed on hand: {rec.confirmedOnHandQty}</span>
                  </div>
                  <div className="dp-muted" style={{ fontSize: '0.78rem', marginTop: 3 }}>{rec.basisExplanation}</div>
                </div>
                {rec.kind !== 'waste_watch' && (
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={guardAction(`add-rec-${rec.id}`, async () => {
                      await createRecord<GroceryItemPayload>('grocery_item', rec.productName, {
                        canonicalName: rec.canonicalIngredient,
                        quantity: rec.suggestedQty || 1,
                        unit: 'item',
                        aisle: inferAisle(rec.productName),
                        store: rec.preferredRetailer || 'Local Market',
                        checked: false,
                        boughtQty: rec.suggestedQty || 1,
                        productId: rec.productId,
                        sourceLabel: 'Smart Recommendation',
                      });
                      pushToast(`Added "${rec.productName}" to Grocery List`, { canUndo: true });
                    })}
                  >
                    <ShoppingCart size={12} /> + Add ({rec.suggestedQty || 1}) to List
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
