import React, { useMemo, useState } from 'react';
import { FolderPlus, Plus, Trash2, X } from 'lucide-react';
import { MUSIC_SORT_FIELDS, type EnrichedLibraryTrack, type MusicSortField } from '../../core/musicCatalog';
import {
  runCustomSmartPlaylist,
  SMART_RULE_FIELDS,
  type SmartPlaylistRuleGroup,
  type SmartRuleCondition,
  type SmartRuleField,
  type SmartRuleOperator,
} from '../../core/musicSmartPlaylists';
import type { CustomSmartPlaylistRecord } from '../../core/offlineMusic';
import type { ArtistAttribution } from '../../core/musicArtistAttribution';

interface SmartPlaylistBuilderModalProps {
  open: boolean;
  profileScope: string;
  initial?: CustomSmartPlaylistRecord | null;
  allTracks: EnrichedLibraryTrack[];
  artistAttribution?: ArtistAttribution;
  onClose: () => void;
  onSave: (record: CustomSmartPlaylistRecord) => void | Promise<void>;
}

const OPERATORS_BY_TYPE: Record<string, Array<{ op: SmartRuleOperator; label: string }>> = {
  text: [
    { op: 'contains', label: 'contains' },
    { op: 'not_contains', label: 'does not contain' },
    { op: 'equals', label: 'equals' },
    { op: 'not_equals', label: 'does not equal' },
    { op: 'starts_with', label: 'starts with' },
    { op: 'is_empty', label: 'is empty' },
  ],
  number: [
    { op: 'gte', label: 'at least (≥)' },
    { op: 'lte', label: 'at most (≤)' },
    { op: 'gt', label: 'greater than (>)' },
    { op: 'lt', label: 'less than (<)' },
    { op: 'equals', label: 'equals (=)' },
    { op: 'between', label: 'between' },
  ],
  rating: [
    { op: 'gte', label: 'at least (≥)' },
    { op: 'lte', label: 'at most (≤)' },
    { op: 'equals', label: 'exactly (=)' },
    { op: 'between', label: 'between' },
    { op: 'not_equals', label: 'is not' },
  ],
  boolean: [
    { op: 'is_true', label: 'is Yes' },
    { op: 'is_false', label: 'is No' },
  ],
  date: [
    { op: 'in_last_days', label: 'within last N days' },
    { op: 'not_in_last_days', label: 'not within last N days' },
  ],
};

function makeCondition(field: SmartRuleField = 'rating'): SmartRuleCondition {
  return {
    kind: 'condition',
    id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    field,
    operator: field === 'rating' ? 'gte' : 'contains',
    value: field === 'rating' ? 8.5 : '',
  };
}

function makeGroup(match: 'all' | 'any' = 'all'): SmartPlaylistRuleGroup {
  return {
    kind: 'group',
    id: `g_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    match,
    children: [makeCondition('rating')],
  };
}

export const SmartPlaylistBuilderModal: React.FC<SmartPlaylistBuilderModalProps> = ({
  open,
  profileScope,
  initial,
  allTracks,
  artistAttribution,
  onClose,
  onSave,
}) => {
  const [name, setName] = useState(initial?.name || 'My Smart Playlist');
  const [emoji, setEmoji] = useState(initial?.emoji || '✨');
  const [description, setDescription] = useState(initial?.description || '');
  const [ruleGroup, setRuleGroup] = useState<SmartPlaylistRuleGroup>(
    () => (initial?.ruleGroup as SmartPlaylistRuleGroup) || makeGroup('all')
  );
  const [sortField, setSortField] = useState<MusicSortField>((initial?.sortField as MusicSortField) || 'rating');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>(initial?.sortDir || 'desc');
  const [maxTracks, setMaxTracks] = useState<string>(initial?.maxTracks ? String(initial.maxTracks) : '100');
  const [maxDurationMin, setMaxDurationMin] = useState<string>(initial?.maxDurationMin ? String(initial.maxDurationMin) : '');
  const [autoUpdate, setAutoUpdate] = useState(initial?.autoUpdate !== false);
  const [autoDownloadOffline, setAutoDownloadOffline] = useState(Boolean(initial?.autoDownloadOffline));

  const previewTracks = useMemo(() => {
    if (!open) return [];
    return runCustomSmartPlaylist(
      {
        ruleGroup,
        sortField,
        sortDir,
        maxTracks: maxTracks ? Number(maxTracks) : null,
        maxDurationMin: maxDurationMin ? Number(maxDurationMin) : null,
      },
      allTracks, undefined, undefined, artistAttribution,
    );
  }, [open, ruleGroup, sortField, sortDir, maxTracks, maxDurationMin, allTracks, artistAttribution]);

  if (!open) return null;

  const updateGroupRecursive = (
    targetId: string,
    updater: (g: SmartPlaylistRuleGroup) => SmartPlaylistRuleGroup,
    node: SmartPlaylistRuleGroup = ruleGroup
  ): SmartPlaylistRuleGroup => {
    if (node.id === targetId) return updater(node);
    return {
      ...node,
      children: node.children.map((ch) =>
        ch.kind === 'group' ? updateGroupRecursive(targetId, updater, ch) : ch
      ),
    };
  };

  const renderGroup = (group: SmartPlaylistRuleGroup, depth = 0) => (
    <div
      key={group.id}
      className="dp-card dp-stack"
      style={{
        gap: '0.5rem',
        padding: '0.65rem',
        marginLeft: depth * 12,
        backgroundColor: depth % 2 === 0 ? 'var(--dp-paper)' : 'var(--dp-surface-2)',
      }}
    >
      <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
        <div className="dp-row" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
          <select
            className="dp-input"
            aria-label="Group match logic"
            value={group.match}
            onChange={(e) =>
              setRuleGroup((root) =>
                updateGroupRecursive(group.id, (g) => ({ ...g, match: e.target.value as 'all' | 'any' }), root)
              )
            }
          >
            <option value="all">Match ALL (AND)</option>
            <option value="any">Match ANY (OR)</option>
          </select>
          <label className="dp-row" style={{ gap: 4, fontSize: '0.8rem' }}>
            <input
              type="checkbox"
              checked={Boolean(group.negate)}
              onChange={(e) =>
                setRuleGroup((root) =>
                  updateGroupRecursive(group.id, (g) => ({ ...g, negate: e.target.checked }), root)
                )
              }
            />
            Exclude (NOT)
          </label>
        </div>
        <div className="dp-row" style={{ gap: '0.3rem' }}>
          <button
            type="button"
            className="dp-btn dp-btn-sm"
            onClick={() =>
              setRuleGroup((root) =>
                updateGroupRecursive(group.id, (g) => ({ ...g, children: [...g.children, makeCondition('genre')] }), root)
              )
            }
          >
            <Plus size={12} aria-hidden="true" /> Rule
          </button>
          {depth < 2 && (
            <button
              type="button"
              className="dp-btn dp-btn-sm"
              onClick={() =>
                setRuleGroup((root) =>
                  updateGroupRecursive(group.id, (g) => ({ ...g, children: [...g.children, makeGroup('any')] }), root)
                )
              }
            >
              <FolderPlus size={12} aria-hidden="true" /> Nested Group
            </button>
          )}
        </div>
      </div>

      {group.children.map((ch) => {
        if (ch.kind === 'group') {
          return (
            <div key={ch.id} className="dp-stack" style={{ gap: 4 }}>
              {renderGroup(ch, depth + 1)}
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                style={{ alignSelf: 'flex-end' }}
                onClick={() =>
                  setRuleGroup((root) =>
                    updateGroupRecursive(group.id, (g) => ({ ...g, children: g.children.filter((x) => x.id !== ch.id) }), root)
                  )
                }
              >
                <Trash2 size={12} aria-hidden="true" /> Remove Nested Group
              </button>
            </div>
          );
        }

        const meta = SMART_RULE_FIELDS.find((f) => f.field === ch.field) ?? SMART_RULE_FIELDS[0];
        const ops = OPERATORS_BY_TYPE[meta.valueType] ?? OPERATORS_BY_TYPE.text;
        const needsValue = !['is_true', 'is_false', 'is_empty'].includes(ch.operator);
        const updateCond = (patch: Partial<SmartRuleCondition>) =>
          setRuleGroup((root) =>
            updateGroupRecursive(
              group.id,
              (g) => ({ ...g, children: g.children.map((x) => (x.id === ch.id ? { ...ch, ...patch } : x)) }),
              root
            )
          );

        return (
          <div key={ch.id} className="dp-row" style={{ gap: '0.35rem', flexWrap: 'wrap', alignItems: 'center' }}>
            <select
              className="dp-input"
              aria-label="Rule field"
              value={ch.field}
              onChange={(e) => {
                const nextField = e.target.value as SmartRuleField;
                const nextType = SMART_RULE_FIELDS.find((f) => f.field === nextField)?.valueType ?? 'text';
                const defaultOp = (OPERATORS_BY_TYPE[nextType]?.[0]?.op ?? 'contains') as SmartRuleOperator;
                updateCond({ field: nextField, operator: defaultOp });
              }}
            >
              {SMART_RULE_FIELDS.map((f) => (
                <option key={f.field} value={f.field}>{f.label}</option>
              ))}
            </select>

            <select
              className="dp-input"
              aria-label="Rule operator"
              value={ch.operator}
              onChange={(e) => updateCond({ operator: e.target.value as SmartRuleOperator })}
            >
              {ops.map((o) => (
                <option key={o.op} value={o.op}>{o.label}</option>
              ))}
            </select>

            {needsValue && (
              <input
                type={meta.valueType === 'number' || meta.valueType === 'rating' || meta.valueType === 'date' ? 'number' : 'text'}
                step={meta.valueType === 'rating' ? 0.5 : 1}
                className="dp-input"
                style={{ width: 120 }}
                placeholder={meta.unit || 'value'}
                value={String(ch.value ?? '')}
                onChange={(e) =>
                  updateCond({
                    value: meta.valueType === 'text' ? e.target.value : Number(e.target.value),
                  })
                }
              />
            )}

            {ch.operator === 'between' && (
              <>
                <span className="dp-muted">and</span>
                <input
                  type="number"
                  step={meta.valueType === 'rating' ? 0.5 : 1}
                  className="dp-input"
                  style={{ width: 100 }}
                  value={String(ch.valueTo ?? '')}
                  onChange={(e) => updateCond({ valueTo: Number(e.target.value) })}
                />
              </>
            )}

            <label className="dp-row" style={{ gap: 3, fontSize: '0.76rem' }}>
              <input type="checkbox" checked={Boolean(ch.negate)} onChange={(e) => updateCond({ negate: e.target.checked })} />
              Exclude
            </label>

            <button
              type="button"
              className="dp-btn dp-btn-sm"
              aria-label="Remove condition"
              onClick={() =>
                setRuleGroup((root) =>
                  updateGroupRecursive(group.id, (g) => ({ ...g, children: g.children.filter((x) => x.id !== ch.id) }), root)
                )
              }
            >
              <Trash2 size={12} aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const now = new Date().toISOString();
    void onSave({
      id: initial?.id || `sp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      profileScope,
      name: name.trim() || 'Smart Playlist',
      emoji: emoji.trim() || '✨',
      description: description.trim(),
      ruleGroup,
      sortField,
      sortDir,
      maxTracks: maxTracks ? Math.max(1, Number(maxTracks)) : null,
      maxDurationMin: maxDurationMin ? Math.max(1, Number(maxDurationMin)) : null,
      autoUpdate,
      autoDownloadOffline,
      materializedNavidromeId: initial?.materializedNavidromeId ?? null,
      materializedServerId: initial?.materializedServerId ?? null,
      createdAt: initial?.createdAt || now,
      updatedAt: now,
    });
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 960,
        background: 'rgb(15 15 22 / 0.68)',
        display: 'grid',
        placeItems: 'center',
        padding: '1rem',
        overflowY: 'auto',
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Smart Playlist Builder"
    >
      <form
        className="dp-card dp-stack"
        style={{
          width: 'min(96vw, 820px)',
          maxHeight: '90dvh',
          overflowY: 'auto',
          backgroundColor: 'var(--dp-paper)',
          gap: '0.85rem',
        }}
        onSubmit={handleSubmit}
      >
        <div className="dp-row-between">
          <strong>{initial ? 'Edit Smart Playlist' : 'Build Advanced Smart Playlist'}</strong>
          <button type="button" className="dp-btn dp-btn-sm" aria-label="Close builder" onClick={onClose}>
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <div className="dp-row" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
          <input className="dp-input" style={{ width: 64 }} value={emoji} onChange={(e) => setEmoji(e.target.value)} aria-label="Emoji" />
          <input className="dp-input" style={{ flex: 1, minWidth: 200 }} value={name} onChange={(e) => setName(e.target.value)} placeholder="Smart playlist name…" required />
          <input className="dp-input" style={{ flex: 1, minWidth: 200 }} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional description…" />
        </div>

        {renderGroup(ruleGroup, 0)}

        <div className="dp-row" style={{ gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <label className="dp-row" style={{ gap: 4, fontSize: '0.82rem' }}>
            Sort by:
            <select className="dp-input" value={sortField} onChange={(e) => setSortField(e.target.value as MusicSortField)}>
              {MUSIC_SORT_FIELDS.map((f) => <option key={f.field} value={f.field}>{f.label}</option>)}
            </select>
          </label>
          <select className="dp-input" value={sortDir} onChange={(e) => setSortDir(e.target.value as 'asc' | 'desc')}>
            <option value="desc">Descending</option>
            <option value="asc">Ascending</option>
          </select>
          <label className="dp-row" style={{ gap: 4, fontSize: '0.82rem' }}>
            Max Songs:
            <input type="number" className="dp-input" style={{ width: 84 }} placeholder="All" value={maxTracks} onChange={(e) => setMaxTracks(e.target.value)} />
          </label>
          <label className="dp-row" style={{ gap: 4, fontSize: '0.82rem' }}>
            Max Minutes:
            <input type="number" className="dp-input" style={{ width: 84 }} placeholder="All" value={maxDurationMin} onChange={(e) => setMaxDurationMin(e.target.value)} />
          </label>
        </div>

        <div className="dp-row" style={{ gap: '0.85rem', flexWrap: 'wrap', fontSize: '0.82rem' }}>
          <label className="dp-row" style={{ gap: 5 }}><input type="checkbox" checked={autoUpdate} onChange={(e) => setAutoUpdate(e.target.checked)} /> Auto-update automatically as ratings/plays change</label>
          <label className="dp-row" style={{ gap: 5 }}><input type="checkbox" checked={autoDownloadOffline} onChange={(e) => setAutoDownloadOffline(e.target.checked)} /> Auto-download matching tracks offline</label>
        </div>

        {/* Live Preview Before Saving */}
        <div className="dp-card dp-stack" style={{ gap: '0.35rem', backgroundColor: 'var(--dp-surface-2)' }}>
          <strong style={{ fontSize: '0.84rem' }}>
            Live Preview: {previewTracks.length.toLocaleString()} matching songs
          </strong>
          {previewTracks.slice(0, 6).map((t) => (
            <div key={t.track.id} className="dp-row-between" style={{ fontSize: '0.78rem' }}>
              <span>{t.track.title} — <span className="dp-muted">{t.track.artist}</span></span>
              <span className="dp-muted">{t.ratingHalfStars > 0 ? `${(t.ratingHalfStars / 2).toFixed(1)}★` : 'Unrated'} · {t.playCount} plays</span>
            </div>
          ))}
          {previewTracks.length === 0 && (
            <span className="dp-muted" style={{ fontSize: '0.78rem' }}>No currently indexed tracks match these rules yet.</span>
          )}
        </div>

        <div className="dp-row-between">
          <button type="button" className="dp-btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="dp-btn dp-btn-primary">Save Smart Playlist</button>
        </div>
      </form>
    </div>
  );
};
