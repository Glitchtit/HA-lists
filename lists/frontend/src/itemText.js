// How a task's fields read in the list and in its details.

// 'archived' is where Home Assistant's "Clear completed" puts ticked items: show them as done.
export const isDone = (item) => item.status === 'completed' || item.status === 'archived';

// What each spiciness asks of a breakdown.
export const STEPS = ['a few big steps', 'big steps', 'medium steps', 'small steps', 'tiny steps'];

export const PRIORITIES = ['None', 'Low', 'Medium', 'High'];

// The same colour for the same name, everywhere.
export const pick = (name, colors) => colors[([...name].reduce((hash, c) => Math.imul(hash ^ c.codePointAt(0), 16777619), 26647) >>> 16) % colors.length];

export function estimateText({ estimate_min: min, estimate_max: max }) {
  const ends = [...new Set([min, max].filter((n) => typeof n === 'number'))];
  if (!ends.length) return '';
  const hours = ends[0] >= 60 && ends.at(-1) > 90;
  return `${ends.map((n) => (hours ? +(n / 60).toFixed(1) : n)).join('–')} ${hours ? 'h' : 'min'}`;
}

/** { label, days } from now, or null without a due date. */
export function dueInfo(dueAt, now = new Date()) {
  if (!dueAt) return null;
  const due = new Date(dueAt.length === 10 ? `${dueAt}T00:00` : dueAt.slice(0, 16));
  // Counted in UTC, where no day is an hour shorter.
  const day = (d) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5;
  const days = day(due) - day(now);
  const near = { '-1': 'Yesterday', 0: 'Today', 1: 'Tomorrow' }[days];
  const label = near || due.toLocaleDateString('en-GB', days > 1 && days < 7
    ? { weekday: 'long' }
    : { day: 'numeric', month: 'short', ...(due.getFullYear() !== now.getFullYear() && { year: 'numeric' }) });
  return { label, days };
}

export const dueColor = (days) => (days < 0 ? 'text-semantic-danger' : days === 0 ? 'text-brand-orange-400' : '');
