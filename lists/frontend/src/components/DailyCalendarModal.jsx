import { useEffect, useMemo, useState } from 'react';
import * as api from '../api';
import Icon from './ui/Icon';
import Modal from './ui/Modal';

function startOfMonth(y, m) { return new Date(y, m - 1, 1); }
function daysInMonth(y, m) { return new Date(y, m, 0).getDate(); }
function pad(n) { return String(n).padStart(2, '0'); }

export default function DailyCalendarModal({ open, onClose, onOpenDailyNote }) {
  const today = useMemo(() => new Date(), []);
  const [year, setYear] = useState(today.getFullYear());
  const [month, setMonth] = useState(today.getMonth() + 1);
  const [haveDates, setHaveDates] = useState(new Set());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    api.getDailyCalendar(year, month)
      .then((dates) => { if (!cancelled) setHaveDates(new Set(dates)); })
      .catch((e) => { if (!cancelled) setError(e.message || 'Failed to load calendar'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [open, year, month]);

  if (!open) return null;

  const total = daysInMonth(year, month);
  const firstDow = (startOfMonth(year, month).getDay() + 6) % 7; // Monday-first
  const cells = [];
  for (let i = 0; i < firstDow; i++) cells.push(null);
  for (let d = 1; d <= total; d++) cells.push(d);
  while (cells.length % 7) cells.push(null);

  function shift(months) {
    let m = month + months;
    let y = year;
    while (m < 1) { m += 12; y -= 1; }
    while (m > 12) { m -= 12; y += 1; }
    setYear(y);
    setMonth(m);
  }

  const monthName = startOfMonth(year, month).toLocaleString('en', { month: 'long', year: 'numeric' });

  return (
    <Modal label="Daily notes" onClose={onClose} className="max-w-sm">
      <div className="flex items-center gap-2 pl-5 pr-3 pt-3 pb-2">
        <h2 className="flex-1 text-[15px] leading-[22px] font-semibold tabular-nums">{monthName}</h2>
        <button onClick={() => shift(-1)} className="ib" aria-label="Previous month" title="Previous month"><Icon name="chevron-right" className="rotate-180" /></button>
        <button onClick={() => shift(1)} className="ib" aria-label="Next month" title="Next month"><Icon name="chevron-right" /></button>
        <button onClick={onClose} className="ib" aria-label="Close"><Icon name="close" /></button>
      </div>
      <div className="min-h-0 overflow-y-auto px-5">
        {error && <div className="text-semantic-danger mb-2">{error}</div>}
        {loading && <div className="text-xs text-ink-3 mb-2">Loading…</div>}
        <div className="grid grid-cols-7 gap-1 text-center text-xs text-ink-4 mb-1">
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d}>{d}</div>)}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {cells.map((d, i) => {
            if (d == null) return <div key={i} />;
            const iso = `${year}-${pad(month)}-${pad(d)}`;
            const hasNote = haveDates.has(iso);
            const isToday = today.getFullYear() === year && today.getMonth() + 1 === month && today.getDate() === d;
            return (
              <button
                key={i}
                onClick={() => onOpenDailyNote && onOpenDailyNote(iso)}
                className={`aspect-square rounded-md flex items-center justify-center tabular-nums
                  ${isToday ? 'ring-1 ring-inset ring-brand-orange-400' : ''}
                  ${hasNote ? 'bg-brand-cobalt text-white font-medium hover:bg-brand-cobalt-400' : 'text-ink-2 hover:bg-surface-3'}`}
                title={hasNote ? `Open ${iso}` : `Create ${iso}`}
              >
                {d}
              </button>
            );
          })}
        </div>
      </div>
      <div className="px-5 py-4 text-xs text-ink-4">
        Pick a day to open or create its daily note. Blue days already have one.
      </div>
    </Modal>
  );
}
