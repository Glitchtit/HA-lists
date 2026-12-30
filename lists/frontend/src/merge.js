// Combining text that two people edited at the same time.

// The one stretch of `from` that has to be replaced to get `to`.
export function hunk(from, to) {
  const max = Math.min(from.length, to.length);
  let start = 0;
  while (start < max && from[start] === to[start]) start += 1;
  let tail = 0;
  while (tail < max - start && from.at(-1 - tail) === to.at(-1 - tail)) tail += 1;
  return { start, end: from.length - tail, text: to.slice(start, to.length - tail) };
}

// `mine` and `theirs` both started as `base`. Changes in different places are
// both applied. When they touch the same place both versions are kept, theirs
// first: a visible repeat is better than silently losing someone's text.
export function merge(base, mine, theirs) {
  if (mine === base || mine === theirs) return theirs;
  if (theirs === base) return mine;
  const m = hunk(base, mine);
  const t = hunk(base, theirs);
  const apart = m.start !== t.start;
  if (apart && m.end <= t.start) return base.slice(0, m.start) + m.text + base.slice(m.end, t.start) + t.text + base.slice(t.end);
  if (apart && t.end <= m.start) return base.slice(0, t.start) + t.text + base.slice(t.end, m.start) + m.text + base.slice(m.end);
  // Whole words, or letters both versions share with the text beside them get cut.
  let lo = Math.min(m.start, t.start);
  let hi = Math.max(m.end, t.end);
  while (lo > 0 && /\S/.test(base[lo - 1])) lo -= 1;
  while (hi < base.length && /\S/.test(base[hi])) hi += 1;
  const whole = (h) => base.slice(lo, h.start) + h.text + base.slice(h.end, hi);
  return `${base.slice(0, lo)}${whole(t)}\n${whole(m)}${base.slice(hi)}`;
}
