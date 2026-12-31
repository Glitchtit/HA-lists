// All tables together: finds a table by its name, so formulas can point to other tables.
import { evaluate, LOADING } from './formula.js';
import { createTableStore } from './tableStore.js';

const keyOf = (name) => name.trim().toLowerCase();

export function createWorkbook(api) {
  const stores = new Map();
  const listeners = new Set();
  let ids = null; // name → table id
  let asked = 0;
  let shown = 0;

  const notify = () => listeners.forEach((fn) => fn());

  function store(id) {
    if (!stores.has(id)) {
      stores.set(id, createTableStore(id, api));
      stores.get(id).subscribe(notify);
    }
    return stores.get(id);
  }

  function find(name) {
    if (!ids) return LOADING;
    const id = ids.get(keyOf(name));
    return id === undefined ? null : store(id).getState().data?.cells ?? LOADING;
  }

  async function loadNames() {
    asked += 1;
    const turn = asked;
    const tables = await api.listTables({ archived: true });
    if (turn < shown) return; // a newer list is already here
    shown = turn;
    // Names are not unique: the oldest table wins, archived ones come last.
    tables.sort((a, b) => a.archived - b.archived || a.id - b.id);
    ids = new Map(tables.reverse().map((t) => [keyOf(t.name), t.id]));
    notify();
  }

  return {
    store,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    // A function giving the values of these cells: the same array until they, or a table
    // they point to, change. Its `names` are the tables used, also by those tables.
    calculator(cells) {
      let used = null;
      let values = null;
      const calc = () => {
        if (!used || [...used].some(([name, was]) => find(name) !== was)) {
          used = new Map();
          values = cells ? evaluate(cells, (name) => {
            used.set(name, find(name));
            return used.get(name);
          }) : null;
        }
        return values;
      };
      calc.names = () => [...used.keys()];
      return calc;
    },
    // Fetch the newest version of the tables with these names.
    async load(names) {
      try { await loadNames(); } catch { /* keep the names we have; the next change tries again */ }
      await Promise.all(names.map((name) => {
        const id = ids?.get(keyOf(name));
        return id === undefined || store(id).typing ? null : store(id).refresh();
      }));
    },
  };
}
