// Read and replace single cells in the markdown source of one table row.
// Splits like micromark's GFM tables: `\|` and `\\` are escapes, any other
// pipe ends the cell, even inside inline code.
function rowCells(row) {
  const cells = [];
  let pos = /^\s*\|?/.exec(row)[0].length;
  while (pos < row.length) {
    const text = /^(?:\\[\\|]|[^|])*/.exec(row.slice(pos))[0];
    const to = pos + text.length;
    // Whitespace after the last pipe is not a cell.
    if (to < row.length || text.trim()) cells.push({ from: pos, to, text: text.trim() });
    pos = to + 1;
  }
  return cells;
}

export function getCell(row, col) {
  return rowCells(row)[col]?.text ?? '';
}

export function setCell(row, col, value) {
  const text = value
    .trim()
    .replace(/\s*\n\s*/g, ' ')
    .replace(/\\[\\|]|\|/g, (m) => (m === '|' ? '\\|' : m));
  const cells = rowCells(row);
  const cell = cells[col];
  if (cell && /^\s*\|/.test(row)) {
    // Keep the old width so hand-aligned tables stay aligned.
    const padded = ` ${text} `.padEnd(cell.to - cell.from);
    return row.slice(0, cell.from) + padded + row.slice(cell.to);
  }
  // Short row, or one without a leading pipe: write it out in full.
  const texts = cells.map((c) => c.text);
  while (texts.length <= col) texts.push('');
  texts[col] = text;
  return `| ${texts.join(' | ')} |`;
}
