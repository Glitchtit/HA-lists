import { useEffect, useMemo, useSyncExternalStore } from 'react';
import * as api from '../../api';
import { createTableStore } from './tableStore.js';

const stores = new Map();

function getStore(id) {
  if (!stores.has(id)) stores.set(id, createTableStore(id, api));
  return stores.get(id);
}

export default function useTable(id) {
  const store = useMemo(() => getStore(id), [id]);
  const state = useSyncExternalStore(store.subscribe, store.getState);

  // Pick up changes from other people when the view opens or gets focus again.
  useEffect(() => {
    store.refresh();
    const onFocus = () => store.refresh();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [store]);

  return [store, state];
}
