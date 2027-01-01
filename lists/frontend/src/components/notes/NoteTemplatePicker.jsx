import { useEffect, useState } from 'react';
import * as api from '../../api';
import Icon, { EntityIcon } from '../ui/Icon';
import Modal from '../ui/Modal';

export default function NoteTemplatePicker({ open, folderId, onClose, onCreated }) {
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [title, setTitle] = useState('');
  const [selected, setSelected] = useState(null);
  const [applying, setApplying] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setTitle('');
    setSelected(null);
    api.getNoteTemplates()
      .then((t) => { if (!cancelled) setTemplates(t); })
      .catch((e) => { if (!cancelled) setError(e.message || 'Failed to load templates'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [open]);

  if (!open) return null;

  async function apply(tpl) {
    setApplying(true);
    try {
      const note = await api.applyNoteTemplate(tpl.id, {
        title: title.trim() || undefined,
        folder_id: folderId ?? undefined,
      });
      onCreated && onCreated(note);
      onClose && onClose();
    } catch (e) {
      setError(e.response?.data?.detail || e.message || 'Failed to apply template');
    } finally {
      setApplying(false);
    }
  }

  return (
    <Modal label="New from template" onClose={onClose} className="max-w-2xl max-h-[80dvh]">
      <div className="flex items-center justify-between pl-5 pr-3 pt-3">
        <h2 className="text-base font-semibold text-ink-1">New from template</h2>
        <button onClick={onClose} className="ib" aria-label="Close"><Icon name="close" /></button>
      </div>
      <div className="px-5 pt-2 pb-3">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          aria-label="Title"
          placeholder="Override title (optional), supports {{date}} {{time}}"
          className="field w-full"
        />
      </div>
      {error && (
        <div role="alert" className="px-5 pb-2 text-semantic-danger">{error}</div>
      )}
      <div className="flex-1 overflow-auto px-5">
        {loading ? (
          <div className="text-ink-3">Loading…</div>
        ) : templates.length === 0 ? (
          <div className="text-ink-3">No templates available</div>
        ) : (
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {templates.map((t) => (
              <li key={t.id}>
                <button
                  onClick={() => { setSelected(t); apply(t); }}
                  disabled={applying}
                  className={`w-full h-full flex flex-col text-left rounded-lg p-3 transition-colors ${
                    selected?.id === t.id ? 'bg-sel' : 'bg-surface-3 hover:bg-surface-4'
                  } ${applying ? 'cursor-wait' : ''}`}
                >
                  <div className="w-full flex items-center gap-2 mb-1">
                    <EntityIcon kind="note" icon={t.is_system ? null : t.icon} />
                    <span className="font-medium text-ink-1 truncate">{t.name}</span>
                    {t.is_system && <span className="ml-auto text-xs text-ink-3">System</span>}
                  </div>
                  <pre className="whitespace-pre-wrap break-words text-xs text-ink-3 max-h-20 overflow-hidden font-sans">
                    {(t.body_md || '').slice(0, 220)}{(t.body_md || '').length > 220 ? '…' : ''}
                  </pre>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="px-5 py-3 text-xs text-ink-4">
        Variables: <code className="font-mono">{'{{date}}'}</code>, <code className="font-mono">{'{{time}}'}</code>, <code className="font-mono">{'{{title}}'}</code>, <code className="font-mono">{'{{date:%Y-%m-%d}}'}</code>
      </div>
    </Modal>
  );
}
