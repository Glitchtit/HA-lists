import { useEffect, useState } from 'react';
import * as api from '../api';
import Icon from './ui/Icon';
import Modal from './ui/Modal';

function Stat({ label, value, icon }) {
  return (
    <div className="flex items-center gap-2 min-h-9">
      <Icon name={icon} className="text-ink-3" />
      <dt className="flex-1 text-ink-3">{label}</dt>
      <dd className="font-medium tabular-nums">{typeof value === 'number' ? value.toLocaleString('en') : value}</dd>
    </div>
  );
}

export default function VaultStatsModal({ open, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setError(null);
    setData(null);
    api.getVaultStats()
      .then((d) => { if (!cancelled) setData(d); })
      .catch((e) => { if (!cancelled) setError(e.message || 'Failed to load stats'); });
    return () => { cancelled = true; };
  }, [open]);

  if (!open) return null;

  return (
    <Modal label="Vault stats" onClose={onClose} className="max-w-lg">
      <div className="flex items-center gap-2 pl-5 pr-3 pt-3 pb-2">
        <h2 className="flex-1 text-[15px] leading-[22px] font-semibold">Vault stats</h2>
        <button onClick={onClose} className="ib" aria-label="Close"><Icon name="close" /></button>
      </div>
      <div className="min-h-0 overflow-y-auto px-5 pb-5">
        {error && <div className="text-semantic-danger">{error}</div>}
        {!data && !error && <div className="text-ink-3">Loading…</div>}
        {data && (
          <dl className="grid sm:grid-cols-2 gap-x-10">
            <Stat icon="note" label="Notes" value={data.notes_active} />
            <Stat icon="archive" label="Archived" value={data.notes_archived} />
            <Stat icon="folder" label="Folders" value={data.folders} />
            <Stat icon="list" label="Lists" value={data.lists} />
            <Stat icon="board" label="Boards" value={data.boards} />
            <Stat icon="tag" label="Distinct tags" value={data.tags} />
            <Stat icon="link" label="Wikilinks" value={data.wikilinks} />
            <Stat icon="backlink" label="Aliases" value={data.aliases} />
            <Stat icon="edit" label="Words" value={data.words} />
            <Stat icon="notes-text" label="Characters" value={data.characters} />
          </dl>
        )}
      </div>
    </Modal>
  );
}
