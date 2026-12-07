// Prompt 2.4.1 (Checkpoint B): the dashboard composition, summaries with a way into each. The module supplies its cards;
// this component arranges them (COMPOSITIONS in designContract.ts):
//
//   essentials  Simple      cards marked essential, then Show more for the rest (nothing is removed)
//   grid        Advanced    a responsive grid that fills the width
//   feed        Phone       one column, essential cards first
//   tiles       Game Menu   large focusable tiles whose action runs from the keyboard or controller
//   board       Computer    a dense twelve-column board where the card size sets its span
import React, { useId, useState } from 'react';
import { NarrowNote, useComposition } from './useComposition';

export interface DashboardCard {
  id: string;
  title: string;
  content: React.ReactNode;
  /** Shown first on phones and without Show more in Simple. */
  essential?: boolean;
  size?: 'small' | 'medium' | 'large';
  /** The card's way in, such as Open Tasks. */
  action?: { label: string; onRun: () => void };
}

export interface DashboardProps { label: string; cards: readonly DashboardCard[] }

/** Essential cards first, keeping each group's own order. */
export function essentialFirst(cards: readonly DashboardCard[]): DashboardCard[] {
  return [...cards.filter(card => card.essential), ...cards.filter(card => !card.essential)];
}

const Card: React.FC<{ card: DashboardCard; tile: boolean }> = ({ card, tile }) => {
  const titleId = useId();
  return (
    <article className="dp-cmp-db-card" aria-labelledby={titleId} data-size={card.size ?? 'medium'} data-essential={card.essential || undefined}
      tabIndex={tile && !card.action ? 0 : undefined}>
      <h3 id={titleId} className="dp-cmp-db-title">{card.title}</h3>
      <div className="dp-cmp-db-content">{card.content}</div>
      {card.action && (
        <button type="button" className={`dp-btn ${tile ? 'dp-btn-primary' : 'dp-btn-ghost'} dp-cmp-db-action`} onClick={card.action.onRun}>
          {card.action.label}
        </button>
      )}
    </article>
  );
};

export const Dashboard: React.FC<DashboardProps> = ({ label, cards }) => {
  const { ref, mode, arrangement, narrowFallback } = useComposition<HTMLDivElement>('dashboard');
  const [showAll, setShowAll] = useState(false);
  let shown: DashboardCard[] = arrangement === 'feed' ? essentialFirst(cards) : [...cards];
  let hidden = 0;
  if (arrangement === 'essentials' && !showAll) {
    const essentials = cards.filter(card => card.essential);
    // A dashboard without marked cards keeps its first three as the essentials.
    shown = essentials.length ? essentials : cards.slice(0, 3);
    hidden = cards.length - shown.length;
  }
  return (
    <div ref={ref} className="dp-cmp dp-cmp-db" role="region" aria-label={label} data-composition="dashboard" data-arrangement={arrangement} data-mode={mode}>
      <NarrowNote show={narrowFallback} />
      <div className="dp-cmp-db-cards">
        {shown.map(card => <Card key={card.id} card={card} tile={arrangement === 'tiles'} />)}
      </div>
      {arrangement === 'essentials' && (hidden > 0 || showAll) && (
        <button type="button" className="dp-btn dp-cmp-db-more" aria-expanded={showAll} onClick={() => setShowAll(value => !value)}>
          {showAll ? 'Show fewer' : `Show ${hidden} more`}
        </button>
      )}
    </div>
  );
};
