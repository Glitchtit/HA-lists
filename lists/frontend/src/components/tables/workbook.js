// All tables together: finds a table by its name, so formulas can point to other tables.
import { evaluate, LOADING, tableName } from './formula.js';
import { rewrite } from './grid.js';
import { createTableStore } from './tableStore.js';

const keyOf = (name) => name.trim().toLowerCase();

export function createWorkbook(api) {
  const stores = new Map();
  const listeners = new Set();
  let ids = null; // name → table id
  let inFolder = null; // folder + name → table id
  let folderOf = null; // table id → folder id
  const idOf = new WeakMap(); // cells → table id
  let asked = 0;
  let shown = 0;
  let following = Promise.resolve(); // one splice after the other

  const notify = () => listeners.forEach((fn) => fn());

  function store(id) {
    if (!stores.has(id)) {
      stores.set(id, createTableStore(id, api));
      stores.get(id).subscribe(notify);
    }
    return stores.get(id);
  }

  // A name in table `from` means the table of that name in the same folder, so a copied
  // folder reads its own tables; failing that, the one found by the rule in loadNames.
  function resolve(name, from) {
    const key = keyOf(name);
    return inFolder.get(`${folderOf.get(from)}/${key}`) ?? ids.get(key);
  }

  function find(name, from) {
    if (!ids) return LOADING;
    const id = resolve(name, from);
    if (id === undefined) return null;
    const cells = store(id).getState().data?.cells;
    if (!cells) return LOADING;
    idOf.set(cells, id);
    return cells;
  }

  async function loadNames() {
    asked += 1;
    const turn = asked;
    const tables = await api.listTables({ archived: true });
    if (turn < shown) return; // a newer list is already here
    shown = turn;
    // Names are not unique: the oldest table wins, archived ones come last.
    tables.sort((a, b) => a.archived - b.archived || a.id - b.id);
    tables.reverse();
    ids = new Map(tables.map((t) => [keyOf(t.name), t.id]));
    inFolder = new Map(tables.map((t) => [`${t.folder_id}/${keyOf(t.name)}`, t.id]));
    folderOf = new Map(tables.map((t) => [t.id, t.folder_id]));
    notify();
  }

  // Which references, written in table `from`, point to table `id` (see spliceRefs).
  const pointsTo = (id, from) => (table) =>
    (table ? ids !== null && resolve(tableName(table), from) === id : from === id);

  // Rows or columns of table `id` were inserted or deleted (as in spliceRefs): the other
  // tables' references to it move along, or become #REF! when their cells are gone.
  function followSplice(id, axis, at, count) {
    following = following.then(async () => {
      await loadNames();
      await Promise.all([...folderOf.keys()].filter((other) => other !== id).map(async (other) => {
        const table = store(other);
        await table.refresh();
        const moves = pointsTo(id, other);
        table.follow((data) => {
          const cells = rewrite(data.cells, axis, at, count, moves);
          return cells.some((row, r) => row.some((raw, c) => raw !== data.cells[r][c])) ? { ...data, cells } : data;
        });
      }));
    }).catch(() => { /* the tables that could not be loaded keep their references */ });
    return following;
  }

  return {
    store,
    pointsTo,
    followSplice,
    // Resolves once the table names are known (or could not be fetched), so pointsTo can
    // tell which named references point to a table.
    ready: () => (ids ? Promise.resolve() : loadNames().catch(() => { /* only unnamed references move */ })),
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    // A function giving the values of these cells, those of table `id`: the same array until
    // they, or a table they point to, change. Its `names` are the tables used, also by those
    // tables, each as [name, id of the table naming it].
    calculator(cells, id) {
      let used = null;
      let values = null;
      const calc = () => {
        if (!used || [...used.values()].some(([name, from, was]) => find(name, from) !== was)) {
          used = new Map();
          values = cells ? evaluate(cells, (name, grid) => {
            const from = grid === cells ? id : idOf.get(grid);
            const found = find(name, from);
            used.set(`${from}/${name}`, [name, from, found]);
            return found;
          }) : null;
        }
        return values;
      };
      calc.names = () => [...used.values()].map(([name, from]) => [name, from]);
      return calc;
    },
    // Fetch the newest version of these tables, given as calc.names() gives them.
    async load(names) {
      try { await loadNames(); } catch { /* keep the names we have; the next change tries again */ }
      await Promise.all(names.map(([name, from]) => {
        const id = ids ? resolve(name, from) : undefined;
        return id === undefined || store(id).typing ? null : store(id).refresh();
      }));
    },
  };
}
