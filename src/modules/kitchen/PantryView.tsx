import { trashWithFeedback } from '../../components/Common/trashAction';
import { requireViewText, useViewFormGuard } from '../../components/Common/viewSafety';
import React, { useMemo, useRef, useState } from 'react';
import { Edit3, Package, Plus, Receipt, ScanBarcode, ScanLine, ShoppingCart, Snowflake, Trash2 } from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { createRecord, softDeleteRecord, updateRecord } from '../../core/repository';
import { evaluateAutomations } from '../../core/automations';
import { canonicalizeIngredientName, computeLotFreshness, inferAisle } from '../../core/kitchenActions';
import { addDaysIso } from '../../core/temporal';
import { SortFilterBar } from '../../components/Common/SortFilterBar';
import { DecimalInput, SuggestInput } from '../../components/Common/Fields';
import { DialogActions, PhoneDisclosure, PhoneFab, PhoneFormSheet, ProtectedDialog, usePhoneMode } from '../../components/Common/PhoneLayout';
import type { GroceryItemPayload, LifeRecord, PantryLotPayload } from '../../core/types';

const DEFAULT_ZONES = ['Fridge', 'Freezer', 'Dry Pantry', 'Spice Rack', 'Countertop', 'Garage', 'Household Storage', 'Unassigned'];

export const PantryView: React.FC = () => {
  const { settings, records, logicalToday, pushToast, openReceiptScanner } = useApp();
  const guardForm = useViewFormGuard(message => pushToast(message, { tone: 'warn' }));
  const [zoneFilter, setZoneFilter] = useState('All');
  const [pantrySearch, setPantrySearch] = useState('');
  const [freshFilter, setFreshFilter] = useState<'all' | 'expiring' | 'low_stock'>('all');
  const [pantrySortBy, setPantrySortBy] = useState<'expiry' | 'name' | 'qty' | 'zone'>('expiry');
  const [pantrySortDir, setPantrySortDir] = useState<'asc' | 'desc'>('asc');
  const [name, setName] = useState('');
  const [qty, setQty] = useState(1);
  const [unit, setUnit] = useState('cup');
  const [zone, setZone] = useState('Fridge');
  const [shelfBin, setShelfBin] = useState('');
  const [parLevel, setParLevel] = useState(0);
  const [bestByDate, setBestByDate] = useState(addDaysIso(logicalToday, 14));
  const [barcode, setBarcode] = useState('');
  const [newZoneName, setNewZoneName] = useState('');
  const [editingLot, setEditingLot] = useState<{
    id: string;
    ingredientName: string;
    quantity: number;
    unit: string;
    zone: string;
    shelfBin: string;
    bestByDate: string;
    parLevel: number;
    barcode: string;
  } | null>(null);
  // Prompt 2.2 (PHONE-02, S25.04): Add item is the phone's primary action; quantity fields hold Save while invalid;
  // the lot editor keeps its draft until it is saved or the discard is confirmed.
  const isPhone = usePhoneMode();
  const [addOpen, setAddOpen] = useState(false);
  const [qtyInvalid, setQtyInvalid] = useState<Record<string, boolean>>({});
  const markQty = (field: string) => (ok: boolean) => setQtyInvalid((prev) => (prev[field] === !ok ? prev : { ...prev, [field]: !ok }));
  const lotOriginal = useRef('');
  const openLotEditor = (value: NonNullable<typeof editingLot>) => { lotOriginal.current = JSON.stringify(value); setEditingLot(value); };

  const customZones = useMemo(
    () => records.filter((r) => r.type === 'pantry_zone'),
    [records]
  );
  const allZones = useMemo(
    () => Array.from(new Set([...DEFAULT_ZONES, ...customZones.map((z) => z.title)])),
    [customZones]
  );

  const lots = useMemo(
    () => records.filter((r) => r.type === 'pantry_lot') as Array<LifeRecord<PantryLotPayload>>,
    [records]
  );

  const freshnessById = useMemo(() => new Map(lots.map(l => [l.id, computeLotFreshness(l.payload, logicalToday)])), [lots, logicalToday]);
  const visibleLots = useMemo(() => {
    const q = pantrySearch.trim().toLowerCase();
    const list = lots.filter((l) => {
      if (zoneFilter !== 'All' && l.payload.zone !== zoneFilter) return false;
      const fr = freshnessById.get(l.id)!;
      if (freshFilter === 'expiring' && fr.status !== 'Use Soon' && fr.status !== 'Expires Today' && fr.status !== 'Expired') return false;
      if (freshFilter === 'low_stock' && !(l.payload.parLevel && l.payload.quantity <= l.payload.parLevel)) return false;
      if (q) {
        const hay = `${l.title} ${l.payload.zone} ${l.payload.shelfBin ?? ''} ${l.payload.barcode ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const dir = pantrySortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (pantrySortBy === 'name') return a.title.localeCompare(b.title) * dir;
      if (pantrySortBy === 'qty') return ((a.payload.quantity || 0) - (b.payload.quantity || 0)) * dir;
      if (pantrySortBy === 'zone') return (a.payload.zone || '').localeCompare(b.payload.zone || '') * dir;
      return (a.payload.bestByDate || '9999-12-31').localeCompare(b.payload.bestByDate || '9999-12-31') * dir;
    });
  }, [lots, zoneFilter, pantrySearch, freshFilter, freshnessById, pantrySortBy, pantrySortDir]);

  const barcodeRequest = useRef(0);
  const barcodeValue = useRef(barcode);
  barcodeValue.current = barcode;
  const handleBarcodeLookup = async () => {
    if (!barcode.trim()) return;
    const request = ++barcodeRequest.current;
    const query = barcode.trim();
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    try {
      // Independent Prompt 1.10 review: the token goes only to an address verified as this account's server.
      const { resolveSyncAuthenticationBase } = await import('../../core/sync');
      const base = await resolveSyncAuthenticationBase(settings);
      const res = await fetch(`${base}/api/proxy/barcode/${encodeURIComponent(query)}`, {
        signal: controller.signal, redirect: 'error', credentials: 'omit',
        headers: settings.syncAuthToken ? { Authorization: `Bearer ${settings.syncAuthToken}` } : {},
      });
      if (!res.ok) throw new Error(`Barcode lookup failed (${res.status})`);
      const data = (await res.json()) as { found?: boolean; name?: string };
      if (request !== barcodeRequest.current || query !== barcodeValue.current.trim()) return;
      if (data.found && data.name) {
        setName(data.name);
        pushToast(`Barcode matched: ${data.name}`);
      } else {
        pushToast('Barcode not found online — enter ingredient name manually.');
      }
    } catch {
      if (request === barcodeRequest.current) pushToast('Barcode lookup unavailable; type ingredient name manually.');
    } finally { window.clearTimeout(timer); }
  };

  return (
    <div className="dp-paper-sheet dp-stack" data-paper={settings.paperMaterial} style={{ padding: 'var(--dp-space-5)' }}>
      <div className="dp-between">
        <div>
          <h2>
            <Package size={20} style={{ verticalAlign: '-3px' }} /> Lot-Based Pantry, Fridge & Freezer Inventory
          </h2>
          <p className="dp-muted" style={{ margin: '4px 0 0', fontSize: '0.85rem' }}>
            Multiple batches/lots per ingredient · Freshness badges · Fast +/− steppers · Freeze/Thaw & Waste log
          </p>
        </div>
        <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className="dp-btn dp-btn-primary dp-btn-sm" onClick={() => openReceiptScanner({ tab: 'scan' })}>
            <ScanLine size={14} /> Scan Receipt
          </button>
          <button type="button" className="dp-btn dp-btn-sm" onClick={() => openReceiptScanner({ tab: 'catalog' })}>
            <Receipt size={14} /> Catalog &amp; Receipts
          </button>
        </div>
      </div>

      {/* Add Lot Form. Prompt 2.2: a sheet behind the Add item button on a phone. */}
      {isPhone && <PhoneFab label="Add item" showLabel action="pantry.add" onClick={() => setAddOpen(true)} />}
      <PhoneFormSheet phone={isPhone} open={addOpen} onClose={() => setAddOpen(false)} title="Add pantry item"
        dirty={Boolean(name.trim() || shelfBin.trim() || barcode.trim())} discardTitle="Discard this item?"
        onDiscard={() => { setName(''); setShelfBin(''); setBarcode(''); }}
        footer={(close) => <DialogActions formId="dp-pantry-add-form" onCancel={close} saveLabel="Add lot" saveDisabled={!name.trim() || Boolean(qtyInvalid.qty || qtyInvalid.par)} />}>
      <form
        id="dp-pantry-add-form" data-action="pantry.add"
        className="dp-card dp-stack"
        style={{ padding: 12 }}
        onSubmit={guardForm('form-1', async (e) => {
          e.preventDefault();
          requireViewText(e.currentTarget, 'ingredientName', 'Enter an ingredient or food item.');
          if (qtyInvalid.qty || qtyInvalid.par) return;
          if (!Number.isFinite(qty) || qty < 0 || !Number.isFinite(parLevel) || parLevel < 0) { pushToast('Enter valid nonnegative quantities.', { tone: 'warn' }); return; }
          await createRecord<PantryLotPayload>(
            'pantry_lot',
            name.trim(),
            {
              ingredientName: name.trim(),
              canonicalName: canonicalizeIngredientName(name),
              quantity: qty,
              unit: unit.trim() || 'item',
              zone,
              shelfBin: shelfBin.trim() || undefined,
              parLevel: parLevel > 0 ? parLevel : undefined,
              purchaseDate: logicalToday,
              bestByDate: bestByDate || undefined,
              barcode: barcode.trim() || undefined,
            },
            { category: zone }
          );
          setName('');
          setBarcode('');
          setShelfBin('');
          setAddOpen(false);
          pushToast('Added pantry lot', { canUndo: true });
        })}
      >
        <div className="dp-row">
          <input aria-label="Ingredient or food item" enterKeyHint="next" className="dp-input" style={{ flex: 2 }} placeholder="Ingredient / food item…" name="ingredientName" aria-required="true" value={name} onChange={(e) => setName(e.target.value)} />
          <DecimalInput className="dp-field-inline dp-field-xs" label="Qty" min={0} max={100000} value={qty}
            onCommit={(next) => { if (next !== null) setQty(next); }} onValidityChange={markQty('qty')} />
          <SuggestInput suggestions={['item', 'cup', 'tbsp', 'tsp', 'oz', 'lb', 'g', 'kg', 'ml', 'L', 'can', 'box', 'bag', 'bunch', 'pack', 'bottle']} className="dp-input" style={{ width: 92 }} value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="unit…" aria-label="Unit" />
          <SuggestInput suggestions={allZones} aria-label="Storage zone" className="dp-input" style={{ width: 130 }} value={zone} onChange={(e) => setZone(e.target.value)} placeholder="Zone…" />
          {!isPhone && (
          <button type="submit" className="dp-btn dp-btn-primary" disabled={Boolean(qtyInvalid.qty || qtyInvalid.par)}>
            <Plus size={14} /> Add Lot
          </button>
          )}
        </div>
        <details className="dp-details">
          <summary>More options (Expiry / Best-By Date, Shelf/Bin, Par Level, Barcode Scan)</summary>
          <div className="dp-row" style={{ marginTop: 10 }}>
            <label className="dp-row">
              <span className="dp-muted">Best-By:</span>
              <input type="date" className="dp-input" style={{ width: 'auto' }} value={bestByDate} onChange={(e) => setBestByDate(e.target.value)} />
            </label>
            <input aria-label="Shelf or bin" className="dp-input" style={{ width: 150 }} placeholder="Shelf / Bin #…" value={shelfBin} onChange={(e) => setShelfBin(e.target.value)} />
            {/* Empty means no par level, as 0 did before. */}
            <DecimalInput className="dp-field-inline dp-field-xs" label="Par Level" allowEmpty min={0} max={100000} value={parLevel > 0 ? parLevel : null}
              onCommit={(next) => setParLevel(next ?? 0)} onValidityChange={markQty('par')} />
            <input aria-label="Barcode" inputMode="numeric" className="dp-input" style={{ width: 150 }} placeholder="Barcode…" value={barcode} onChange={(e) => setBarcode(e.target.value)} />
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => void handleBarcodeLookup()}>
              <ScanBarcode size={14} /> Lookup
            </button>
          </div>
        </details>
      </form>
      </PhoneFormSheet>

      {/* Storage Zones Filter + Custom Zone Creator (with safe delete cascade to "Unassigned") */}
      <div className="dp-row dp-phone-chip-scroll" style={{ gap: 6 }}>
        {['All', ...allZones].map((z) => {
          const customRec = customZones.find((cz) => cz.title === z);
          return (
            <div key={z} className="dp-row" style={{ gap: 2 }}>
              <button type="button" className={`dp-btn dp-btn-sm ${zoneFilter === z ? 'dp-btn-primary' : ''}`} onClick={() => setZoneFilter(z)}>
                {z} ({z === 'All' ? lots.length : lots.filter((l) => l.payload.zone === z).length})
              </button>
              {customRec && (
                <button
                  type="button"
                  className="dp-icon-btn"
                  style={{ width: 22, height: 22 }}
                  title={`Move zone "${z}" to Trash (moves lots to Unassigned)`}
                  aria-label={`Move zone ${z} to Trash`}
                  onClick={async () => {
                    try {
                      const { trashed, affectedCount } = await softDeleteRecord(customRec.id);
                      if (!trashed) return;
                      if (zoneFilter === z) setZoneFilter('All');
                      const lotsMoved = affectedCount - 1;
                      const summary = lotsMoved ? ` and moved ${lotsMoved} ${lotsMoved === 1 ? 'lot' : 'lots'} to Unassigned` : '';
                      pushToast(`Moved zone "${z}" to Trash${summary}`, { canUndo: true });
                    } catch {
                      pushToast('Could not move the zone to Trash. Review the zone and try again.', { tone: 'warn' });
                    }
                  }}
                >
                  <Trash2 size={11} />
                </button>
              )}
            </div>
          );
        })}
        <input
          aria-label="New custom zone"
          enterKeyHint="done"
          className="dp-input"
          style={{ width: 150, padding: '3px 8px', fontSize: '0.8rem' }}
          placeholder="+ Custom zone…"
          value={newZoneName}
          onChange={(e) => setNewZoneName(e.target.value)}
          onKeyDown={async (e) => {
            if (e.key === 'Enter' && newZoneName.trim()) {
              await createRecord('pantry_zone', newZoneName.trim(), {});
              setNewZoneName('');
              pushToast('Created custom storage zone');
            }
          }}
        />
      </div>

      {/* Easy Sort & Filter Bar for Pantry */}
      <PhoneDisclosure phone={isPhone} label="Sort & filter" summary={`Showing ${visibleLots.length} of ${lots.length}`}>
      <SortFilterBar
        search={pantrySearch}
        onSearchChange={setPantrySearch}
        searchPlaceholder="Search ingredients, shelves, barcodes…"
        sortBy={pantrySortBy}
        onSortByChange={(v) => setPantrySortBy(v as typeof pantrySortBy)}
        sortOptions={[
          { value: 'expiry', label: 'Best-By / Expiry' },
          { value: 'name', label: 'Name (A–Z)' },
          { value: 'qty', label: 'Quantity' },
          { value: 'zone', label: 'Storage Zone' },
        ]}
        sortDir={pantrySortDir}
        onSortDirToggle={() => setPantrySortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
        chips={[
          { value: 'all', label: 'All Lots' },
          { value: 'expiring', label: '⚠️ Use Soon / Expired' },
          { value: 'low_stock', label: '📉 Below Par Level' },
        ]}
        activeChip={freshFilter}
        onChipChange={(v) => setFreshFilter(v as typeof freshFilter)}
        totalCount={lots.length}
        shownCount={visibleLots.length}
        onReset={() => {
          setPantrySearch('');
          setFreshFilter('all');
          setZoneFilter('All');
        }}
      />
      </PhoneDisclosure>

      {/* Pantry Lots Grid */}
      <div className="dp-stack">
        {visibleLots.map((lot) => {
          const fresh = freshnessById.get(lot.id)!;
          const badgeColor =
            fresh.status === 'Expired'
              ? 'var(--dp-danger)'
              : fresh.status === 'Expires Today' || fresh.status === 'Use Soon'
                ? 'var(--dp-warn)'
                : 'var(--dp-ok)';
          return (
            <div key={lot.id} className="dp-card dp-between" style={{ padding: 12 }}>
              <div>
                <strong>
                  {lot.payload.isLeftover ? '🍱 ' : ''}
                  {lot.payload.ingredientName}
                </strong>
                <div className="dp-row" style={{ marginTop: 4 }}>
                  <span className="dp-pill" style={{ borderColor: badgeColor, color: badgeColor }}>
                    {fresh.status}
                    {fresh.daysLeft !== null ? ` (${fresh.daysLeft}d)` : ''}
                    {lot.payload.expirationDateKind === 'estimated'
                      ? ' · Est.'
                      : lot.payload.expirationDateKind === 'manufacturer_exp'
                        ? ' · Mfr Exp'
                        : lot.payload.expirationDateKind === 'best_by'
                          ? ' · Best By'
                          : lot.payload.expirationDateKind === 'use_by'
                            ? ' · Use By'
                            : ''}
                  </span>
                  <span className="dp-pill">{lot.payload.zone}{lot.payload.shelfBin ? ` · ${lot.payload.shelfBin}` : ''}</span>
                  {lot.payload.retailer && <span className="dp-pill">{lot.payload.retailer}</span>}
                  {lot.payload.purchasePriceCents ? (
                    <span className="dp-pill">${(lot.payload.purchasePriceCents / 100).toFixed(2)}</span>
                  ) : null}
                  {lot.payload.parLevel ? <span className="dp-pill">Par: {lot.payload.parLevel}</span> : null}
                  {lot.payload.reservedQty ? <span className="dp-pill">Reserved: {lot.payload.reservedQty}</span> : null}
                </div>
              </div>
              <div className="dp-row">
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  aria-label={`Use one ${lot.payload.unit || 'item'} of ${lot.payload.ingredientName}`}
                  onClick={async () => {
                    const nextQty = Math.max(0, Number((lot.payload.quantity - 1).toFixed(2)));
                    await updateRecord<PantryLotPayload>(lot.id, (c) => ({
                      ...c,
                      payload: {
                        ...c.payload,
                        quantity: Math.max(0, Number((c.payload.quantity - 1).toFixed(2))),
                        consumedHistory: [
                          ...(c.payload.consumedHistory ?? []),
                          { date: logicalToday, qty: Math.min(1, c.payload.quantity), source: 'manual' },
                        ],
                      },
                    }));
                    if (nextQty <= (lot.payload.parLevel ?? 0)) {
                      void evaluateAutomations(nextQty <= 0 ? 'pantry_staple_zero' : 'inventory_low', {
                        subjectName: lot.payload.ingredientName || lot.title,
                        numericValue: nextQty,
                        category: lot.payload.zone,
                        todayIso: logicalToday,
                      });
                    }
                  }}
                >
                  −
                </button>
                <strong style={{ minWidth: 68, textAlign: 'center' }}>
                  {lot.payload.quantity} {lot.payload.unit}
                </strong>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  aria-label={`Add one ${lot.payload.unit || 'item'} of ${lot.payload.ingredientName}`}
                  onClick={() =>
                    void updateRecord<PantryLotPayload>(lot.id, (c) => ({
                      ...c,
                      payload: { ...c.payload, quantity: Number((c.payload.quantity + 1).toFixed(2)) },
                    }))
                  }
                >
                  +
                </button>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  title="Freeze or Thaw lot"
                  onClick={() => {
                    const isFrozen = lot.payload.zone === 'Freezer';
                    void updateRecord<PantryLotPayload>(lot.id, (c) => ({
                      ...c,
                      payload: {
                        ...c.payload,
                        zone: isFrozen ? 'Fridge' : 'Freezer',
                        freezeDate: isFrozen ? c.payload.freezeDate : logicalToday,
                        thawDate: isFrozen ? logicalToday : c.payload.thawDate,
                        eatByDate: isFrozen ? addDaysIso(logicalToday, 3) : addDaysIso(logicalToday, 90),
                      },
                    }));
                    pushToast(isFrozen ? `Thawed "${lot.payload.ingredientName}" → Fridge` : `Froze "${lot.payload.ingredientName}" → Freezer`);
                  }}
                >
                  <Snowflake size={13} /> {lot.payload.zone === 'Freezer' ? 'Thaw' : 'Freeze'}
                </button>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={() => {
                    void updateRecord<PantryLotPayload>(lot.id, (c) => ({
                      ...c,
                      payload: {
                        ...c.payload,
                        quantity: 0,
                        wasteLog: [...(c.payload.wasteLog ?? []), { date: logicalToday, qty: c.payload.quantity, reason: 'Spoiled/Wasted' }],
                      },
                    }));
                    pushToast(`Logged waste for "${lot.payload.ingredientName}"`, { canUndo: true });
                  }}
                >
                  Spoiled
                </button>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  title="Add to Grocery List"
                  onClick={async () => {
                    const addQty = Math.max(1, (lot.payload.parLevel || 1) - lot.payload.quantity || 1);
                    const aisle = inferAisle(lot.payload.ingredientName);
                    await createRecord<GroceryItemPayload>('grocery_item', lot.payload.ingredientName, {
                      canonicalName: lot.payload.canonicalName || canonicalizeIngredientName(lot.payload.ingredientName),
                      quantity: addQty,
                      unit: lot.payload.unit || 'item',
                      aisle,
                      store: lot.payload.retailer || 'Local Market',
                      checked: false,
                      boughtQty: addQty,
                      targetZone: lot.payload.zone || 'Dry Pantry',
                      sourceLabel: 'Pantry Restock',
                    });
                    pushToast(`Added "${lot.payload.ingredientName}" to Grocery List`, { canUndo: true });
                  }}
                >
                  <ShoppingCart size={12} /> + Grocery
                </button>
                <button
                  type="button"
                  className="dp-icon-btn"
                  title="Edit pantry lot"
                  aria-label={`Edit ${lot.payload.ingredientName}`}
                  onClick={() =>
                    openLotEditor({
                      id: lot.id,
                      ingredientName: lot.payload.ingredientName,
                      quantity: lot.payload.quantity,
                      unit: lot.payload.unit || 'item',
                      zone: lot.payload.zone || 'Dry Pantry',
                      shelfBin: lot.payload.shelfBin || '',
                      bestByDate: lot.payload.bestByDate || '',
                      parLevel: lot.payload.parLevel || 0,
                      barcode: lot.payload.barcode || '',
                    })
                  }
                >
                  <Edit3 size={14} />
                </button>
                <button type="button" className="dp-icon-btn" aria-label={`Move ${lot.payload.ingredientName} to Trash`} onClick={() => void trashWithFeedback(lot.id, pushToast)}>
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <ProtectedDialog open={Boolean(editingLot)} onClose={() => setEditingLot(null)} title="Edit Pantry Lot"
        dirty={Boolean(editingLot) && JSON.stringify(editingLot) !== lotOriginal.current} discardTitle="Discard changes to this item?"
        footer={(close) => <DialogActions formId="dp-pantry-edit-form" onCancel={close} saveLabel="Save Lot" saveDisabled={!editingLot?.ingredientName.trim() || Boolean(qtyInvalid.editQty || qtyInvalid.editPar)} />}>
        {editingLot && (
          <form
            id="dp-pantry-edit-form"
            className="dp-stack"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!editingLot.ingredientName.trim() || qtyInvalid.editQty || qtyInvalid.editPar) return;
              await updateRecord<PantryLotPayload>(editingLot.id, (c) => ({
                ...c,
                title: editingLot.ingredientName.trim(),
                category: editingLot.zone.trim() || 'Dry Pantry',
                payload: {
                  ...c.payload,
                  ingredientName: editingLot.ingredientName.trim(),
                  canonicalName: canonicalizeIngredientName(editingLot.ingredientName),
                  quantity: Math.max(0, editingLot.quantity),
                  unit: editingLot.unit.trim() || 'item',
                  zone: editingLot.zone.trim() || 'Dry Pantry',
                  shelfBin: editingLot.shelfBin.trim() || undefined,
                  bestByDate: editingLot.bestByDate || undefined,
                  parLevel: editingLot.parLevel > 0 ? editingLot.parLevel : undefined,
                  barcode: editingLot.barcode.trim() || undefined,
                },
              }));
              setEditingLot(null);
              pushToast('Updated pantry lot', { canUndo: true });
            }}
          >
            <input aria-label="Ingredient name" className="dp-input" value={editingLot.ingredientName} onChange={(e) => setEditingLot({ ...editingLot, ingredientName: e.target.value })} placeholder="Ingredient name" />
            <div className="dp-row">
              <DecimalInput className="dp-field-inline dp-field-xs" label="Qty" min={0} max={100000} value={editingLot.quantity}
                onCommit={(next) => { if (next !== null) setEditingLot((cur) => (cur ? { ...cur, quantity: next } : cur)); }} onValidityChange={markQty('editQty')} />
              <SuggestInput suggestions={['item', 'cup', 'tbsp', 'tsp', 'oz', 'lb', 'g', 'kg', 'ml', 'L', 'can', 'box', 'bag', 'bunch', 'pack', 'bottle']} aria-label="Unit" className="dp-input" style={{ width: 100 }} value={editingLot.unit} onChange={(e) => setEditingLot({ ...editingLot, unit: e.target.value })} placeholder="unit" />
              <SuggestInput suggestions={allZones} aria-label="Storage zone" className="dp-input" style={{ flex: 1 }} value={editingLot.zone} onChange={(e) => setEditingLot({ ...editingLot, zone: e.target.value })} placeholder="Storage zone" />
            </div>
            <div className="dp-row">
              <label className="dp-row" style={{ gap: 4 }}>
                <span className="dp-muted">Best-By:</span>
                <input type="date" className="dp-input" style={{ width: 'auto' }} value={editingLot.bestByDate} onChange={(e) => setEditingLot({ ...editingLot, bestByDate: e.target.value })} />
              </label>
              <input aria-label="Shelf or bin" className="dp-input" style={{ flex: 1 }} value={editingLot.shelfBin} onChange={(e) => setEditingLot({ ...editingLot, shelfBin: e.target.value })} placeholder="Shelf / Bin #" />
              <DecimalInput className="dp-field-inline dp-field-xs" label="Par" allowEmpty min={0} max={100000} value={editingLot.parLevel > 0 ? editingLot.parLevel : null}
                onCommit={(next) => setEditingLot((cur) => (cur ? { ...cur, parLevel: next ?? 0 } : cur))} onValidityChange={markQty('editPar')} />
            </div>
            <input aria-label="Barcode or UPC" inputMode="numeric" className="dp-input" value={editingLot.barcode} onChange={(e) => setEditingLot({ ...editingLot, barcode: e.target.value })} placeholder="Barcode / UPC (optional)" />
          </form>
        )}
      </ProtectedDialog>
    </div>
  );
};
