import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, GripVertical, MoreHorizontal, Play } from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { musicPlayer } from '../../core/musicPlayer';
import {
  currentPlayerLayout, defaultPlayerLayout, miniElements, miniInlineCapacity, normalizePlayerLayout, playerButtonElements, playerElements,
  playerLayoutKey, playerLayoutStyle, playerSurfaces, savedSyncedPlayerLayout, splitMiniPlayerParts, syncPlayerLayout,
  type PlayerElement, type PlayerLayout, type PlayerSurface,
} from '../../core/musicPlayerLayouts';
import type { MusicConfig } from '../../core/types';

const themes = [['theme', 'Planaday theme'], ['dim', 'Dim'], ['artwork', 'Album artwork accent']] as const;
const numeric = [ ['artwork', 'Artwork size', 70, 420], ['buttons', 'Button size', 44, 64], ['spacing', 'Spacing', 2, 24],
  ['padding', 'Padding', 4, 32], ['rounding', 'Corner rounding', 0, 32], ['quickRows', 'Quick-action rows', 1, 4] ] as const;

export function MusicPlayerCustomization({ musicCfg, onPatch }: { musicCfg: MusicConfig; onPatch: (value: Partial<MusicConfig>) => void }) {
  const { settings, records, pushToast } = useApp();
  const [surface, setSurface] = useState<PlayerSurface>('phone');
  const [mode, setMode] = useState(musicCfg.layoutMode ?? 'simple');
  const [selected, setSelected] = useState('');
  const [name, setName] = useState('');
  const [past, setPast] = useState<PlayerLayout[]>([]);
  const [future, setFuture] = useState<PlayerLayout[]>([]);
  const [draft, setDraft] = useState(() => currentPlayerLayout(settings, records, surface, mode) ?? defaultPlayerLayout(surface, musicCfg.playerDisplay?.layout));
  const [viewport, setViewport] = useState({ width: window.innerWidth, height: window.innerHeight });
  const [insets, setInsets] = useState(0);
  const previewRef = useRef<HTMLDivElement>(null);
  const dragging = useRef<PlayerElement | null>(null);
  const pointerDrag = useRef<{ id: PlayerElement; x: number; y: number; moved: boolean; pointer: number } | null>(null);
  const [dragState, setDragState] = useState<{ id: PlayerElement; over: PlayerElement | null } | null>(null);
  const pref = musicCfg.playerLayouts ?? {};
  const presets = pref.presets ?? [];
  const saved = presets.find(preset => preset.id === selected);

  useEffect(() => {
    function resize() { setViewport({ width: window.innerWidth, height: window.innerHeight }); }
    window.addEventListener('resize', resize);
    void musicPlayer.getViewportInsets()?.then(value => setInsets((value?.top ?? 0) + (value?.bottom ?? 0)));
    return () => window.removeEventListener('resize', resize);
  }, []);

  function setLayout(next: PlayerLayout) {
    setPast(history => [...history.slice(-24), draft]);
    setFuture([]);
    setDraft(normalizePlayerLayout(next, surface));
  }

  function switchEditor(nextSurface: PlayerSurface, nextMode: 'simple' | 'advanced') {
    setSurface(nextSurface); setMode(nextMode); setPast([]); setFuture([]);
    setDraft(currentPlayerLayout(settings, records, nextSurface, nextMode) ?? defaultPlayerLayout(nextSurface, musicCfg.playerDisplay?.layout));
  }

  function reorder(from: PlayerElement, to: PlayerElement) {
    if (from === to) return;
    const components = [...draft.components];
    const origin = components.findIndex(item => item.id === from);
    const target = components.findIndex(item => item.id === to);
    if (origin < 0 || target < 0) return;
    const [item] = components.splice(origin, 1);
    components.splice(target, 0, item);
    setLayout({ ...draft, components });
  }

  async function applyLayout(layout: PlayerLayout, sync = Boolean(pref.sync), adoptRemote = false) {
    const key = playerLayoutKey(settings, surface, mode);
    try {
      const existing = adoptRemote ? savedSyncedPlayerLayout(settings, records, surface, mode) : undefined;
      if (sync && !existing) await syncPlayerLayout(records, key, layout);
      if (existing) setLayout(existing);
      onPatch({ playerLayouts: { ...pref, sync, local: { ...pref.local, [key]: existing ?? layout } } });
      pushToast('Player layout applied.');
    } catch { pushToast('Could not save the synced layout in this workspace.'); }
  }

  const selectedComponents = draft.components.filter(item => item.visible);
  const miniSplit = surface === 'mini' ? splitMiniPlayerParts(draft.components, miniInlineCapacity(Math.min(viewport.width, 450), draft.buttons, draft.spacing)) : null;
  const previewComponents = miniSplit ? miniSplit.inline : selectedComponents;
  const partAt = (x: number, y: number): PlayerElement | null => {
    const element = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-part]');
    const id = element && previewRef.current?.contains(element) ? element.dataset.part as PlayerElement : null;
    return id && Object.hasOwn(playerElements, id) ? id : null;
  };
  const viewportWidth = surface === 'phone' ? Math.min(430, viewport.width) : surface === 'landscape' ? Math.max(640, viewport.width) : viewport.width;
  const viewportHeight = surface === 'landscape' ? Math.min(420, viewport.height) : viewport.height;
  const previewWidth = Math.min(viewportWidth, 450);
  const previewHeight = surface === 'mini' ? 104 : Math.max(160, viewportHeight - insets - 64);
  const buttonCount = selectedComponents.filter(item => playerButtonElements.includes(item.id)).length;
  const estimated = (selectedComponents.some(item => item.id === 'artwork') ? draft.artwork : 0) +
    Math.ceil(buttonCount / Math.max(1, Math.floor(previewWidth / (draft.buttons + draft.spacing)))) * (draft.buttons + draft.spacing) +
    (selectedComponents.length - buttonCount - 1) * (22 + draft.spacing) + draft.padding * 2;

  return <details className="dp-card dp-player-customization">
    <summary>Player Customization</summary>
    <div className="dp-stack" style={{ gap: '0.65rem', marginTop: '0.65rem' }}>
      <div className="dp-row dp-playlist-quick-actions">
        <label>Player <select className="dp-input" value={surface} onChange={event => switchEditor(event.target.value as PlayerSurface, mode)}>
          {Object.entries(playerSurfaces).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>
        <label>Mode <select className="dp-input" value={mode} onChange={event => switchEditor(surface, event.target.value as typeof mode)}>
          <option value="simple">Simple</option><option value="advanced">Advanced</option>
        </select></label>
        <label><input type="checkbox" checked={Boolean(pref.sync)} onChange={event => void applyLayout(draft, event.target.checked, event.target.checked)} /> Sync layouts through Planaday</label>
      </div>
      <div className="dp-custom-preview dp-custom-player" ref={previewRef} aria-label="Player layout preview" data-background={draft.background}
        data-captions={draft.captions} data-scroll={draft.scrolling}
        style={{ ...playerLayoutStyle(draft), maxWidth: previewWidth, maxHeight: Math.min(previewHeight, 510) }}>
        {previewComponents.map(item => <div key={item.id} className={`dp-custom-item${playerButtonElements.includes(item.id) ? ' dp-custom-action' : ''}`} data-part={item.id}
          data-dragging={dragState?.id === item.id} data-drop-target={dragState?.over === item.id && dragState.id !== item.id}
          style={{ '--player-part-scale': item.size / 100 } as React.CSSProperties}
          onPointerDown={event => {
            if (event.button !== 0) return;
            pointerDrag.current = { id: item.id, x: event.clientX, y: event.clientY, moved: false, pointer: event.pointerId };
            event.currentTarget.setPointerCapture?.(event.pointerId);
          }}
          onPointerMove={event => {
            const drag = pointerDrag.current;
            if (!drag || drag.pointer !== event.pointerId) return;
            if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 8) return;
            drag.moved = true;
            setDragState({ id: drag.id, over: partAt(event.clientX, event.clientY) });
          }}
          onPointerUp={event => {
            const drag = pointerDrag.current;
            pointerDrag.current = null;
            setDragState(null);
            if (!drag?.moved || drag.pointer !== event.pointerId) return;
            const target = partAt(event.clientX, event.clientY);
            if (target) reorder(drag.id, target);
          }}
          onPointerCancel={() => { pointerDrag.current = null; setDragState(null); }}>
          {item.id === 'artwork' ? <div className="dp-custom-preview-art" aria-label="Artwork position" /> : item.id === 'play' ? <Play size={20} /> : playerElements[item.id]}
        </div>)}
        {!!miniSplit?.overflow.length && <div className="dp-custom-item dp-custom-action" data-part="more"
          title={`More menu: ${miniSplit.overflow.map(item => playerElements[item.id]).join(', ')}`}>
          <MoreHorizontal size={18} aria-hidden="true" /> More ({miniSplit.overflow.length})
        </div>}
      </div>
      <small className="dp-muted">Drag parts in the preview to reorder them, or use the move buttons under Components and quick actions.{surface === 'mini' ? ' Actions that do not fit on a narrow screen move to the More menu automatically.' : ''}</small>
      {estimated > previewHeight && surface !== 'mini' && <p role="status" className="dp-muted">This layout may exceed the available screen height. Reduce artwork or spacing, use Fit to screen, or enable scrolling.</p>}
      <div className="dp-row dp-playlist-quick-actions">
        <button type="button" className="dp-btn" onClick={() => setLayout({ ...draft, autoFit: true, scrolling: false, artwork: Math.min(draft.artwork, 165), spacing: 3, padding: 4 })}>Fit to screen</button>
        <button type="button" className="dp-btn" onClick={() => setLayout(defaultPlayerLayout(surface))}>Reset to Default</button>
        <button type="button" className="dp-btn" disabled={!past.length} onClick={() => {
          setFuture([draft, ...future]); setDraft(past[past.length - 1]); setPast(past.slice(0, -1));
        }}>Undo</button>
        <button type="button" className="dp-btn" disabled={!future.length} onClick={() => {
          setPast([...past, draft]); setDraft(future[0]); setFuture(future.slice(1));
        }}>Redo</button>
        <button type="button" className="dp-btn primary" onClick={() => void applyLayout(draft)}>Apply layout</button>
      </div>
      <details>
        <summary>Appearance and sizing</summary>
        <div className="dp-custom-settings-grid">
          {numeric.map(([id, label, min, max]) => <label key={id}>{label} <output>{draft[id]}</output>
            <input type="range" min={surface === 'mini' && id === 'artwork' ? 28 : min} max={surface === 'mini' && id === 'artwork' ? 80 : max}
              value={draft[id]} onChange={event => setLayout({ ...draft, [id]: Number(event.target.value) })} />
          </label>)}
          {(['align', 'vertical'] as const).map(id => <label key={id}>{id === 'align' ? 'Horizontal alignment' : 'Vertical alignment'}
            <select className="dp-input" value={draft[id]} onChange={event => setLayout({ ...draft, [id]: event.target.value })}>
              <option value="start">Start</option><option value="center">Center</option><option value="end">End</option>
            </select></label>)}
          <label>Background <select className="dp-input" value={draft.background} onChange={event => setLayout({ ...draft, background: event.target.value as PlayerLayout['background'] })}>
            {themes.map(([key, title]) => <option key={key} value={key}>{title}</option>)}</select></label>
          <label><input type="checkbox" checked={draft.captions} onChange={event => setLayout({ ...draft, captions: event.target.checked })} /> Icon and text buttons</label>
          <label><input type="checkbox" checked={draft.scrolling} onChange={event => setLayout({ ...draft, scrolling: event.target.checked })} /> Allow scrolling</label>
          <label><input type="checkbox" checked={draft.autoFit} onChange={event => setLayout({ ...draft, autoFit: event.target.checked })} /> Resize artwork to fit</label>
        </div>
      </details>
      <details>
        <summary>Components and quick actions</summary>
        <ul className="dp-custom-components">
          {draft.components.filter(item => surface !== 'mini' || miniElements.includes(item.id)).map((item, index, list) => <li key={item.id} draggable
            onDragStart={event => { dragging.current = item.id; event.dataTransfer.setData('text/plain', item.id); }}
            onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); if (dragging.current) reorder(dragging.current, item.id); dragging.current = null; }}>
            <GripVertical size={15} aria-hidden="true" />
            <label><input type="checkbox" checked={item.visible} disabled={item.id === 'play'} onChange={event => setLayout({ ...draft,
              components: draft.components.map(part => part.id === item.id ? { ...part, visible: event.target.checked } : part) })} /> {playerElements[item.id]}</label>
            {surface === 'mini' && playerButtonElements.includes(item.id) && item.id !== 'play' && <label className="dp-muted">
              <input type="checkbox" checked={Boolean(item.overflow)} disabled={!item.visible} onChange={event => setLayout({ ...draft,
                components: draft.components.map(part => part.id === item.id ? { ...part, overflow: event.target.checked } : part) })} /> In More menu</label>}
            <input type="range" min={75} max={150} step={5} value={item.size} aria-label={`${playerElements[item.id]} size`}
              onChange={event => setLayout({ ...draft, components: draft.components.map(part => part.id === item.id ? { ...part, size: Number(event.target.value) } : part) })} />
            <button type="button" className="dp-music-icon-btn" disabled={index === 0} aria-label={`Move ${playerElements[item.id]} up`}
              onClick={() => reorder(item.id, list[index - 1].id)}><ArrowUp size={16} /></button>
            <button type="button" className="dp-music-icon-btn" disabled={index === list.length - 1} aria-label={`Move ${playerElements[item.id]} down`}
              onClick={() => reorder(item.id, list[index + 1].id)}><ArrowDown size={16} /></button>
          </li>)}
        </ul>
      </details>
      <details>
        <summary>Layout presets</summary>
        <div className="dp-row dp-playlist-quick-actions">
          <select className="dp-input" aria-label="Layout preset" value={selected} onChange={event => {
            const value = event.target.value;
            setSelected(value);
            const item = presets.find(preset => preset.id === value);
            if (item) { setName(item.name); setLayout(item.layout); }
            else if (value === 'compact' || value === 'balanced' || value === 'artwork' || value === 'advanced') setLayout(defaultPlayerLayout(surface, value));
          }}>
            <option value="">Custom</option><option value="compact">Compact</option><option value="balanced">Balanced</option>
            <option value="artwork">Artwork Focused</option><option value="advanced">Advanced</option>
            {presets.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          <input className="dp-input" value={name} maxLength={60} aria-label="Custom layout name" placeholder="Custom layout name" onChange={event => setName(event.target.value)} />
          <button type="button" className="dp-btn" disabled={!name.trim() || presets.length >= 50} onClick={() => {
            const id = `layout-${globalThis.crypto?.randomUUID?.() ?? Date.now()}`;
            onPatch({ playerLayouts: { ...pref, presets: [...presets, { id, name: name.trim(), layout: draft }] } }); setSelected(id);
          }}>{saved ? 'Duplicate' : 'Save preset'}</button>
          {saved && <><button type="button" className="dp-btn" disabled={!name.trim()} onClick={() => onPatch({ playerLayouts: { ...pref,
            presets: presets.map(item => item.id === saved.id ? { ...item, name: name.trim(), layout: draft } : item) } })}>Update preset</button>
            <button type="button" className="dp-btn" onClick={() => { onPatch({ playerLayouts: { ...pref, presets: presets.filter(item => item.id !== saved.id) } }); setSelected(''); }}>Delete preset</button></>}
          <button type="button" className="dp-btn" onClick={() => {
            const url = URL.createObjectURL(new Blob([JSON.stringify({ version: 1, layout: draft }, null, 2)], { type: 'application/json' }));
            const link = document.createElement('a'); link.href = url; link.download = 'planaday-player-layout.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
          }}>Export</button>
          <label>Import <input type="file" accept=".json,application/json" onChange={async event => {
            const input = event.currentTarget;
            const file = input.files?.[0];
            if (!file) return;
            try {
              if (file.size > 65536) throw new Error();
              const data = JSON.parse(await file.text());
              if (data?.version !== 1 || !Array.isArray(data.layout?.components)) throw new Error();
              setLayout(normalizePlayerLayout(data.layout, surface));
            } catch { pushToast('Choose a valid Planaday player layout file.'); }
            finally { input.value = ''; }
          }} /></label>
        </div>
      </details>
    </div>
  </details>;
}
