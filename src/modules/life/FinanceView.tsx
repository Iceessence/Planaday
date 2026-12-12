import { trashWithFeedback } from '../../components/Common/trashAction';
import { requireViewText, useViewFormGuard } from '../../components/Common/viewSafety';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Edit3, Info, Plus, Receipt, ScanLine, ShieldCheck, Trash2, Wallet } from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { createRecord, softDeleteRecord, updateRecord } from '../../core/repository';
import { addDaysIso, diffDaysIso, shiftCalendarMonth } from '../../core/temporal';
import { SortFilterBar } from '../../components/Common/SortFilterBar';
import { ModuleSettingsAccess } from '../../components/Common/ModuleSettingsAccess';
import { CurrencyInput, SuggestInput } from '../../components/Common/Fields';
import { DialogActions, PhoneDisclosure, PhoneFab, PhoneFormSheet, ProtectedDialog, usePhoneMode } from '../../components/Common/PhoneLayout';

/** Prompt 2.2 (S25.04): the largest amount a money field accepts. Larger drafts are refused, never clamped. */
const MAX_MONEY = 1_000_000_000;

/**
 * Multi-currency accumulator — NEVER silently sums mixed currencies! (Section 13.03)
 */
export function sumByCurrency(items: Array<{ amount: number; currency: string }>): Record<string, number> {
  const totals = new Map<string, number>();
  for (const item of items) {
    const cur = (item.currency || 'USD').trim().toUpperCase() || 'USD';
    const amount = Number(item.amount);
    if (Number.isFinite(amount)) totals.set(cur, (totals.get(cur) ?? 0) + amount);
  }
  return Object.fromEntries(Array.from(totals, ([currency, total]) => [currency, Number(total.toFixed(2))]));
}

function formatMoney(value: unknown): string {
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(2) : '0.00';
}

export const FinanceView: React.FC = () => {
  const { settings, patchSettings, records, logicalToday, pushToast, openReceiptScanner, setInspectedRecordId } = useApp();
  const guardForm = useViewFormGuard(message => pushToast(message, { tone: 'danger' }));
  


  // Bill / subscription form
  const [billTitle, setBillTitle] = useState('');
  const [billAmount, setBillAmount] = useState(14.99);
  const [billCurrency, setBillCurrency] = useState(settings.defaultCurrency || 'USD');
  const [billCadence, setBillCadence] = useState<'monthly' | 'annual'>('monthly');
  const [billDue, setBillDue] = useState(addDaysIso(logicalToday, 5));
  const [billAutopay, setBillAutopay] = useState(true);
  const [billFreeTrial, setBillFreeTrial] = useState(false);

  // Envelope budget month scope & expense search/pagination
  const [budgetMonth, setBudgetMonth] = useState<string>(() => logicalToday.slice(0, 7)); // 'YYYY-MM' or 'all'
  const [expSearch, setExpSearch] = useState('');
  const [showAllExpenses, setShowAllExpenses] = useState(false);

  // Edit modals for Bills, Envelopes & Expenses
  const [editingBill, setEditingBill] = useState<{
    id: string;
    title: string;
    amount: number;
    currency: string;
    cadence: 'monthly' | 'annual';
    dueDate: string;
    autopay: boolean;
    isFreeTrial: boolean;
  } | null>(null);
  const [editingEnvelope, setEditingEnvelope] = useState<{ id: string; title: string; limit: number; currency: string } | null>(null);
  const [editingExpense, setEditingExpense] = useState<{ id: string; title: string; category: string; amount: number; currency: string; date: string } | null>(null);

  // Envelope budget form
  const [envCategory, setEnvCategory] = useState('Groceries');
  const [envLimit, setEnvLimit] = useState(600);
  const [envCurrency, setEnvCurrency] = useState(settings.defaultCurrency || 'USD');

  // Quick Expense Logger (feeds straight into Envelope progress bars!)
  const [expTitle, setExpTitle] = useState('');
  const [expAmount, setExpAmount] = useState(25);
  const [expCategory, setExpCategory] = useState('Groceries');
  const [expCurrency, setExpCurrency] = useState(settings.defaultCurrency || 'USD');
  // Prompt 2.4: the default currency is edited in Settings; forms follow it when it changes.
  useEffect(() => {
    const currency = settings.defaultCurrency || 'USD';
    setBillCurrency(currency); setEnvCurrency(currency); setExpCurrency(currency);
  }, [settings.defaultCurrency]);

  // Warranty & Wishlist forms
  const [warrantyItem, setWarrantyItem] = useState('');
  const [warrantyExp, setWarrantyExp] = useState(addDaysIso(logicalToday, 365));
  const [wishItem, setWishItem] = useState('');
  const [wishPrice, setWishPrice] = useState(80);

  // Bills Sort & Filter
  const [billSearch, setBillSearch] = useState('');
  const [billFilter, setBillFilter] = useState<'all' | 'autopay' | 'manual' | 'trial'>('all');
  const [billSortBy, setBillSortBy] = useState<'due' | 'amount' | 'title'>('due');
  const [billSortDir, setBillSortDir] = useState<'asc' | 'desc'>('asc');

  // Prompt 2.2 (PHONE-02, S25.04): Log expense is the phone's primary action; money fields hold their form's Save
  // while a draft cannot be saved; edit dialogs keep their draft until it is saved or the discard is confirmed.
  const isPhone = usePhoneMode();
  const [expenseSheetOpen, setExpenseSheetOpen] = useState(false);
  const [moneyInvalid, setMoneyInvalid] = useState<Record<string, boolean>>({});
  const markMoney = (field: string) => (ok: boolean) => setMoneyInvalid((prev) => (prev[field] === !ok ? prev : { ...prev, [field]: !ok }));
  const editOriginal = useRef('');
  const openEditor = <T,>(set: (value: T) => void, value: T) => {
    editOriginal.current = JSON.stringify(value);
    set(value);
  };
  const isEdited = (value: unknown) => value !== null && JSON.stringify(value) !== editOriginal.current;

  const bills = useMemo(() => records.filter((r) => r.type === 'bill'), [records]);
  const filteredBills = useMemo(() => {
    const q = billSearch.trim().toLowerCase();
    const list = bills.filter((b) => {
      const p = b.payload as { autopay?: boolean; isFreeTrial?: boolean; currency?: string };
      if (billFilter === 'autopay' && !p.autopay) return false;
      if (billFilter === 'manual' && p.autopay) return false;
      if (billFilter === 'trial' && !p.isFreeTrial) return false;
      if (q && !b.title.toLowerCase().includes(q) && !(p.currency || '').toLowerCase().includes(q)) return false;
      return true;
    });
    const dir = billSortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      const pa = a.payload as { amount?: number; dueDate?: string };
      const pb = b.payload as { amount?: number; dueDate?: string };
      if (billSortBy === 'title') return a.title.localeCompare(b.title) * dir;
      if (billSortBy === 'amount') return ((pa.amount || 0) - (pb.amount || 0)) * dir;
      return (pa.dueDate || '9999').localeCompare(pb.dueDate || '9999') * dir;
    });
  }, [bills, billSearch, billFilter, billSortBy, billSortDir]);
  const envelopes = useMemo(() => records.filter((r) => r.type === 'budget_envelope'), [records]);
  const expenses = useMemo(
    () =>
      [...records.filter((r) => r.type === 'expense')].sort((a, b) =>
        String((b.payload as { date?: string }).date || b.createdAt).localeCompare(
          String((a.payload as { date?: string }).date || a.createdAt)
        )
      ),
    [records]
  );
  const scopedExpenses = useMemo(() => {
    const q = expSearch.trim().toLowerCase();
    return expenses.filter((ex) => {
      const ep = ex.payload as { date?: string; currency?: string };
      const dt = ep.date || ex.createdAt.slice(0, 10);
      if (budgetMonth !== 'all' && !dt.startsWith(budgetMonth)) return false;
      if (q && !`${ex.title} ${ex.category || ''} ${dt}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [expenses, budgetMonth, expSearch]);
  const warranties = useMemo(() => records.filter((r) => r.type === 'warranty'), [records]);
  const wishlist = useMemo(() => records.filter((r) => r.type === 'wishlist_item'), [records]);

  const monthlyBurnByCurrency = useMemo(
    () =>
      sumByCurrency(
        bills.map((b) => {
          const p = b.payload as { amount: number; currency: string; cadence: 'monthly' | 'annual' };
          return { amount: p.cadence === 'annual' ? p.amount / 12 : p.amount, currency: p.currency || 'USD' };
        })
      ),
    [bills]
  );

  // Free-trial cancellation alerts within 3 days before charge!
  const trialAlerts = useMemo(
    () =>
      bills.filter((b) => {
        const p = b.payload as { isFreeTrial?: boolean; dueDate?: string };
        if (!p.isFreeTrial || !p.dueDate) return false;
        const d = diffDaysIso(logicalToday, p.dueDate);
        return d >= 0 && d <= 3;
      }),
    [bills, logicalToday]
  );

  return (
    <div className="dp-paper-sheet dp-stack" data-paper={settings.paperMaterial} style={{ padding: 'var(--dp-space-5)' }}>
      <div className="dp-between">
        <div>
          <h2>
            <Wallet size={20} style={{ verticalAlign: '-3px' }} /> Personal Finance, Bills, Budgets & Warranties
          </h2>
          <p className="dp-muted" style={{ margin: '4px 0 0', fontSize: '0.85rem' }}>
            Manual no-bank-login ledger · Strict multi-currency separation · Free-trial 3-day warnings · 30-day wishlist cool-off
          </p>
        </div>
        <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
          <button type="button" className="dp-btn dp-btn-primary dp-btn-sm" onClick={() => openReceiptScanner({ tab: 'scan' })}>
            <ScanLine size={14} /> Scan Receipt
          </button>
          <button type="button" className="dp-btn dp-btn-sm" onClick={() => openReceiptScanner({ tab: 'library' })}>
            <Receipt size={14} /> Receipt Library
          </button>
          {Object.entries(monthlyBurnByCurrency).map(([cur, amt]) => (
            <span key={cur} className="dp-pill highlight">
              Burn: {cur} {formatMoney(amt)}/mo ({Math.round((Number.isFinite(amt) ? amt : 0) * 12)}/yr)
            </span>
          ))}
        </div>
      </div>

      <ModuleSettingsAccess module="finance" />

      {trialAlerts.length > 0 && (
        <div className="dp-banner danger" style={{ margin: 0 }}>
          <span>
            <AlertTriangle size={15} /> Free-Trial Cancellation Alert (≤3 days):{' '}
            {trialAlerts.map((t) => `${t.title} (${(t.payload as { dueDate: string }).dueDate})`).join(', ')}
          </span>
        </div>
      )}

      {/* Recurring Bills & Subscriptions */}
      <div className="dp-card dp-stack">
        <h4>Recurring Bills & Subscriptions</h4>
        <form
          className="dp-row"
          onSubmit={guardForm('form-1', async (e) => {
            e.preventDefault();
            requireViewText(e.currentTarget, 'billTitle', 'Enter a bill or subscription name.');
            if (moneyInvalid.bill) return;
            await createRecord('bill', billTitle.trim(), {
              amount: billAmount,
              currency: billCurrency,
              cadence: billCadence,
              dueDate: billDue,
              autopay: billAutopay,
              isFreeTrial: billFreeTrial,
            }, { dueDate: billDue });
            setBillTitle('');
            pushToast('Saved recurring bill');
          })}
        >
          <input aria-label="Bill or subscription" className="dp-input" style={{ flex: 2 }} placeholder="Bill or subscription…" name="billTitle" aria-required="true" value={billTitle} onChange={(e) => setBillTitle(e.target.value)} />
          <CurrencyInput className="dp-field-inline dp-field-compact" label="Amount" currencySymbol="" min={0} max={MAX_MONEY} value={billAmount}
            onCommit={(next) => { if (next !== null) setBillAmount(next); }} onValidityChange={markMoney('bill')} />
          <SuggestInput suggestions={['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'JPY']} aria-label="Currency" className="dp-input" style={{ width: 76 }} value={billCurrency} onChange={(e) => setBillCurrency(e.target.value.toUpperCase())} />
          <select aria-label="Cadence" className="dp-select" style={{ width: 'auto' }} value={billCadence} onChange={(e) => setBillCadence(e.target.value as 'monthly' | 'annual')}>
            <option value="monthly">Monthly</option>
            <option value="annual">Annual</option>
          </select>
          <input type="date" aria-label="Next due date" className="dp-input" style={{ width: 'auto' }} value={billDue} onChange={(e) => setBillDue(e.target.value)} />
          <label className="dp-row" style={{ fontSize: '0.82rem' }}>
            <input type="checkbox" checked={billAutopay} onChange={(e) => setBillAutopay(e.target.checked)} /> Autopay
          </label>
          <label className="dp-row" style={{ fontSize: '0.82rem' }}>
            <input type="checkbox" checked={billFreeTrial} onChange={(e) => setBillFreeTrial(e.target.checked)} /> Free Trial
          </label>
          <button type="submit" className="dp-btn dp-btn-primary dp-btn-sm" disabled={Boolean(moneyInvalid.bill)}><Plus size={14} /> Add</button>
        </form>

        <PhoneDisclosure phone={isPhone} label="Sort & filter" summary={`Showing ${filteredBills.length} of ${bills.length}`}>
        <SortFilterBar
          search={billSearch}
          onSearchChange={setBillSearch}
          searchPlaceholder="Search bills & subscriptions…"
          sortBy={billSortBy}
          onSortByChange={(v) => setBillSortBy(v as typeof billSortBy)}
          sortOptions={[
            { value: 'due', label: 'Due Date' },
            { value: 'amount', label: 'Amount' },
            { value: 'title', label: 'Title (A–Z)' },
          ]}
          sortDir={billSortDir}
          onSortDirToggle={() => setBillSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
          chips={[
            { value: 'all', label: 'All' },
            { value: 'autopay', label: 'Autopay' },
            { value: 'manual', label: 'Manual' },
            { value: 'trial', label: 'Free Trials' },
          ]}
          activeChip={billFilter}
          onChipChange={(v) => setBillFilter(v as typeof billFilter)}
          totalCount={bills.length}
          shownCount={filteredBills.length}
          onReset={() => {
            setBillSearch('');
            setBillFilter('all');
          }}
        />
        </PhoneDisclosure>

        {filteredBills.map((b) => {
          const p = b.payload as { amount: number; currency: string; cadence: string; dueDate: string; autopay: boolean; isFreeTrial?: boolean };
          return (
            <div key={b.id} className="dp-between" style={{ padding: 8, background: 'var(--dp-surface-2)', borderRadius: 6, fontSize: '0.88rem' }}>
              <span>
                <strong>{b.title}</strong> · {p.currency || 'USD'} {formatMoney(p.amount)}/{p.cadence || 'monthly'} · Due {p.dueDate || '—'}
              </span>
              <div className="dp-row">
                <span className="dp-pill">{p.autopay ? 'Autopay' : 'Manual'}</span>
                {p.isFreeTrial && <span className="dp-pill highlight">Free Trial</span>}
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  title="Mark paid: advance next due date and log expense"
                  onClick={async () => {
                    const nextDue = shiftCalendarMonth(p.dueDate || logicalToday, p.cadence === 'annual' ? 12 : 1);
                    await updateRecord(b.id, (c) => ({
                      ...c,
                      dueDate: nextDue,
                      payload: { ...c.payload, dueDate: nextDue },
                    }));
                    await createRecord(
                      'expense',
                      `${b.title} (Bill Paid)`,
                      { amount: p.amount, currency: p.currency || 'USD', date: logicalToday },
                      { category: 'Utilities' }
                    );
                    pushToast(`Marked "${b.title}" paid & advanced due date → ${nextDue}`, { canUndo: true });
                  }}
                >
                  <Check size={12} /> Paid
                </button>
                <button
                  type="button"
                  className="dp-icon-btn"
                  title="Inspect bill links & notes"
                  aria-label={`Inspect ${b.title}`}
                  onClick={() => setInspectedRecordId(b.id)}
                >
                  <Info size={12} />
                </button>
                <button
                  type="button"
                  className="dp-icon-btn"
                  title="Edit bill"
                  aria-label={`Edit ${b.title}`}
                  onClick={() =>
                    openEditor(setEditingBill, {
                      id: b.id,
                      title: b.title,
                      amount: Number(p.amount) || 0,
                      currency: p.currency || 'USD',
                      cadence: p.cadence === 'annual' ? 'annual' : 'monthly',
                      dueDate: p.dueDate || logicalToday,
                      autopay: Boolean(p.autopay),
                      isFreeTrial: Boolean(p.isFreeTrial),
                    })
                  }
                >
                  <Edit3 size={13} />
                </button>
                <button type="button" className="dp-btn dp-btn-danger dp-btn-sm" aria-label={`Move ${b.title} to Trash`} onClick={() => void trashWithFeedback(b.id, pushToast)}>Trash</button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Envelope Budgets & Expenses */}
      <div className="dp-grid-2">
        <div className="dp-card dp-stack">
          <div className="dp-between" style={{ flexWrap: 'wrap', gap: 6 }}>
            <h4>Envelope Budgets</h4>
            <div className="dp-row" style={{ gap: 4, fontSize: '0.8rem' }}>
              <input
                type="month"
                aria-label="Budget month"
                className="dp-input"
                style={{ width: 'auto', padding: '3px 7px' }}
                value={budgetMonth === 'all' ? logicalToday.slice(0, 7) : budgetMonth}
                onChange={(e) => e.target.value && setBudgetMonth(e.target.value)}
              />
              <button
                type="button"
                className={`dp-btn dp-btn-sm ${budgetMonth === 'all' ? 'dp-btn-primary' : ''}`}
                onClick={() => setBudgetMonth((m) => (m === 'all' ? logicalToday.slice(0, 7) : 'all'))}
              >
                {budgetMonth === 'all' ? 'Showing All-Time' : 'All-Time'}
              </button>
            </div>
          </div>
          <form
            className="dp-row"
            onSubmit={guardForm('form-2', async (e) => {
              e.preventDefault();
              requireViewText(e.currentTarget, 'envCategory', 'Enter a budget category.');
              if (moneyInvalid.envelope) return;
              await createRecord('budget_envelope', envCategory.trim(), { limit: envLimit, currency: envCurrency });
              pushToast('Saved budget envelope');
            })}
          >
            <SuggestInput suggestions={['Groceries', 'Dining', 'Utilities', 'Housing', 'Transport', 'Health', 'Household', 'Fun', 'Travel', 'Clothing']} aria-label="Budget category" className="dp-input" style={{ flex: 1 }} name="envCategory" aria-required="true" value={envCategory} onChange={(e) => setEnvCategory(e.target.value)} placeholder="Category (pick or type)…" />
            <CurrencyInput className="dp-field-inline dp-field-compact" label="Limit" currencySymbol="" min={0} max={MAX_MONEY} value={envLimit}
              onCommit={(next) => { if (next !== null) setEnvLimit(next); }} onValidityChange={markMoney('envelope')} />
            <SuggestInput suggestions={['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'JPY']} aria-label="Envelope currency" className="dp-input" style={{ width: 74 }} value={envCurrency} onChange={(e) => setEnvCurrency(e.target.value.toUpperCase())} />
            <button type="submit" className="dp-btn dp-btn-primary dp-btn-sm" disabled={Boolean(moneyInvalid.envelope)}>Save</button>
          </form>

          {envelopes.map((env) => {
            const p = env.payload as { limit: number; currency: string };
            const envCatLower = env.title.toLowerCase();
            // Apportion splitCategories accurately across envelopes AND scope to the selected month!
            const spent = expenses.reduce((sum, ex) => {
              const ep = ex.payload as {
                amount?: number;
                currency?: string;
                date?: string;
                splitCategories?: Array<{ category: string; amountCents: number }>;
              };
              if ((ep.currency || 'USD') !== p.currency) return sum;
              const dt = ep.date || ex.createdAt.slice(0, 10);
              if (budgetMonth !== 'all' && !dt.startsWith(budgetMonth)) return sum;
              if (ep.splitCategories && ep.splitCategories.length > 0) {
                const splitCents = ep.splitCategories
                  .filter((sc) => sc.category.toLowerCase() === envCatLower)
                  .reduce((s, sc) => s + sc.amountCents, 0);
                return sum + splitCents / 100;
              }
              if ((ex.category || '').toLowerCase() === envCatLower) {
                return sum + Number(ep.amount || 0);
              }
              return sum;
            }, 0);
            const pct = p.limit > 0 ? Math.min(100, Math.round((spent / p.limit) * 100)) : 0;
            return (
              <div key={env.id} className="dp-stack" style={{ gap: 4 }}>
                <div className="dp-between" style={{ fontSize: '0.86rem' }}>
                  <strong>{env.title}</strong>
                  <div className="dp-row" style={{ gap: 6 }}>
                    <span>{p.currency || 'USD'} {formatMoney(spent)} / {formatMoney(p.limit)}</span>
                    <button
                      type="button"
                      className="dp-icon-btn"
                      style={{ width: 22, height: 22 }}
                      title="Edit budget envelope"
                      aria-label={`Edit ${env.title} budget`}
                      onClick={() => openEditor(setEditingEnvelope, { id: env.id, title: env.title, limit: p.limit, currency: p.currency || 'USD' })}
                    >
                      <Edit3 size={12} />
                    </button>
                    <button type="button" className="dp-icon-btn" style={{ width: 22, height: 22 }} title="Move budget envelope to Trash" aria-label={`Move ${env.title} budget to Trash`} onClick={() => void trashWithFeedback(env.id, pushToast)}>
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
                <div className="dp-progress-track">
                  <div className="dp-progress-fill" style={{ width: `${pct}%`, background: pct > 90 ? 'var(--dp-danger)' : 'var(--dp-accent-2)' }} />
                </div>
              </div>
            );
          })}

          {/* Quick Expense Logger */}
          <div style={{ borderTop: '1px dashed var(--dp-border)', paddingTop: 10 }} className="dp-stack">
            <div className="dp-between" style={{ flexWrap: 'wrap', gap: 6 }}>
              <strong style={{ fontSize: '0.88rem' }}>
                Expenses ({scopedExpenses.length}{budgetMonth !== 'all' ? ` in ${budgetMonth}` : ''})
              </strong>
              <input
                type="search"
                aria-label="Search expenses"
                className="dp-input"
                style={{ width: 170, padding: '3px 8px', fontSize: '0.8rem' }}
                placeholder="Search expenses…"
                value={expSearch}
                onChange={(e) => setExpSearch(e.target.value)}
              />
            </div>
            {isPhone && <PhoneFab label="Log expense" showLabel action="finance.createExpense" onClick={() => setExpenseSheetOpen(true)} />}
            <PhoneFormSheet phone={isPhone} open={expenseSheetOpen} onClose={() => setExpenseSheetOpen(false)} title="Log expense"
              dirty={Boolean(expTitle.trim())} discardTitle="Discard this expense?" onDiscard={() => setExpTitle('')}
              footer={(close) => <DialogActions formId="dp-expense-add-form" onCancel={close} saveLabel="Log expense" saveDisabled={!expTitle.trim() || Boolean(moneyInvalid.expense)} />}>
            <form
              id="dp-expense-add-form" data-action="finance.createExpense"
              className="dp-row"
              onSubmit={guardForm('form-3', async (e) => {
                e.preventDefault();
                requireViewText(e.currentTarget, 'expense-name', 'Enter an expense description.');
                if (moneyInvalid.expense) return;
                await createRecord(
                  'expense',
                  expTitle.trim(),
                  { amount: expAmount, currency: expCurrency, date: logicalToday },
                  { category: expCategory.trim() || 'General' }
                );
                setExpTitle('');
                setExpenseSheetOpen(false);
                pushToast(`Logged expense (${expCurrency} ${formatMoney(expAmount)})`, { canUndo: true });
              })}
            >
              <input name="expense-name" aria-required="true" aria-label="Expense" enterKeyHint="next" className="dp-input" style={{ flex: 2 }} placeholder="Expense (e.g., Trader Joe's)" value={expTitle} onChange={(e) => setExpTitle(e.target.value)} />
              <SuggestInput suggestions={['Groceries', 'Dining', 'Utilities', 'Housing', 'Transport', 'Health', 'Household', 'Fun', 'Travel', 'Clothing']} aria-label="Expense category" className="dp-input" style={{ width: 115 }} value={expCategory} onChange={(e) => setExpCategory(e.target.value)} placeholder="Category" />
              <CurrencyInput className="dp-field-compact" label="Expense amount" hideLabel={!isPhone} currencySymbol="" min={0} max={MAX_MONEY} value={expAmount}
                onCommit={(next) => { if (next !== null) setExpAmount(next); }} onValidityChange={markMoney('expense')} />
              <SuggestInput suggestions={['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'JPY']} aria-label="Expense currency" className="dp-input" style={{ width: 68 }} value={expCurrency} onChange={(e) => setExpCurrency(e.target.value.toUpperCase())} />
              {!isPhone && <button type="submit" className="dp-btn dp-btn-primary dp-btn-sm" disabled={Boolean(moneyInvalid.expense)}>+ Log</button>}
            </form>
            </PhoneFormSheet>
            {(showAllExpenses ? scopedExpenses : scopedExpenses.slice(0, 15)).map((ex) => {
              const ep = ex.payload as {
                amount?: number;
                currency?: string;
                date?: string;
                receiptId?: string;
                isRefund?: boolean;
                splitCategories?: Array<{ category: string; amountCents: number }>;
              };
              return (
                <div key={ex.id} className="dp-between" style={{ fontSize: '0.82rem', gap: 6, flexWrap: 'wrap' }}>
                  <span>
                    <strong>{ex.title}</strong>{' '}
                    <span className="dp-muted">({ex.category || 'General'} · {ep.date || logicalToday})</span>
                    {ep.splitCategories && ep.splitCategories.length > 1 && (
                      <span className="dp-muted" style={{ marginLeft: 4, fontSize: '0.74rem' }}>
                        [{ep.splitCategories.map((s) => `${s.category}: ${formatMoney((s.amountCents || 0) / 100)}`).join(', ')}]
                      </span>
                    )}
                  </span>
                  <div className="dp-row" style={{ gap: 6 }}>
                    {ep.receiptId && (
                      <button
                        type="button"
                        className="dp-btn dp-btn-sm"
                        style={{ padding: '1px 6px', fontSize: '0.72rem' }}
                        onClick={() => openReceiptScanner({ tab: 'library', receiptId: ep.receiptId })}
                      >
                        <Receipt size={11} /> Receipt
                      </button>
                    )}
                    <span className="dp-pill" style={ep.isRefund ? { color: 'var(--dp-ok)' } : undefined}>
                      {ep.currency || 'USD'} {formatMoney(ep.amount)}
                    </span>
                    <button
                      type="button"
                      className="dp-icon-btn"
                      style={{ width: 22, height: 22 }}
                      title="Inspect expense links & notes"
                      aria-label={`Inspect ${ex.title}`}
                      onClick={() => setInspectedRecordId(ex.id)}
                    >
                      <Info size={12} />
                    </button>
                    <button
                      type="button"
                      className="dp-icon-btn"
                      style={{ width: 22, height: 22 }}
                      title="Edit expense"
                      aria-label={`Edit ${ex.title}`}
                      onClick={() =>
                        openEditor(setEditingExpense, {
                          id: ex.id,
                          title: ex.title,
                          category: ex.category || 'General',
                          amount: Number(ep.amount || 0),
                          currency: ep.currency || 'USD',
                          date: ep.date || logicalToday,
                        })
                      }
                    >
                      <Edit3 size={12} />
                    </button>
                    <button type="button" className="dp-icon-btn" style={{ width: 22, height: 22 }} title="Move expense to Trash" aria-label={`Move ${ex.title} to Trash`} onClick={() => void trashWithFeedback(ex.id, pushToast)}>
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              );
            })}
            {scopedExpenses.length > 15 && (
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => setShowAllExpenses((v) => !v)}>
                {showAllExpenses ? 'Show Recent 15' : `Show All ${scopedExpenses.length} Expenses`}
              </button>
            )}
          </div>
        </div>

        {/* Receipt/Warranty Vault & 30-Day Cool-Off Wishlist */}
        <div className="dp-card dp-stack">
          <h4><ShieldCheck size={15} /> Warranties & 30-Day Cool-Off Wishlist</h4>
          <form
            className="dp-row"
            onSubmit={guardForm('form-4', async (e) => {
              e.preventDefault();
              if (!warrantyItem.trim()) return;
              await createRecord('warranty', warrantyItem.trim(), { expiresDate: warrantyExp });
              setWarrantyItem('');
              pushToast('Saved warranty');
            })}
          >
            <input aria-label="Warranty item" className="dp-input" style={{ flex: 1 }} placeholder="Receipt / Warranty item…" value={warrantyItem} onChange={(e) => setWarrantyItem(e.target.value)} />
            <input type="date" aria-label="Warranty expires" className="dp-input" style={{ width: 'auto' }} value={warrantyExp} onChange={(e) => setWarrantyExp(e.target.value)} />
            <button type="submit" className="dp-btn dp-btn-sm">+ Warranty</button>
          </form>
          {warranties.map((w) => (
            <div key={w.id} className="dp-between" style={{ fontSize: '0.84rem' }}>
              <span><Receipt size={13} /> {w.title}</span>
              <div className="dp-row" style={{ gap: 6 }}>
                <span className="dp-pill">Exp: {String((w.payload as { expiresDate?: string }).expiresDate)}</span>
                <button type="button" className="dp-icon-btn" style={{ width: 22, height: 22 }} title="Move warranty to Trash" aria-label={`Move warranty ${w.title} to Trash`} onClick={() => void trashWithFeedback(w.id, pushToast)}>
                  <Trash2 size={12} />
                </button>
              </div>
            </div>
          ))}

          <form
            className="dp-row"
            style={{ borderTop: '1px dashed var(--dp-border)', paddingTop: 10 }}
            onSubmit={guardForm('form-5', async (e) => {
              e.preventDefault();
              if (!wishItem.trim() || moneyInvalid.wish) return;
              await createRecord('wishlist_item', wishItem.trim(), {
                price: wishPrice,
                currency: settings.defaultCurrency || 'USD',
                coolOffUntil: addDaysIso(logicalToday, 30),
              });
              setWishItem('');
              pushToast('Added to Wishlist with 30-day cool-off');
            })}
          >
            <input aria-label="Wishlist item" className="dp-input" style={{ flex: 1 }} placeholder="Wishlist item (30-day cool-off)…" value={wishItem} onChange={(e) => setWishItem(e.target.value)} />
            <CurrencyInput className="dp-field-inline dp-field-compact" label="Price" currencySymbol={settings.defaultCurrency || 'USD'} min={0} max={MAX_MONEY} value={wishPrice}
              onCommit={(next) => { if (next !== null) setWishPrice(next); }} onValidityChange={markMoney('wish')} />
            <button type="submit" className="dp-btn dp-btn-sm" disabled={Boolean(moneyInvalid.wish)}>+ Wish</button>
          </form>
          {wishlist.map((w) => {
            const p = w.payload as { price: number; currency?: string; coolOffUntil: string };
            const rem = diffDaysIso(logicalToday, p.coolOffUntil);
            return (
              <div key={w.id} className="dp-between" style={{ fontSize: '0.84rem' }}>
                <span>{w.title} ({p.currency || settings.defaultCurrency || 'USD'} {p.price})</span>
                <div className="dp-row" style={{ gap: 6 }}>
                  <span className="dp-pill">{rem > 0 ? `${rem}d cool-off left` : 'Cool-off complete ✓'}</span>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    title="Mark purchased & log expense"
                    onClick={async () => {
                      await createRecord('expense', w.title, { amount: p.price, currency: p.currency || settings.defaultCurrency || 'USD', date: logicalToday }, { category: 'Wishlist' });
                      await softDeleteRecord(w.id);
                      pushToast(`Purchased "${w.title}" and logged expense`, { canUndo: true });
                    }}
                  >
                    Bought
                  </button>
                  <button type="button" className="dp-icon-btn" style={{ width: 22, height: 22 }} title="Move wishlist item to Trash" aria-label={`Move ${w.title} from the wishlist to Trash`} onClick={() => void trashWithFeedback(w.id, pushToast)}>
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <ProtectedDialog open={Boolean(editingBill)} onClose={() => setEditingBill(null)} title="Edit Bill / Subscription"
        dirty={isEdited(editingBill)} discardTitle="Discard changes to this bill?"
        footer={(close) => <DialogActions formId="dp-bill-edit-form" onCancel={close} saveLabel="Save Bill" saveDisabled={!editingBill?.title.trim() || Boolean(moneyInvalid.editBill)} />}>
        {editingBill && (
          <form
            id="dp-bill-edit-form"
            className="dp-stack"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!editingBill.title.trim() || moneyInvalid.editBill) return;
              await updateRecord(editingBill.id, (c) => ({
                ...c,
                title: editingBill.title.trim(),
                dueDate: editingBill.dueDate,
                payload: {
                  ...c.payload,
                  amount: editingBill.amount,
                  currency: editingBill.currency,
                  cadence: editingBill.cadence,
                  dueDate: editingBill.dueDate,
                  autopay: editingBill.autopay,
                  isFreeTrial: editingBill.isFreeTrial,
                },
              }));
              setEditingBill(null);
              pushToast('Updated bill', { canUndo: true });
            }}
          >
            <input aria-label="Bill title" className="dp-input" value={editingBill.title} onChange={(e) => setEditingBill({ ...editingBill, title: e.target.value })} placeholder="Bill title" />
            <div className="dp-row">
              <CurrencyInput className="dp-field-compact" label="Amount" currencySymbol="" min={0} max={MAX_MONEY} value={editingBill.amount}
                onCommit={(next) => { if (next !== null) setEditingBill((cur) => (cur ? { ...cur, amount: next } : cur)); }} onValidityChange={markMoney('editBill')} />
              <SuggestInput suggestions={['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'JPY']} aria-label="Currency" className="dp-input" style={{ width: 78 }} value={editingBill.currency} onChange={(e) => setEditingBill({ ...editingBill, currency: e.target.value.toUpperCase() })} />
              <select aria-label="Cadence" className="dp-select" style={{ width: 'auto' }} value={editingBill.cadence} onChange={(e) => setEditingBill({ ...editingBill, cadence: e.target.value as 'monthly' | 'annual' })}>
                <option value="monthly">Monthly</option>
                <option value="annual">Annual</option>
              </select>
              <input type="date" aria-label="Next due date" className="dp-input" style={{ width: 'auto' }} value={editingBill.dueDate} onChange={(e) => setEditingBill({ ...editingBill, dueDate: e.target.value })} />
            </div>
            <div className="dp-row">
              <label className="dp-row"><input type="checkbox" checked={editingBill.autopay} onChange={(e) => setEditingBill({ ...editingBill, autopay: e.target.checked })} /> Autopay</label>
              <label className="dp-row"><input type="checkbox" checked={editingBill.isFreeTrial} onChange={(e) => setEditingBill({ ...editingBill, isFreeTrial: e.target.checked })} /> Free Trial</label>
            </div>
          </form>
        )}
      </ProtectedDialog>

      <ProtectedDialog open={Boolean(editingEnvelope)} onClose={() => setEditingEnvelope(null)} title="Edit Budget Envelope"
        dirty={isEdited(editingEnvelope)} discardTitle="Discard changes to this envelope?"
        footer={(close) => <DialogActions formId="dp-envelope-edit-form" onCancel={close} saveLabel="Save Envelope" saveDisabled={!editingEnvelope?.title.trim() || Boolean(moneyInvalid.editEnvelope)} />}>
        {editingEnvelope && (
          <form
            id="dp-envelope-edit-form"
            className="dp-stack"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!editingEnvelope.title.trim() || moneyInvalid.editEnvelope) return;
              await updateRecord(editingEnvelope.id, (c) => ({
                ...c,
                title: editingEnvelope.title.trim(),
                payload: { ...c.payload, limit: Math.max(0, editingEnvelope.limit), currency: editingEnvelope.currency },
              }));
              setEditingEnvelope(null);
              pushToast('Updated budget envelope', { canUndo: true });
            }}
          >
            <input aria-label="Budget category" className="dp-input" value={editingEnvelope.title} onChange={(e) => setEditingEnvelope({ ...editingEnvelope, title: e.target.value })} placeholder="Category" />
            <div className="dp-row">
              <CurrencyInput className="dp-field-compact" label="Limit" currencySymbol="" min={0} max={MAX_MONEY} value={editingEnvelope.limit}
                onCommit={(next) => { if (next !== null) setEditingEnvelope((cur) => (cur ? { ...cur, limit: next } : cur)); }} onValidityChange={markMoney('editEnvelope')} />
              <SuggestInput suggestions={['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'JPY']} aria-label="Currency" className="dp-input" style={{ width: 84 }} value={editingEnvelope.currency} onChange={(e) => setEditingEnvelope({ ...editingEnvelope, currency: e.target.value.toUpperCase() })} />
            </div>
          </form>
        )}
      </ProtectedDialog>

      <ProtectedDialog open={Boolean(editingExpense)} onClose={() => setEditingExpense(null)} title="Edit Expense"
        dirty={isEdited(editingExpense)} discardTitle="Discard changes to this expense?"
        footer={(close) => <DialogActions formId="dp-expense-edit-form" onCancel={close} saveLabel="Save Expense" saveDisabled={!editingExpense?.title.trim() || Boolean(moneyInvalid.editExpense)} />}>
        {editingExpense && (
          <form
            id="dp-expense-edit-form"
            className="dp-stack"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!editingExpense.title.trim() || moneyInvalid.editExpense) return;
              await updateRecord(editingExpense.id, (c) => ({
                ...c,
                title: editingExpense.title.trim(),
                category: editingExpense.category.trim() || 'General',
                payload: { ...c.payload, amount: editingExpense.amount, currency: editingExpense.currency, date: editingExpense.date },
              }));
              setEditingExpense(null);
              pushToast('Updated expense', { canUndo: true });
            }}
          >
            <input aria-label="Merchant or description" className="dp-input" value={editingExpense.title} onChange={(e) => setEditingExpense({ ...editingExpense, title: e.target.value })} placeholder="Merchant / description" />
            <div className="dp-row">
              <SuggestInput suggestions={['Groceries', 'Dining', 'Utilities', 'Housing', 'Transport', 'Health', 'Household', 'Fun', 'Travel', 'Clothing']} aria-label="Category" className="dp-input" style={{ flex: 1 }} value={editingExpense.category} onChange={(e) => setEditingExpense({ ...editingExpense, category: e.target.value })} placeholder="Category" />
              {/* A stored correction may be negative, as before; the draft is refused, never clamped, outside the range. */}
              <CurrencyInput className="dp-field-compact" label="Amount" currencySymbol="" allowNegative min={-MAX_MONEY} max={MAX_MONEY} value={editingExpense.amount}
                onCommit={(next) => { if (next !== null) setEditingExpense((cur) => (cur ? { ...cur, amount: next } : cur)); }} onValidityChange={markMoney('editExpense')} />
              <SuggestInput suggestions={['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'JPY']} aria-label="Currency" className="dp-input" style={{ width: 74 }} value={editingExpense.currency} onChange={(e) => setEditingExpense({ ...editingExpense, currency: e.target.value.toUpperCase() })} />
              <input type="date" aria-label="Date" className="dp-input" style={{ width: 'auto' }} value={editingExpense.date} onChange={(e) => setEditingExpense({ ...editingExpense, date: e.target.value })} />
            </div>
          </form>
        )}
      </ProtectedDialog>
    </div>
  );
};
