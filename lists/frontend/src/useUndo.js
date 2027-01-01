import { useEffect, useRef, useState } from 'react';
import { history } from './api';

const OFFER_MS = 8000;
const NOTICE_MS = 3000;
const NOT_TEXT = ['checkbox', 'radio', 'range', 'color', 'button', 'submit', 'file'];

// True for an element that has keys and an undo of its own.
export function isTextField(el) {
  if (!el?.closest) return false;
  if (el.tagName === 'INPUT') return !NOT_TEXT.includes(el.type);
  return el.tagName === 'TEXTAREA' || el.isContentEditable || !!el.closest('.cm-editor');
}

const typed = new WeakMap(); // field → its text after the last keystroke in it

// An empty field that the user did not empty, like the one a task was just
// added with, has nothing to undo itself.
const undoesItself = (el) => isTextField(el) && (el.value !== '' || typed.get(el) === '');

// Ctrl+Z and the like for the whole page. `onEvent` hears what happened, except
// for offers to undo a delete: those become the message right away.
// Returns [message, setMessage], a message being { text, id? }.
export default function useUndo(onEvent) {
  const [message, setMessage] = useState(null);
  const ref = useRef(onEvent);
  ref.current = onEvent;

  useEffect(() => history.subscribe((e) => {
    if (e.type === 'offer') setMessage(e);
    else ref.current(e);
  }), []);

  useEffect(() => {
    if (!message) return undefined;
    const timer = setTimeout(() => setMessage(null), message.id ? OFFER_MS : NOTICE_MS);
    return () => clearTimeout(timer);
  }, [message]);

  useEffect(() => {
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.defaultPrevented) return;
      const key = e.key.toLowerCase();
      const redo = key === 'y' ? !e.shiftKey : key === 'z' && e.shiftKey;
      if (!redo && key !== 'z') return;
      if (undoesItself(e.target) || document.querySelector('[aria-modal="true"], dialog[open]')) return;
      e.preventDefault();
      if (e.repeat && history.isRunning()) return; // a held key must not pile up steps
      if (redo) history.redo(); else history.undo();
    };
    const onInput = (e) => typed.set(e.target, e.target.value);
    window.addEventListener('keydown', onKey);
    window.addEventListener('input', onInput, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('input', onInput, true);
    };
  }, []);

  return [message, setMessage];
}
