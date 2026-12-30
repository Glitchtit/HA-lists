// Notices what other people change, so open views can reload themselves.
import { useEffect, useRef } from 'react';
import { getChanges } from './api';

const EVENT = 'lists:changed';
const EVERY_MS = 2000;

// Asks the server for its change counter while the page is visible.
export function useLivePolling() {
  useEffect(() => {
    let last = null;
    let timer = null;
    let stopped = false;
    const tick = async () => {
      clearTimeout(timer);
      if (!document.hidden) {
        try {
          const { version } = await getChanges();
          if (stopped) return;
          if (last !== null && version !== last) window.dispatchEvent(new Event(EVENT));
          last = version;
        } catch { /* offline or restarting: the next tick tries again */ }
      }
      clearTimeout(timer); // becoming visible may have started a second tick
      if (!stopped) timer = setTimeout(tick, EVERY_MS);
    };
    tick();
    document.addEventListener('visibilitychange', tick);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);
}

// Calls `fn` whenever something in the database changed, this page's own saves included.
export function useLiveChanges(fn) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    const on = () => ref.current();
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
}
