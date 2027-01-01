import { useEffect, useRef, useState } from 'react';
import * as api from '../../api';
import { announceChange } from '../../live';
import NotePreview from './NotePreview';
import { errorText } from './errorText.js';

const POLL_MS = 700;
const EFFORTS = { low: 'Quick', medium: 'Normal', xhigh: 'Thorough' };
const TOOL_ICONS = {
  list_notes: '📁', read_note: '📖', search_notes: '🔍', create_note: '📝', edit_note: '✏️',
  rewrite_note: '✏️', move_note: '↪️', delete_note: '🗑️', web_search: '🌐', web_fetch: '🌐',
  overview: '📁', search: '🔍', list_tasks: '📖', add_tasks: '📝', update_tasks: '✏️', delete_tasks: '🗑️',
  edit_subtasks: '✏️', create_entry: '📝', change_entry: '✏️', read_board: '📖', edit_board: '✏️',
  read_table: '📖', set_cells: '✏️',
};
const OP_ICONS = { create: '📝', edit: '✏️', move: '↪️', delete: '🗑️' };

const ghostButton = 'rounded-md px-2 py-1 text-xs text-ink-2 hover:bg-surface-3 hover:text-ink-1 disabled:opacity-50';
const picker = 'min-w-0 rounded-md border border-line-1 bg-surface-2 px-1.5 py-1 text-xs text-ink-2 outline-none focus:border-brand-cobalt-400';

const stored = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const store = (key, value) => {
  try { if (value) localStorage.setItem(key, value); else localStorage.removeItem(key); } catch { /* not remembered */ }
};
const tokens = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

/** The text last selected in the note; clicking into the chat keeps it. */
function useNoteSelection(noteId) {
  const [selection, setSelection] = useState('');
  useEffect(() => {
    setSelection('');
    const onChange = () => {
      const sel = document.getSelection();
      const el = sel?.anchorNode?.parentElement;
      if (el?.closest('[data-note-pane]')) setSelection(sel.toString().trim());
    };
    document.addEventListener('selectionchange', onChange);
    return () => document.removeEventListener('selectionchange', onChange);
  }, [noteId]);
  return [selection, () => setSelection('')];
}

function Item({ item, linkProps }) {
  if (item.kind === 'text') return <NotePreview body={item.text} isEmbed {...linkProps} />;
  if (item.kind === 'thinking') {
    return (
      <details className="text-xs text-ink-3">
        <summary className="cursor-pointer">💭 Thinking</summary>
        <div className="mt-1 whitespace-pre-wrap border-l-2 border-line-1 pl-2">{item.text}</div>
      </details>
    );
  }
  const label = <>{TOOL_ICONS[item.name] || '🔧'} {item.summary}</>;
  const cls = `break-words text-xs ${item.is_error ? 'text-semantic-danger' : 'text-ink-3'}`;
  if (!item.detail) return <div className={cls}>{label}</div>;
  return (
    <details className={cls}>
      <summary className="cursor-pointer">{label}</summary>
      <pre className="mt-1 max-h-64 overflow-auto rounded-md bg-surface-2 p-2 text-[11px] text-ink-2">{item.detail}</pre>
    </details>
  );
}

function Changes({ turn, disabled, onUndo, onOpen }) {
  const [problems, setProblems] = useState({});
  const left = turn.changes.filter((c) => !c.undone);

  async function undo(data) {
    const results = await onUndo(turn.id, data);
    setProblems((p) => ({ ...p, ...Object.fromEntries(results.map((r) => [r.id, r])) }));
  }

  return (
    <div className="rounded-lg border border-line-1 bg-surface-2 p-2 text-xs">
      <div className="mb-1 flex items-center justify-between text-ink-2">
        <strong>{turn.changes.length} {turn.changes.length === 1 ? 'change' : 'changes'}</strong>
        {left.length > 1 && (
          <button type="button" className={ghostButton} disabled={disabled} onClick={() => undo({})}>Undo all</button>
        )}
      </div>
      {turn.changes.map((c) => {
        const target = c.note_id ? { kind: 'note', id: c.note_id } : c.open; // folders can't be opened
        const problem = !c.undone && problems[c.id]?.status !== 'undone' ? problems[c.id] : null;
        return (
          <div key={c.id}>
            <div className="flex items-center gap-2">
              <span>{OP_ICONS[c.op]}</span>
              <button
                type="button"
                className={`min-w-0 flex-1 truncate text-left enabled:hover:underline ${c.undone ? 'text-ink-3 line-through' : 'text-ink-1'}`}
                title={c.title}
                disabled={!target}
                onClick={() => onOpen({ kind: target.kind, id: target.id, itemId: target.task_id })}
              >
                {c.title}
              </button>
              {(c.added > 0 || c.removed > 0) && <span className="font-mono text-ink-3">+{c.added} −{c.removed}</span>}
              {c.undone ? <span className="px-2 py-1 text-ink-3">Undone</span> : (
                <button
                  type="button"
                  className={ghostButton}
                  aria-label={`Undo change to ${c.title}`}
                  disabled={disabled}
                  onClick={() => undo({ change_id: c.id })}
                >
                  Undo
                </button>
              )}
            </div>
            {problem && (
              <div role="alert" className="mb-1 flex items-center justify-between gap-2 text-semantic-warning">
                <span>{problem.message}</span>
                {problem.status === 'conflict' && (
                  <button
                    type="button"
                    className={ghostButton}
                    disabled={disabled}
                    onClick={() => undo({ change_id: c.id, force: true })}
                  >
                    Undo anyway
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Turn({ turn, disabled, onUndo, onOpen, linkProps }) {
  const opened = turn.open_title || (turn.note_title && `📄 ${turn.note_title}`); // note_title: before 1.12.0
  return (
    <div className="space-y-2">
      <div className="rounded-xl bg-surface-3 px-3 py-2 text-sm text-ink-1">
        <div className="whitespace-pre-wrap break-words">{turn.prompt}</div>
        {opened && (
          <div className="mt-1 truncate text-[11px] text-ink-3">
            {opened}{turn.has_selection ? ' · selected text' : ''}
          </div>
        )}
      </div>
      {turn.items.map((item, i) => <Item key={i} item={item} linkProps={linkProps} />)}
      {turn.status === 'running' && <div className="animate-pulse text-xs text-ink-3">Working…</div>}
      {turn.status === 'stopped' && <div className="text-xs text-ink-3">{turn.error || 'Stopped'}</div>}
      {turn.status === 'error' && <div role="alert" className="break-words text-xs text-semantic-danger">{turn.error}</div>}
      {turn.changes.length > 0 && (
        <Changes turn={turn} disabled={disabled} onUndo={onUndo} onOpen={onOpen} />
      )}
      {turn.status !== 'running' && turn.tokens_out > 0 && (
        <div className="text-[11px] text-ink-4">
          {turn.model} · {EFFORTS[turn.effort] || turn.effort} · {tokens(turn.tokens_in)} tokens in · {tokens(turn.tokens_out)} out
        </div>
      )}
    </div>
  );
}

// `context` is what is on screen: { kind, id, label, taskId }, or null.
export default function AiChatPanel({
  open, context, saveNow, onOpen, onWikilinkClick, onEmbedFetch, onClose,
}) {
  const [info, setInfo] = useState(null); // {enabled, chats}
  const [chatId, setChatId] = useState(() => stored('lists_chat_id'));
  const [chat, setChat] = useState(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [effort, setEffort] = useState(() => { const e = stored('lists_chat_effort'); return EFFORTS[e] ? e : 'medium'; });
  const [selection, clearSelection] = useNoteSelection(context?.kind === 'note' ? context.id : null);
  const logRef = useRef(null);
  const stickRef = useRef(true);
  const seenChanges = useRef(null);

  const running = !!chat?.running;

  const refreshInfo = () => api.getAiChats().then(setInfo).catch((e) => setError(errorText(e)));
  // The options may have been changed since the panel was last open.
  useEffect(() => { if (open) refreshInfo(); }, [open, running]);

  function select(id) {
    store('lists_chat_id', id);
    stickRef.current = true;
    setError(null);
    setChat(null);
    setChatId(id);
  }

  useEffect(() => {
    if (!chatId || chat?.id === chatId) return undefined;
    let cancelled = false;
    api.getAiChat(chatId)
      .then((c) => { if (!cancelled) setChat(c); })
      .catch((e) => {
        if (cancelled) return;
        if (e?.response?.status === 404) select(null);
        else setError(errorText(e));
      });
    return () => { cancelled = true; };
  }, [chatId]);

  useEffect(() => {
    if (!running) return undefined;
    let cancelled = false;
    let timer;
    const poll = async () => {
      try {
        const next = await api.getAiChat(chat.id);
        if (cancelled) return;
        setChat(next);
        setError(null);
        if (!next.running) return;
      } catch (e) {
        if (cancelled) return;
        setError(errorText(e));
      }
      timer = setTimeout(poll, POLL_MS);
    };
    timer = setTimeout(poll, POLL_MS);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [running, chat?.id]);

  // Reload what is on screen whenever a change was made or undone.
  useEffect(() => {
    if (!chat) { seenChanges.current = null; return; }
    const changes = chat.turns.flatMap((t) => t.changes);
    const key = `${changes.length}:${changes.filter((c) => c.undone).length}`;
    const before = seenChanges.current;
    seenChanges.current = { id: chat.id, key };
    if (before ? before.id === chat.id && before.key !== key : chat.running && changes.length > 0) announceChange();
  }, [chat]);

  useEffect(() => {
    const el = logRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [chat, open]);

  async function act(fn) {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      setError(errorText(e));
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  const send = async () => {
    const prompt = message.trim();
    if (!prompt || busy || running) return;
    setMessage(''); // now, so text typed while this is on its way stays
    const sent = await act(async () => {
      await saveNow();
      const next = await api.sendAiMessage({
        chat_id: chatId, prompt, open_kind: context?.kind, open_id: context?.id, task_id: context?.taskId,
        selection, effort,
      });
      stickRef.current = true;
      store('lists_chat_id', next.id);
      setChat(next);
      setChatId(next.id);
      clearSelection();
      return true;
    });
    if (!sent) setMessage((m) => m || message);
  };

  const undo = async (turnId, data) => {
    const res = await act(async () => {
      await saveNow();
      return api.undoAiChanges(chat.id, turnId, data);
    });
    if (!res) return [];
    setChat(res.chat);
    return res.results;
  };

  const remove = () => {
    if (!window.confirm('Delete this chat? Its changes can no longer be undone.')) return;
    act(async () => {
      await api.deleteAiChat(chatId);
      select(null);
      await refreshInfo();
    });
  };

  if (!open) return null;

  const linkProps = { onWikilinkClick, onEmbedResolve: onEmbedFetch };

  return (
    <aside
      aria-label="AI chat"
      className="fixed inset-0 z-40 flex flex-col bg-surface-1 md:static md:z-auto md:w-96 md:shrink-0 md:border-l md:border-line-1"
    >
      <div className="flex items-center gap-1 border-b border-line-1 bg-surface-2 px-2 py-1.5">
        <select
          aria-label="Chat"
          className={`${picker} flex-1`}
          value={chatId || ''}
          onChange={(e) => select(e.target.value || null)}
        >
          <option value="">New chat</option>
          {chat && !info?.chats.some((c) => c.id === chat.id) && <option value={chat.id}>{chat.title}</option>}
          {info?.chats.map((c) => <option key={c.id} value={c.id}>{c.running ? '● ' : ''}{c.title}</option>)}
        </select>
        <button type="button" className={ghostButton} aria-label="New chat" title="New chat" onClick={() => select(null)}>＋</button>
        {chatId && (
          <button type="button" className={ghostButton} aria-label="Delete chat" title="Delete chat" disabled={busy || running} onClick={remove}>🗑️</button>
        )}
        <button type="button" className={ghostButton} aria-label="Close chat" title="Close chat" onClick={onClose}>✕</button>
      </div>

      <div
        ref={logRef}
        className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3 text-sm"
        onScroll={(e) => {
          const el = e.currentTarget;
          stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {info && !info.enabled ? (
          <p className="text-ink-3">
            The chat needs a llama.cpp server. Add its address as <code>ai_chat_url</code> on the app's Configuration tab
            in Home Assistant, then restart Lists.
          </p>
        ) : !chatId && (
          <p className="text-ink-3">Ask the AI about your tasks, notes, boards and tables, or to add and change things. You can undo every change it makes.</p>
        )}
        {chat?.turns.map((t) => (
          <Turn
            key={t.id}
            turn={t}
            disabled={busy || running}
            onUndo={undo}
            onOpen={onOpen}
            linkProps={linkProps}
          />
        ))}
      </div>

      {error && <div role="alert" className="break-words border-t border-line-1 px-3 py-2 text-xs text-semantic-danger">{error}</div>}

      <form className="space-y-2 border-t border-line-1 bg-surface-2 p-2" onSubmit={(e) => { e.preventDefault(); send(); }}>
        {context && (
          <div className="truncate text-[11px] text-ink-3">
            {context.label}{selection ? ` · “${selection}”` : ''}
          </div>
        )}
        <textarea
          rows={3}
          aria-label="Message"
          className="w-full resize-none rounded-lg border border-line-1 bg-surface-1 p-2 text-sm text-ink-1 outline-none focus:border-brand-cobalt-400"
          placeholder="Ask the AI to do something"
          value={message}
          disabled={!info?.enabled}
          onChange={(e) => setMessage(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            e.stopPropagation(); // Ctrl+Enter also switches the editor mode
            send();
          }}
        />
        <div className="flex items-center gap-2">
          <select
            aria-label="Effort"
            title="How much the AI thinks first"
            className={picker}
            value={effort}
            onChange={(e) => { setEffort(e.target.value); store('lists_chat_effort', e.target.value); }}
          >
            {Object.entries(EFFORTS).map(([level, label]) => <option key={level} value={level}>{label}</option>)}
          </select>
          <span className="flex-1" />
          {running ? (
            <button
              type="button"
              className="rounded-xl bg-surface-3 px-3 py-1 text-sm text-ink-1 hover:bg-surface-4"
              onClick={() => act(() => api.stopAiChat(chat.id))}
            >
              Stop
            </button>
          ) : (
            <button
              type="submit"
              disabled={!message.trim() || busy || !info?.enabled}
              className="rounded-xl bg-brand-cobalt px-3 py-1 text-sm text-white hover:bg-brand-cobalt-600 disabled:opacity-50"
            >
              Send
            </button>
          )}
        </div>
      </form>
    </aside>
  );
}
