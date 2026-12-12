import { trashWithFeedback } from '../../components/Common/trashAction';
import { requireViewText, useViewFormGuard, useViewActionGuard } from '../../components/Common/viewSafety';
import React, { useMemo, useState } from 'react';
import { IntegerInput, SuggestInput } from '../../components/Common/Fields';
import { BookOpen, Compass, Film, Play, Plus, Trash2 } from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { createRecord, softDeleteRecord, updateRecord } from '../../core/repository';
import { addDaysIso } from '../../core/temporal';

export const LearningMediaView: React.FC<{ mode: 'learning' | 'media' }> = ({ mode }) => {
  const { settings, records, logicalToday, pushToast, startCountdownTimer } = useApp();
  const guardForm = useViewFormGuard(message => pushToast(message, { tone: 'danger' }));
  const guardAction = useViewActionGuard(message => pushToast(message, { tone: 'danger' }));


  // Spaced review card state
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  // Prompt 2.4.1A1 (D-A1-024): a card needs both sides; say which one is missing instead of ignoring the press.
  const [cardError, setCardError] = useState<string | null>(null);
  const [dailyLimit, setDailyLimit] = useState(15);
  const [revealedIds, setRevealedIds] = useState<Set<string>>(new Set());
  const [showAllCards, setShowAllCards] = useState(false);

  // Media Shelf state
  const [mediaTitle, setMediaTitle] = useState('');
  const [mediaKind, setMediaKind] = useState('Book');
  const [mediaStatus, setMediaStatus] = useState<'Want to Start' | 'In Progress' | 'Completed' | 'Paused'>('In Progress');
  const [mediaFilterStatus, setMediaFilterStatus] = useState<'All' | 'Want to Start' | 'In Progress' | 'Completed' | 'Paused'>('All');

  // Hobby Project state
  const [hobbyTitle, setHobbyTitle] = useState('');
  const [hobbySupplies, setHobbySupplies] = useState('');

  const cards = useMemo(() => records.filter((r) => r.type === 'review_card'), [records]);
  const dueCards = useMemo(
    () =>
      cards
        .filter((c) => {
          const p = c.payload as { nextReviewDate?: string; dismissedUntil?: string };
          if (p.dismissedUntil && p.dismissedUntil > logicalToday) return false;
          return (p.nextReviewDate ?? logicalToday) <= logicalToday;
        })
        .sort((a, b) => String(a.payload.nextReviewDate ?? logicalToday).localeCompare(String(b.payload.nextReviewDate ?? logicalToday)) || a.createdAt.localeCompare(b.createdAt))
        .slice(0, Math.max(0, dailyLimit)),
    [cards, logicalToday, dailyLimit]
  );

  const mediaItems = useMemo(() => records.filter((r) => r.type === 'media_item'), [records]);
  const hobbies = useMemo(() => records.filter((r) => r.type === 'hobby_project'), [records]);

  if (mode === 'learning') {
    return (
      <div className="dp-paper-sheet dp-stack" data-paper={settings.paperMaterial} style={{ padding: 'var(--dp-space-5)' }}>
        <div className="dp-between">
          <div>
            <h2>
              <Compass size={20} style={{ verticalAlign: '-3px' }} /> Spaced-Repetition Review Deck
            </h2>
            <p className="dp-muted" style={{ margin: '4px 0 0', fontSize: '0.85rem' }}>
              Turn note highlights into Q&A review cards · Again +1d / Good +3d / Easy +7d · 7-day gentle dismiss
            </p>
          </div>
          <IntegerInput className="dp-field-inline dp-field-xs" label="Daily limit" unit="cards/day" min={1} max={100} value={dailyLimit}
            onCommit={(next) => { if (next !== null) setDailyLimit(next); }} />
        </div>

        <form
          className="dp-card dp-stack"
          style={{ padding: 12 }}
          onSubmit={guardForm('form-1', async (e) => {
            e.preventDefault();
            if (!question.trim() || !answer.trim()) {
              setCardError(!question.trim() && !answer.trim() ? 'Enter a question and an answer.' : !answer.trim() ? 'Enter an answer too.' : 'Enter a question too.');
              return;
            }
            setCardError(null);
            await createRecord('review_card', question.trim(), {
              question: question.trim(),
              answer: answer.trim(),
              nextReviewDate: logicalToday,
              reviewsCount: 0,
            });
            setQuestion('');
            setAnswer('');
            pushToast('Added Q&A review card');
          })}
        >
          <input data-action="learning.createCard" className="dp-input" aria-label="Question" placeholder="Question / Prompt…" value={question}
            aria-invalid={cardError && !question.trim() ? true : undefined} aria-describedby={cardError ? 'learning-card-error' : undefined}
            onChange={(e) => { setQuestion(e.target.value); setCardError(null); }} />
          <textarea className="dp-textarea" style={{ minHeight: 68 }} aria-label="Answer" placeholder="Answer / Key takeaway…" value={answer}
            aria-invalid={cardError && !answer.trim() ? true : undefined} aria-describedby={cardError ? 'learning-card-error' : undefined}
            onChange={(e) => { setAnswer(e.target.value); setCardError(null); }} />
          {cardError && <span id="learning-card-error" className="dp-field-error" role="alert">{cardError}</span>}
          <div className="dp-row" style={{ justifyContent: 'flex-end' }}>
            <button type="submit" className="dp-btn dp-btn-primary dp-btn-sm"><Plus size={14} /> Add Review Card</button>
          </div>
        </form>

        <div className="dp-between">
          <div className="dp-section-title" style={{ margin: 0 }}>
            {showAllCards ? `Full Deck (${cards.length})` : `Due for Review Today (${dueCards.length})`}
          </div>
          <button type="button" className="dp-btn dp-btn-sm" onClick={() => setShowAllCards((v) => !v)}>
            {showAllCards ? `Show Due Only (${dueCards.length})` : `Browse All Cards (${cards.length})`}
          </button>
        </div>
        {(showAllCards ? cards : dueCards).length === 0 ? (
          <div className="dp-empty">
            <strong>{showAllCards ? 'No cards in your review deck yet' : 'All caught up for today!'}</strong>
            <span className="dp-muted">{cards.length} total cards in deck.</span>
          </div>
        ) : (
          <div className="dp-stack">
            {(showAllCards ? cards : dueCards).map((c) => {
              const p = c.payload as { question: string; answer: string; reviewsCount?: number };
              const shown = revealedIds.has(c.id);
              const grade = async (days: number, label: string) => {
                await updateRecord(c.id, (cur) => ({
                  ...cur,
                  payload: {
                    ...cur.payload,
                    nextReviewDate: addDaysIso(logicalToday, days),
                    reviewsCount: (p.reviewsCount ?? 0) + 1,
                  },
                }));
                pushToast(`${label} — scheduled for ${addDaysIso(logicalToday, days)}`);
              };
              return (
                <div key={c.id} className="dp-card dp-stack" style={{ padding: 14 }}>
                  <div className="dp-between">
                    <strong>Q: {p.question}</strong>
                    <button
                      type="button"
                      className="dp-icon-btn"
                      title="Delete review card"
                      onClick={guardAction('action-1', async () => {
                        await softDeleteRecord(c.id);
                        pushToast('Moved review card to Trash', { canUndo: true });
                      })}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                  {shown ? (
                    <>
                      <p style={{ margin: 0, padding: 10, background: 'var(--dp-surface-2)', borderRadius: 8 }}>A: {p.answer}</p>
                      <div className="dp-row">
                        <button type="button" className="dp-btn dp-btn-sm" onClick={() => void grade(1, 'Again (+1d)')}>Again (+1d)</button>
                        <button type="button" className="dp-btn dp-btn-primary dp-btn-sm" onClick={() => void grade(3, 'Good (+3d)')}>Good (+3d)</button>
                        <button type="button" className="dp-btn dp-btn-sm" onClick={() => void grade(7, 'Easy (+7d)')}>Easy (+7d)</button>
                        <button
                          type="button"
                          className="dp-btn dp-btn-ghost dp-btn-sm"
                          onClick={() =>
                            void updateRecord(c.id, (cur) => ({
                              ...cur,
                              payload: { ...cur.payload, dismissedUntil: addDaysIso(logicalToday, 7) },
                            }))
                          }
                        >
                          Dismiss 7d
                        </button>
                      </div>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm"
                      style={{ alignSelf: 'flex-start' }}
                      onClick={() => setRevealedIds((s) => new Set(s).add(c.id))}
                    >
                      Reveal Answer
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="dp-paper-sheet dp-stack" data-paper={settings.paperMaterial} style={{ padding: 'var(--dp-space-5)' }}>
      <h2>
        <Film size={20} style={{ verticalAlign: '-3px' }} /> Multi-Media Shelf & Hobby Projects
      </h2>

      {/* Media Shelf */}
      <div className="dp-card dp-stack">
        <h4><BookOpen size={15} /> Books, Audiobooks, Podcasts, Films, TV & Games</h4>
        <form
          className="dp-row"
          onSubmit={guardForm('form-2', async (e) => {
            e.preventDefault();
            requireViewText(e.currentTarget, 'media-title', 'Enter a media title.');
            await createRecord('media_item', mediaTitle.trim(), {
              kind: mediaKind,
              shelfStatus: mediaStatus,
              progressPct: mediaStatus === 'Completed' ? 100 : 0,
              rating: 0,
            });
            setMediaTitle('');
            pushToast('Added to Media Shelf');
          })}
        >
          <input name="media-title" aria-label="Media title" aria-required="true" className="dp-input" style={{ flex: 2 }} placeholder="Title…" value={mediaTitle} onChange={(e) => setMediaTitle(e.target.value)} />
          <SuggestInput suggestions={['Book', 'Audiobook', 'Podcast', 'Film', 'TV Show', 'Game', 'Course', 'Article']} aria-label="Media type" className="dp-input" style={{ width: 130 }} value={mediaKind} onChange={(e) => setMediaKind(e.target.value)} placeholder="Type (pick or type)…" />
          <select aria-label="Shelf status" className="dp-select" style={{ width: 'auto' }} value={mediaStatus} onChange={(e) => setMediaStatus(e.target.value as typeof mediaStatus)}>
            {(['Want to Start', 'In Progress', 'Completed', 'Paused'] as const).map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <button type="submit" className="dp-btn dp-btn-primary dp-btn-sm"><Plus size={14} /> Add</button>
        </form>

        <div className="dp-row dp-phone-chip-scroll" role="group" aria-label="Filter by status" style={{ gap: 5 }}>
          {(['All', 'Want to Start', 'In Progress', 'Completed', 'Paused'] as const).map((st) => (
            <button key={st} type="button" className={`dp-chip ${mediaFilterStatus === st ? 'active' : ''}`} onClick={() => setMediaFilterStatus(st)}>
              {st}
            </button>
          ))}
        </div>

        <div className="dp-grid-2">
          {mediaItems.filter((m) => mediaFilterStatus === 'All' || (m.payload as { shelfStatus?: string }).shelfStatus === mediaFilterStatus).map((m) => {
            const p = m.payload as { kind: string; shelfStatus: string; progressPct: number; rating: number };
            return (
              <div key={m.id} className="dp-card dp-stack" style={{ padding: 12, gap: 6 }}>
                <div className="dp-between">
                  <strong>{m.title}</strong>
                  <div className="dp-row" style={{ gap: 4 }}>
                    <span className="dp-pill">{p.kind} · {p.shelfStatus}</span>
                    <button type="button" className="dp-icon-btn" style={{ width: 24, height: 24 }} title="Move media item to Trash" onClick={() => void trashWithFeedback(m.id, pushToast)}>
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
                <label className="dp-between" style={{ fontSize: '0.82rem' }}>
                  <span>Progress: {p.progressPct}%</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={p.progressPct}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      void updateRecord(m.id, (c) => ({
                        ...c,
                        payload: { ...c.payload, progressPct: val, shelfStatus: val === 100 ? 'Completed' : 'In Progress' },
                      }));
                    }}
                  />
                </label>
                <div className="dp-between">
                  <button type="button" className="dp-btn dp-btn-sm" onClick={() => void startCountdownTimer(`Reading: ${m.title}`, 25 * 60, 'countdown', m.id)}>
                    <Play size={12} /> 25m Timer
                  </button>
                  <div className="dp-row" style={{ gap: 2 }}>
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        type="button"
                        className="dp-btn dp-btn-ghost dp-btn-sm"
                        style={{ padding: '1px 3px', fontSize: '0.9rem' }}
                        onClick={() => void updateRecord(m.id, (c) => ({ ...c, payload: { ...c.payload, rating: star } }))}
                        aria-label={`Rate ${star} stars`}
                      >
                        {star <= (p.rating || 0) ? '★' : '☆'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Hobby Project Tracker */}
      <div className="dp-card dp-stack">
        <h4>Hobby Project Tracker</h4>
        <form
          className="dp-row"
          onSubmit={guardForm('form-3', async (e) => {
            e.preventDefault();
            requireViewText(e.currentTarget, 'hobby-title', 'Enter a hobby project name.');
            await createRecord('hobby_project', hobbyTitle.trim(), {
              supplies: hobbySupplies.split(',').map((s) => s.trim()).filter(Boolean),
              hoursInvested: 0,
              cost: 0,
            });
            setHobbyTitle('');
            setHobbySupplies('');
            pushToast('Added hobby project');
          })}
        >
          <input name="hobby-title" aria-label="Hobby project name" aria-required="true" className="dp-input" style={{ flex: 1 }} placeholder="Project (e.g., Watercolor Sketchbook)" value={hobbyTitle} onChange={(e) => setHobbyTitle(e.target.value)} />
          <input className="dp-input" style={{ flex: 1 }} placeholder="Supplies (comma separated)" value={hobbySupplies} onChange={(e) => setHobbySupplies(e.target.value)} />
          <button type="submit" className="dp-btn dp-btn-primary dp-btn-sm">Add Project</button>
        </form>
        {hobbies.map((h) => {
          const p = h.payload as { supplies?: string[]; hoursInvested?: number; cost?: number };
          return (
            <div key={h.id} className="dp-between" style={{ padding: 8, background: 'var(--dp-surface-2)', borderRadius: 6 }}>
              <div>
                <strong>{h.title}</strong>
                <div className="dp-muted" style={{ fontSize: '0.8rem' }}>
                  Supplies: {(p.supplies ?? []).join(', ') || 'None'} · {p.hoursInvested ?? 0} hrs · ${(p.cost ?? 0).toFixed(2)} spent
                </div>
              </div>
              <div className="dp-row" style={{ gap: 6 }}>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={() => void updateRecord(h.id, (c) => ({ ...c, payload: { ...c.payload, hoursInvested: (p.hoursInvested ?? 0) + 1 } }))}
                >
                  +1 hr
                </button>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={() => void updateRecord(h.id, (c) => ({ ...c, payload: { ...c.payload, cost: Number(((p.cost ?? 0) + 10).toFixed(2)) } }))}
                >
                  +$10
                </button>
                <button type="button" className="dp-icon-btn" title="Move hobby project to Trash" onClick={() => void trashWithFeedback(h.id, pushToast)}>
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
