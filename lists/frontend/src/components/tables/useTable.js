import { useEffect, useMemo, useSyncExternalStore } from 'react';
import * as api from '../../api';
import { useLiveChanges } from '../../live';
import { createWorkbook } from './workbook.js';

export const workbook = createWorkbook(api);

export default function useTable(id) {
  const store = useMemo(() => workbook.store(id), [id]);
  const state = useSyncExternalStore(store.subscribe, store.getState);

  // The table names too, so this table knows its own name in its formulas.
  useEffect(() => { store.refresh(); workbook.load([]); }, [store]);
  // Rows must not move under a cell being typed in; closing it refreshes too.
  useLiveChanges(() => (store.typing ? null : store.refresh()));

  return [store, state];
}

// The value of every cell of table `id`, kept up to date with the other tables its formulas
// point to.
export function useValues(cells, id) {
  const calc = useMemo(() => workbook.calculator(cells, id), [cells, id]);
  const values = useSyncExternalStore(workbook.subscribe, calc);
  const names = calc.names();
  const load = () => (names.length ? workbook.load(names) : null);

  useEffect(() => { load(); }, [JSON.stringify(names)]);
  useLiveChanges(load);

  return values;
}
