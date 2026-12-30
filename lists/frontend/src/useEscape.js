import { useEffect, useRef } from 'react';

// Runs `fn` on Escape, wherever the focus is.
export default function useEscape(fn) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') ref.current(e); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
