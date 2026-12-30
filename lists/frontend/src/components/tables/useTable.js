import { useEffect, useMemo, useSyncExternalStore } from 'react';
import * as api from '../../api';
import { useLiveChanges } from '../../live';
import { createTableStore } from './tableStore.js';

const stores = new Map();

function getStore(id) {
  if (!stores.has(id)) stores.set(id, createTableStore(id, api));
  return stores.get(id);
}

export default function useTable(id) {
  const store = useMemo(() => getStore(id), [id]);
  const state = useSyncExternalStore(store.subscribe, store.getState);

  useEffect(() => { store.refresh(); }, [store]);
  // Rows must not move under a cell being typed in; closing it refreshes too.
  useLiveChanges(() => (store.typing ? null : store.refresh()));

  return [store, state];
}
