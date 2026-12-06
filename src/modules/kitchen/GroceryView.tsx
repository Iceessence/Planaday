import { useViewFormGuard, useViewActionGuard } from '../../components/Common/viewSafety';
import React, { useMemo, useRef, useState } from 'react';
import { CheckCheck, Edit3, Plus, Receipt, ScanLine, ShoppingCart, Trash2 } from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { createRecord, softDeleteRecord, updateRecord } from '../../core/repository';
import {
  canonicalizeIngredientName,
  generateNetGroceryItems,
  inferAisle,
  reconcileFinishedShopping,
} from '../../core/kitchenActions';
import { SortFilterBar } from '../../components/Common/SortFilterBar';
import { CurrencyInput, DecimalInput } from '../../components/Common/Fields';
import { DialogActions, PhoneDisclosure, PhoneFab, PhoneFormSheet, ProtectedDialog, usePhoneMode } from '../../components/Common/PhoneLayout';
import type { GroceryItemPayload, LifeRecord } from '../../core/types';

const STORES = ['All Stores', 'Local Market', 'Costco', 'Farmers Market', 'Hardware / Home'];

export const GroceryView: React.FC = () => {
  const { settings, records, logicalToday, pushToast, openReceiptScanner } = useApp();
  const guardForm = useViewFormGuard(message => pushToast(message, { tone: 'warn' }));
  const guardAction = useViewActionGuard(message => pushToast(message, { tone: 'warn' }));
  const isPhone = usePhoneMode();
  const [addOpen, setAddOpen] = useState(false);
  // Prompt 2.2: a quantity field that holds an invalid draft blocks its form's Save.
  const [qtyInvalid, setQtyInvalid] = useState<Record<string, boolean>>({});
  const markQty = (field: string) => (ok: boolean) => setQtyInvalid(prev => (prev[field] === !ok ? prev : { ...prev, [field]: !ok }));
  const [storeFilter, setStoreFilter] = useState('All Stores');
  const [grocSearch, setGrocSearch] = useState('');
  const [grocStatusFilter, setGrocStatusFilter] = useState<'all' | 'unchecked' | 'checked'>('all');
  const [grocSortBy, setGrocSortBy] = useState<'aisle' | 'name' | 'qty'>('aisle');
  const [grocSortDir, setGrocSortDir] = useState<'asc' | 'desc'>('asc');
  const [newItemName, setNewItemName] = useState('');
  const [newItemQty, setNewItemQty] = useState(1);
  const [newItemUnit, setNewItemUnit] = useState('item');
  const [newItemStore, setNewItemStore] = useState('Local Market');
  const [logExpenseOnCheckout, setLogExpenseOnCheckout] = useState(true);
  const [editingItem, setEditingItem] = useState<{
    id: string;
    title: string;
    quantity: number;
    unit: string;
    aisle: string;
    store: string;
  } | null>(null);
  const editOriginal = useRef('');
  const openEditor = (value: NonNullable<typeof editingItem>) => { editOriginal.current = JSON.stringify(value); setEditingItem(value); };

  const allActiveItems = useMemo(
    () =>
      records.filter((r) => r.type === 'grocery_item' && r.status === 'active') as Array<
        LifeRecord<GroceryItemPayload>
      >,
    [records]
  );

  const storeOptions = useMemo(() => Array.from(new Set([...STORES, ...allActiveItems.map(i => i.payload.store).filter(Boolean)])), [allActiveItems]);
  const items = useMemo(() => {
    const q = grocSearch.trim().toLowerCase();
    const list = allActiveItems.filter((i) => {
      if (storeFilter !== 'All Stores' && i.payload.store !== storeFilter) return false;
      if (grocStatusFilter === 'unchecked' && i.payload.checked) return false;
      if (grocStatusFilter === 'checked' && !i.payload.checked) return false;
      if (q) {
        const hay = `${i.title} ${i.payload.aisle ?? ''} ${i.payload.store ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const dir = grocSortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (grocSortBy === 'name') return a.title.localeCompare(b.title) * dir;
      if (grocSortBy === 'qty') return ((a.payload.quantity || 0) - (b.payload.quantity || 0)) * dir;
      return (a.payload.aisle || 'Pantry').localeCompare(b.payload.aisle || 'Pantry') * dir || a.title.localeCompare(b.title);
    });
  }, [allActiveItems, storeFilter, grocSearch, grocStatusFilter, grocSortBy, grocSortDir]);

  // Group by aisle sorted according to user direction
  const groupedByAisle = useMemo(() => {
    const map = new Map<string, Array<LifeRecord<GroceryItemPayload>>>();
    for (const item of items) {
      const aisle = item.payload.aisle || 'Pantry';
      const arr = map.get(aisle) ?? [];
      arr.push(item);
      map.set(aisle, arr);
    }
    const dir = grocSortDir === 'asc' ? 1 : -1;
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]) * dir);
  }, [items, grocSortDir]);

  const checkedCount = items.filter((i) => i.payload.checked).length;
  const cartEstimatedTotal = useMemo(
    () =>
      items
        .filter((i) => i.payload.checked && typeof i.payload.price === 'number' && Number.isFinite(i.payload.price))
        .reduce((sum, i) => sum + Number(i.payload.price || 0), 0),
    [items]
  );

  return (
    <div className="dp-paper-sheet dp-stack" data-paper={settings.paperMaterial} style={{ padding: 'var(--dp-space-5)' }}>
      <div className="dp-between">
        <div>
          <h2>
            <ShoppingCart size={20} style={{ verticalAlign: '-3px' }} /> Smart Aisle-Sorted Grocery List
          </h2>
          <p className="dp-muted" style={{ margin: '4px 0 0', fontSize: '0.85rem' }}>
            Multi-store filtering · Deduplicated net quantities · 1-Click Finished Shopping reconciliation to Pantry
          </p>
        </div>
        <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
          <button
            type="button"
            className="dp-btn dp-btn-primary dp-btn-sm"
            onClick={() => openReceiptScanner({ tab: 'scan' })}
          >
            <ScanLine size={14} /> Scan Receipt
          </button>
          <button
            type="button"
            className="dp-btn dp-btn-sm"
            onClick={() => openReceiptScanner({ tab: 'library' })}
          >
            <Receipt size={14} /> Receipts
          </button>
          <button
            type="button"
            className="dp-btn dp-btn-sm"
            onClick={guardAction('action-1', async () => {
              const n = await generateNetGroceryItems({
                includeParDrops: true,
                includeChoreSupplies: true,
                todayIso: logicalToday,
              });
              pushToast(`Added ${n} par-level & chore supply item(s)`);
            })}
          >
            + Par Drops & Chore Supplies
          </button>
          <button
            type="button"
            className="dp-btn dp-btn-primary"
            disabled={checkedCount === 0}
            onClick={guardAction('action-2', async () => {
              const res = await reconcileFinishedShopping({
                todayIso: logicalToday,
                createExpense: logExpenseOnCheckout,
                itemIds: items.filter(i => i.payload.checked).map(i => i.id),
              });
              pushToast(
                `Finished Shopping! Added ${res.lotsCreated} lot(s) to Pantry${res.totalSpent > 0 ? ` ($${res.totalSpent.toFixed(2)} logged)` : ''}`,
                { canUndo: true }
              );
            })}
          >
            <CheckCheck size={15} /> Finish Checked ({checkedCount}
            {cartEstimatedTotal > 0 ? ` · $${cartEstimatedTotal.toFixed(2)}` : ''}) → Pantry
          </button>
        </div>
      </div>

      {/* Add Item + Store Filter. Prompt 2.2: a sheet behind the Add item button on a phone. */}
      {isPhone && <PhoneFab label="Add item" showLabel action="shopping.add" onClick={() => setAddOpen(true)} />}
      <PhoneFormSheet phone={isPhone} open={addOpen} onClose={() => setAddOpen(false)} title="Add grocery item"
        dirty={Boolean(newItemName.trim())} discardTitle="Discard this item?"
        onDiscard={() => setNewItemName('')}
        footer={(close) => <DialogActions formId="dp-grocery-add-form" onCancel={close} saveLabel="Add item" saveDisabled={!newItemName.trim() || Boolean(qtyInvalid.newQty)} />}>
      <form
        id="dp-grocery-add-form" data-action="shopping.add"
        className={isPhone ? 'dp-stack' : 'dp-row'}
        onSubmit={guardForm('form-1', async (e) => {
          e.preventDefault();
          if (!newItemName.trim() || qtyInvalid.newQty) return;
          if (!Number.isFinite(newItemQty) || newItemQty <= 0) { pushToast('Enter a positive quantity.', { tone: 'warn' }); return; }
          const aisle = inferAisle(newItemName);
          await createRecord<GroceryItemPayload>('grocery_item', newItemName.trim(), {
            canonicalName: canonicalizeIngredientName(newItemName),
            quantity: newItemQty,
            unit: newItemUnit,
            aisle,
            store: newItemStore,
            checked: false,
            boughtQty: newItemQty,
            targetZone: aisle === 'Produce' || aisle === 'Dairy & Eggs' ? 'Fridge' : 'Dry Pantry',
          });
          setNewItemName('');
          setAddOpen(false);
          pushToast('Added to grocery list', { canUndo: true });
        })}
      >
        <input aria-label="Grocery item" enterKeyHint="next" className="dp-input" style={{ flex: 2 }} placeholder="Add grocery item…" value={newItemName} onChange={(e) => setNewItemName(e.target.value)} />
        <DecimalInput className="dp-field-inline dp-field-xs" label="Qty" min={0.25} max={100000} value={newItemQty}
          onCommit={(next) => { if (next !== null) setNewItemQty(next); }} onValidityChange={markQty('newQty')} />
        <input list="dp-groc-units" className="dp-input" style={{ width: 92 }} value={newItemUnit} onChange={(e) => setNewItemUnit(e.target.value)} placeholder="unit…" aria-label="Grocery unit" />
        <datalist id="dp-groc-units">
          {['item', 'pack', 'bag', 'box', 'can', 'bottle', 'bunch', 'lb', 'oz', 'kg', 'g', 'L', 'gallon', 'dozen'].map((u) => (
            <option key={u} value={u} />
          ))}
        </datalist>
        <input list="dp-groc-stores" aria-label="Store" className="dp-input" style={{ width: 145 }} value={newItemStore} onChange={(e) => setNewItemStore(e.target.value)} placeholder="Store (pick or type)…" />
        <datalist id="dp-groc-stores">
          {storeOptions.slice(1).map((s) => <option key={s} value={s} />)}
        </datalist>
        {!isPhone && (
        <button type="submit" className="dp-btn dp-btn-primary" disabled={Boolean(qtyInvalid.newQty)}>
          <Plus size={14} /> Add
        </button>
        )}
      </form>
      </PhoneFormSheet>

      <div className="dp-between">
        <div className="dp-row dp-phone-chip-scroll" role="group" aria-label="Filter by store">
          {storeOptions.map((s) => (
            <button key={s} type="button" className={`dp-btn dp-btn-sm ${storeFilter === s ? 'dp-btn-primary' : ''}`} onClick={() => setStoreFilter(s)}>
              {s}
            </button>
          ))}
        </div>
        <div className="dp-row" style={{ gap: 8 }}>
          {items.length > 0 && (
            <button
              type="button"
              className="dp-btn dp-btn-sm"
              onClick={async () => {
                const target = checkedCount < items.length;
                for (const it of items) {
                  if (it.payload.checked !== target) {
                    await updateRecord<GroceryItemPayload>(it.id, (c) => ({ ...c, payload: { ...c.payload, checked: target } }), { skipUndo: true });
                  }
                }
              }}
            >
              {checkedCount < items.length ? 'Check All' : 'Uncheck All'}
            </button>
          )}
          <label className="dp-row" style={{ fontSize: '0.84rem' }}>
            <input type="checkbox" checked={logExpenseOnCheckout} onChange={(e) => setLogExpenseOnCheckout(e.target.checked)} />
            <span>Link checkout total to Finance expenses</span>
          </label>
        </div>
      </div>

      {/* Easy Sort & Filter Bar for Groceries */}
      <PhoneDisclosure phone={isPhone} label="Sort & filter" summary={`Showing ${items.length} of ${allActiveItems.length}`}>
      <SortFilterBar
        search={grocSearch}
        onSearchChange={setGrocSearch}
        searchPlaceholder="Search grocery items or aisles…"
        sortBy={grocSortBy}
        onSortByChange={(v) => setGrocSortBy(v as typeof grocSortBy)}
        sortOptions={[
          { value: 'aisle', label: 'Aisle' },
          { value: 'name', label: 'Item Name (A–Z)' },
          { value: 'qty', label: 'Quantity' },
        ]}
        sortDir={grocSortDir}
        onSortDirToggle={() => setGrocSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
        chips={[
          { value: 'all', label: 'All Items' },
          { value: 'unchecked', label: 'Still Needed' },
          { value: 'checked', label: 'In Cart ✓' },
        ]}
        activeChip={grocStatusFilter}
        onChipChange={(v) => setGrocStatusFilter(v as typeof grocStatusFilter)}
        totalCount={allActiveItems.length}
        shownCount={items.length}
        onReset={() => {
          setGrocSearch('');
          setGrocStatusFilter('all');
          setStoreFilter('All Stores');
        }}
      />
      </PhoneDisclosure>

      {groupedByAisle.length === 0 ? (
        <div className="dp-empty">
          <strong>No groceries match these filters</strong>
          <span className="dp-muted">Add items manually or generate directly from Recipes or your Weekly Meal Plan.</span>
        </div>
      ) : (
        <div className="dp-stack">
          {groupedByAisle.map(([aisle, aisleItems]) => (
            <div key={aisle} className="dp-card dp-stack" style={{ padding: 12, gap: 8 }}>
              <strong style={{ color: 'var(--dp-accent)' }}>{aisle} ({aisleItems.length})</strong>
              {aisleItems.map((item) => (
                <div key={item.id} className="dp-between" style={{ padding: '6px 0', borderTop: '1px dotted var(--dp-border)' }}>
                  <label className="dp-row" style={{ cursor: 'pointer', flex: 1 }}>
                    <input
                      type="checkbox"
                      checked={item.payload.checked}
                      onChange={(e) => { const checked = e.target.checked; void updateRecord<GroceryItemPayload>(item.id, c => ({ ...c, payload: { ...c.payload, checked } })).catch(error => pushToast(String(error), { tone: 'warn' })); }}
                    />
                    <span style={{ textDecoration: item.payload.checked ? 'line-through' : undefined }}>
                      <strong>{item.payload.quantity} {item.payload.unit}</strong> {item.title}
                    </span>
                    <span className="dp-pill">{item.payload.store}</span>
                    {item.payload.fulfilledQty ? (
                      <span className="dp-pill highlight">Bought {item.payload.fulfilledQty} · {item.payload.quantity} left</span>
                    ) : null}
                    {item.payload.substitutedWith && (
                      <span className="dp-pill">Sub: {item.payload.substitutedWith}</span>
                    )}
                    {item.payload.sourceLabel && <span className="dp-muted" style={{ fontSize: '0.76rem' }}>({item.payload.sourceLabel})</span>}
                  </label>

                  <div className="dp-row" style={{ gap: 6 }}>
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm"
                      aria-label={`Decrease quantity for ${item.title}`}
                      onClick={() =>
                        void updateRecord<GroceryItemPayload>(item.id, (c) => ({
                          ...c,
                          payload: { ...c.payload, quantity: Math.max(0.5, Number(((c.payload.quantity || 1) - 1).toFixed(2))) },
                        }), { skipUndo: true })
                      }
                    >
                      −
                    </button>
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm"
                      aria-label={`Increase quantity for ${item.title}`}
                      onClick={() =>
                        void updateRecord<GroceryItemPayload>(item.id, (c) => ({
                          ...c,
                          payload: { ...c.payload, quantity: Number(((c.payload.quantity || 1) + 1).toFixed(2)) },
                        }), { skipUndo: true })
                      }
                    >
                      +
                    </button>
                    {/* Prompt 2.2: the price is saved once when the field is left, never on each keystroke. Empty clears it. */}
                    <CurrencyInput className="dp-field-compact" label={`Price for ${item.title}`} hideLabel allowEmpty min={0} max={1_000_000}
                      placeholder="price" value={typeof item.payload.price === 'number' ? item.payload.price : null}
                      onCommit={(next) => { const price = next ?? undefined; void updateRecord<GroceryItemPayload>(item.id, c => ({ ...c, payload: { ...c.payload, price } }), { skipUndo: true }).catch(error => pushToast(String(error), { tone: 'warn' })); }} />
                    <input
                      aria-label={`Expiry date for ${item.title}`}
                      type="date"
                      className="dp-input"
                      style={{ width: 130, padding: '3px 6px', fontSize: '0.8rem' }}
                      value={item.payload.expiryDate ?? ''}
                      onChange={(e) => { const expiryDate = e.target.value; void updateRecord<GroceryItemPayload>(item.id, c => ({ ...c, payload: { ...c.payload, expiryDate } }), { skipUndo: true }).catch(error => pushToast(String(error), { tone: 'warn' })); }}
                    />
                    <button
                      type="button"
                      className="dp-icon-btn"
                      title="Edit grocery item"
                      aria-label={`Edit ${item.title}`}
                      onClick={() =>
                        openEditor({
                          id: item.id,
                          title: item.title,
                          quantity: item.payload.quantity || 1,
                          unit: item.payload.unit || 'item',
                          aisle: item.payload.aisle || 'Pantry',
                          store: item.payload.store || 'Local Market',
                        })
                      }
                    >
                      <Edit3 size={14} />
                    </button>
                    <button type="button" className="dp-icon-btn" aria-label={`Delete ${item.title}`} title="Delete grocery item" onClick={() => void softDeleteRecord(item.id)}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      <ProtectedDialog open={Boolean(editingItem)} onClose={() => setEditingItem(null)} title="Edit Grocery Item"
        dirty={Boolean(editingItem) && JSON.stringify(editingItem) !== editOriginal.current} discardTitle="Discard changes to this item?"
        footer={(close) => <DialogActions formId="dp-grocery-edit-form" onCancel={close} saveLabel="Save Item" saveDisabled={!editingItem?.title.trim() || Boolean(qtyInvalid.editQty)} />}>
        {editingItem && (
          <form
            id="dp-grocery-edit-form"
            className="dp-stack"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!editingItem.title.trim() || qtyInvalid.editQty) return;
              await updateRecord<GroceryItemPayload>(editingItem.id, (c) => ({
                ...c,
                title: editingItem.title.trim(),
                payload: {
                  ...c.payload,
                  canonicalName: canonicalizeIngredientName(editingItem.title),
                  quantity: Math.max(0.25, editingItem.quantity),
                  unit: editingItem.unit.trim() || 'item',
                  aisle: editingItem.aisle.trim() || inferAisle(editingItem.title),
                  store: editingItem.store.trim() || 'Local Market',
                },
              }));
              setEditingItem(null);
              pushToast('Updated grocery item', { canUndo: true });
            }}
          >
            <input aria-label="Item name" className="dp-input" value={editingItem.title} onChange={(e) => setEditingItem({ ...editingItem, title: e.target.value })} placeholder="Item name" />
            <div className="dp-row">
              <DecimalInput className="dp-field-inline dp-field-xs" label="Qty" min={0.25} max={100000} value={editingItem.quantity}
                onCommit={(next) => { if (next !== null) setEditingItem(prev => (prev ? { ...prev, quantity: next } : prev)); }} onValidityChange={markQty('editQty')} />
              <input aria-label="Unit" list="dp-groc-units" className="dp-input" style={{ width: 100 }} value={editingItem.unit} onChange={(e) => setEditingItem({ ...editingItem, unit: e.target.value })} placeholder="unit" />
              <input aria-label="Store" list="dp-groc-stores" className="dp-input" style={{ flex: 1 }} value={editingItem.store} onChange={(e) => setEditingItem({ ...editingItem, store: e.target.value })} placeholder="Store" />
            </div>
            <input aria-label="Aisle" className="dp-input" value={editingItem.aisle} onChange={(e) => setEditingItem({ ...editingItem, aisle: e.target.value })} placeholder="Aisle (Produce, Dairy & Eggs, Pantry…)" />
          </form>
        )}
      </ProtectedDialog>
    </div>
  );
};
