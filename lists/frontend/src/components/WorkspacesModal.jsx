import { useEffect, useState } from 'react';
import Icon from './ui/Icon';
import Modal from './ui/Modal';

const STORAGE_KEY = 'lists_workspaces';

function loadWorkspaces() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveWorkspaces(ws) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(ws)); } catch {}
}

export default function WorkspacesModal({ open, onClose, tabs, activeEntity, onRestore }) {
  const [workspaces, setWorkspaces] = useState(() => loadWorkspaces());
  const [name, setName] = useState('');

  useEffect(() => {
    if (open) {
      setWorkspaces(loadWorkspaces());
      setName('');
    }
  }, [open]);

  if (!open) return null;

  function save() {
    const trimmed = name.trim();
    if (!trimmed) return;
    const next = [
      ...workspaces.filter((w) => w.name.toLowerCase() !== trimmed.toLowerCase()),
      { name: trimmed, tabs: tabs || [], activeEntity: activeEntity || null, savedAt: Date.now() },
    ].sort((a, b) => a.name.localeCompare(b.name));
    setWorkspaces(next);
    saveWorkspaces(next);
    setName('');
  }

  function remove(n) {
    const next = workspaces.filter((w) => w.name !== n);
    setWorkspaces(next);
    saveWorkspaces(next);
  }

  function restore(w) {
    onRestore && onRestore(w);
    onClose && onClose();
  }

  return (
    <Modal label="Workspaces" onClose={onClose} className="max-w-md">
      <div className="flex items-center gap-2 pl-5 pr-3 pt-3 pb-2">
        <h2 className="flex-1 text-[15px] leading-[22px] font-semibold">Workspaces</h2>
        <button onClick={onClose} className="ib" aria-label="Close"><Icon name="close" /></button>
      </div>
      <div className="px-5 pb-3 flex gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label="Name of the workspace"
          placeholder="Save current layout as"
          className="field flex-1 min-w-0"
          onKeyDown={(e) => { if (e.key === 'Enter') save(); }}
        />
        <button
          onClick={save}
          disabled={!name.trim()}
          className="btn btn-primary min-h-8"
        >
          Save
        </button>
      </div>
      <div className="flex-1 overflow-auto px-3 pb-4 min-h-[120px]">
        {workspaces.length === 0 ? (
          <div className="px-2 text-ink-3">
            No workspaces yet. Open the tabs you want, name the layout above and click Save.
          </div>
        ) : (
          workspaces.map((w) => (
            <div key={w.name} className="flex items-center gap-2 pl-2 pr-1 min-h-9 touch:min-h-11 rounded-md hover:bg-surface-3">
              <button
                onClick={() => restore(w)}
                className="flex-1 min-w-0 self-stretch text-left truncate"
                title={`${(w.tabs || []).length} tabs · saved ${new Date(w.savedAt || 0).toLocaleString()}`}
              >
                {w.name}
                <span className="ml-2 text-xs text-ink-4">{(w.tabs || []).length} tabs</span>
              </button>
              <button
                onClick={() => remove(w.name)}
                className="ib hover:!text-semantic-danger"
                aria-label={`Delete workspace ${w.name}`}
                title="Delete workspace"
              >
                <Icon name="trash" />
              </button>
            </div>
          ))
        )}
      </div>
    </Modal>
  );
}
