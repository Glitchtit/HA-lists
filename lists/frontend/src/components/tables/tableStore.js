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
          pending = pending.slice(count);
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

  function change(op) {
    set({ data: op(state.data), notice: null });
    pending.push(op);
    flush();
  }

  function step(from, to) {
    const data = from.pop();
    if (!data) return;
    to.push(state.data);
    change(Object.assign(() => data, { wholeTable: true }));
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
    apply(op) {
      const prev = state.data;
      if (op(prev) === prev) return;
      undoStack = [...undoStack, prev].slice(-UNDO_LIMIT);
      redoStack = [];
      change(op);
    },
    undo: () => step(undoStack, redoStack),
    redo: () => step(redoStack, undoStack),
    retry: flush,
  };
}
