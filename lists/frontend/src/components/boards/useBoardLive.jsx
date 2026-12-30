// What other people on the same board do right now: their pointers and the cards they
// drag. Nothing of this is saved; the drop is, like any other change.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useReactFlow, useStore } from 'reactflow';
import { live, onLiveMessage } from '../../live';
import { GIVE_UP_MS, accept, approach, arrived, glide, hold, letGo } from './remote';
import './live.css';

const SEND_MS = 40;
const GLIDE_MS = 45; // evens out the steps between two messages
const IDLE_MS = 60000;
const FADE_MS = 250; // as in live.css

const COLORS = ['#A3E635', '#FBBF24', '#22D3EE', '#F472B6', '#A78BFA', '#FB923C', '#34D399', '#60A5FA'];
const colorOf = (p) => COLORS[p.color % COLORS.length];
const round = (n) => Math.round(n * 10) / 10;

// Everything here works outside React: a moving pointer must not render the board.
function createBoardLive({ nodesRef, setNodes, dragRef, refreshBoardRef, setPeople }) {
  let others = new Map(); // id → person
  const held = new Map(); // see remote.js
  const cursors = new Map(); // person id → { at, shown, el }
  let mine = new Map(); // what is dragged or resized here: card id → place
  let pointer = null; // () → [x, y] on the board, null while there is none
  let layer = null;
  let sent = {}; // the last of each kind, as text
  let sendTimer = null;
  let sentAt = 0;
  let frame = 0;
  let frameAt = 0;

  // ─ Sending ─
  const send = (msg) => {
    const text = JSON.stringify(msg);
    if (sent[msg.t] === text) return;
    sent[msg.t] = text;
    live.send(msg);
  };
  const flush = () => {
    sendTimer = null;
    if (!others.size) return;
    if (live.isBehind()) { schedule(); return; }
    sentAt = Date.now();
    send({ t: 'cursor', at: pointer && pointer().map(round) });
    if (mine.size) send({ t: 'move', nodes: Object.fromEntries(mine) });
  };
  const schedule = () => {
    sendTimer ??= setTimeout(flush, Math.max(0, sentAt + SEND_MS - Date.now()));
  };

  const place = (n) => [n.position.x, n.position.y, ...(n.resizing || mine.get(n.id)?.length === 4 ? [n.width, n.height] : [])].map(round);
  const follow = (nodes) => {
    const dragging = nodes.some((n) => n.dragging);
    const along = new Set(dragging ? dragRef.current?.followers.map((f) => f.id) : []);
    const moving = nodes.filter((n) => n.dragging || n.resizing || along.has(n.id));
    if (moving.length) {
      mine = new Map(moving.slice(0, 500).map((n) => [n.id, place(n)])); // the server's limit
      for (const id of mine.keys()) held.delete(id);
      schedule();
    } else if (mine.size) {
      const dropped = nodes.filter((n) => mine.has(n.id)).map((n) => [n.id, place(n)]);
      mine = new Map();
      if (others.size && dropped.length) send({ t: 'move', nodes: Object.fromEntries(dropped), end: true });
    }
    if (held.size) glideOn();
  };

  // ─ Showing ─
  const step = (now) => {
    const k = 1 - Math.exp(-Math.min(now - frameAt, 100) / GLIDE_MS);
    frameAt = now;
    let moving = false;
    for (const c of cursors.values()) {
      if (!c.at || (c.shown[0] === c.at[0] && c.shown[1] === c.at[1])) continue;
      c.shown = c.shown.map((v, i) => approach(v, c.at[i], k));
      c.el.style.transform = `translate(${c.shown[0]}px, ${c.shown[1]}px)`;
      moving = true;
    }
    if (held.size) {
      const byId = new Map(nodesRef.current.map((n) => [n.id, n]));
      for (const [id, h] of held) {
        const n = byId.get(id);
        if (n && !arrived(n, h)) moving = true;
        else if (h.done) held.delete(id);
      }
      setNodes((ns) => glide(ns, held, k));
    }
    frame = moving ? requestAnimationFrame(step) : 0;
  };
  const glideOn = () => {
    if (frame) return;
    frameAt = performance.now() - 16;
    frame = requestAnimationFrame(step);
  };

  const removeCursor = (id) => {
    const { el } = cursors.get(id);
    cursors.delete(id);
    el.style.opacity = 0;
    setTimeout(() => el.remove(), FADE_MS);
  };
  const showCursor = (person, at) => {
    let c = cursors.get(person.id);
    if (!c) {
      if (!at || !layer) return;
      const el = document.createElement('div');
      el.className = 'board-cursor';
      el.innerHTML = `<div><svg width="18" height="22" viewBox="0 0 18 22"><path d="M1 1v16.5l4.6-4 3 7 3-1.3-3-6.8h6.2z" fill="${colorOf(person)}" stroke="#0A0D14" stroke-width="1.4" stroke-linejoin="round"/></svg><span></span></div>`;
      const tag = el.querySelector('span');
      tag.textContent = person.name;
      tag.style.background = colorOf(person);
      layer.append(el);
      c = { el, at: null };
      cursors.set(person.id, c);
    }
    if (at && !c.at) { // no gliding in from where it was last seen
      c.shown = at;
      c.el.style.transform = `translate(${at[0]}px, ${at[1]}px)`;
      void c.el.offsetWidth; // so a new one fades in as well
    }
    c.at = at;
    c.el.style.opacity = at ? 1 : 0;
    glideOn();
  };

  const dropLost = () => { if (letGo(held, others, Date.now())) refreshBoardRef.current(); };
  const meet = (list) => {
    const known = others;
    others = new Map(list.map((p) => [p.id, p]));
    setPeople(list);
    for (const id of [...cursors.keys()]) if (!others.has(id)) removeCursor(id);
    dropLost();
    if (list.some((p) => !known.has(p.id))) { sent = {}; schedule(); } // show the new ones what is here
  };

  return {
    accept: (saved) => {
      const kept = accept(held, saved);
      if (kept.size) glideOn();
      return kept;
    },
    follow,
    setLayer: (el) => { layer = el; },
    setPointer: (fn) => { if (fn || pointer) { pointer = fn; schedule(); } },
    viewportMoved: () => { if (pointer) schedule(); },
    join: (boardId) => {
      const enter = () => live.send({ t: 'board', id: boardId });
      const off = onLiveMessage((msg) => {
        if (msg.t === 'hello') { enter(); return; }
        if (msg.t === 'down') { meet([]); return; }
        if (msg.t === 'people') { meet(msg.people.filter((p) => p.id !== live.id())); return; }
        const person = others.get(msg.from);
        if (!person) return;
        if (msg.t === 'cursor') showCursor(person, msg.at);
        else if (msg.t === 'move') {
          const dropped = hold(held, person.id, msg.nodes, msg.end, Date.now(), mine);
          if (dropped) setTimeout(dropLost, GIVE_UP_MS + 50);
          glideOn();
        }
      });
      enter();
      return () => {
        off();
        live.send({ t: 'board', id: null });
        held.clear();
        meet([]);
        cancelAnimationFrame(frame);
        clearTimeout(sendTimer);
        frame = 0;
        sendTimer = null;
        sent = {};
      };
    },
  };
}

export default function useBoardLive({ nodes, nodesRef, setNodes, dragRef, refreshBoardRef }) {
  const [people, setPeople] = useState([]);
  const boardLive = useMemo(
    () => createBoardLive({ nodesRef, setNodes, dragRef, refreshBoardRef, setPeople }),
    [nodesRef, setNodes, dragRef, refreshBoardRef],
  );
  useEffect(() => boardLive.follow(nodes), [boardLive, nodes]);
  return [boardLive, people];
}

const initials = (name) => {
  const words = name.trim().split(/\s+/);
  return [words[0], words.length > 1 ? words.at(-1) : ''].map((w) => [...w][0] ?? '').join('').toUpperCase();
};

// Inside ReactFlow. Follows the pointer here and draws those of the others.
export function BoardPeople({ live: boardLive, boardId, people }) {
  const rf = useReactFlow();
  const [x, y, zoom] = useStore((s) => s.transform);
  const layerRef = useRef(null);

  useEffect(() => {
    const board = layerRef.current.closest('.board-canvas');
    let idle;
    const set = (fn) => {
      clearTimeout(idle);
      boardLive.setPointer(fn);
      if (fn) idle = setTimeout(() => boardLive.setPointer(null), IDLE_MS);
    };
    const onMove = (e) => {
      if (!e.isPrimary) return;
      const { clientX, clientY } = e;
      set(() => { const p = rf.screenToFlowPosition({ x: clientX, y: clientY }); return [p.x, p.y]; });
    };
    const onUp = (e) => { if (e.pointerType === 'touch') set(null); };
    const onGone = (e) => { if (e.type === 'pointercancel' || e.target === board) set(null); };
    const events = { pointerdown: onMove, pointermove: onMove, pointerup: onUp, pointercancel: onGone, pointerleave: onGone };
    boardLive.setLayer(layerRef.current);
    for (const [name, fn] of Object.entries(events)) board.addEventListener(name, fn, true);
    return () => {
      boardLive.setLayer(null);
      set(null);
      for (const [name, fn] of Object.entries(events)) board.removeEventListener(name, fn, true);
    };
  }, [boardLive, rf]);

  // After the layer is there, as others answer with where they are.
  useEffect(() => boardLive.join(boardId), [boardLive, boardId]);

  // Panning moves the board under a pointer that stands still.
  useEffect(() => { boardLive.viewportMoved(); }, [boardLive, x, y, zoom]);

  return (
    <>
      <div className="board-cursors">
        <div ref={layerRef} style={{ transform: `translate(${x}px, ${y}px) scale(${zoom})`, '--zoom': zoom }} />
      </div>
      {people.length > 0 && (
        <ul className="board-people" aria-label="Also on this board">
          {people.map((p) => <li key={p.id} title={p.name} style={{ background: colorOf(p) }}>{initials(p.name)}</li>)}
        </ul>
      )}
    </>
  );
}
