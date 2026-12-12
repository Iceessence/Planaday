import { trashWithFeedback } from '../../components/Common/trashAction';
import { requireViewText, useViewFormGuard, useViewActionGuard } from '../../components/Common/viewSafety';
import React, { useMemo, useState } from 'react';
import { Box, Car, Check, Gift, HeartHandshake, PawPrint, Plane, Plus, Printer, Trash2, Wrench } from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { createRecord, softDeleteRecord, updateRecord } from '../../core/repository';
import { addDaysIso } from '../../core/temporal';
import { ModalDialog } from '../../components/Common/ModalDialog';
import { CurrencyInput, IntegerInput } from '../../components/Common/Fields';
import { DialogActions, PhoneFab, PhoneFormSheet, usePhoneMode } from '../../components/Common/PhoneLayout';

export const TravelPeopleHomeView: React.FC<{ mode: 'travel' | 'people' | 'home_assets' }> = ({ mode }) => {
  const { settings, records, logicalToday, pushToast } = useApp();
  const guardForm = useViewFormGuard(message => pushToast(message, { tone: 'danger' }));
  const guardAction = useViewActionGuard(message => pushToast(message, { tone: 'danger' }));
  const isPhone = usePhoneMode();
  const [addOpen, setAddOpen] = useState(false);
  // Prompt 2.2: a numeric field holding an invalid draft blocks its form's Save.
  const [numInvalid, setNumInvalid] = useState<Record<string, boolean>>({});
  const markNum = (field: string) => (ok: boolean) => setNumInvalid(prev => (prev[field] === !ok ? prev : { ...prev, [field]: !ok }));
  const tripInvalid = Boolean(numInvalid.tripDays || numInvalid.tripTravelers);

  // Travel & Party state
  const [tripTitle, setTripTitle] = useState('');
  const [tripStart, setTripStart] = useState(addDaysIso(logicalToday, 14));
  const [tripDays, setTripDays] = useState(5);
  const [tripTravelers, setTripTravelers] = useState(2);
  const [tripNotes, setTripNotes] = useState('');
  const [partyTitle, setPartyTitle] = useState('');
  const [partyGuests, setPartyGuests] = useState(8);

  // People & Gifts state
  const [personName, setPersonName] = useState('');
  const [personCadence, setPersonCadence] = useState(14);
  const [personCoffee, setPersonCoffee] = useState('');
  const [personSizes, setPersonSizes] = useState('');
  const [personToDelete, setPersonToDelete] = useState<{ id: string; name: string } | null>(null);
  const [giftIdea, setGiftIdea] = useState('');
  const [giftFor, setGiftFor] = useState('');
  const [giftBudget, setGiftBudget] = useState(50);

  // Home Assets, Vehicles, Pets/Plants & Storage Locator state
  const [assetName, setAssetName] = useState('');
  const [assetSpec, setAssetSpec] = useState('');
  const [storageItemName, setStorageItemName] = useState('');
  const [storageBinLocation, setStorageBinLocation] = useState('Garage Bin #4');
  const [petPlantName, setPetPlantName] = useState('');
  const [petPlantCare, setPetPlantCare] = useState('');
  const [vehicleName, setVehicleName] = useState('');
  const [vehicleMileage, setVehicleMileage] = useState(45000);
  const [newPackItem, setNewPackItem] = useState<Record<string, string>>({});
  const [newRsvpName, setNewRsvpName] = useState<Record<string, string>>({});
  // Empty mileage keeps the vehicle's current reading.
  const [vehicleServiceLog, setVehicleServiceLog] = useState<Record<string, { mileage: number | null; note: string }>>({});

  const trips = useMemo(() => records.filter((r) => r.type === 'trip'), [records]);
  const parties = useMemo(() => records.filter((r) => r.type === 'party'), [records]);
  const people = useMemo(() => records.filter((r) => r.type === 'person'), [records]);
  const gifts = useMemo(() => records.filter((r) => r.type === 'gift'), [records]);
  const homeAssets = useMemo(() => records.filter((r) => r.type === 'home_asset'), [records]);
  const storageItems = useMemo(() => records.filter((r) => r.type === 'storage_item'), [records]);
  const petsPlants = useMemo(() => records.filter((r) => r.type === 'pet_plant'), [records]);
  const vehicles = useMemo(() => records.filter((r) => r.type === 'vehicle'), [records]);

  if (mode === 'travel') {
    return (
      <div className="dp-paper-sheet dp-stack" data-paper={settings.paperMaterial} style={{ padding: 'var(--dp-space-5)' }}>
        <div className="dp-between">
          <h2>
            <Plane size={20} style={{ verticalAlign: '-3px' }} /> Travel Itineraries, Smart Packing & Party Hosting
          </h2>
          <button type="button" className="dp-btn dp-btn-sm" onClick={() => window.print()}>
            <Printer size={14} /> Print Offline Itinerary / Packing List
          </button>
        </div>

        {isPhone && <PhoneFab label="Plan trip" showLabel action="travel.createTrip" onClick={() => setAddOpen(true)} />}
        <PhoneFormSheet phone={isPhone} open={addOpen} onClose={() => setAddOpen(false)} title="Plan a trip"
          dirty={Boolean(tripTitle.trim() || tripNotes.trim())} discardTitle="Discard this trip?" onDiscard={() => { setTripTitle(''); setTripNotes(''); }}
          footer={(close) => <DialogActions formId="dp-trip-add-form" onCancel={close} saveLabel="Plan Trip" saveDisabled={tripInvalid} />}>
        <form
          id="dp-trip-add-form" data-action="travel.createTrip"
          className="dp-card dp-stack"
          style={{ padding: 12 }}
          onSubmit={guardForm('form-1', async (e) => {
            e.preventDefault();
            const title = requireViewText(e.currentTarget, 'destination', 'Enter a trip destination.');
            if (tripInvalid) return;
            const packing = [
              { item: 'Outfits / Tops', qty: tripDays * tripTravelers, packed: false },
              { item: 'Socks & Underwear', qty: (tripDays + 1) * tripTravelers, packed: false },
              { item: 'Chargers & Adapters', qty: tripTravelers, packed: false },
              { item: 'Toiletries Bag', qty: tripTravelers, packed: false },
              { item: 'Pre-departure: Pause mail & water plants', qty: 1, packed: false },
            ];
            await createRecord('trip', title, {
              startDate: tripStart,
              endDate: addDaysIso(tripStart, Math.max(1, tripDays - 1)),
              days: tripDays,
              travelers: tripTravelers,
              itinerary: tripNotes || 'Flight & lodging details…',
              packing,
            });
            setTripTitle('');
            setTripNotes('');
            setAddOpen(false);
            pushToast('Created trip with auto-multiplied packing list (projected to Countdowns!)');
          })}
        >
          <div className="dp-row">
            <input name="destination" aria-required="true" aria-label="Trip destination" enterKeyHint="next" className="dp-input" style={{ flex: 2 }} placeholder="Trip destination…" value={tripTitle} onChange={(e) => setTripTitle(e.target.value)} />
            <input aria-label="Trip start date" type="date" className="dp-input" style={{ width: 'auto' }} value={tripStart} onChange={(e) => setTripStart(e.target.value)} />
            <IntegerInput className="dp-field-inline dp-field-xs" label="Duration" unit="days" min={1} max={60} value={tripDays}
              onCommit={(next) => { if (next !== null) setTripDays(next); }} onValidityChange={markNum('tripDays')} />
            <IntegerInput className="dp-field-inline dp-field-xs" label="Travelers" unit="ppl" min={1} max={12} value={tripTravelers}
              onCommit={(next) => { if (next !== null) setTripTravelers(next); }} onValidityChange={markNum('tripTravelers')} />
            {!isPhone && <button type="submit" className="dp-btn dp-btn-primary dp-btn-sm" disabled={tripInvalid}><Plus size={14} /> Plan Trip</button>}
          </div>
          <input aria-label="Trip notes" className="dp-input" placeholder="Flights, lodging confirmations, addresses…" value={tripNotes} onChange={(e) => setTripNotes(e.target.value)} />
        </form>
        </PhoneFormSheet>

        <div className="dp-grid-2">
          {trips.map((tr) => {
            const p = tr.payload as {
              startDate: string;
              endDate: string;
              travelers: number;
              itinerary: string;
              packing: Array<{ item: string; qty: number; packed: boolean }>;
            };
            return (
              <div key={tr.id} className="dp-card dp-stack" style={{ padding: 14 }}>
                <div className="dp-between">
                  <strong>✈️ {tr.title}</strong>
                  <div className="dp-row" style={{ gap: 6 }}>
                    <span className="dp-pill">{p.startDate} → {p.endDate} ({p.travelers} ppl)</span>
                    <button type="button" className="dp-icon-btn" title="Move trip to Trash" aria-label={`Move trip ${tr.title} to Trash`} onClick={() => void trashWithFeedback(tr.id, pushToast)}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
                <textarea
                  aria-label={`Itinerary for ${tr.title}`}
                  className="dp-textarea"
                  style={{ minHeight: 54, fontSize: '0.84rem' }}
                  placeholder="Flights, lodging confirmations, itinerary…"
                  defaultValue={p.itinerary || ''}
                  onBlur={(e) => {
                    if (e.target.value !== p.itinerary) {
                      void updateRecord(tr.id, (c) => ({ ...c, payload: { ...c.payload, itinerary: e.target.value } }));
                    }
                  }}
                />
                <div className="dp-stack" style={{ gap: 4 }}>
                  {(p.packing ?? []).map((pk, idx) => (
                    <div key={idx} className="dp-between" style={{ fontSize: '0.86rem' }}>
                      <label className="dp-row" style={{ cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={pk.packed}
                          onChange={() =>
                            void updateRecord(tr.id, (c) => ({
                              ...c,
                              payload: {
                                ...c.payload,
                                packing: ((c.payload as typeof p).packing ?? []).map((x, i) => (i === idx ? { ...x, packed: !x.packed } : x)),
                              },
                            }))
                          }
                        />
                        <span style={{ textDecoration: pk.packed ? 'line-through' : undefined }}>
                          {pk.item} × {pk.qty}
                        </span>
                      </label>
                      <button
                        type="button"
                        className="dp-icon-btn"
                        style={{ width: 22, height: 22 }}
                        aria-label={`Remove ${pk.item}`}
                        onClick={() =>
                          void updateRecord(tr.id, (c) => ({
                            ...c,
                            payload: { ...c.payload, packing: ((c.payload as typeof p).packing ?? []).filter((_, i) => i !== idx) },
                          }))
                        }
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  ))}
                  <div className="dp-row" style={{ gap: 4, marginTop: 4 }}>
                    <input
                      aria-label={`Add packing item to ${tr.title}`}
                      enterKeyHint="done"
                      className="dp-input"
                      style={{ flex: 1, fontSize: '0.82rem', padding: '4px 8px' }}
                      placeholder="+ Add custom packing item (e.g., Passport)…"
                      value={newPackItem[tr.id] ?? ''}
                      onChange={(e) => setNewPackItem((prev) => ({ ...prev, [tr.id]: e.target.value }))}
                      onKeyDown={(e) => {
                        if (e.key !== 'Enter') return;
                        e.preventDefault();
                        const item = (newPackItem[tr.id] ?? '').trim();
                        if (!item) return;
                        setNewPackItem((prev) => ({ ...prev, [tr.id]: '' }));
                        void updateRecord(tr.id, (c) => ({
                          ...c,
                          payload: { ...c.payload, packing: [...(((c.payload as typeof p).packing) ?? []), { item, qty: 1, packed: false }] },
                        }));
                      }}
                    />
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm"
                      onClick={() => {
                        const item = (newPackItem[tr.id] ?? '').trim();
                        if (!item) return;
                        setNewPackItem((prev) => ({ ...prev, [tr.id]: '' }));
                        void updateRecord(tr.id, (c) => ({
                          ...c,
                          payload: { ...c.payload, packing: [...(((c.payload as typeof p).packing) ?? []), { item, qty: 1, packed: false }] },
                        }));
                      }}
                    >
                      + Add
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Party Hosting Mode */}
        <div className="dp-card dp-stack">
          <h4>🎉 Party Hosting Mode (RSVPs & Auto-Scaling Menu Count)</h4>
          <form
            className="dp-row"
            onSubmit={guardForm('form-2', async (e) => {
              e.preventDefault();
              requireViewText(e.currentTarget, 'party-title', 'Enter a name for the gathering.');
              if (numInvalid.partyGuests) return;
              await createRecord('party', partyTitle.trim(), { guestCount: partyGuests, dietaryNotes: 'None', rsvps: [] });
              setPartyTitle('');
              pushToast('Created party hosting workspace');
            })}
          >
            <input name="party-title" aria-required="true" aria-label="Gathering or dinner party" className="dp-input" style={{ flex: 2 }} placeholder="Gathering / dinner party…" value={partyTitle} onChange={(e) => setPartyTitle(e.target.value)} />
            <IntegerInput className="dp-field-inline dp-field-xs" label="Guests" min={2} max={200} value={partyGuests}
              onCommit={(next) => { if (next !== null) setPartyGuests(next); }} onValidityChange={markNum('partyGuests')} />
            <button type="submit" className="dp-btn dp-btn-primary dp-btn-sm" disabled={Boolean(numInvalid.partyGuests)}>Create Party</button>
          </form>
          {parties.map((pt) => {
            const p = pt.payload as { guestCount: number; dietaryNotes?: string; rsvps?: Array<{ name: string; status: 'Going' | 'Maybe' | 'Declined' }> };
            const rsvps = p.rsvps ?? [];
            const goingCount = rsvps.filter((r) => r.status === 'Going').length;
            return (
              <div key={pt.id} className="dp-stack" style={{ padding: 10, background: 'var(--dp-surface-2)', borderRadius: 6, gap: 6 }}>
                <div className="dp-between" style={{ flexWrap: 'wrap', gap: 6 }}>
                  <strong>{pt.title} ({p.guestCount} guests · {goingCount} RSVPs going · scale {(p.guestCount / 4).toFixed(1)}×)</strong>
                  <div className="dp-row">
                    <button type="button" className="dp-btn dp-btn-sm" onClick={() => void updateRecord(pt.id, (c) => ({ ...c, payload: { ...c.payload, guestCount: Math.max(1, p.guestCount - 1) } }))}>−1 Guest</button>
                    <button type="button" className="dp-btn dp-btn-sm" onClick={() => void updateRecord(pt.id, (c) => ({ ...c, payload: { ...c.payload, guestCount: p.guestCount + 1 } }))}>+1 Guest</button>
                    <button type="button" className="dp-icon-btn" title="Move party to Trash" aria-label={`Move party ${pt.title} to Trash`} onClick={() => void trashWithFeedback(pt.id, pushToast)}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
                <input
                  aria-label={`Dietary notes for ${pt.title}`}
                  className="dp-input"
                  style={{ fontSize: '0.8rem', padding: '4px 8px' }}
                  placeholder="Dietary notes (e.g., 2 gluten-free, 1 nut allergy)…"
                  defaultValue={p.dietaryNotes && p.dietaryNotes !== 'None' ? p.dietaryNotes : ''}
                  onBlur={(e) => void updateRecord(pt.id, (c) => ({ ...c, payload: { ...c.payload, dietaryNotes: e.target.value.trim() || 'None' } }))}
                />
                <div className="dp-row" style={{ gap: 5, flexWrap: 'wrap' }}>
                  {rsvps.map((r, idx) => (
                    <button
                      key={`${r.name}-${idx}`}
                      type="button"
                      className={`dp-chip ${r.status === 'Going' ? 'active' : ''}`}
                      title="Click to cycle Going / Maybe / Declined"
                      onClick={() => {
                        const order: Array<'Going' | 'Maybe' | 'Declined'> = ['Going', 'Maybe', 'Declined'];
                        const nextStatus = order[(order.indexOf(r.status) + 1) % order.length];
                        void updateRecord(pt.id, (c) => ({
                          ...c,
                          payload: { ...c.payload, rsvps: rsvps.map((x, i) => (i === idx ? { ...x, status: nextStatus } : x)) },
                        }));
                      }}
                    >
                      {r.name}: {r.status}
                    </button>
                  ))}
                  <input
                    aria-label={`Add guest RSVP to ${pt.title}`}
                    enterKeyHint="done"
                    className="dp-input"
                    style={{ width: 145, fontSize: '0.78rem', padding: '3px 7px' }}
                    placeholder="+ Guest RSVP…"
                    value={newRsvpName[pt.id] ?? ''}
                    onChange={(e) => setNewRsvpName((prev) => ({ ...prev, [pt.id]: e.target.value }))}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter') return;
                      e.preventDefault();
                      const nm = (newRsvpName[pt.id] ?? '').trim();
                      if (!nm) return;
                      setNewRsvpName((prev) => ({ ...prev, [pt.id]: '' }));
                      void updateRecord(pt.id, (c) => ({
                        ...c,
                        payload: { ...c.payload, rsvps: [...rsvps, { name: nm, status: 'Going' as const }] },
                      }));
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (mode === 'people') {
    return (
      <div className="dp-paper-sheet dp-stack" data-paper={settings.paperMaterial} style={{ padding: 'var(--dp-space-5)' }}>
        <h2>
          <HeartHandshake size={20} style={{ verticalAlign: '-3px' }} /> People, Keep-in-Touch & Gift Planner
        </h2>

        {isPhone && <PhoneFab label="Add person" showLabel action="people.create" onClick={() => setAddOpen(true)} />}
        <PhoneFormSheet phone={isPhone} open={addOpen} onClose={() => setAddOpen(false)} title="Add a person"
          dirty={Boolean(personName.trim() || personCoffee.trim() || personSizes.trim())} discardTitle="Discard this person?"
          onDiscard={() => { setPersonName(''); setPersonCoffee(''); setPersonSizes(''); }}
          footer={(close) => <DialogActions formId="dp-person-add-form" onCancel={close} saveLabel="Add Person" saveDisabled={Boolean(numInvalid.personCadence)} />}>
        <form
          id="dp-person-add-form" data-action="people.create"
          className={isPhone ? 'dp-stack' : 'dp-card dp-row'}
          style={{ padding: isPhone ? 0 : 12 }}
          onSubmit={guardForm('form-3', async (e) => {
            e.preventDefault();
            requireViewText(e.currentTarget, 'person-name', 'Enter the person’s name.');
            if (numInvalid.personCadence) return;
            await createRecord('person', personName.trim(), {
              keepInTouchDays: personCadence,
              nextReachOutDate: addDaysIso(logicalToday, personCadence),
              favoriteCoffee: personCoffee,
              sizes: personSizes,
            });
            setPersonName('');
            setPersonCoffee('');
            setPersonSizes('');
            setAddOpen(false);
            pushToast('Saved relationship card');
          })}
        >
          <input name="person-name" aria-required="true" aria-label="Person's name" enterKeyHint="next" className="dp-input" style={{ flex: 2 }} placeholder="Person's name…" value={personName} onChange={(e) => setPersonName(e.target.value)} />
          <input aria-label="Favorite coffee or food" className="dp-input" style={{ flex: 1 }} placeholder="Favorite coffee / food…" value={personCoffee} onChange={(e) => setPersonCoffee(e.target.value)} />
          <input aria-label="Clothing or shoe sizes" className="dp-input" style={{ flex: 1 }} placeholder="Clothing / shoe sizes…" value={personSizes} onChange={(e) => setPersonSizes(e.target.value)} />
          <IntegerInput className="dp-field-inline dp-field-xs" label="Keep in touch every" unit="days" min={1} max={365} value={personCadence}
            onCommit={(next) => { if (next !== null) setPersonCadence(next); }} onValidityChange={markNum('personCadence')} />
          {!isPhone && <button type="submit" className="dp-btn dp-btn-primary dp-btn-sm" disabled={Boolean(numInvalid.personCadence)}><Plus size={14} /> Add Person</button>}
        </form>
        </PhoneFormSheet>

        <div className="dp-grid-2">
          {people.map((pr) => {
            const p = pr.payload as { keepInTouchDays: number; nextReachOutDate: string; favoriteCoffee?: string; sizes?: string };
            return (
              <div key={pr.id} className="dp-card dp-stack" style={{ padding: 12, gap: 6 }}>
                <div className="dp-between">
                  <strong>{pr.title}</strong>
                  <span className="dp-pill">Next check-in: {p.nextReachOutDate}</span>
                </div>
                <div className="dp-muted" style={{ fontSize: '0.82rem' }}>
                  {p.favoriteCoffee ? `☕ ${p.favoriteCoffee} · ` : ''}{p.sizes ? `👕 ${p.sizes}` : ''}
                </div>
                <div className="dp-row">
                  <button
                    type="button"
                    className="dp-btn dp-btn-primary dp-btn-sm"
                    onClick={async () => {
                      const next = addDaysIso(logicalToday, p.keepInTouchDays || 14);
                      await updateRecord(pr.id, (c) => ({ ...c, payload: { ...c.payload, nextReachOutDate: next } }));
                      pushToast(`Caught up with ${pr.title}! Next gentle nudge: ${next}`);
                    }}
                  >
                    <Check size={13} /> Caught Up Today
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn-danger dp-btn-sm"
                    onClick={() => setPersonToDelete({ id: pr.id, name: pr.title })}
                  >
                    <Trash2 size={13} /> Delete
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Gift Planner */}
        <div className="dp-card dp-stack">
          <h4><Gift size={15} /> Gift Planner</h4>
          <form
            className="dp-row"
            onSubmit={guardForm('form-4', async (e) => {
              e.preventDefault();
              requireViewText(e.currentTarget, 'gift-idea', 'Enter a gift idea.');
              if (numInvalid.giftBudget) return;
              await createRecord('gift', giftIdea.trim(), { recipient: giftFor || 'Friend', budget: giftBudget, stage: 'Idea' });
              setGiftIdea('');
              pushToast('Saved gift idea');
            })}
          >
            <input name="gift-idea" aria-required="true" aria-label="Gift idea" className="dp-input" style={{ flex: 2 }} placeholder="Gift idea…" value={giftIdea} onChange={(e) => setGiftIdea(e.target.value)} />
            <input aria-label="Gift recipient" className="dp-input" style={{ flex: 1 }} placeholder="For whom?" value={giftFor} onChange={(e) => setGiftFor(e.target.value)} />
            <CurrencyInput className="dp-field-inline dp-field-xs" label="Budget" min={0} max={1_000_000} value={giftBudget}
              onCommit={(next) => { if (next !== null) setGiftBudget(next); }} onValidityChange={markNum('giftBudget')} />
            <button type="submit" className="dp-btn dp-btn-primary dp-btn-sm" disabled={Boolean(numInvalid.giftBudget)}>Add Gift</button>
          </form>
          {gifts.map((g) => {
            const p = g.payload as { recipient: string; budget: number; stage: string };
            const stages = ['Idea', 'Purchased', 'Wrapped', 'Delivered'];
            const nextStage = stages[(stages.indexOf(p.stage) + 1) % stages.length];
            return (
              <div key={g.id} className="dp-between" style={{ padding: 8, background: 'var(--dp-surface-2)', borderRadius: 6 }}>
                <span><strong>{g.title}</strong> for {p.recipient} (${p.budget})</span>
                <div className="dp-row" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={() => void updateRecord(g.id, (c) => ({ ...c, payload: { ...c.payload, stage: nextStage } }))}
                  >
                    Stage: {p.stage} → {nextStage}
                  </button>
                  <button type="button" className="dp-icon-btn" title="Move gift idea to Trash" aria-label={`Move gift idea ${g.title} to Trash`} onClick={() => void trashWithFeedback(g.id, pushToast)}>
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Explicit Person Cascade Modal (Section 15.05: unlink or trash linked Birthdays) */}
        <ModalDialog open={Boolean(personToDelete)} onClose={() => setPersonToDelete(null)} title={`Delete ${personToDelete?.name || 'Person'}?`}>
          <p className="dp-muted" style={{ margin: 0 }}>
            How should any linked Birthdays or Anniversaries for {personToDelete?.name} be handled?
          </p>
          <div className="dp-row" style={{ justifyContent: 'flex-end' }}>
            <button
              type="button"
              className="dp-btn"
              onClick={guardAction('action-1', async () => {
                if (!personToDelete) return;
                await softDeleteRecord(personToDelete.id, { personBirthdayAction: 'unlink' });
                setPersonToDelete(null);
                pushToast('Moved person to Trash and kept Birthdays unlinked', { canUndo: true });
              })}
            >
              Keep Birthdays (Unlink)
            </button>
            <button
              type="button"
              className="dp-btn dp-btn-danger"
              onClick={guardAction('action-2', async () => {
                if (!personToDelete) return;
                await softDeleteRecord(personToDelete.id, { personBirthdayAction: 'trash' });
                setPersonToDelete(null);
                pushToast('Moved person & linked Birthdays to Trash', { canUndo: true });
              })}
            >
              Also Trash Linked Birthdays
            </button>
          </div>
        </ModalDialog>
      </div>
    );
  }

  // Home Assets, Vehicles, Pets/Plants & Storage Locator (Section 13.07)
  return (
    <div className="dp-paper-sheet dp-stack" data-paper={settings.paperMaterial} style={{ padding: 'var(--dp-space-5)' }}>
      <h2>
        <Wrench size={20} style={{ verticalAlign: '-3px' }} /> Home Asset Vault, Vehicles, Pets, Plants & Storage Locator
      </h2>

      <div className="dp-grid-2">
        {/* Room/Zone/Shelf/Bin Storage Locator (indexed in Global Fuzzy Search!) */}
        <div className="dp-card dp-stack">
          <h4><Box size={15} /> Storage Bin Locator (Global Search Indexed)</h4>
          <form
            className="dp-row"
            onSubmit={guardForm('form-5', async (e) => {
              e.preventDefault();
              if (!storageItemName.trim()) return;
              await createRecord('storage_item', storageItemName.trim(), { binLocation: storageBinLocation.trim() });
              setStorageItemName('');
              pushToast('Indexed storage item for Global Search');
            })}
          >
            <input aria-label="Storage item" className="dp-input" style={{ flex: 1 }} placeholder='Item (e.g., "holiday lights")' value={storageItemName} onChange={(e) => setStorageItemName(e.target.value)} />
            <input aria-label="Room, shelf or bin" className="dp-input" style={{ flex: 1 }} placeholder="Room / Shelf / Bin #" value={storageBinLocation} onChange={(e) => setStorageBinLocation(e.target.value)} />
            <button type="submit" className="dp-btn dp-btn-primary dp-btn-sm">Save</button>
          </form>
          {storageItems.map((si) => (
            <div key={si.id} className="dp-between" style={{ fontSize: '0.86rem' }}>
              <strong>{si.title}</strong>
              <div className="dp-row" style={{ gap: 6 }}>
                <span className="dp-pill highlight">📦 {String((si.payload as { binLocation?: string }).binLocation)}</span>
                <button type="button" className="dp-icon-btn" style={{ width: 22, height: 22 }} title="Move storage item to Trash" aria-label={`Move ${si.title} to Trash`} onClick={() => void trashWithFeedback(si.id, pushToast)}>
                  <Trash2 size={12} />
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Home Asset Vault */}
        <div className="dp-card dp-stack">
          <h4>Home Assets (Filters, Paint Codes, Serials)</h4>
          <form
            className="dp-row"
            onSubmit={guardForm('form-6', async (e) => {
              e.preventDefault();
              requireViewText(e.currentTarget, 'assetName', 'Enter an asset name.');
              await createRecord('home_asset', assetName.trim(), { modelNumber: assetSpec });
              setAssetName('');
              setAssetSpec('');
              pushToast('Saved home asset');
            })}
          >
            <input data-action="home_assets.create" aria-label="Home asset" className="dp-input" style={{ flex: 1 }} placeholder="Asset (e.g., HVAC Furnace)" name="assetName" aria-required="true" value={assetName} onChange={(e) => setAssetName(e.target.value)} />
            <input aria-label="Filter size, paint code or serial" className="dp-input" style={{ flex: 1 }} placeholder="Filter size / paint code / serial" value={assetSpec} onChange={(e) => setAssetSpec(e.target.value)} />
            <button type="submit" className="dp-btn dp-btn-primary dp-btn-sm">Save</button>
          </form>
          {homeAssets.map((a) => (
            <div key={a.id} className="dp-between" style={{ fontSize: '0.86rem' }}>
              <strong>{a.title}</strong>
              <div className="dp-row" style={{ gap: 6 }}>
                <span className="dp-muted">{String((a.payload as { modelNumber?: string }).modelNumber || '')}</span>
                <button type="button" className="dp-icon-btn" style={{ width: 22, height: 22 }} title="Move home asset to Trash" aria-label={`Move ${a.title} to Trash`}
                  onClick={guardAction(`trash-asset-${a.id}`, async () => {
                    const { trashed } = await softDeleteRecord(a.id);
                    if (!trashed) throw new Error('This home asset is no longer available to move to Trash.');
                    pushToast(`Moved "${trashed.title}" to Trash`, { canUndo: true });
                  })}>
                  <Trash2 size={12} />
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Vehicle Service Logs */}
        <div className="dp-card dp-stack">
          <h4><Car size={15} /> Vehicle Service Logs</h4>
          <form
            className="dp-row"
            onSubmit={guardForm('form-7', async (e) => {
              e.preventDefault();
              if (!vehicleName.trim() || numInvalid.vehicleMileage) return;
              await createRecord('vehicle', vehicleName.trim(), { mileage: vehicleMileage, nextOilChangeMileage: vehicleMileage + 5000 });
              setVehicleName('');
              pushToast('Saved vehicle service log');
            })}
          >
            <input aria-label="Vehicle" className="dp-input" style={{ flex: 1 }} placeholder="Vehicle (e.g., Subaru Outback)" value={vehicleName} onChange={(e) => setVehicleName(e.target.value)} />
            <IntegerInput className="dp-field-inline dp-field-compact" label="Mileage" hideLabel unit="mi" min={0} max={2_000_000} value={vehicleMileage}
              onCommit={(next) => { if (next !== null) setVehicleMileage(next); }} onValidityChange={markNum('vehicleMileage')} />
            <button type="submit" className="dp-btn dp-btn-primary dp-btn-sm" disabled={Boolean(numInvalid.vehicleMileage)}>Save</button>
          </form>
          {vehicles.map((v) => {
            const p = v.payload as { mileage: number; nextOilChangeMileage: number; serviceHistory?: Array<{ date: string; mileage: number; note: string }> };
            const draft = vehicleServiceLog[v.id] ?? { mileage: p.mileage, note: '' };
            const draftInvalid = Boolean(numInvalid[`svc-${v.id}`]);
            return (
              <div key={v.id} className="dp-stack" style={{ padding: 8, background: 'var(--dp-surface-2)', borderRadius: 6, gap: 6, fontSize: '0.84rem' }}>
                <div className="dp-between">
                  <strong>{v.title}</strong>
                  <div className="dp-row" style={{ gap: 6 }}>
                    <span className="dp-pill">{p.mileage.toLocaleString()} mi · Next oil: {p.nextOilChangeMileage.toLocaleString()} mi</span>
                    <button type="button" className="dp-icon-btn" style={{ width: 22, height: 22 }} title="Move vehicle to Trash" aria-label={`Move ${v.title} to Trash`} onClick={() => void trashWithFeedback(v.id, pushToast)}>
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
                <div className="dp-row" style={{ gap: 4 }}>
                  <IntegerInput className="dp-field-inline dp-field-compact" label={`Service mileage for ${v.title}`} hideLabel unit="mi" allowEmpty min={0} max={2_000_000}
                    placeholder="Mileage" value={draft.mileage}
                    onCommit={(next) => setVehicleServiceLog((prev) => ({ ...prev, [v.id]: { ...(prev[v.id] ?? draft), mileage: next } }))}
                    onValidityChange={markNum(`svc-${v.id}`)} />
                  <input
                    aria-label={`Service note for ${v.title}`}
                    className="dp-input"
                    style={{ flex: 1, padding: '3px 6px', fontSize: '0.78rem' }}
                    placeholder="Service note (e.g., Oil change + tire rotation)"
                    value={draft.note}
                    onChange={(e) => setVehicleServiceLog((prev) => ({ ...prev, [v.id]: { ...(prev[v.id] ?? draft), note: e.target.value } }))}
                  />
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    disabled={draftInvalid}
                    onClick={async () => {
                      if (draftInvalid) return;
                      const mi = draft.mileage ?? p.mileage;
                      const note = draft.note.trim() || 'Mileage update';
                      const isOil = /oil/i.test(note);
                      await updateRecord(v.id, (c) => ({
                        ...c,
                        payload: {
                          ...c.payload,
                          mileage: mi,
                          nextOilChangeMileage: isOil ? mi + 5000 : p.nextOilChangeMileage,
                          serviceHistory: [{ date: logicalToday, mileage: mi, note }, ...(p.serviceHistory ?? [])].slice(0, 20),
                        },
                      }));
                      setVehicleServiceLog((prev) => ({ ...prev, [v.id]: { mileage: mi, note: '' } }));
                      pushToast(`Logged service for ${v.title}`);
                    }}
                  >
                    + Log Service
                  </button>
                </div>
                {(p.serviceHistory ?? []).slice(0, 3).map((sh, i) => (
                  <div key={i} className="dp-muted" style={{ fontSize: '0.75rem' }}>
                    {sh.date} @ {sh.mileage.toLocaleString()} mi — {sh.note}
                  </div>
                ))}
              </div>
            );
          })}
        </div>

        {/* Pet & Plant Care Cards */}
        <div className="dp-card dp-stack">
          <h4><PawPrint size={15} /> Pet & Plant Care Cards</h4>
          <form
            className="dp-row"
            onSubmit={guardForm('form-8', async (e) => {
              e.preventDefault();
              if (!petPlantName.trim()) return;
              await createRecord('pet_plant', petPlantName.trim(), { careNotes: petPlantCare });
              setPetPlantName('');
              setPetPlantCare('');
              pushToast('Saved care card');
            })}
          >
            <input aria-label="Pet or plant name" className="dp-input" style={{ flex: 1 }} placeholder="Pet or Plant name…" value={petPlantName} onChange={(e) => setPetPlantName(e.target.value)} />
            <input aria-label="Care notes" className="dp-input" style={{ flex: 1 }} placeholder="Feeding / vet / watering light notes" value={petPlantCare} onChange={(e) => setPetPlantCare(e.target.value)} />
            <button type="submit" className="dp-btn dp-btn-primary dp-btn-sm">Save</button>
          </form>
          {petsPlants.map((pp) => (
            <div key={pp.id} className="dp-between" style={{ fontSize: '0.86rem' }}>
              <strong>{pp.title}</strong>
              <div className="dp-row" style={{ gap: 6 }}>
                <span className="dp-muted">{String((pp.payload as { careNotes?: string }).careNotes || '')}</span>
                <button type="button" className="dp-icon-btn" style={{ width: 22, height: 22 }} title="Move care card to Trash" aria-label={`Move ${pp.title} to Trash`} onClick={() => void trashWithFeedback(pp.id, pushToast)}>
                  <Trash2 size={12} />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
