import { useState, type ReactNode } from 'react';
import { PERIOD_PRESETS, dayOf, isDay, presetRange, shiftRange, type DateRange, type PeriodPreset } from '../../../shared/reports.ts';
import { formatRange } from '../../../shared/reportDoc.ts';
import { useApp } from '../../AppContext.tsx';
import type { MessageKey } from '../../i18n/i18n.ts';
import { Icon } from '../../components/Icon.tsx';

const PRESET_KEY: Record<Exclude<PeriodPreset, 'custom'>, MessageKey> = {
  today: 'rpt.p.today',
  yesterday: 'rpt.p.yesterday',
  this_week: 'rpt.p.thisWeek',
  last_week: 'rpt.p.lastWeek',
  this_month: 'rpt.p.thisMonth',
  last_month: 'rpt.p.lastMonth',
  this_quarter: 'rpt.p.thisQuarter',
  last_quarter: 'rpt.p.lastQuarter',
  this_year: 'rpt.p.thisYear',
};

export interface Period {
  preset: PeriodPreset;
  range: DateRange;
  choose(p: Exclude<PeriodPreset, 'custom'>): void;
  setFrom(v: string): void;
  setTo(v: string): void;
  step(dir: -1 | 1): void;
}

/** The period a report covers; kept by the Reports screen so it stays the same across tabs. */
export function usePeriod(initial: Exclude<PeriodPreset, 'custom'> = 'today'): Period {
  const { status } = useApp();
  const weekStart = status.settings.region.weekStart ?? 6;
  const [preset, setPreset] = useState<PeriodPreset>(initial);
  const [range, setRange] = useState<DateRange>(() => presetRange(initial, new Date(), weekStart));
  // Date fields report every keystroke while a year is typed (0002, 0020, 0202…): ignore those.
  const usable = (v: string) => isDay(v) && v >= '2000-01-01';
  return {
    preset,
    range,
    choose: (p) => {
      setPreset(p);
      setRange(presetRange(p, new Date(), weekStart));
    },
    setFrom: (v) => {
      if (!usable(v)) return;
      setPreset('custom');
      setRange((r) => ({ from: v, to: v > r.to ? v : r.to }));
    },
    setTo: (v) => {
      if (!usable(v)) return;
      setPreset('custom');
      setRange((r) => ({ from: v < r.from ? v : r.from, to: v }));
    },
    step: (dir) => {
      setPreset('custom');
      setRange((r) => shiftRange(r, dir));
    },
  };
}

export function PeriodBar({ period, children }: { period: Period; children?: ReactNode }) {
  const { t, language, status } = useApp();
  const rtl = language === 'ar';
  const today = dayOf(new Date());
  const { preset, range } = period;
  return (
    <div className="report-bar">
      <div className="chips period-chips" role="group" aria-label={t('rpt.period')}>
        {PERIOD_PRESETS.map((p) => (
          <button key={p} type="button" className={preset === p ? 'chip on' : 'chip'} aria-pressed={preset === p} onClick={() => period.choose(p)}>
            {t(PRESET_KEY[p])}
          </button>
        ))}
      </div>
      <div className="range-row">
        <button type="button" className="icon-btn" onClick={() => period.step(-1)} aria-label={t('rpt.earlier')}>
          <Icon name={rtl ? 'chevronRight' : 'chevronLeft'} size={20} />
        </button>
        <input className="input input-sm" type="date" value={range.from} max={today} onChange={(e) => period.setFrom(e.target.value)} aria-label={t('rpt.from')} />
        <span className="muted">–</span>
        <input className="input input-sm" type="date" value={range.to} onChange={(e) => period.setTo(e.target.value)} aria-label={t('rpt.to')} />
        <button type="button" className="icon-btn" onClick={() => period.step(1)} aria-label={t('rpt.later')} disabled={range.to >= today}>
          <Icon name={rtl ? 'chevronLeft' : 'chevronRight'} size={20} />
        </button>
        <strong className="range-label">{formatRange(range, { language, digits: status.settings.region.digits })}</strong>
        <span className="toolbar-spacer" />
        {children}
      </div>
    </div>
  );
}
