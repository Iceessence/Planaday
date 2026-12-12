import { requireViewText, useViewFormGuard, useViewActionGuard } from '../../components/Common/viewSafety';
import React, { useMemo, useRef, useState } from 'react';
import { CheckCheck, Edit3, ListPlus, Plus, Receipt, ScanLine, Search, ShoppingCart, SlidersHorizontal, Trash2, Wallet } from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { createRecord, softDeleteRecord, updateRecord } from '../../core/repository';
import {
  canonicalizeIngredientName,
  generateNetGroceryItems,
  inferAisle,
  reconcileFinishedShopping,
} from '../../core/kitchenActions';
import { SortFilterBar } from '../../components/Common/SortFilterBar';
import { CurrencyInput, DecimalInput, SuggestInput } from '../../components/Common/Fields';
import { DialogActions, PhoneDisclosure, PhoneFab, PhoneFormSheet, ProtectedDialog, usePhoneMode } from '../../components/Common/PhoneLayout';
import type { GroceryItemPayload, LifeRecord } from '../../core/types';
import { ModalDialog } from '../../components/Common/ModalDialog';
import { useModuleSettingsEntry } from '../../components/Common/ModuleSettingsAccess';
import {
  menuEntriesFor, PhoneDetailSheet, PhoneEmpty, PhoneItemRow, PhoneSearchButton, PhoneSearchField, PhoneSection, PhoneToolbar,
  PhoneToolbarButton, SurfaceActionProxy, useModuleSurface, type SurfaceHandler,
} from '../../components/Common/PhoneKit';

const STORES = ['All Stores', 'Local Market', 'Costco', 'Farmers Market', 'Hardware / Home'];

export const GroceryView: React.FC = () => {
  const { settings, records, logicalToday, pushToast, openReceiptScanner } = useApp();
  const guardForm = useViewFormGuard(message => pushToast(message, { tone: 'warn' }));
  const guardAction = useViewActionGuard(message => pushToast(message, { tone: 'warn' }));
  const trashItem = (id: string) => guardAction(`trash-${id}`, async () => {
    const { trashed } = await softDeleteRecord(id);
    if (!trashed) throw new Error('This grocery item is no longer available to move to Trash.');
    setPhoneItemId(current => current === id ? null : current);
    pushToast(`Moved "${trashed.title}" to Trash`, { canUndo: true });
  });
  const isPhone = usePhoneMode();
  // Prompt 2.4 (UX-24-G2): the Phone screen's own state and the user's Module customization for it.
  const surface = useModuleSurface('shopping');
  const settingsEntry = useModuleSettingsEntry('shopping');
  const [phoneItemId, setPhoneItemId] = useState<string | null>(null);
  const [phoneSearchOpen, setPhoneSearchOpen] = useState(false);
  const [phoneFiltersOpen, setPhoneFiltersOpen] = useState(false);
  const [phoneQuick, setPhoneQuick] = useState('');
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

  // Shared by every layout: the Add item form, the Sort & filter bar and the item editor.
  const addItemSheet = (
    <PhoneFormSheet phone={isPhone} open={addOpen} onClose={() => setAddOpen(false)} title="Add grocery item"
      dirty={Boolean(newItemName.trim())} discardTitle="Discard this item?"
      onDiscard={() => setNewItemName('')}
      footer={(close) => <DialogActions formId="dp-grocery-add-form" onCancel={close} saveLabel="Add item" saveDisabled={!newItemName.trim() || Boolean(qtyInvalid.newQty)} />}>
    <form
      id="dp-grocery-add-form" data-action="shopping.add"
      className={isPhone ? 'dp-stack' : 'dp-row'}
      onSubmit={guardForm('form-1', async (e) => {
        e.preventDefault();
        requireViewText(e.currentTarget, 'newItemName', 'Enter a grocery item.');
        if (qtyInvalid.newQty) return;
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
      <input aria-label="Grocery item" enterKeyHint="next" className="dp-input" style={{ flex: 2 }} placeholder="Add grocery item…" name="newItemName" aria-required="true" value={newItemName} onChange={(e) => setNewItemName(e.target.value)} />
      <DecimalInput className="dp-field-inline dp-field-xs" label="Qty" min={0.25} max={100000} value={newItemQty}
        onCommit={(next) => { if (next !== null) setNewItemQty(next); }} onValidityChange={markQty('newQty')} />
      <SuggestInput suggestions={['item', 'pack', 'bag', 'box', 'can', 'bottle', 'bunch', 'lb', 'oz', 'kg', 'g', 'L', 'gallon', 'dozen']} className="dp-input" style={{ width: 92 }} value={newItemUnit} onChange={(e) => setNewItemUnit(e.target.value)} placeholder="unit…" aria-label="Grocery unit" />
      <SuggestInput suggestions={storeOptions.slice(1)} aria-label="Store" className="dp-input" style={{ width: 145 }} value={newItemStore} onChange={(e) => setNewItemStore(e.target.value)} placeholder="Store (pick or type)…" />
      {!isPhone && (
      <button type="submit" className="dp-btn dp-btn-primary" disabled={Boolean(qtyInvalid.newQty)}>
        <Plus size={14} /> Add
      </button>
      )}
    </form>
    </PhoneFormSheet>
  );
  const grocerySortBar = (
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
  );
  const itemEditDialog = (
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
            <SuggestInput aria-label="Unit" suggestions={['item', 'pack', 'bag', 'box', 'can', 'bottle', 'bunch', 'lb', 'oz', 'kg', 'g', 'L', 'gallon', 'dozen']} className="dp-input" style={{ width: 100 }} value={editingItem.unit} onChange={(e) => setEditingItem({ ...editingItem, unit: e.target.value })} placeholder="unit" />
            <SuggestInput aria-label="Store" suggestions={storeOptions.slice(1)} className="dp-input" style={{ flex: 1 }} value={editingItem.store} onChange={(e) => setEditingItem({ ...editingItem, store: e.target.value })} placeholder="Store" />
          </div>
          <input aria-label="Aisle" className="dp-input" value={editingItem.aisle} onChange={(e) => setEditingItem({ ...editingItem, aisle: e.target.value })} placeholder="Aisle (Produce, Dairy & Eggs, Pantry…)" />
        </form>
      )}
    </ProtectedDialog>
  );

  // Prompt 2.4 (UX-24-G2): Shopping on a phone, built for the store: what is still needed by aisle, one tap to put it in
  // the cart, the cart at the bottom with Finish shopping, and each item's quantity, price and expiry in a focused sheet.
  const setChecked = (item: LifeRecord<GroceryItemPayload>, checked: boolean) =>
    void updateRecord<GroceryItemPayload>(item.id, c => ({ ...c, payload: { ...c.payload, checked } })).catch(error => pushToast(String(error), { tone: 'warn' }));
  const stepQuantity = (item: LifeRecord<GroceryItemPayload>, delta: 1 | -1) => void updateRecord<GroceryItemPayload>(item.id, (c) => ({
    ...c,
    payload: { ...c.payload, quantity: delta > 0 ? Number(((c.payload.quantity || 1) + 1).toFixed(2)) : Math.max(0.5, Number(((c.payload.quantity || 1) - 1).toFixed(2))) },
  }), { skipUndo: true });
  const finishShopping = async () => {
    const res = await reconcileFinishedShopping({ todayIso: logicalToday, createExpense: logExpenseOnCheckout, itemIds: items.filter(i => i.payload.checked).map(i => i.id) });
    pushToast(`Finished Shopping! Added ${res.lotsCreated} lot(s) to Pantry${res.totalSpent > 0 ? ` ($${res.totalSpent.toFixed(2)} logged)` : ''}`, { canUndo: true });
  };
  const addParDrops = async () => {
    const n = await generateNetGroceryItems({ includeParDrops: true, includeChoreSupplies: true, todayIso: logicalToday });
    pushToast(`Added ${n} par-level & chore supply item(s)`);
  };
  const toggleAll = async () => {
    const target = checkedCount < items.length;
    for (const it of items) {
      if (it.payload.checked !== target) await updateRecord<GroceryItemPayload>(it.id, (c) => ({ ...c, payload: { ...c.payload, checked: target } }), { skipUndo: true });
    }
  };
  const quickAddItem = async () => {
    const name = phoneQuick.trim();
    if (!name) return;
    const aisle = inferAisle(name);
    await createRecord<GroceryItemPayload>('grocery_item', name, {
      canonicalName: canonicalizeIngredientName(name), quantity: 1, unit: 'item', aisle,
      store: storeFilter !== 'All Stores' ? storeFilter : newItemStore, checked: false, boughtQty: 1,
      targetZone: aisle === 'Produce' || aisle === 'Dairy & Eggs' ? 'Fridge' : 'Dry Pantry',
    });
    setPhoneQuick('');
    pushToast(`Added ${name} to ${aisle}`, { canUndo: true });
  };

  const renderPhoneShopping = () => {
    const needed = items.filter(i => !i.payload.checked);
    const inCart = items.filter(i => i.payload.checked);
    const aisles = Array.from(needed.reduce((map, item) => {
      const aisle = item.payload.aisle || 'Pantry';
      map.set(aisle, [...(map.get(aisle) ?? []), item]);
      return map;
    }, new Map<string, Array<LifeRecord<GroceryItemPayload>>>()).entries()).sort((a, b) => a[0].localeCompare(b[0]) * (grocSortDir === 'asc' ? 1 : -1));
    const detail = phoneItemId ? allActiveItems.find(i => i.id === phoneItemId) ?? null : null;
    const createPlacement = surface.placement('shopping.action.create');
    const searching = Boolean(grocSearch.trim());
    const money = (value: number) => `$${value.toFixed(2)}`;
    const neededByStore = (store: string) => allActiveItems.filter(i => !i.payload.checked && (store === 'All Stores' || i.payload.store === store)).length;

    const row = (item: LifeRecord<GroceryItemPayload>) => (
      <PhoneItemRow key={item.id} testId={`phone-grocery-${item.id}`} title={item.title} done={item.payload.checked}
        check={{ done: item.payload.checked, label: item.payload.checked ? `Take ${item.title} out of the cart` : `Put ${item.title} in the cart`, onToggle: () => setChecked(item, !item.payload.checked) }}
        facts={[
          `${item.payload.quantity} ${item.payload.unit}`,
          storeFilter === 'All Stores' ? item.payload.store : null,
          typeof item.payload.price === 'number' ? money(item.payload.price) : null,
          item.payload.fulfilledQty ? `Bought ${item.payload.fulfilledQty}` : null,
          item.payload.substitutedWith ? `Instead: ${item.payload.substitutedWith}` : null,
          item.payload.sourceLabel || null,
        ]}
        onOpen={() => setPhoneItemId(item.id)} openLabel={`Open ${item.title}`} />
    );
    const handlers: Record<string, SurfaceHandler | undefined> = {
      'shopping.action.create': { icon: <Plus size={18} />, onSelect: () => setAddOpen(true) },
      'shopping.action.search': { icon: <Search size={18} />, label: phoneSearchOpen || grocSearch ? 'Close search' : 'Search the list', onSelect: () => {
        if (phoneSearchOpen || grocSearch) { setPhoneSearchOpen(false); setGrocSearch(''); } else setPhoneSearchOpen(true);
      } },
      'shopping.action.scan': { icon: <ScanLine size={18} />, description: 'Read a receipt with the camera', onSelect: () => openReceiptScanner({ tab: 'scan' }) },
      'shopping.action.parDrops': { icon: <ListPlus size={18} />, description: 'Pantry items below their par level and chore supplies', onSelect: guardAction('phone-par', addParDrops) },
    };
    const menu = [
      ...menuEntriesFor(surface, handlers),
      { id: 'shopping.receipts', label: 'Receipts', icon: <Receipt size={18} />, onSelect: () => openReceiptScanner({ tab: 'library' }) },
      ...(items.length ? [{ id: 'shopping.toggleAll', label: checkedCount < items.length ? 'Put everything in the cart' : 'Empty the cart', icon: <CheckCheck size={18} />, onSelect: () => void toggleAll() }] : []),
      { id: 'shopping.financeLink', label: 'Log the total in Finance', description: 'When you finish shopping', pressed: logExpenseOnCheckout, icon: <Wallet size={18} />, onSelect: () => setLogExpenseOnCheckout(value => !value) },
      { id: 'shopping.sortFilter', label: 'Sort & filter', description: `Showing ${items.length} of ${allActiveItems.length}`, icon: <SlidersHorizontal size={18} />, onSelect: () => setPhoneFiltersOpen(true) },
      'separator' as const,
      ...settingsEntry.actions,
      ...(settingsEntry.layoutAction ? [settingsEntry.layoutAction] : []),
    ];

    let content: React.ReactNode;
    if (allActiveItems.length === 0) content = <PhoneEmpty title="The list is empty" detail="Add what you need, or add items from recipes, the meal plan or pantry par levels." />;
    else if (items.length === 0) content = <PhoneEmpty title={searching ? `Nothing matches “${grocSearch.trim()}”` : 'Nothing here for this store'} />;
    else {
      content = (
        <>
          {aisles.length === 0 && <PhoneEmpty title="Everything is in the cart" detail="Finish shopping to add it to the pantry." />}
          {aisles.map(([aisle, list]) => <PhoneSection key={aisle} title={aisle} count={list.length}>{list.map(row)}</PhoneSection>)}
          {inCart.length > 0 && (
            <PhoneSection title="In the cart" count={inCart.length} tone="muted"
              action={<button type="button" className="dp-btn dp-btn-primary dp-btn-sm" onClick={guardAction('phone-finish', finishShopping)}>
                <CheckCheck size={14} aria-hidden="true" /> Finish{cartEstimatedTotal > 0 ? ` · ${money(cartEstimatedTotal)}` : ''}
              </button>}>
              {inCart.map(row)}
            </PhoneSection>
          )}
        </>
      );
    }

    return (
      <div className="dp-pk-screen" data-testid="shopping-phone" data-density={surface.density}>
        <PhoneToolbar title="Shopping" menu={menu}
          status={surface.visible('shopping.section.summary')
            ? <span data-testid="shopping-phone-summary"><strong>{needed.length}</strong> to buy · {inCart.length} in the cart{cartEstimatedTotal > 0 ? ` · ${money(cartEstimatedTotal)}` : ''}</span> : null}
          actions={surface.partsIn('header').filter(element => handlers[element.id]).map(element => {
            const handler = handlers[element.id]!;
            if (element.id === 'shopping.action.search') return <PhoneSearchButton key={element.id} label="Search the list" open={phoneSearchOpen || Boolean(grocSearch)} onToggle={handler.onSelect} />;
            return <PhoneToolbarButton key={element.id} label={handler.label ?? element.label} icon={handler.icon} onClick={handler.onSelect}
              action={element.id === 'shopping.action.create' ? 'shopping.add' : undefined} />;
          })}>
          {(phoneSearchOpen || grocSearch) && (
            <PhoneSearchField label="Search the list" placeholder="Search items, aisles or stores…" value={grocSearch} onChange={setGrocSearch}
              onClose={() => { setPhoneSearchOpen(false); setGrocSearch(''); }} />
          )}
          {surface.visible('shopping.section.stores') && (
            <div className="dp-pk-chips" role="group" aria-label="Store">
              {storeOptions.map(store => (
                <button key={store} type="button" className="dp-pk-chip" aria-pressed={storeFilter === store} onClick={() => setStoreFilter(store)}>
                  <strong>{store === 'All Stores' ? 'All stores' : store}</strong><small>{neededByStore(store)} to buy</small>
                </button>
              ))}
            </div>
          )}
        </PhoneToolbar>
        {surface.visible('shopping.section.quickAdd') && !searching && (
          <form className="dp-pk-quick-add" onSubmit={guardForm('shopping-quick-add', async (event) => { event.preventDefault(); await quickAddItem(); })} data-testid="shopping-quick-add">
            <input aria-label="Add to the list" placeholder={`Add to the list${storeFilter !== 'All Stores' ? ` for ${storeFilter}` : ''}`} value={phoneQuick}
              enterKeyHint="done" onChange={event => setPhoneQuick(event.target.value)} />
            <button type="submit" className="dp-pk-icon" aria-label="Add item" disabled={!phoneQuick.trim()}><Plus size={20} aria-hidden="true" /></button>
          </form>
        )}
        {content}
        {createPlacement === 'fab' && <PhoneFab label="Add item" showLabel action="shopping.add" onClick={() => setAddOpen(true)} />}
        {createPlacement === 'overflowMenu' && <SurfaceActionProxy action="shopping.add" label="Add item" onRun={() => setAddOpen(true)} />}
        {addItemSheet}
        <PhoneDetailSheet open={Boolean(detail)} title={detail?.title ?? 'Item'} onClose={() => setPhoneItemId(null)}>
          {detail && (
            <>
              <dl className="dp-pk-facts">
                <dt>Aisle</dt><dd>{detail.payload.aisle || 'Pantry'}</dd>
                <dt>Store</dt><dd>{detail.payload.store}</dd>
                {detail.payload.sourceLabel && <><dt>From</dt><dd>{detail.payload.sourceLabel}</dd></>}
                {detail.payload.substitutedWith && <><dt>Instead</dt><dd>{detail.payload.substitutedWith}</dd></>}
              </dl>
              <div className="dp-pk-stepper" role="group" aria-label={`Quantity of ${detail.title}`}>
                <button type="button" className="dp-pk-icon" aria-label={`Decrease quantity for ${detail.title}`} onClick={() => stepQuantity(detail, -1)}>−</button>
                <strong>{detail.payload.quantity} {detail.payload.unit}</strong>
                <button type="button" className="dp-pk-icon" aria-label={`Increase quantity for ${detail.title}`} onClick={() => stepQuantity(detail, 1)}>+</button>
              </div>
              <CurrencyInput label="Price" allowEmpty min={0} max={1_000_000} placeholder="price" value={typeof detail.payload.price === 'number' ? detail.payload.price : null}
                onCommit={(next) => { const price = next ?? undefined; void updateRecord<GroceryItemPayload>(detail.id, c => ({ ...c, payload: { ...c.payload, price } }), { skipUndo: true }).catch(error => pushToast(String(error), { tone: 'warn' })); }} />
              <label className="dp-stack" style={{ gap: 4 }}>
                <span className="dp-muted">Expiry date</span>
                <input aria-label={`Expiry date for ${detail.title}`} type="date" className="dp-input" value={detail.payload.expiryDate ?? ''}
                  onChange={(e) => { const expiryDate = e.target.value; void updateRecord<GroceryItemPayload>(detail.id, c => ({ ...c, payload: { ...c.payload, expiryDate } }), { skipUndo: true }).catch(error => pushToast(String(error), { tone: 'warn' })); }} />
              </label>
              <div className="dp-pk-sheet-actions">
                <button type="button" className="dp-btn dp-btn-primary" onClick={() => setChecked(detail, !detail.payload.checked)}>
                  <CheckCheck size={16} aria-hidden="true" /> {detail.payload.checked ? 'Take out of the cart' : 'Put in the cart'}
                </button>
                <button type="button" className="dp-btn" onClick={() => {
                  setPhoneItemId(null);
                  openEditor({ id: detail.id, title: detail.title, quantity: detail.payload.quantity || 1, unit: detail.payload.unit || 'item', aisle: detail.payload.aisle || 'Pantry', store: detail.payload.store || 'Local Market' });
                }}><Edit3 size={16} aria-hidden="true" /> Edit name, unit, aisle and store</button>
                <button type="button" className="dp-btn dp-btn-danger" onClick={trashItem(detail.id)}>
                  <Trash2 size={16} aria-hidden="true" /> Move to Trash
                </button>
              </div>
            </>
          )}
        </PhoneDetailSheet>
        <ModalDialog open={phoneFiltersOpen} sheet title="Sort & filter the list" onClose={() => setPhoneFiltersOpen(false)}>{grocerySortBar}</ModalDialog>
        {itemEditDialog}
      </div>
    );
  };

  if (isPhone) return renderPhoneShopping();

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
      {addItemSheet}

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
      {grocerySortBar}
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
                    <button type="button" className="dp-icon-btn" aria-label={`Move ${item.title} to Trash`} title="Move grocery item to Trash" onClick={trashItem(item.id)}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {itemEditDialog}
    </div>
  );
};
