// The text of one open note: what is on screen (draft), what the server has
// (saved), and merging the two when somebody else changes the note as well.
import { merge } from '../../merge.js';

const SAVE_DELAY_MS = 800;

export function createNoteDoc(note, api, { onNote, onError }) {
  let saved = note.body || '';
  let draft = saved;
  let timer = null;
  let queue = Promise.resolve();
  const unanswered = new Set(); // texts sent without getting an answer: the server may have them
  const listeners = new Set();

  // An unanswered save counts too: the server may hold text that was taken back here since.
  const isDirty = () => draft !== saved || unanswered.size > 0;

  const setDraft = (next) => {
    if (next === draft) return;
    draft = next;
    listeners.forEach((fn) => fn());
  };

  function receive(fresh) {
    const body = fresh.body || '';
    if (unanswered.has(body)) saved = body; // our own save, not somebody else's change
    unanswered.clear();
    setDraft(merge(saved, draft, body));
    saved = body;
    onNote(fresh);
  }

  async function run() {
    clearTimeout(timer);
    while (isDirty()) {
      const sent = draft;
      try {
        const fresh = await api.updateNote(note.id, { body: sent, base_body: saved });
        saved = sent;
        receive(fresh);
        return;
      } catch (e) {
        if (e?.response?.status !== 409) { unanswered.add(sent); throw e; }
        receive(await api.getNote(note.id)); // someone saved first: merge, then save again
      }
    }
    receive(await api.getNote(note.id));
  }

  // One request at a time, so an answer always belongs to the current `saved`.
  function sync() {
    const result = queue.then(run).then(() => true, (e) => { onError(e, draft !== saved); return false; });
    queue = result;
    return result;
  }

  return {
    id: note.id,
    getDraft: () => draft,
    isDirty,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    // `next` was made from `base`, which may be older than the current draft.
    edit(next, base = draft) {
      setDraft(merge(base, next, draft));
      clearTimeout(timer);
      if (isDirty()) timer = setTimeout(sync, SAVE_DELAY_MS);
    },
    sync,
    async flush() {
      do { if (!await sync()) return; } while (draft !== saved);
    },
  };
}
