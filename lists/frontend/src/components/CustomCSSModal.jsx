import { useEffect, useState } from 'react';
import Icon from './ui/Icon';
import Modal from './ui/Modal';

const KEY = 'lists_custom_css';

export function applyStoredCSS() {
  try {
    const css = localStorage.getItem(KEY) || '';
    let el = document.getElementById('lists-custom-css');
    if (!el) {
      el = document.createElement('style');
      el.id = 'lists-custom-css';
      document.head.appendChild(el);
    }
    el.textContent = css;
  } catch {
    // ignore
  }
}

export default function CustomCSSModal({ open, onClose }) {
  const [css, setCSS] = useState('');

  useEffect(() => {
    if (!open) return;
    try { setCSS(localStorage.getItem(KEY) || ''); } catch { setCSS(''); }
  }, [open]);

  if (!open) return null;

  function save() {
    try { localStorage.setItem(KEY, css); } catch {}
    applyStoredCSS();
    onClose && onClose();
  }

  function clear() {
    setCSS('');
    try { localStorage.removeItem(KEY); } catch {}
    applyStoredCSS();
  }

  return (
    <Modal label="Custom CSS" onClose={onClose} className="max-w-2xl max-h-[80dvh]">
      <div className="flex items-center gap-2 pl-5 pr-3 pt-3 pb-2">
        <h2 className="flex-1 text-[15px] leading-[22px] font-semibold">Custom CSS</h2>
        <button onClick={onClose} className="ib" aria-label="Close"><Icon name="close" /></button>
      </div>
      <div className="px-5 pb-3 text-ink-3">
        Paste CSS to restyle the app. It is kept in this browser only. Use the existing tokens
        like <code className="font-mono text-ink-1 whitespace-nowrap">var(--brand-orange)</code> / <code className="font-mono text-ink-1 whitespace-nowrap">.note-preview</code> /
        <code className="font-mono text-ink-1 whitespace-nowrap"> .wikilink</code>. It applies when you save.
      </div>
      <textarea
        value={css}
        onChange={(e) => setCSS(e.target.value)}
        spellCheck={false}
        aria-label="Custom CSS"
        placeholder="/* e.g. */
.note-preview h1 { letter-spacing: -0.02em }
.wikilink { text-decoration-style: dotted }"
        className="flex-1 min-h-[260px] px-5 py-3 bg-surface-0 font-mono text-xs outline-none resize-none"
      />
      <div className="px-5 py-4 flex items-center justify-between">
        <button
          onClick={clear}
          className="btn -ml-2.5 text-ink-3 hover:text-semantic-danger"
        >
          Clear all
        </button>
        <div className="flex gap-2">
          <button
            onClick={onClose}
            className="btn btn-soft"
          >
            Cancel
          </button>
          <button
            onClick={save}
            className="btn btn-primary"
          >
            Save
          </button>
        </div>
      </div>
    </Modal>
  );
}
