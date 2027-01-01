import { useCallback, useEffect, useRef } from 'react';
import { createBoardEdge, history } from '../../api';
import { isTextField } from '../../useUndo';
import { copyCards, describe, offsetTo, pasteCards } from './clipboard';
import { errorText } from '../notes/errorText';

const CLIP_TYPE = 'application/x-ha-lists-cards';
export const LOCKED_KEPT = 'Locked cards and groups were kept. Unlock them to delete them.';
const GRID = 16; // the dots of the background
const ARROWS = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };

// True while keys and pastes belong to a field, a dialog or a table, not to the board.
export function isBusyElsewhere() {
  const el = document.activeElement;
  return !!document.querySelector('[aria-modal="true"], dialog[open]') || isTextField(el) || el?.tagName === 'SELECT'
    || !!el?.closest('[data-table-grid]');
}

// Selecting, moving, deleting, copying and duplicating cards with the keyboard.
// Returns duplicate(nodes).
export default function useBoardKeys({
  boardId, rf, setNodes, setEdges, insertNode, addLinks, nudge, requestDelete, deleteNow, finishMoves, cursor, toast,
}) {
  const selectOnly = useCallback((picked) => {
    setNodes((ns) => ns.map((n) => ({ ...n, selected: picked(n.id) })));
    // Del is now for these cards, not for the board's row in the sidebar.
    if (document.activeElement?.closest('[data-row]')) document.activeElement.blur();
  }, [setNodes]);

  const insert = useCallback((clip, offsetOf) => {
    finishMoves();
    return history.action(async (same) => {
      const nodes = rf.getNodes();
      const made = new Map(); // copied id → new id
      for (const { id, group, payload, ref_summary: summary } of pasteCards(clip, nodes, boardId, offsetOf(nodes))) {
        const parent = made.get(group) ?? payload.parent_group_id;
        const created = await same(() => insertNode({ ...payload, parent_group_id: parent }, summary));
        if (created) made.set(id, created.id);
      }
      const links = clip.links.filter((l) => made.has(l.source) && made.has(l.target));
      const answers = await same(() => Promise.allSettled(links.map((l) => createBoardEdge(boardId, {
        source_node_id: made.get(l.source), target_node_id: made.get(l.target), label: l.label,
      }))));
      addLinks(answers.filter((a) => a.status === 'fulfilled').map((a) => a.value));
      const failed = answers.find((a) => a.status === 'rejected');
      if (failed) toast(`Could not add the link: ${errorText(failed.reason)}`);
      const fresh = new Set([...made.values()].map(String));
      if (fresh.size) selectOnly((id) => fresh.has(id));
    });
  }, [boardId, rf, selectOnly, insertNode, addLinks, finishMoves, toast]);

  const duplicate = useCallback((picked) => {
    insert(copyCards(rf.getNodes(), rf.getEdges(), picked, boardId), () => ({ dx: 40, dy: 40 }));
  }, [insert, rf, boardId]);

  const handlers = useRef({});
  handlers.current = {
    keydown(e) {
      if (isBusyElsewhere()) return;
      const nodes = rf.getNodes();
      const selected = nodes.filter((n) => n.selected);
      const key = e.key.toLowerCase();
      if (e.altKey) return;
      // The sidebar has these for the row with the focus.
      if (['delete', 'backspace', 'd'].includes(key) && document.activeElement?.closest('[data-row]')) return;
      if (e.ctrlKey || e.metaKey) {
        if (e.shiftKey || (key !== 'a' && key !== 'd')) return;
        if (key === 'a') selectOnly(() => true);
        else if (selected.length && !e.repeat) duplicate(selected);
      } else if (ARROWS[e.key]) {
        if (!selected.length) return;
        const by = e.shiftKey ? 4 * GRID : GRID;
        nudge(selected, ARROWS[e.key][0] * by, ARROWS[e.key][1] * by);
        e.stopPropagation(); // ReactFlow would move them as well
      } else if (e.key === 'Escape') {
        if (document.querySelector('.board-ctx-menu')) return; // it closes that
        const none = (all) => all.map((x) => (x.selected ? { ...x, selected: false } : x));
        // Afterwards, as on Escape ReactFlow selects the focused card if it is not selected.
        setTimeout(() => { setNodes(none); setEdges(none); });
        return;
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && !e.shiftKey) {
        requestDelete(selected.map((n) => n.id), rf.getEdges().filter((x) => x.selected).map((x) => x.id));
        return;
      } else return;
      e.preventDefault();
    },
    copy(e) {
      const selected = rf.getNodes().filter((n) => n.selected);
      if (isBusyElsewhere() || !selected.length || String(window.getSelection())) return;
      e.preventDefault();
      const copyFrom = (free) => copyCards(rf.getNodes().filter(free), rf.getEdges(), selected.filter(free), boardId);
      const all = copyFrom(() => true);
      const clip = e.type === 'cut' ? copyFrom((n) => !n.data.locked) : all;
      if (clip.cards.length < all.cards.length) toast(LOCKED_KEPT);
      if (!clip.cards.length) return;
      e.clipboardData.setData(CLIP_TYPE, JSON.stringify(clip));
      e.clipboardData.setData('text/plain', clip.cards
        .map((c) => [c.title || c.ref_summary?.title || c.ref_summary?.name, c.body].filter(Boolean).join('\n')).join('\n\n'));
      if (e.type === 'copy') return;
      const ids = clip.cards.map((c) => c.id);
      deleteNow(ids, [], `Cut ${describe(rf.getNodes().filter((n) => ids.includes(n.id)))}`);
    },
    paste(e) {
      const data = !isBusyElsewhere() && e.clipboardData?.getData(CLIP_TYPE);
      if (!data) return;
      e.preventDefault();
      const clip = JSON.parse(data);
      insert(clip, (nodes) => offsetTo(clip, nodes, cursor()));
    },
  };

  useEffect(() => {
    const on = (e) => handlers.current[e.type === 'cut' ? 'copy' : e.type](e);
    window.addEventListener('keydown', on, true);
    ['copy', 'cut', 'paste'].forEach((type) => window.addEventListener(type, on));
    return () => {
      window.removeEventListener('keydown', on, true);
      ['copy', 'cut', 'paste'].forEach((type) => window.removeEventListener(type, on));
    };
  }, []);

  return duplicate;
}
