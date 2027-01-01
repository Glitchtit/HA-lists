import { useState } from 'react';
import { isNumber, isValidKey, setFrontmatter } from './frontmatter';
import { valueText, isUnchanged } from './valueEdit.js';
import { TagChip } from '../ItemList';
import Icon from '../ui/Icon';

function PropertyValueView({ name, value }) {
  if (Array.isArray(value)) {
    return (
      <span className="flex flex-wrap gap-1.5">
        {value.map((v, i) => (isTags(name) ? (
          <TagChip key={`${i}-${String(v)}`} name={String(v).replace(/^#/, '')} />
        ) : (
          <span key={`${i}-${String(v)}`} className="h-5 px-1.5 rounded bg-surface-3 text-xs leading-5 text-ink-1">
            {String(v)}
          </span>
        )))}
      </span>
    );
  }
  if (value === null) return <span className="text-ink-4">null</span>;
  return <span className="text-ink-1">{String(value)}</span>;
}

const isTags = (key) => /^tags?$/i.test(key);

function keyIcon(key, value) {
  const k = key.toLowerCase();
  if (isTags(k)) return 'tag';
  if (k === 'aliases' || k === 'alias') return 'link';
  if (k === 'date' || k === 'created' || k === 'updated' || /^\d{4}-\d\d-\d\d/.test(value)) return 'calendar-today';
  if (k === 'author') return 'person';
  if (k === 'status') return 'check';
  if (k === 'priority') return 'flag';
  return 'notes-text';
}

function parseValueInput(raw) {
  const v = raw.trim();
  if (v === '') return '';
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (v === 'null') return null;
  if (isNumber(v)) return Number(v);
  if (v.startsWith('[') && v.endsWith(']')) {
    const inner = v.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, ''));
  }
  return v;
}

function ValueEditor({ initial, onSave, onCancel }) {
  const initialText = valueText(initial);
  const [text, setText] = useState(initialText);
  const commit = () => (isUnchanged(initialText, text) ? onCancel() : onSave(parseValueInput(text)));
  return (
    <input
      autoFocus
      value={text}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); commit(); }
        if (e.key === 'Escape') { e.preventDefault(); onCancel(); }
      }}
      onBlur={commit}
      className="field w-full -mx-2.5 py-0"
    />
  );
}

export default function PropertiesPanel({ props, body, onBodyChange, readOnlyHint }) {
  const [editingKey, setEditingKey] = useState(null);
  const [addOpen, setAddOpen] = useState(false);
  const [newKey, setNewKey] = useState('');
  const [newValue, setNewValue] = useState('');
  const [keyError, setKeyError] = useState(false);

  const hasProps = props && Object.keys(props).length > 0;
  const editable = typeof onBodyChange === 'function';

  function update(newProps) {
    if (!editable) return;
    const nextBody = setFrontmatter(body || '', newProps);
    onBodyChange(nextBody);
  }

  function setValue(key, value) {
    const next = { ...(props || {}) };
    next[key] = value;
    update(next);
    setEditingKey(null);
  }

  function deleteKey(key) {
    const next = { ...(props || {}) };
    delete next[key];
    update(next);
  }

  function addProperty() {
    const k = newKey.trim();
    if (!k) return;
    if (!isValidKey(k)) { setKeyError(true); return; }
    const v = parseValueInput(newValue);
    setValue(k, v);
    setNewKey('');
    setNewValue('');
    setAddOpen(false);
  }

  if (!hasProps && !editable) return null;

  return (
    <div className="mb-5 text-[13px] touch:text-[15px] leading-5">
      <dl>
        {Object.entries(props || {}).map(([k, v]) => (
          <div key={k} className="group flex flex-wrap items-center min-h-8 py-1 touch:py-0.5">
            <dt className="shrink-0 flex items-center gap-2 w-[120px] touch:w-[140px] pr-2 text-ink-3">
              <Icon name={keyIcon(k, v)} /><span className="truncate" title={k}>{k}</span>
            </dt>
            <dd className="flex-1 basis-[190px] min-w-0 flex items-center">
              <div className="flex-1 min-w-0">
                {editable && editingKey === k ? (
                  <ValueEditor
                    initial={v}
                    onSave={(val) => setValue(k, val)}
                    onCancel={() => setEditingKey(null)}
                  />
                ) : editable ? (
                  <button
                    type="button"
                    onClick={() => setEditingKey(k)}
                    className="w-full min-h-6 touch:min-h-11 px-2 -mx-2 rounded text-left break-words hover:bg-surface-3"
                    title="Click to edit"
                  >
                    <PropertyValueView name={k} value={v} />
                  </button>
                ) : (
                  <PropertyValueView name={k} value={v} />
                )}
              </div>
              {editable && (
                <button
                  type="button"
                  onClick={() => deleteKey(k)}
                  className="ib opacity-0 group-hover:opacity-100 focus-visible:opacity-100 touch:opacity-100"
                  aria-label={`Delete property ${k}`}
                  title="Remove property"
                >
                  <Icon name="close" size={14} />
                </button>
              )}
            </dd>
          </div>
        ))}
      </dl>
      {readOnlyHint && (
        <div className="mt-1 text-xs text-ink-4">{readOnlyHint}</div>
      )}
      {editable && !addOpen && (
        <button
          type="button"
          onClick={() => setAddOpen(true)}
          className="flex items-center gap-2 min-h-8 touch:min-h-11 pr-2 rounded-md text-ink-3 hover:text-ink-1"
        >
          <Icon name="plus" />Add property
        </button>
      )}
      {editable && addOpen && keyError && (
        <div role="alert" className="mt-2 text-xs text-semantic-danger">
          Start the key with a letter or digit, and use only letters, digits, spaces and _ . -
        </div>
      )}
      {editable && addOpen && (
        <div className="mt-1 flex items-center gap-1.5">
          <input
            value={newKey}
            onChange={(e) => { setNewKey(e.target.value); setKeyError(false); }}
            placeholder="key"
            aria-label="Property name"
            className="field w-1/3 min-w-0"
            onKeyDown={(e) => { if (e.key === 'Enter') addProperty(); if (e.key === 'Escape') setAddOpen(false); }}
          />
          <input
            value={newValue}
            onChange={(e) => setNewValue(e.target.value)}
            placeholder="value (or [a, b, c])"
            aria-label="Property value"
            className="field flex-1 min-w-0"
            onKeyDown={(e) => { if (e.key === 'Enter') addProperty(); if (e.key === 'Escape') setAddOpen(false); }}
          />
          <button type="button" onClick={addProperty} disabled={!newKey.trim()} className="btn btn-primary">
            Add
          </button>
          <button type="button" onClick={() => setAddOpen(false)} aria-label="Cancel" title="Cancel" className="ib">
            <Icon name="close" size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
