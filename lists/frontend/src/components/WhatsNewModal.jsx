import { useEffect, useMemo, useState } from 'react';
import Icon from './ui/Icon';
import Modal from './ui/Modal';

/* CHANGELOG entries are injected at build time by vite.config.js. Each entry
 * is { version: "X.Y.Z", body: "..." }. The build also injects __APP_ID__,
 * which scopes the localStorage key so multiple HA-apps don't trample each
 * other's last-seen markers. */
// eslint-disable-next-line no-undef
const CHANGELOG = (typeof __APP_CHANGELOG__ !== 'undefined') ? __APP_CHANGELOG__ : [];
// eslint-disable-next-line no-undef
const APP_ID = (typeof __APP_ID__ !== 'undefined') ? __APP_ID__ : 'app';
const STORAGE_KEY = `${APP_ID}_whatsnew_lastSeen`;

function cmpVersion(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da !== db) return da - db;
  }
  return 0;
}

const inline = (text) => text.split('`').map((part, i) => (i % 2 ? <code key={i} className="font-mono text-ink-1">{part}</code> : part));

/** Tiny markdown-bullet renderer: keeps `- item`, `code` and plain paragraphs.
 * Anything fancier (bold, links) renders as plain text — the changelog
 * format in this repo is plain bullet lists so that's all we need. */
function renderBody(body) {
  const blocks = [];
  let listItems = null;
  const flushList = () => {
    if (listItems) {
      blocks.push(
        <ul key={`ul-${blocks.length}`} className="list-disc list-outside ml-5 space-y-1 text-ink-2">
          {listItems.map((t, i) => <li key={i}>{inline(t)}</li>)}
        </ul>
      );
      listItems = null;
    }
  };
  for (const line of body.split('\n')) {
    const trimmed = line.trimEnd();
    if (trimmed.startsWith('- ')) {
      if (!listItems) listItems = [];
      listItems.push(trimmed.slice(2));
    } else if (trimmed.length === 0) {
      flushList();
    } else {
      flushList();
      blocks.push(
        <p key={`p-${blocks.length}`} className="text-ink-2">{inline(trimmed)}</p>
      );
    }
  }
  flushList();
  return blocks;
}

export default function WhatsNewModal() {
  const entries = CHANGELOG;
  const currentVersion = entries[0]?.version || null;
  const [show, setShow] = useState(false);
  const [newEntries, setNewEntries] = useState([]);

  useEffect(() => {
    if (!currentVersion) return;
    const lastSeen = localStorage.getItem(STORAGE_KEY);
    if (lastSeen === currentVersion) return;
    if (!lastSeen) {
      // First visit ever — silently mark current as seen, don't show all history
      localStorage.setItem(STORAGE_KEY, currentVersion);
      return;
    }
    const toShow = entries.filter((e) => cmpVersion(e.version, lastSeen) > 0);
    if (toShow.length === 0) {
      localStorage.setItem(STORAGE_KEY, currentVersion);
      return;
    }
    setNewEntries(toShow);
    setShow(true);
  }, [currentVersion]);

  const dismiss = () => {
    if (currentVersion) localStorage.setItem(STORAGE_KEY, currentVersion);
    setShow(false);
  };

  if (!show || newEntries.length === 0) return null;

  return (
    <Modal label="What's new" onClose={dismiss} className="max-w-lg max-h-[80dvh]">
      <div className="flex items-start gap-2 pl-5 pr-3 pt-3 pb-3">
        <div className="flex-1">
          <h2 className="text-[15px] leading-[22px] font-semibold">What's new</h2>
          <p className="text-ink-3">
            {newEntries.length === 1
              ? `Version ${newEntries[0].version}`
              : `${newEntries.length} updates since you last visited`}
          </p>
        </div>
        <button onClick={dismiss} className="ib" aria-label="Close"><Icon name="close" /></button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-5 space-y-5">
        {newEntries.map((e) => (
          <section key={e.version} className="space-y-2">
            <h3 className="font-semibold">{e.version}</h3>
            <div className="space-y-2">{renderBody(e.body)}</div>
          </section>
        ))}
      </div>

      <div className="px-5 py-4 flex justify-end">
        <button onClick={dismiss} className="btn btn-primary">
          Got it
        </button>
      </div>
    </Modal>
  );
}
