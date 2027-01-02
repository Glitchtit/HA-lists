// One store per table, shared by every view of it (the table page and cards on
// a board), so they always show the same thing and never overwrite each other.
import { errorText } from '../notes/errorText.js';

const UNDO_LIMIT = 50;

export function createTableStore(id, api) {
  let state = { data: null, error: null, missing: false, unsaved: false, notice: null };
  let rev = null;
  let shape = '';       // size of the grid the server has
  let pending = [];     // edits the server does not have yet
  let saving = false;
  let asked = 0;        // refreshes started
  let shown = 0;        // the newest one answered; later answers to older ones are old news
  let undoStack = [];
  let redoStack = [];
  const listeners = new Set();

  const set = (patch) => {
    state = { ...state, ...patch };
    listeners.forEach((fn) => fn());
  };
  const shapeOf = (data) => `${data.cells.length}x${data.col_widths.length}`;

  function accept(fresh, patch = {}) {
    const data = { cells: fresh.cells, col_widths: fresh.col_widths, formats: fresh.formats };
    rev = fresh.rev;
    shape = shapeOf(data);
    undoStack = [];
    redoStack = [];
    set({ data, error: null, missing: false, ...patch });
  }

  // Someone else saved first: put our edits on top of theirs. When rows or
  // columns moved, or an undo is involved, our edits could land in the wrong
  // place, so drop them and say so.
  async function merge() {
    const fresh = await api.getTable(id);
    if (shapeOf(fresh) === shape && pending.every((op) => !op.wholeTable)) {
      accept(fresh);
      set({ data: pending.reduce((data, op) => op(data), state.data) });
    } else {
      pending = [];
      accept(fresh, { notice: 'Someone else changed this table. Your last change was not saved.' });
    }
  }

  async function flush() {
    if (saving) return;
    saving = true;
    try {
      while (pending.length) {
        const count = pending.length;
        const { data } = state;
        try {
          rev = (await api.saveTableData(id, { rev, ...data })).rev;
          shape = shapeOf(data);
          shown = asked;
          const saved = pending.slice(0, count);
          pending = pending.slice(count);
          saved.forEach((op) => op.after?.()); // only for edits the server took
        } catch (e) {
          if (e?.response?.status !== 409) throw e;
          await merge();
        }
      }
      set({ error: null, unsaved: false });
    } catch (e) {
      set({ error: errorText(e), missing: e?.response?.status === 404, unsaved: true });
    } finally {
      saving = false;
    }
  }

  // after: runs once the server has this edit, and never when the edit is dropped.
  function change(op, after) {
    set({ data: op(state.data), notice: null });
    pending.push(after ? Object.assign((data) => op(data), { wholeTable: op.wholeTable, after }) : op);
    flush();
  }

  // An undo step: the table as it was, and what else to do when it is undone (-1) or redone (1).
  function step(from, to, sign) {
    const entry = from.pop();
    if (!entry) return;
    to.push({ data: state.data, after: entry.after });
    change(Object.assign(() => entry.data, { wholeTable: true }), entry.after && (() => entry.after(sign)));
  }

  return {
    typing: false, // set by the grid while a cell is open
    getState: () => state,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    // Fetch the newest version, unless edits are still on their way out.
    async refresh() {
      if (pending.length) { flush(); return; }
      asked += 1;
      const turn = asked;
      try {
        const fresh = await api.getTable(id);
        if (turn <= shown) return;
        shown = turn;
        if (!pending.length && !saving && (fresh.rev !== rev || state.missing)) accept(fresh);
        else if (!pending.length) set({ error: null });
      } catch (e) {
        set({ error: errorText(e), missing: e?.response?.status === 404 });
      }
    },
    // op: data → new data. Returning the same object means nothing changed.
    // after(1) runs once the server has it and on redo, after(-1) on undo (also once saved).
    apply(op, after) {
      const prev = state.data;
      if (op(prev) === prev) return;
      undoStack = [...undoStack, { data: prev, after }].slice(-UNDO_LIMIT);
      redoStack = [];
      change(op, after && (() => after(1)));
    },
    // A change this table gets because another one changed: no undo step of its own, and
    // the undo steps get it too, so undoing an earlier edit does not take it back.
    follow(op) {
      const prev = state.data;
      if (!prev || op(prev) === prev) return;
      const each = (stack) => stack.map((entry) => ({ ...entry, data: op(entry.data) }));
      undoStack = each(undoStack);
      redoStack = each(redoStack);
      change(op);
    },
    undo: () => step(undoStack, redoStack, -1),
    redo: () => step(redoStack, undoStack, 1),
    retry: flush,
  };
}
