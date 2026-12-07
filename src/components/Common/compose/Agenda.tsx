// Prompt 2.4.1 (Checkpoint B): the agenda composition, items grouped by time. The module supplies the groups (overdue,
// today, the next days…) and the rendered items; this component arranges them (COMPOSITIONS in designContract.ts):
//
//   focus     Simple      the first group with items open, later groups as one row with a count
//   grouped   Advanced    every group with its heading and count in one column
//   timeline  Phone       one column with sticky group labels
//   pages     Game Menu   one group at a time with Previous and Next buttons (focusable, no arrow-key capture)
//   columns   Computer    groups side by side; below 760 px they become `grouped` with a note
import React, { useEffect, useId, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { StateMessage } from '../Mobile';
import { NarrowNote, useComposition } from './useComposition';

export interface AgendaItem { id: string; content: React.ReactNode }
export interface AgendaGroup {
  id: string;
  label: string;
  /** Short extra text for the heading, such as a date. */
  meta?: string;
  tone?: 'overdue' | 'now' | 'later';
  items: readonly AgendaItem[];
}

export interface AgendaProps {
  label: string;
  groups: readonly AgendaGroup[];
  /** Shown when no group has items. */
  empty?: React.ReactNode;
}

const count = (n: number) => `${n} item${n === 1 ? '' : 's'}`;

const GroupList: React.FC<{ group: AgendaGroup }> = ({ group }) => (
  <ul className="dp-cmp-ag-items" role="list">
    {group.items.map(item => <li key={item.id} className="dp-cmp-ag-item">{item.content}</li>)}
  </ul>
);

export const Agenda: React.FC<AgendaProps> = ({ label, groups, empty }) => {
  const { ref, mode, arrangement, narrowFallback } = useComposition<HTMLDivElement>('agenda');
  const headingBase = useId();
  const filled = groups.filter(group => group.items.length > 0);
  const firstFilled = filled[0]?.id;
  const [page, setPage] = useState(0);
  useEffect(() => { if (page >= groups.length) setPage(Math.max(0, groups.length - 1)); }, [groups.length, page]);

  const body = (() => {
    if (!filled.length) return empty ?? <StateMessage kind="empty" title="Nothing scheduled" />;
    if (arrangement === 'pages') {
      const current = groups[Math.min(page, groups.length - 1)];
      const prev = groups[page - 1];
      const next = groups[page + 1];
      return (
        <section className="dp-cmp-ag-group" aria-labelledby={`${headingBase}-page`} data-tone={current.tone}>
          <div className="dp-cmp-ag-pager">
            <button type="button" className="dp-btn" disabled={!prev} onClick={() => setPage(page - 1)} aria-label={prev ? `Previous: ${prev.label}` : 'No earlier group'}>
              <ChevronLeft size={20} aria-hidden="true" />{prev ? prev.label : ''}
            </button>
            <h3 id={`${headingBase}-page`} className="dp-cmp-ag-heading" aria-live="polite">
              {current.label}{current.meta ? <span className="dp-cmp-ag-meta"> · {current.meta}</span> : null}
              <span className="dp-cmp-ag-count"> ({count(current.items.length)})</span>
            </h3>
            <button type="button" className="dp-btn" disabled={!next} onClick={() => setPage(page + 1)} aria-label={next ? `Next: ${next.label}` : 'No later group'}>
              {next ? next.label : ''}<ChevronRight size={20} aria-hidden="true" />
            </button>
          </div>
          {current.items.length ? <GroupList group={current} /> : <StateMessage kind="empty" title={`Nothing in ${current.label}`} />}
        </section>
      );
    }
    return groups.map((group, index) => {
      if (!group.items.length) return null;
      const headingId = `${headingBase}-${index}`;
      const heading = (
        <h3 id={headingId} className="dp-cmp-ag-heading">
          {group.label}{group.meta ? <span className="dp-cmp-ag-meta"> · {group.meta}</span> : null}
          {arrangement !== 'timeline' && <span className="dp-cmp-ag-count"> ({count(group.items.length)})</span>}
        </h3>
      );
      if (arrangement === 'focus' && group.id !== firstFilled) {
        return (
          <details key={group.id} className="dp-cmp-ag-group" data-tone={group.tone}>
            <summary className="dp-cmp-ag-summary">{group.label} <span className="dp-cmp-ag-count">({count(group.items.length)})</span></summary>
            <GroupList group={group} />
          </details>
        );
      }
      return (
        <section key={group.id} className="dp-cmp-ag-group" aria-labelledby={headingId} data-tone={group.tone}>
          {heading}
          <GroupList group={group} />
        </section>
      );
    });
  })();

  return (
    <div ref={ref} className="dp-cmp dp-cmp-ag" role="region" aria-label={label} data-composition="agenda" data-arrangement={arrangement} data-mode={mode}>
      <NarrowNote show={narrowFallback} />
      <div className="dp-cmp-ag-body">{body}</div>
    </div>
  );
};
