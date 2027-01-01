// What people picked stays saved as it always was (`value`); `fill` is how it looks.
export const CARD_COLORS = [
  { name: 'Yellow', value: 'var(--warning)', fill: '#FFD84D' },
  { name: 'Orange', value: 'var(--brand-orange)', fill: '#FFAB5E' },
  { name: 'Pink', value: 'var(--danger)', fill: '#FF9DBB' },
  { name: 'Violet', value: '#7C3AED', fill: '#C4ABFF' },
  { name: 'Blue', value: 'var(--brand-cobalt)', fill: '#86BEFF' },
  { name: 'Green', value: 'var(--success)', fill: '#93DC92' },
  { name: 'Gray', value: 'var(--bg-3)', fill: '#C9CED8' },
];

// Cards have dark ink, so any other CSS colour is made light enough for it.
export function cardFill(color) {
  if (!color || color === '#fbbf24') return CARD_COLORS[0].fill; // the latter: the Sticky template
  return CARD_COLORS.find((c) => c.value === color)?.fill ?? `oklch(from ${color} max(l, 0.8) c h)`;
}

const mix = (fill, base) => `color-mix(in srgb, ${fill} 10%, var(${base}))`;

// An embedded list, note, board or table: neutral, with a hint of the colour it was given.
export const surfaceFill = (color) => (color ? mix(cardFill(color), '--bg-3') : undefined);

const tint = (i) => ({ ...CARD_COLORS[i], area: mix(CARD_COLORS[i].fill, '--bg-1') });
// New groups are saved as cobalt, so that is the neutral one.
export const GROUP_COLORS = [
  { name: 'Default', value: 'var(--brand-cobalt)', fill: 'var(--fg-4)', area: 'var(--bg-2)' },
  tint(1), tint(5), tint(0), tint(2),
  { name: 'Gray', value: 'var(--fg-4)', fill: '#C9CED8', area: 'var(--bg-3)' },
];
const SURFACE_COLORS = [{ name: 'Default', value: '', fill: 'var(--fg-4)' }, ...CARD_COLORS];

// What there is to pick from for a card, a group or anything embedded, and the one it has.
export function palette({ kind, color }) {
  if (kind === 'group') return { colors: GROUP_COLORS, current: groupColor(color).fill };
  if (kind === 'card') return { colors: CARD_COLORS, current: cardFill(color) };
  return { colors: SURFACE_COLORS, current: color ? cardFill(color) : SURFACE_COLORS[0].fill };
}

export const groupColor = (color) => GROUP_COLORS.find((c) => c.value === color) || GROUP_COLORS[0];

const KIND_FILL = { list: 'var(--kind-list)', note: 'var(--kind-note)', board: 'var(--kind-board)', table: 'var(--kind-table)' };
export const mapFill = ({ data }) => {
  if (data.kind === 'card') return cardFill(data.color);
  return KIND_FILL[data.kind] || (data.kind === 'group' ? 'var(--bg-4)' : 'var(--fg-4)');
};
