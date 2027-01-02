import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import ReactFlow, {
  ReactFlowProvider,
  Background,
  MiniMap,
  Panel,
  addEdge,
  applyNodeChanges,
  applyEdgeChanges,
  useReactFlow,
} from 'reactflow';
import 'reactflow/dist/style.css';
import '@reactflow/node-resizer/dist/style.css';

import {
  getBoard,
  createBoardNode,
  updateBoardNode,
  deleteBoardNode,
  bulkUpdateBoardNodePositions,
  createBoardEdge,
  deleteBoardEdge,
  updateBoardViewport,
  uploadBoardAttachment,
  createTable,
  history,
  writes,
} from '../../api';
import { useLiveChanges } from '../../live';
import { merge } from '../../merge';

import ListNode from './nodes/ListNode';
import NoteNode from './nodes/NoteNode';
import CardNode from './nodes/CardNode';
import ImageNode from './nodes/ImageNode';
import FileNode from './nodes/FileNode';
import GroupNode from './nodes/GroupNode';
import BoardPortalNode from './nodes/BoardPortalNode';
import TableNode from './nodes/TableNode';
import NodeToolbar from './NodeToolbar';
import { CardTools, CustomColor, Swatches, ZoomTools } from './BoardTools';
import { mapFill } from './colors';
import Icon from '../ui/Icon';
import ViewHeader, { StatusItems } from '../ui/ViewHeader';
import FloatingEdge from './FloatingEdge';
import BacklinksDrawer from './BacklinksDrawer';
import TemplatePicker from './TemplatePicker';
import HelperLines from './HelperLines';
import { getHelperLines, getResizeHelperLines } from './helperLines';
import { followers, holdsContent, regroup, stackGroups } from './selection';
import { describe } from './clipboard';
import useBoardKeys, { LOCKED_KEPT, isBusyElsewhere } from './useBoardKeys';
import ConfirmDialog from '../ConfirmDialog';
import { isTouch, isTyping, keepOnScreen } from '../../touch';
import useBoardLive, { BoardPeople } from './useBoardLive';
import './boards.css';

const NODE_TYPES = {
  list: ListNode,
  note: NoteNode,
  card: CardNode,
  image: ImageNode,
  file: FileNode,
  group: GroupNode,
  board: BoardPortalNode,
  table: TableNode,
};

const EDGE_TYPES = { default: FloatingEdge };

const IMAGE_DEFAULT_SIZE = { width: 260, height: 220 };
const FILE_DEFAULT_SIZE = { width: 240, height: 120 };
const GROUP_DEFAULT_SIZE = { width: 420, height: 280 };
const PORTAL_DEFAULT_SIZE = { width: 260, height: 150 };
const TABLE_DEFAULT_SIZE = { width: 520, height: 320 };

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 2;
const HOLD_MS = 250; // well before the press and hold menu
const PHONE_FIT = { maxZoom: 1 }; // or one card would fill the screen

function toFlowNode(bn, handlers) {
  const isGroup = bn.kind === 'group';
  const isCard  = bn.kind === 'card';
  // Cards auto-size to content until the user resizes one; a resized card has
  // auto_height=false and locks to its stored width/height (no auto-extend).
  const cardFixed = isCard && bn.auto_height === false;
  return {
    id: String(bn.id),
    type: bn.kind,
    position: { x: Number(bn.x ?? 0), y: Number(bn.y ?? 0) },
    width: bn.width || undefined,
    height: isCard
      ? (cardFixed ? (bn.height || undefined) : undefined)
      : (bn.height || undefined),
    zIndex: 0, // stackGroups puts groups behind
    style: (isGroup || cardFixed || bn.kind === 'table') && bn.width && bn.height
      ? { width: bn.width, height: bn.height }
      : undefined,
    data: { ...bn, ...handlers },
  };
}

function toFlowEdge(be) {
  return {
    id: String(be.id),
    source: String(be.source_node_id),
    target: String(be.target_node_id),
    label: be.label || undefined,
    data: { ...be },
  };
}

function errorText(e) {
  const d = e?.response?.data?.detail;
  return typeof d === 'string' && d ? d : (e?.message || 'unknown error');
}

function BoardCanvas({ boardId, onOpenEntity, onToast, onTableCreated }) {
  const [nodes, setNodes] = useState([]);
  const [edges, setEdges] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [viewport, setViewport] = useState(null);
  const [ctxMenu, setCtxMenu] = useState(null); // {type:'node'|'edge', x, y, target}
  const [backlinksOpen, setBacklinksOpen] = useState(false);
  const [templatePicker, setTemplatePicker] = useState(null); // {x,y,flow:{x,y}} | null
  const [helperLineH, setHelperLineH] = useState(undefined); // alignment guide (flow y)
  const [helperLineV, setHelperLineV] = useState(undefined); // alignment guide (flow x)
  const [confirmDelete, setConfirmDelete] = useState(null); // {nodeIds, edgeIds} | null
  const cursorRef = useRef({ clientX: null, clientY: null });

  // Safe toast caller — onToast may be undefined when BoardCanvas is used
  // without App wiring it up. A ref, as App passes a new function every render.
  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;
  const toast = useCallback((m) => { onToastRef.current?.(m); }, []);

  // The board on screen, null once it is closed.
  const boardIdRef = useRef(boardId);
  useEffect(() => {
    boardIdRef.current = boardId;
    return () => { boardIdRef.current = null; };
  }, [boardId]);

  // Tell the user a change was not saved and show the server's version again.
  const refreshBoardRef = useRef(null);
  const saveFailed = useCallback((what, e) => {
    const onScreen = boardIdRef.current === boardId;
    toast(`Could not ${what}${onScreen ? '' : ' on the board you left'}: ${errorText(e)}`);
    if (onScreen) refreshBoardRef.current();
  }, [boardId, toast]);

  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const stackedNodes = useMemo(() => stackGroups(nodes).map((n) => (n.data.locked
    ? { ...n, draggable: false, className: 'bn-locked' }
    : n)), [nodes]);

  const rf = useReactFlow();
  const wrapperRef = useRef(null);

  // Position autosave
  const pendingPositionsRef = useRef(new Map());
  const pendingParentsRef = useRef(new Map()); // node id → group it was moved into with the arrow keys
  const positionTimerRef = useRef(null);
  const moveStepRef = useRef(null); // the undo step of the drag, resize or arrow keys going on

  // Drag tracking — where the drag started, and the start positions of the
  // cards that follow a dragged group without being dragged themselves.
  const resizeRef = useRef(null); // the size a resize has reached, after snapping
  const dragRef = useRef(null);

  // What others on this board do right now, and telling them what is moved here.
  const [boardLive, boardPeople] = useBoardLive({ nodes, nodesRef, setNodes, dragRef, refreshBoardRef });

  // Viewport autosave
  const viewportTimerRef = useRef(null);

  // `patches` ({id, ...fields}) are saved along, so one action gives one error at most.
  const flushPositions = useCallback(async (patches = [], midDrag = false) => {
    const positions = Array.from(pendingPositionsRef.current.entries()).map(([id, p]) => ({
      id: Number(id),
      x: p.x,
      y: p.y,
    }));
    pendingPositionsRef.current = new Map();
    if (positionTimerRef.current) {
      clearTimeout(positionTimerRef.current);
      positionTimerRef.current = null;
    }
    const parents = Array.from(pendingParentsRef.current, ([id, parent_group_id]) => ({ id, parent_group_id }));
    pendingParentsRef.current = new Map();
    moveStepRef.current ??= history.newId();
    const saves = history.within(moveStepRef.current, () => [
      ...[...parents, ...patches].map(({ id, ...patch }) => updateBoardNode(boardId, id, patch)),
      ...(positions.length ? [bulkUpdateBoardNodePositions(boardId, positions)] : []),
    ]);
    if (!midDrag) moveStepRef.current = null;
    const failed = (await Promise.allSettled(saves)).find((r) => r.status === 'rejected');
    // Mid-drag nothing is lost: the drop or the end of the resize saves again.
    if (failed && !midDrag) saveFailed('save the change', failed.reason);
  }, [boardId, saveFailed]);

  const schedulePositionFlush = useCallback(() => {
    if (positionTimerRef.current) clearTimeout(positionTimerRef.current);
    positionTimerRef.current = setTimeout(() => {
      positionTimerRef.current = null;
      flushPositions([], nodesRef.current.some((n) => n.dragging || n.resizing));
    }, 300);
  }, [flushPositions]);

  const showParents = (changes) => {
    const parents = new Map(changes.map((c) => [c.id, c.parent_group_id]));
    if (parents.size) {
      setNodes((ns) => ns.map((n) => (parents.has(n.id)
        ? { ...n, data: { ...n.data, parent_group_id: parents.get(n.id) } }
        : n)));
    }
  };
  const setParents = useCallback((changes) => {
    showParents(changes);
    flushPositions(changes);
  }, [flushPositions]);

  // Saves a move still waiting for its timer, so what comes next is a step of its own.
  const finishMoves = useCallback(() => {
    if (pendingPositionsRef.current.size) return flushPositions();
    return undefined;
  }, [flushPositions]);
  useEffect(() => history.beforeUndo(finishMoves), [finishMoves]);

  // The arrow keys move the selected cards, and what is in a selected group.
  const nudge = useCallback((selected, dx, dy) => {
    const nodes = nodesRef.current;
    const picked = selected.filter((n) => !n.data.locked);
    if (!picked.length) return;
    const ids = new Set([...picked, ...followers(nodes, picked)].map((n) => n.id));
    const next = nodes.map((n) => (ids.has(n.id)
      ? { ...n, position: { x: n.position.x + dx, y: n.position.y + dy } }
      : n));
    nodesRef.current = next; // a held key can be faster than the screen
    const positions = new Map(next.filter((n) => ids.has(n.id)).map((n) => [n.id, n.position]));
    setNodes((ns) => ns.map((n) => (positions.has(n.id) ? { ...n, position: positions.get(n.id) } : n)));
    for (const [id, position] of positions) pendingPositionsRef.current.set(id, position);
    const pickedIds = new Set(picked.map((n) => n.id));
    const changes = regroup(next, next.filter((n) => pickedIds.has(n.id)));
    showParents(changes);
    for (const c of changes) pendingParentsRef.current.set(c.id, c.parent_group_id);
    schedulePositionFlush();
  }, [schedulePositionFlush]);

  // ─ Deleting ──────────────────────────────────────────────
  const deleteNow = useCallback(async (nodeIds, edgeIds, text) => {
    finishMoves();
    const gone = new Set(nodeIds);
    const message = text || `Deleted ${describe(nodesRef.current.filter((n) => gone.has(n.id)), edgeIds)}`;
    // The server drops the links of a deleted card and frees the cards of a deleted group.
    setNodes((ns) => ns.filter((n) => !gone.has(n.id)).map((n) => (gone.has(String(n.data.parent_group_id))
      ? { ...n, data: { ...n.data, parent_group_id: null } }
      : n)));
    setEdges((es) => es.filter((e) => !edgeIds.includes(e.id) && !gone.has(e.source) && !gone.has(e.target)));
    const failed = (await history.offer(message, () => Promise.allSettled([
      ...nodeIds.map((id) => deleteBoardNode(boardId, id)),
      ...edgeIds.filter((id) => !id.startsWith('tmp-')).map((id) => deleteBoardEdge(boardId, id)),
    ]))).find((r) => r.status === 'rejected');
    if (failed) saveFailed(nodeIds.length ? 'delete the selection' : 'delete the link', failed.reason);
  }, [boardId, saveFailed, finishMoves]);

  // Asks first when cards with something on them would go.
  const requestDelete = useCallback((ids, edgeIds = []) => {
    const nodeIds = ids.filter((id) => !nodesRef.current.find((n) => n.id === id)?.data.locked);
    if (nodeIds.length < ids.length) toast(LOCKED_KEPT);
    if (nodesRef.current.some((n) => nodeIds.includes(n.id) && holdsContent(n))) setConfirmDelete({ nodeIds, edgeIds });
    else if (nodeIds.length || edgeIds.length) deleteNow(nodeIds, edgeIds);
  }, [deleteNow, toast]);

  // Stable, as the dialog puts the focus back on Cancel when these change.
  const cancelDelete = useCallback(() => setConfirmDelete(null), []);
  const doDelete = useCallback(() => {
    setConfirmDelete(null);
    deleteNow(confirmDelete.nodeIds, confirmDelete.edgeIds);
  }, [confirmDelete, deleteNow]);

  // ─ Update helpers injected into node data ────────────────
  // baseBody: the text patch.body was edited from, to keep what others wrote meanwhile.
  const handleNodeUpdate = useCallback(async (nodeId, patch, baseBody) => {
    setNodes((ns) => ns.map((n) => n.id === String(nodeId)
      ? { ...n, data: { ...n.data, ...patch } }
      : n));
    try {
      if (baseBody !== undefined) {
        await history.action(async (same) => {
          const latest = (await getBoard(boardId)).nodes.find((n) => String(n.id) === String(nodeId));
          const body = merge(baseBody, patch.body, latest?.body ?? baseBody);
          await same(() => updateBoardNode(boardId, nodeId, { ...patch, body }));
          setNodes((ns) => ns.map((n) => (n.id === String(nodeId) ? { ...n, data: { ...n.data, body } } : n)));
        });
        return;
      }
    } catch (e) {
      saveFailed('save the card', e);
      return;
    }
    const id = String(nodeId);
    const resized = patch.width && nodesRef.current.find((n) => n.id === id);
    // A resize from the top or left also moves the card.
    if (resized && !pendingPositionsRef.current.has(id)) pendingPositionsRef.current.set(id, resized.position);
    await flushPositions([{ id, ...patch }]);
  }, [boardId, saveFailed, flushPositions]);

  const nodeHandlers = useMemo(() => ({
    onOpenEntity,
    onUpdate: undefined, // attached per-node below
  }), [onOpenEntity]);

  const attachHandlers = useCallback((bn) => ({
    ...bn,
    onOpenEntity,
    onUpdate: (patch, base) => handleNodeUpdate(bn.id, patch, base),
  }), [onOpenEntity, handleNodeUpdate]);

  // ─ Initial load ──────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    getBoard(boardId)
      .then((data) => {
        if (cancelled) return;
        const bn = (data.nodes || []).map((n) => toFlowNode(n, {}));
        // Rebuild with handlers bound to up-to-date ids
        const withHandlers = bn.map((fn) => ({
          ...fn,
          data: {
            ...fn.data,
            onOpenEntity,
            onUpdate: (patch, base) => handleNodeUpdate(fn.id, patch, base),
          },
        }));
        setNodes(withHandlers);
        setEdges((data.edges || []).map(toFlowEdge));
        const vp = data.board?.viewport;
        // Phones fit the board on the screen instead: this place was saved on a larger one.
        if (vp && typeof vp === 'object' && window.innerWidth >= 768) setViewport(vp);
        setLoading(false);
      })
      .catch((e) => {
        if (cancelled) return;
        setError(e?.message || 'Failed to load board');
        setLoading(false);
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boardId]);

  // ─ Live updates: take over what others changed ───────────
  const refreshTimerRef = useRef(null);
  const refreshTurnRef = useRef(0);
  useEffect(() => () => clearTimeout(refreshTimerRef.current), [boardId]);

  const refreshBoard = useCallback(async () => {
    clearTimeout(refreshTimerRef.current);
    const later = (ms = 500) => {
      if (boardIdRef.current === boardId) refreshTimerRef.current = setTimeout(refreshBoard, ms);
    };
    // While something here is moving or being saved, the server's copy is behind.
    const busy = () => writes.active > 0 || pendingPositionsRef.current.size > 0
      || nodesRef.current.some((n) => n.dragging || n.resizing);
    if (busy()) { later(); return; }
    const before = writes.started;
    const turn = ++refreshTurnRef.current;
    let fresh;
    try {
      fresh = await getBoard(boardId);
    } catch (e) {
      if (e?.response?.status === 404) setError('This board was deleted.');
      else later(5000); // the server may come back without a further change
      return;
    }
    // A later call is loading newer data; this answer must not come out on top.
    if (fresh.board.id !== boardIdRef.current || turn !== refreshTurnRef.current) return;
    if (busy() || writes.started !== before) { later(); return; }
    const kept = boardLive.accept(fresh.nodes); // others are moving these, or just did
    setNodes((ns) => fresh.nodes.map((bn) => {
      const next = toFlowNode(attachHandlers(bn), {});
      const old = ns.find((n) => n.id === next.id);
      if (!old) return next;
      if (kept.has(next.id)) return { ...old, data: next.data };
      const sameSize = ['width', 'height', 'auto_height'].every((k) => old.data[k] === bn[k]);
      // Keep the measured size and selection unless the size itself was changed.
      return sameSize && !old.remoteSize
        ? { ...old, position: next.position, data: next.data }
        : { ...next, selected: old.selected };
    }));
    setEdges((es) => fresh.edges.map((be) => {
      const next = toFlowEdge(be);
      return { ...next, selected: es.find((e) => e.id === next.id)?.selected };
    }));
  }, [boardId, attachHandlers, boardLive]);
  refreshBoardRef.current = refreshBoard;
  const missedRef = useRef(false); // a change that came while the board was loading
  useLiveChanges(() => { if (!loading) return refreshBoard(); missedRef.current = true; });
  useEffect(() => {
    if (loading || !missedRef.current) return;
    missedRef.current = false;
    refreshBoardRef.current();
  }, [loading]);

  // Apply loaded viewport once rf is ready
  useEffect(() => {
    if (viewport && rf && typeof rf.setViewport === 'function') {
      try { rf.setViewport(viewport); } catch (e) { /* ignore */ }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewport]);

  // Flush pending position edits on unmount/board change
  useEffect(() => () => {
    if (positionTimerRef.current) clearTimeout(positionTimerRef.current);
    if (viewportTimerRef.current) clearTimeout(viewportTimerRef.current);
    flushPositions();
  }, [flushPositions]);

  // ─ ReactFlow change handlers ─────────────────────────────
  const onNodesChange = useCallback((changes) => {
    // Clear any guide line from the previous drag tick; recompute below.
    setHelperLineH(undefined);
    setHelperLineV(undefined);
    // Snap a single dragged (non-group) node to nearby node edges/centers.
    if (changes.length === 1
        && changes[0].type === 'position'
        && changes[0].dragging
        && changes[0].position) {
      const dragged = nodes.find((n) => n.id === changes[0].id);
      if (dragged && dragged.data?.kind !== 'group') {
        const helpers = getHelperLines(changes[0], nodes);
        changes[0].position.x = helpers.snapPosition.x ?? changes[0].position.x;
        changes[0].position.y = helpers.snapPosition.y ?? changes[0].position.y;
        setHelperLineV(helpers.vertical);
        setHelperLineH(helpers.horizontal);
      }
    }
    // Snap the moving edge of a resizing (non-group) node to nearby edges/centers.
    const dimChange = changes.find((c) => c.type === 'dimensions' && c.resizing && c.dimensions);
    if (dimChange) {
      const self = nodes.find((n) => n.id === dimChange.id);
      if (self && self.data?.kind !== 'group') {
        const posChange = changes.find((c) => c.type === 'position' && c.id === dimChange.id);
        const snap = getResizeHelperLines(self, dimChange, posChange, nodes);
        if (snap) {
          dimChange.dimensions.width = snap.width;
          dimChange.dimensions.height = snap.height;
          if (posChange) { posChange.position.x = snap.x; posChange.position.y = snap.y; }
          setHelperLineV(snap.vertical);
          setHelperLineH(snap.horizontal);
        }
      }
      const { width, height } = dimChange.dimensions;
      resizeRef.current = { width: Math.round(width), height: Math.round(height) };
    }
    const resized = changes.find((c) => c.type === 'dimensions' && c.resizing === false);
    if (resized && resizeRef.current) {
      const isCard = nodes.find((n) => n.id === resized.id)?.data?.kind === 'card';
      handleNodeUpdate(resized.id, { ...resizeRef.current, ...(isCard && { auto_height: false }) });
      resizeRef.current = null;
    }
    setNodes((ns) => applyNodeChanges(changes, ns));
    for (const ch of changes) {
      if (ch.type === 'position' && ch.position && !ch.dragging) {
        // position finalised mid-interaction
        pendingPositionsRef.current.set(ch.id, ch.position);
        schedulePositionFlush();
      } else if (ch.type === 'position' && ch.position) {
        // dragging — collect continuously
        pendingPositionsRef.current.set(ch.id, ch.position);
        schedulePositionFlush();
      }
    }
  }, [schedulePositionFlush, handleNodeUpdate, nodes]);

  const onEdgesChange = useCallback((changes) => {
    setEdges((es) => applyEdgeChanges(changes, es));
  }, []);

  // The last argument holds every dragged node, not only the grabbed one.
  const onNodeDragStart = useCallback((_e, _node, dragged) => {
    finishMoves();
    const list = followers(nodesRef.current, dragged);
    dragRef.current = {
      start: dragged[0].position,
      followers: list.map((n) => ({ id: n.id, start: n.position })),
      joining: regroup(nodesRef.current, list.filter((n) => n.data.parent_group_id == null)),
    };
  }, [finishMoves]);

  const followerPositions = (dragged) => {
    const { start, followers: list } = dragRef.current;
    const dx = dragged[0].position.x - start.x;
    const dy = dragged[0].position.y - start.y;
    return new Map(list.map((f) => [f.id, { x: f.start.x + dx, y: f.start.y + dy }]));
  };

  const onNodeDrag = useCallback((_e, _node, dragged) => {
    setCtxMenu(null); // holding on opened it
    const positions = followerPositions(dragged);
    if (!positions.size) return;
    setNodes((ns) => ns.map((n) => (positions.has(n.id) ? { ...n, position: positions.get(n.id) } : n)));
  }, []);

  const onNodeDragStop = useCallback((_e, _node, dragged) => {
    setHelperLineH(undefined);
    setHelperLineV(undefined);
    for (const n of dragged) pendingPositionsRef.current.set(n.id, n.position);
    for (const [id, position] of followerPositions(dragged)) pendingPositionsRef.current.set(id, position);
    setParents([...regroup(nodesRef.current, dragged), ...dragRef.current.joining]);
  }, [setParents]);

  // Dragging the selection box: same, without a grabbed node.
  const onSelectionDragStart = useCallback((e, dragged) => onNodeDragStart(e, null, dragged), [onNodeDragStart]);
  const onSelectionDrag = useCallback((e, dragged) => onNodeDrag(e, null, dragged), [onNodeDrag]);
  const onSelectionDragStop = useCallback((e, dragged) => onNodeDragStop(e, null, dragged), [onNodeDragStop]);

  const onConnect = useCallback(async (params) => {
    const tempId = `tmp-${Date.now()}`;
    const optimistic = { ...params, id: tempId };
    setEdges((es) => addEdge(optimistic, es));
    try {
      const created = await createBoardEdge(boardId, {
        source_node_id: Number(params.source),
        target_node_id: Number(params.target),
      });
      setEdges((es) => es.map((e) => (e.id === tempId ? toFlowEdge(created) : e)));
    } catch (err) {
      setEdges((es) => es.filter((e) => e.id !== tempId));
      saveFailed('add the link', err);
    }
  }, [boardId, saveFailed]);

  const onMove = useCallback((_e, vp) => {
    if (window.innerWidth < 768) return;
    if (viewportTimerRef.current) clearTimeout(viewportTimerRef.current);
    viewportTimerRef.current = setTimeout(() => {
      viewportTimerRef.current = null;
      updateBoardViewport(boardId, vp).catch(() => {});
    }, 500);
  }, [boardId]);

  const onMapClick = (_e, { x, y }) => {
    rf.setCenter(x, y, { zoom: rf.getZoom() });
    onMove(null, rf.getViewport()); // ReactFlow only reports moves made on the canvas
  };

  // ─ Pinch ─────────────────────────────────────────────────
  // ReactFlow only zooms with both fingers beside the cards, and a phone has little room there.
  const pinchRef = useRef(null); // what was between the fingers at the start; kept until all are up
  // A thumb resting on the header is in `touches` too.
  const onBoard = (e) => [...e.touches].filter((t) => wrapperRef.current.contains(t.target));
  const fingers = ([a, b]) => {
    const { left, top } = wrapperRef.current.getBoundingClientRect();
    return {
      x: (a.clientX + b.clientX) / 2 - left,
      y: (a.clientY + b.clientY) / 2 - top,
      distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1,
    };
  };
  const moveView = (vp) => {
    rf.setViewport(vp);
    onMove(null, vp); // ReactFlow only reports moves it made itself
  };

  // ─ Hold to move ──────────────────────────────────────────
  // A finger has to rest on a card or group before it drags it. Until then it moves the board.
  const pressRef = useRef(null);
  const endPress = () => {
    clearTimeout(pressRef.current?.timer);
    pressRef.current?.card?.removeAttribute('data-held');
    pressRef.current = null;
  };
  const startPress = (e, { target, clientX, clientY }) => {
    const card = target.closest('.react-flow__node.nopan'); // the ones ReactFlow would drag
    const alone = e.touches.length === 1;
    if ((!card && alone) || target.closest('.bn-table-body, .react-flow__handle, .react-flow__resize-control')) return;
    if (!card) e.stopPropagation(); // ReactFlow would zoom, as it counts fingers beside the board
    const press = { card, clientX, clientY, vp: rf.getViewport(), typing: isTyping(target), held: false };
    pressRef.current = press;
    if (!card || press.typing || target.closest('.nodrag')) return;
    press.timer = setTimeout(() => {
      press.held = true;
      card.setAttribute('data-held', ''); // also read by touch.js
      navigator.vibrate?.(10);
    }, HOLD_MS);
  };
  const movePress = (e) => {
    const press = pressRef.current;
    if (!press) return;
    if (press.held) {
      if (e.touches.length > 1) e.stopPropagation(); // ReactFlow would break off and never end the drag
      return;
    }
    clearTimeout(press.timer);
    e.stopPropagation();
    if (press.typing) return; // the finger moves the text cursor
    const [{ clientX, clientY }] = onBoard(e);
    const { x, y, zoom } = press.vp;
    moveView({ x: x + clientX - press.clientX, y: y + clientY - press.clientY, zoom });
  };

  const startPinch = (touches) => {
    const vp = rf.getViewport();
    const f = fingers(touches.slice(-2)); // the last two, so a resting palm does not count
    pinchRef.current = { x: (f.x - vp.x) / vp.zoom, y: (f.y - vp.y) / vp.zoom, perPixel: vp.zoom / f.distance };
  };
  const onTouchStart = (e) => {
    endPress();
    const touches = onBoard(e);
    if (touches.length === 1) {
      pinchRef.current = null;
      startPress(e, touches[0]);
    } else if (touches.length > 1) {
      e.stopPropagation();
      startPinch(touches);
    }
  };
  const onTouchMove = (e) => {
    const start = pinchRef.current;
    if (!start) { movePress(e); return; }
    e.stopPropagation();
    const touches = onBoard(e);
    if (touches.length < 2) return;
    const f = fingers(touches.slice(-2));
    const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, start.perPixel * f.distance));
    moveView({ x: f.x - start.x * zoom, y: f.y - start.y * zoom, zoom });
  };
  const onTouchEnd = (e) => {
    endPress();
    const touches = onBoard(e);
    if (pinchRef.current && touches.length > 1) startPinch(touches); // one of three was lifted
  };

  // ─ Node creation helpers ─────────────────────────────────
  const viewportCenter = useCallback(() => {
    const el = wrapperRef.current;
    if (!el || !rf) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    if (typeof rf.screenToFlowPosition === 'function') {
      return rf.screenToFlowPosition({ x: cx, y: cy });
    }
    if (typeof rf.project === 'function') {
      return rf.project({ x: rect.width / 2, y: rect.height / 2 });
    }
    return { x: 0, y: 0 };
  }, [rf]);

  // Where the toolbar puts a new card. A phone has no room for one that starts in the middle.
  const newSpot = useCallback(() => {
    let { x, y } = viewportCenter();
    if (window.innerWidth >= 768) return { x, y };
    x -= PORTAL_DEFAULT_SIZE.width / 2;
    y -= PORTAL_DEFAULT_SIZE.height / 2;
    const taken = (n) => Math.abs(n.position.x - x) < 24 && Math.abs(n.position.y - y) < 24;
    while (rf.getNodes().some(taken)) { x += 24; y += 24; }
    return { x, y };
  }, [rf, viewportCenter]);

  const projectClient = useCallback((clientX, clientY) => {
    if (rf && typeof rf.screenToFlowPosition === 'function') {
      return rf.screenToFlowPosition({ x: clientX, y: clientY });
    }
    const el = wrapperRef.current;
    if (!el || !rf || typeof rf.project !== 'function') return viewportCenter();
    const rect = el.getBoundingClientRect();
    return rf.project({ x: clientX - rect.left, y: clientY - rect.top });
  }, [rf, viewportCenter]);

  const insertNode = useCallback((payload, refSummary = null) => history.action(async (same) => {
    try {
      const created = await createBoardNode(boardId, payload);
      const fixed = payload.auto_height === false;
      if (fixed) created.auto_height = false;
      const fn = toFlowNode(created, {});
      fn.data = {
        ...fn.data,
        // Optimistically supply ref_summary from the known item so the node
        // doesn't flash as "deleted" before the next full board reload.
        ref_summary: refSummary ?? fn.data.ref_summary ?? null,
        onOpenEntity,
        onUpdate: (patch, base) => handleNodeUpdate(created.id, patch, base),
      };
      if (boardIdRef.current === boardId) setNodes((ns) => [...ns, fn]);
      // Creating knows no auto_height, so a card with a fixed size is locked afterwards.
      if (fixed) same(() => handleNodeUpdate(created.id, { auto_height: false }));
      return created;
    } catch (e) {
      toast(`Could not add the card: ${errorText(e)}`);
      return null;
    }
  }), [boardId, onOpenEntity, handleNodeUpdate, toast]);

  const onAddCard = useCallback(() => {
    const { x, y } = newSpot();
    insertNode({ kind: 'card', x, y, title: '', body: '' });
  }, [insertNode, newSpot]);

  const onAddList = useCallback((item) => {
    const { x, y } = newSpot();
    const refSummary = {
      id: item.id,
      name: item.name || 'Untitled list',
      icon: item.icon || '📋',
      color: item.color || '',
      item_count: item.item_count ?? 0,
      completed_count: item.completed_count ?? 0,
    };
    insertNode({ kind: 'list', ref_id: item.id, x, y }, refSummary);
  }, [insertNode, newSpot]);

  const onAddNote = useCallback((item) => {
    const { x, y } = newSpot();
    const refSummary = {
      id: item.id,
      title: item.title || 'Untitled note',
      icon: item.icon || '📝',
      body_preview: (item.body || '').slice(0, 400),
    };
    insertNode({ kind: 'note', ref_id: item.id, x, y }, refSummary);
  }, [insertNode, newSpot]);

  const onAddBoard = useCallback((item) => {
    if (!item?.id || item.id === boardId) return;
    const { x, y } = viewportCenter();
    const refSummary = {
      id: item.id,
      name: item.name || 'Untitled board',
      icon: item.icon || '🗂️',
      color: item.color || '',
      node_count: item.node_count ?? 0,
      edge_count: item.edge_count ?? 0,
      last_modified: item.updated_at || null,
    };
    insertNode({
      kind: 'board',
      ref_id: item.id,
      x: x - PORTAL_DEFAULT_SIZE.width / 2,
      y: y - PORTAL_DEFAULT_SIZE.height / 2,
      width: PORTAL_DEFAULT_SIZE.width,
      height: PORTAL_DEFAULT_SIZE.height,
    }, refSummary);
  }, [insertNode, viewportCenter, boardId]);

  const insertTable = useCallback((item, { x, y }) => insertNode({
    kind: 'table',
    ref_id: item.id,
    x: x - TABLE_DEFAULT_SIZE.width / 2,
    y: y - TABLE_DEFAULT_SIZE.height / 2,
    ...TABLE_DEFAULT_SIZE,
  }, { id: item.id, name: item.name, icon: item.icon }), [insertNode]);

  const onAddTable = useCallback((item) => insertTable(item, viewportCenter()), [insertTable, viewportCenter]);

  const onNewTable = useCallback(async (name) => {
    try {
      await history.action(async (same) => {
        const table = await createTable({ name: name || 'Untitled table' });
        onTableCreated?.();
        await same(() => onAddTable(table));
      });
    } catch (e) {
      toast(`Could not create the table: ${errorText(e)}`);
    }
  }, [onAddTable, onTableCreated, toast]);

  const onAddGroup = useCallback(() => {
    const { x, y } = viewportCenter();
    insertNode({
      kind: 'group',
      title: 'Group',
      x: x - GROUP_DEFAULT_SIZE.width / 2,
      y: y - GROUP_DEFAULT_SIZE.height / 2,
      width: GROUP_DEFAULT_SIZE.width,
      height: GROUP_DEFAULT_SIZE.height,
      color: 'var(--brand-cobalt)',
    });
  }, [insertNode, viewportCenter]);

  // ─ Uploads: file → image/file node ───────────────────────
  const uploadAndInsert = useCallback((files, originX, originY) => history.action(async (same) => {
    const list = Array.from(files || []);
    if (!list.length) return;
    let offset = 0;
    for (const file of list) {
      try {
        const meta = await same(() => uploadBoardAttachment(boardId, file));
        const isImage = (meta.mime || '').startsWith('image/');
        const size = isImage ? IMAGE_DEFAULT_SIZE : FILE_DEFAULT_SIZE;
        await same(() => insertNode({
          kind: isImage ? 'image' : 'file',
          x: originX + offset,
          y: originY + offset,
          width: size.width,
          height: size.height,
          title: meta.original_name || '',
          media_filename: meta.filename,
          media_mime: meta.mime,
          media_size: meta.size,
          media_alt: isImage ? (meta.original_name || '') : '',
        }));
        offset += 24;
      } catch (err) {
        toast(`Could not upload "${file.name}": ${errorText(err)}`);
      }
    }
  }), [boardId, insertNode, toast]);

  const onToolbarUpload = useCallback((files) => {
    const { x, y } = newSpot();
    uploadAndInsert(files, x, y);
  }, [uploadAndInsert, newSpot]);

  const onCanvasPaste = useCallback((e) => {
    if (isBusyElsewhere()) return;
    const items = e.clipboardData?.items;
    if (!items) return;
    const files = [];
    for (const it of items) {
      if (it.kind === 'file') {
        const f = it.getAsFile();
        if (f) files.push(f);
      }
    }
    if (!files.length) return;
    e.preventDefault();
    const { x, y } = viewportCenter();
    uploadAndInsert(files, x, y);
  }, [uploadAndInsert, viewportCenter]);

  useEffect(() => {
    const handler = (e) => onCanvasPaste(e);
    window.addEventListener('paste', handler);
    return () => window.removeEventListener('paste', handler);
  }, [onCanvasPaste]);

  // ─ Drag & drop: toolbar / sidebar → canvas ───────────────
  const DND_TYPE = 'application/x-ha-lists-board-node';

  const handleToolbarDragStart = useCallback((e, payload) => {
    try {
      e.dataTransfer.setData(DND_TYPE, JSON.stringify(payload));
      e.dataTransfer.setData('text/plain', payload.kind);
      e.dataTransfer.effectAllowed = 'copy';
    } catch (err) { /* ignore */ }
  }, []);

  const onCanvasDragOver = useCallback((e) => {
    const types = e.dataTransfer?.types;
    if (!types) return;
    const has = Array.from(types).some((t) => t === DND_TYPE || t === 'text/plain' || t === 'Files');
    if (!has) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }, []);

  const onCanvasDrop = useCallback((e) => {
    // OS file drop: upload each file.
    const files = e.dataTransfer?.files;
    if (files && files.length) {
      e.preventDefault();
      const pos = projectClient(e.clientX, e.clientY);
      uploadAndInsert(files, pos.x, pos.y);
      return;
    }
    let raw = '';
    try { raw = e.dataTransfer.getData(DND_TYPE) || ''; } catch (err) { /* ignore */ }
    if (!raw) {
      // fall back to text/plain (sidebar drags)
      let fallback = '';
      try { fallback = e.dataTransfer.getData('text/plain') || ''; } catch (err) { /* ignore */ }
      if (!fallback) return;
      try { raw = fallback.startsWith('{') ? fallback : ''; } catch (err) { /* ignore */ }
      if (!raw) return;
    }
    e.preventDefault();
    let payload;
    try { payload = JSON.parse(raw); } catch (err) { return; }
    if (!payload?.kind) return;
    const pos = projectClient(e.clientX, e.clientY);
    if (payload.kind === 'card') {
      insertNode({ kind: 'card', x: pos.x, y: pos.y, title: payload.item?.title || '', body: payload.item?.body || '' });
    } else if (payload.kind === 'group') {
      insertNode({
        kind: 'group',
        title: payload.item?.title || 'Group',
        x: pos.x - GROUP_DEFAULT_SIZE.width / 2,
        y: pos.y - GROUP_DEFAULT_SIZE.height / 2,
        width: GROUP_DEFAULT_SIZE.width,
        height: GROUP_DEFAULT_SIZE.height,
        color: 'var(--brand-cobalt)',
      });
    } else if (payload.kind === 'list' && payload.item?.id) {
      const refSummary = {
        id: payload.item.id,
        name: payload.item.name || 'Untitled list',
        icon: payload.item.icon || '📋',
        color: payload.item.color || '',
        item_count: payload.item.item_count ?? 0,
        completed_count: payload.item.completed_count ?? 0,
      };
      insertNode({ kind: 'list', ref_id: payload.item.id, x: pos.x, y: pos.y }, refSummary);
    } else if (payload.kind === 'note' && payload.item?.id) {
      const refSummary = {
        id: payload.item.id,
        title: payload.item.title || 'Untitled note',
        icon: payload.item.icon || '📝',
        body_preview: (payload.item.body || '').slice(0, 400),
      };
      insertNode({ kind: 'note', ref_id: payload.item.id, x: pos.x, y: pos.y }, refSummary);
    } else if (payload.kind === 'table' && payload.item?.id) {
      insertTable(payload.item, pos);
    } else if (payload.kind === 'board' && payload.item?.id) {
      if (payload.item.id === boardId) {
        // Client-side cycle protection: a board cannot portal to itself.
        return;
      }
      const refSummary = {
        id: payload.item.id,
        name: payload.item.name || 'Untitled board',
        icon: payload.item.icon || '🗂️',
        color: payload.item.color || '',
        node_count: payload.item.node_count ?? 0,
        edge_count: payload.item.edge_count ?? 0,
        last_modified: payload.item.updated_at || null,
      };
      insertNode({
        kind: 'board',
        ref_id: payload.item.id,
        x: pos.x - PORTAL_DEFAULT_SIZE.width / 2,
        y: pos.y - PORTAL_DEFAULT_SIZE.height / 2,
        width: PORTAL_DEFAULT_SIZE.width,
        height: PORTAL_DEFAULT_SIZE.height,
      }, refSummary);
    }
  }, [insertNode, insertTable, projectClient, uploadAndInsert, boardId]);

  // ─ Quick capture: `t` opens template picker, `c` drops a blank card ─
  const insertFromTemplate = useCallback((tpl, flowPos = null) => {
    const pos = flowPos || viewportCenter();
    return insertNode({
      kind: 'card',
      x: pos.x - 120,
      y: pos.y - 60,
      width: tpl.width || 240,
      height: tpl.height || 160,
      title: tpl.title || '',
      body: tpl.body_md || '',
      color: tpl.color || '',
    });
  }, [insertNode, viewportCenter]);

  // Where the mouse last was on the canvas, or null.
  const cursorPos = useCallback(() => {
    const { clientX, clientY } = cursorRef.current;
    if (clientX == null) return null;
    const rect = wrapperRef.current.getBoundingClientRect();
    return clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom
      ? projectClient(clientX, clientY)
      : null;
  }, [projectClient]);

  useEffect(() => {
    const onShortcut = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isBusyElsewhere()) return;
      if (e.key !== 't' && e.key !== 'T' && e.key !== 'c' && e.key !== 'C') return;
      const el = wrapperRef.current;
      if (!el) return;
      const { clientX, clientY } = cursorRef.current;
      const flowPos = cursorPos();
      if (e.key === 't' || e.key === 'T') {
        e.preventDefault();
        const rect = el.getBoundingClientRect();
        const localX = (clientX ?? rect.left + 100) - rect.left;
        const localY = (clientY ?? rect.top + 100) - rect.top;
        setTemplatePicker({ x: localX, y: localY, flow: flowPos });
      } else if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        const pos = flowPos || viewportCenter();
        insertNode({ kind: 'card', x: pos.x - 120, y: pos.y - 60, title: '', body: '' });
      }
    };
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, [insertNode, cursorPos, viewportCenter]);

  // ─ Context menu ──────────────────────────────────────────
  const closeCtx = useCallback(() => setCtxMenu(null), []);
  useEffect(() => {
    if (!ctxMenu) return undefined;
    const onDown = (e) => { if (!e.target.closest?.('.board-ctx-menu')) closeCtx(); };
    // Typing a label scrolls too: the field itself, or the page under a phone's keyboard.
    const onScroll = () => { if (!document.activeElement?.closest('.board-ctx-menu input')) closeCtx(); };
    const onKey = (e) => { if (e.key === 'Escape') closeCtx(); };
    // Capture: the canvas stops mousedown from bubbling up to here.
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [ctxMenu, closeCtx]);

  const onNodeContextMenu = useCallback((e, node) => {
    e.preventDefault();
    setCtxMenu({ type: 'node', x: e.clientX, y: e.clientY, target: node });
    // The menu of a touched card is about that card, also for Group selection.
    if (isTouch() && !node.selected && !node.data.locked) {
      setNodes((ns) => ns.map((n) => ({ ...n, selected: n.id === node.id })));
    }
  }, []);
  const onEdgeContextMenu = useCallback((e, edge) => {
    e.preventDefault();
    setCtxMenu({ type: 'edge', x: e.clientX, y: e.clientY, target: edge });
  }, []);

  const addLinks = useCallback((created) => setEdges((es) => [...es, ...created.map(toFlowEdge)]), []);
  const duplicate = useBoardKeys({
    boardId, rf, setNodes, setEdges, insertNode, addLinks, nudge, requestDelete, deleteNow, finishMoves, toast,
    cursor: () => cursorPos() || viewportCenter(),
  });

  // The title field of an untitled card only shows on the selected one; iOS wants the focus right in the tap.
  const renameCard = (node) => {
    flushSync(() => setNodes((ns) => ns.map((n) => ({ ...n, selected: n.id === node.id }))));
    document.querySelector(`.react-flow__node[data-id="${node.id}"] .bn-card-title`)?.focus({ preventScroll: true });
  };

  // For fingers: iOS does not always turn a double tap into the double-click the card waits for.
  const editText = (node) => document.querySelector(`.react-flow__node[data-id="${node.id}"] .bn-body`)
    ?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));

  const setMenuColor = (color) => { handleNodeUpdate(ctxMenu.target.id, { color }); closeCtx(); };

  const renameEdgeLabel = useCallback(async (edge, next) => {
    const current = edge.data?.label || edge.label || '';
    if (next === current) return;
    setEdges((es) => es.map((e) => (e.id === edge.id ? { ...e, label: next || undefined, data: { ...e.data, label: next } } : e)));
    try { await import('../../api').then((m) => m.updateBoardEdge(boardId, edge.id, { label: next })); }
    catch (err) {
      toast(`Could not save the link label: ${errorText(err)}`);
      // revert the optimistic label back to what the server has
      setEdges((es) => es.map((e) => (e.id === edge.id ? { ...e, label: current || undefined, data: { ...e.data, label: current } } : e)));
    }
  }, [boardId, toast]);

  // ─ Group / Ungroup actions ───────────────────────────────
  const groupSelection = useCallback(() => history.action(async (same) => {
    const selected = nodes.filter((n) => n.selected && n.data?.kind !== 'group');
    if (selected.length < 1) return;
    const PADDING = 32;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of selected) {
      const w = n.width || n.data?.width || 240;
      const h = n.height || n.data?.height || 160;
      minX = Math.min(minX, n.position.x);
      minY = Math.min(minY, n.position.y);
      maxX = Math.max(maxX, n.position.x + w);
      maxY = Math.max(maxY, n.position.y + h);
    }
    const x = minX - PADDING;
    const y = minY - PADDING;
    const width = (maxX - minX) + PADDING * 2;
    const height = (maxY - minY) + PADDING * 2;
    const created = await insertNode({
      kind: 'group',
      title: 'Group',
      x, y, width, height,
      color: 'var(--brand-cobalt)',
    });
    if (!created) return;
    same(() => setParents(selected.map((n) => ({ id: n.id, parent_group_id: Number(created.id) }))));
  }), [nodes, insertNode, setParents]);

  const removeFromGroup = useCallback(async (node) => {
    // Next to the group, as a card lying in it belongs to it.
    const group = nodesRef.current.find((n) => n.id === String(node.data.parent_group_id));
    if (group) {
      const position = { x: group.position.x + (group.width || 0) + 20, y: node.position.y };
      setNodes((ns) => ns.map((n) => (n.id === node.id ? { ...n, position } : n)));
      pendingPositionsRef.current.set(node.id, position);
    }
    handleNodeUpdate(node.id, { parent_group_id: null });
  }, [handleNodeUpdate]);

  // The whole selection when the card is part of it.
  const toggleLock = (node) => {
    const locked = !node.data.locked;
    finishMoves();
    history.action(() => Promise.all(nodes.filter((n) => n.id === node.id || (node.selected && n.selected))
      .map((n) => handleNodeUpdate(n.id, { locked }))));
  };

  if (loading || error) {
    return (
      <>
        <ViewHeader />
        {loading ? <div className="board-loading">Loading board…</div> : <div className="board-error">Error: {error}</div>}
      </>
    );
  }

  const selected = nodes.filter((n) => n.selected);
  const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  return (
    <>
      <ViewHeader phone>
        <NodeToolbar
          onAddCard={onAddCard}
          onAddList={onAddList}
          onAddNote={onAddNote}
          onAddBoard={onAddBoard}
          onAddTable={onAddTable}
          onNewTable={onNewTable}
          onAddGroup={onAddGroup}
          currentBoardId={boardId}
          onUploadFiles={onToolbarUpload}
          onDragStartNew={handleToolbarDragStart}
          onOpenTemplates={(button) => {
            const { left, width } = wrapperRef.current.getBoundingClientRect();
            const x = Math.min(button.getBoundingClientRect().left - left, width - 288); // 280px wide
            setTemplatePicker((v) => (v ? null : { x, y: 8, flow: null }));
          }}
          backlinksOpen={backlinksOpen}
          onToggleBacklinks={() => setBacklinksOpen((v) => !v)}
        />
      </ViewHeader>
      <div className="relative flex flex-1 min-h-0">
        <div
          ref={wrapperRef}
          className="board-canvas"
          onTouchStartCapture={onTouchStart}
          onTouchMoveCapture={onTouchMove}
          onTouchEndCapture={onTouchEnd}
          onTouchCancelCapture={onTouchEnd}
          onDragOver={onCanvasDragOver}
          onDrop={onCanvasDrop}
          onMouseMove={(e) => { cursorRef.current = { clientX: e.clientX, clientY: e.clientY }; }}
        >
          <ReactFlow
            nodes={stackedNodes}
            edges={edges}
            nodeTypes={NODE_TYPES}
            edgeTypes={EDGE_TYPES}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            nodeDragThreshold={isTouch() ? 1 : 0} // 0 selects a card as soon as a finger lands on it
            onNodeDragStart={onNodeDragStart}
            onNodeDrag={onNodeDrag}
            onNodeDragStop={onNodeDragStop}
            onSelectionDragStart={onSelectionDragStart}
            onSelectionDrag={onSelectionDrag}
            onSelectionDragStop={onSelectionDragStop}
            onConnect={onConnect}
            onMove={onMove}
            onNodeContextMenu={onNodeContextMenu}
            onEdgeContextMenu={onEdgeContextMenu}
            connectionMode="strict"
            deleteKeyCode={null}
            multiSelectionKeyCode={['Shift', 'Control', 'Meta']}
            fitView={!viewport}
            fitViewOptions={window.innerWidth < 768 ? PHONE_FIT : undefined}
            minZoom={MIN_ZOOM}
            maxZoom={MAX_ZOOM}
            defaultViewport={viewport || undefined}
            proOptions={{ hideAttribution: true }}
          >
            <Background color="var(--bg-4)" gap={16} size={1.25} />
            <HelperLines horizontal={helperLineH} vertical={helperLineV} />
            {selected.length === 1 && (
              <CardTools
                node={selected[0]}
                onColor={(color) => handleNodeUpdate(selected[0].id, { color })}
                onEdit={() => editText(selected[0])}
                onDelete={() => requestDelete([selected[0].id])}
              />
            )}
            <StatusItems>
              <span>{count(nodes.length, 'card')}, {count(edges.length, 'link')}</span>
              {selected.length > 0 && <span>{selected.length} selected</span>}
              <ZoomTools className="ml-auto" />
            </StatusItems>
            <Panel position="bottom-left" className="board-zoom md:hidden"><ZoomTools /></Panel>
            <BoardPeople live={boardLive} boardId={boardId} people={boardPeople} />
            <MiniMap
              onClick={onMapClick}
              style={{ width: 192, height: 128 }}
              nodeColor={mapFill}
              maskColor="rgba(14, 15, 18, 0.5)"
              maskStrokeColor="var(--brand-cobalt-300)"
            />
          </ReactFlow>
          {ctxMenu && (
            <div
              key={`${ctxMenu.x}-${ctxMenu.y}`}
              ref={keepOnScreen}
              className="board-ctx-menu pop"
              style={{ left: ctxMenu.x, top: ctxMenu.y }}
              onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) closeCtx(); }}
            >
              {ctxMenu.type === 'node' ? (
                <>
                  {!['image', 'file'].includes(ctxMenu.target.data.kind) && (
                    <div role="group" aria-label="Colour" className="board-ctx-swatches">
                      <Swatches data={ctxMenu.target.data} onColor={setMenuColor} />
                      {ctxMenu.target.data.kind !== 'group' && <CustomColor data={ctxMenu.target.data} onColor={setMenuColor} />}
                    </div>
                  )}
                  {ctxMenu.target.data?.kind === 'card' && isTouch() && (
                    <button onClick={() => { editText(ctxMenu.target); closeCtx(); }}><Icon name="notes-text" />Edit text</button>
                  )}
                  {ctxMenu.target.data?.kind === 'card' && (
                    <button onClick={() => { renameCard(ctxMenu.target); closeCtx(); }}><Icon name="edit" />Rename…</button>
                  )}
                  <button onClick={() => { duplicate(ctxMenu.target.selected ? nodes.filter((n) => n.selected) : [ctxMenu.target]); closeCtx(); }}><Icon name="duplicate" />Duplicate</button>
                  <button onClick={() => { toggleLock(ctxMenu.target); closeCtx(); }}>
                    {ctxMenu.target.data?.locked ? <><Icon name="unlock" />Unlock</> : <><Icon name="lock" />Lock</>}
                  </button>
                  {ctxMenu.target.data?.kind === 'group' && !ctxMenu.target.data.locked && (
                    <button onClick={() => { deleteNow([ctxMenu.target.id], [], 'Ungrouped'); closeCtx(); }}>
                      <Icon name="group" />Ungroup
                    </button>
                  )}
                  {ctxMenu.target.data?.kind !== 'group'
                    && nodes.filter((n) => n.selected && n.data?.kind !== 'group').length >= 1 && (
                    <button onClick={() => { groupSelection(); closeCtx(); }}>
                      <Icon name="group" />Group selection
                    </button>
                  )}
                  {ctxMenu.target.data?.kind !== 'group' && ctxMenu.target.data?.parent_group_id != null
                    && !ctxMenu.target.data.locked && (
                    <button onClick={() => { removeFromGroup(ctxMenu.target); closeCtx(); }}>
                      <Icon name="extract" />Remove from group
                    </button>
                  )}
                  <hr />
                  <button className="danger" onClick={() => { requestDelete([ctxMenu.target.id]); closeCtx(); }}>
                    <Icon name="trash" />Delete
                  </button>
                </>
              ) : (
                <>
                  <form
                    className="flex items-center gap-1"
                    onSubmit={(e) => { e.preventDefault(); renameEdgeLabel(ctxMenu.target, e.target.elements.label.value.trim()); closeCtx(); }}
                  >
                    <input name="label" className="field" autoFocus={!isTouch()} aria-label="Link label" placeholder="Label" defaultValue={ctxMenu.target.label || ''} />
                    <button type="submit" aria-label="Save label" title="Save label"><Icon name="check" /></button>
                  </form>
                  <hr />
                  <button className="danger" onClick={() => { deleteNow([], [ctxMenu.target.id]); closeCtx(); }}>
                    <Icon name="trash" />Delete
                  </button>
                </>
              )}
            </div>
          )}
          <TemplatePicker
            open={!!templatePicker}
            anchor={templatePicker}
            onPick={(tpl) => insertFromTemplate(tpl, templatePicker?.flow)}
            onClose={() => setTemplatePicker(null)}
          />
          <ConfirmDialog
            open={!!confirmDelete}
            title={confirmDelete?.nodeIds.length === 1 ? 'Delete this card?' : `Delete ${confirmDelete?.nodeIds.length} items?`}
            message={confirmDelete?.nodeIds.length === 1
              ? 'What is on it will be deleted too.'
              : 'The text, images and files on them will be deleted too.'}
            confirmLabel="Delete"
            danger
            onConfirm={doDelete}
            onCancel={cancelDelete}
          />
        </div>
        {backlinksOpen && (
          <BacklinksDrawer
            boardId={boardId}
            onJump={(e) => { setBacklinksOpen(false); onOpenEntity?.(e); }}
            onClose={() => setBacklinksOpen(false)}
          />
        )}
      </div>
    </>
  );
}

export default function BoardView({ boardId, onOpenEntity, onToast, onTableCreated }) {
  return (
    <div className="flex flex-col flex-1 min-w-0 min-h-0 h-full">
      <ReactFlowProvider>
        <BoardCanvas boardId={boardId} onOpenEntity={onOpenEntity} onToast={onToast} onTableCreated={onTableCreated} />
      </ReactFlowProvider>
    </div>
  );
}
