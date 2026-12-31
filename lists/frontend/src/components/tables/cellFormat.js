// How formatted cells look, and the menu to change that.

// Names: CellColor in app/models.py. Text colour, background.
const COLORS = {
  red: ['🔴', '#fca5a5', '#6b2226'],
  orange: ['🟠', '#fdba74', '#6e3a16'],
  yellow: ['🟡', '#fcd34d', '#5f4a10'],
  green: ['🟢', '#6ee7b7', '#13513c'],
  blue: ['🔵', '#93c5fd', '#1d3f77'],
  purple: ['🟣', '#c4b5fd', '#46307a'],
  gray: ['⚪', '#9ca3af', '#3f4753'],
};
const MAX_DECIMALS = 10;

export const cellStyle = (f) => f && {
  fontWeight: f.bold && 700,
  fontStyle: f.italic && 'italic',
  textAlign: f.align,
  color: COLORS[f.color]?.[1],
  backgroundColor: COLORS[f.fill]?.[2],
};

// `f` is the format of the active cell and `text` what it shows.
export function formatMenu(f, text, { toggle, restyle, clear }) {
  const pick = (name, value, label) => ({
    label, icon: (f[name] ?? null) === value ? '✓' : '', onClick: () => restyle({ [name]: value }),
  });
  const colors = (name, none) => [
    pick(name, null, none),
    ...Object.entries(COLORS).map(([value, [icon]]) => ({
      ...pick(name, value, `${value[0].toUpperCase()}${value.slice(1)}${f[name] === value ? ' ✓' : ''}`), icon,
    })),
  ];
  const shown = f.decimals ?? (f.num === 'number' || f.num === 'euro' ? 2 : /[.,](\d+)\D*$/.exec(text)?.[1].length ?? 0);
  const decimals = (by) => restyle({ decimals: Math.max(0, Math.min(MAX_DECIMALS, shown + by)) });
  return [
    { label: 'Bold', icon: f.bold ? '✓' : '', hint: 'Ctrl+B', onClick: () => toggle('bold') },
    { label: 'Italic', icon: f.italic ? '✓' : '', hint: 'Ctrl+I', onClick: () => toggle('italic') },
    { label: 'Align',
      children: [
        pick('align', null, 'Automatic'), pick('align', 'left', 'Left'), pick('align', 'center', 'Centre'), pick('align', 'right', 'Right'),
      ] },
    { separator: true },
    { label: 'Number format',
      children: [
        { label: 'Automatic', icon: f.num || f.decimals !== undefined ? '' : '✓', onClick: () => restyle({ num: null, decimals: null }) },
        pick('num', 'number', 'Number'), pick('num', 'euro', 'Euro'), pick('num', 'percent', 'Percent'),
      ] },
    { label: 'More decimals', onClick: () => decimals(1) },
    { label: 'Fewer decimals', disabled: shown === 0, onClick: () => decimals(-1) },
    { separator: true },
    { label: 'Text colour', children: colors('color', 'Automatic') },
    { label: 'Background', children: colors('fill', 'None') },
    { separator: true },
    { label: 'Clear formatting', icon: '✕', onClick: clear },
  ];
}
