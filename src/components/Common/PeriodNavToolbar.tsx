import React from 'react';
import { ArrowLeft, Calendar, ChevronLeft, ChevronRight } from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { daysInMonth, getWeekDateRange, isLeapYear } from '../../core/periodSpreads';
import { addDaysIso, formatDateLocalized } from '../../core/temporal';
import { IntegerInput } from './Fields';
import { SegmentedTabs } from './Mobile';
import { usePhoneMode } from './PhoneLayout';

export type UnifiedPeriod = 'calendar' | 'day' | 'week' | 'month' | 'year';

function shiftIsoByPeriod(dateIso: string, period: UnifiedPeriod, dir: -1 | 1): string {
  if (period === 'day') return addDaysIso(dateIso, dir);
  if (period === 'week' || period === 'calendar') return addDaysIso(dateIso, 7 * dir);
  const [year, month, day] = dateIso.split('-').map(Number);
  const deltaMonths = period === 'year' ? 12 * dir : dir;
  const target = new Date(Date.UTC(year, month - 1 + deltaMonths, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.toISOString().slice(0, 10);
}

export const PeriodNavToolbar: React.FC<{
  activePeriod: UnifiedPeriod;
  onShift?: (dir: -1 | 1) => void;
  extraRight?: React.ReactNode;
}> = ({ activePeriod, onShift, extraRight }) => {
  const {
    settings,
    activeDate,
    setActiveDate,
    logicalToday,
    openPeriodSpread,
    canGoBack,
    goBack,
  } = useApp();
  // Prompt 2.4: the toolbar sits inside a module, so it follows that module's presentation.
  const isPhone = usePhoneMode();
  const yearNum = Number(activeDate.slice(0, 4)) || Number(logicalToday.slice(0, 4));

  const headingLabel = (() => {
    if (activePeriod === 'day') {
      return formatDateLocalized(activeDate, settings.locale, {
        weekday: 'long',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
    }
    if (activePeriod === 'week') {
      const weekInfo = getWeekDateRange(activeDate, settings.weekStartsOn, settings.showWeekends);
      return `${formatDateLocalized(weekInfo.startIso, settings.locale, { month: 'short', day: 'numeric' })} – ${formatDateLocalized(weekInfo.endIso, settings.locale, { month: 'short', day: 'numeric', year: 'numeric' })}`;
    }
    if (activePeriod === 'month') {
      const [year, month] = activeDate.split('-').map(Number);
      return `${formatDateLocalized(activeDate, settings.locale, { month: 'long', year: 'numeric' })} (${daysInMonth(year, month)} days)`;
    }
    if (activePeriod === 'year') {
      return `${yearNum} (${isLeapYear(yearNum) ? '366 days · Leap Year' : '365 days'})`;
    }
    return formatDateLocalized(activeDate, settings.locale, { month: 'long', year: 'numeric' });
  })();

  const handleShift = (dir: -1 | 1) => {
    if (onShift) {
      onShift(dir);
      return;
    }
    setActiveDate(shiftIsoByPeriod(activeDate, activePeriod, dir));
  };

  return (
    <div className="dp-period-toolbar" role="region" aria-label="Planning Period Navigation">
      <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        {canGoBack && activePeriod !== 'calendar' && (
          <button type="button" className="dp-btn dp-btn-sm" onClick={goBack} title="Return to previous view">
            <ArrowLeft size={14} aria-hidden="true" /> Back
          </button>
        )}

        {isPhone ? (
          <SegmentedTabs<UnifiedPeriod>
            label="Switch planning spread"
            value={activePeriod}
            onChange={(id) => openPeriodSpread(id, activeDate)}
            tabs={[
              { id: 'calendar', label: 'Calendar', icon: <Calendar size={14} aria-hidden="true" /> },
              { id: 'day', label: 'Day' },
              { id: 'week', label: 'Week' },
              { id: 'month', label: 'Month' },
              { id: 'year', label: 'Year' },
            ]}
          />
        ) : (
          <div className="dp-row" role="group" aria-label="Switch planning spread" style={{ gap: 4, flexWrap: 'wrap' }}>
            {(
              [
                ['calendar', 'Calendar'],
                ['day', 'Day'],
                ['week', 'Week'],
                ['month', 'Month'],
                ['year', 'Year'],
              ] as Array<[UnifiedPeriod, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`dp-btn dp-btn-sm ${activePeriod === id ? 'dp-btn-primary' : ''}`}
                aria-pressed={activePeriod === id}
                onClick={() => openPeriodSpread(id, activeDate)}
              >
                {id === 'calendar' && <Calendar size={13} aria-hidden="true" />} {label}
              </button>
            ))}
          </div>
        )}

        <div className="dp-row" style={{ gap: 4, alignItems: 'center' }}>
          <button
            type="button"
            className="dp-btn dp-btn-sm"
            aria-label={`Previous ${activePeriod}`}
            onClick={() => handleShift(-1)}
          >
            <ChevronLeft size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={`dp-btn dp-btn-sm ${activeDate !== logicalToday ? 'dp-btn-primary' : ''}`}
            onClick={() => setActiveDate(logicalToday)}
            data-action={activePeriod === 'calendar' ? 'calendar.goToday' : undefined}
          >
            {activeDate === logicalToday ? 'Today' : 'Return to Today'}
          </button>
          <button
            type="button"
            className="dp-btn dp-btn-sm"
            aria-label={`Next ${activePeriod}`}
            onClick={() => handleShift(1)}
          >
            <ChevronRight size={15} aria-hidden="true" />
          </button>
        </div>

        <strong style={{ fontSize: '0.94rem', fontVariantNumeric: 'tabular-nums' }}>{headingLabel}</strong>
      </div>

      <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        {activePeriod === 'month' ? (
          <input
            type="month"
            aria-label="Jump to month"
            className="dp-input"
            style={{ width: 'auto', padding: '4px 8px', fontSize: '0.82rem' }}
            value={activeDate.slice(0, 7)}
            onChange={(e) => {
              if (!e.target.value) return;
              const curDay = Math.min(28, Number(activeDate.slice(8, 10)) || 1);
              setActiveDate(`${e.target.value}-${String(curDay).padStart(2, '0')}`);
            }}
          />
        ) : activePeriod === 'year' ? (
          <div style={{ width: 108 }}>
            <IntegerInput
              label="Jump to year"
              hideLabel
              min={1970}
              max={2150}
              value={yearNum}
              onCommit={(y) => {
                if (y !== null) {
                  setActiveDate(`${String(y).padStart(4, '0')}-${activeDate.slice(5, 10)}`);
                }
              }}
            />
          </div>
        ) : (
          <input
            type="date"
            aria-label="Jump to date"
            className="dp-input"
            style={{ width: 'auto', padding: '4px 8px', fontSize: '0.82rem' }}
            value={activeDate}
            onChange={(e) => e.target.value && setActiveDate(e.target.value)}
          />
        )}
        {extraRight}
      </div>
    </div>
  );
};
