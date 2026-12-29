// Pure helpers for the property value editor.
export function valueText(initial) {
  return Array.isArray(initial)
    ? `[${initial.map(String).join(', ')}]`
    : initial === null ? 'null' : String(initial);
}

export function isUnchanged(initialText, text) {
  return text.trim() === initialText.trim();
}