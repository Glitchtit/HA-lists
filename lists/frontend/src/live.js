// Notices what other people change, so open views can reload themselves.
import { useEffect, useRef } from 'react';
import { getChanges, openLive, setLiveId } from './api';
import { createLive } from './liveSocket';

const EVENT = 'lists:changed';
const STUCK_MS = 10000;
const listeners = new Set();

export const live = createLive({
  connect: openLive,
  getChanges,
  hidden: () => document.hidden,
  changed: () => window.dispatchEvent(new Event(EVENT)),
  emit: (msg) => {
    if (msg.t === 'hello') setLiveId(msg.id);
    for (const fn of listeners) fn(msg);
  },
});

// Calls `fn` with every message about boards, and with `hello` and `down`.
export function onLiveMessage(fn) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function useLiveConnection() {
  useEffect(() => {
    live.start();
    document.addEventListener('visibilitychange', live.visibility);
    return () => {
      document.removeEventListener('visibilitychange', live.visibility);
      live.stop();
    };
  }, []);
}

// For a change made here that every open view has to show at once.
export const announceChange = () => window.dispatchEvent(new Event(EVENT));

// Calls `fn` whenever something in the database changed, this page's own saves included.
// One reload at a time: answers that overtake each other would leave old data on screen.
export function useLiveChanges(fn) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    let running = false;
    let again = false;
    let stopped = false;
    const on = async () => {
      if (stopped) return;
      if (running) { again = true; return; }
      running = true;
      again = false;
      // An answer that never comes must not end the updates.
      try { await Promise.race([ref.current(), new Promise((r) => { setTimeout(r, STUCK_MS); })]); } finally {
        running = false;
        if (again) on();
      }
    };
    window.addEventListener(EVENT, on);
    return () => {
      stopped = true;
      window.removeEventListener(EVENT, on);
    };
  }, []);
}
