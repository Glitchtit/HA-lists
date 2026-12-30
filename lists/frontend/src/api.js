import axios from 'axios';
import { createHistory } from './history';

function getIngressPath() {
  const meta = document.querySelector('meta[name="ingress-path"]')?.content;
  if (meta) return meta;
  const match = window.location.pathname.match(/^(\/api\/hassio_ingress\/[^/]+)/);
  return match ? match[1] : '';
}

const INGRESS_PATH = getIngressPath();
const api = axios.create({ baseURL: `${INGRESS_PATH}/api` });

// Counts this page's own saves, so a view can tell when data it is loading may
// already be older than what is on screen.
export const writes = { started: 0, active: 0 };

// What this page did, for Ctrl+Z. The server records a request under the step
// id it is sent with, and answers with that id if there was something to record.
export const history = createHistory((id) => api.post(`/undo/${id}`).then(r => r.data));
const STEP = 'X-Undo-Step';
// Undo does not wait for the AI, which can take a minute.
const isAi = (config) => config.url.startsWith('/ai/');

// Synchronous, so a request belongs to the action that is starting it.
api.interceptors.request.use((config) => {
  if (config.method === 'get') return config;
  writes.started += 1;
  writes.active += 1;
  const step = config.url.startsWith('/undo/') ? null : history.current();
  if (step) {
    config.headers.set(STEP, step);
    if (!isAi(config)) history.begin(step);
  }
  return config;
}, null, { synchronous: true });
const writeDone = (config, response) => {
  if (!config || config.method === 'get') return;
  writes.active -= 1;
  const step = config.headers.get(STEP);
  if (!step) return;
  if (isAi(config)) history.begin(step);
  history.end(step, !!response?.headers.get(STEP));
};
api.interceptors.response.use(
  (r) => { writeDone(r.config, r); return r; },
  (e) => { writeDone(e.config, e.response); return Promise.reject(e); },
);

// While the page is closing, only a keepalive fetch gets through. Browsers cap those at 64 KB.
export let leaving = false;
window.addEventListener('pagehide', () => { leaving = true; });
window.addEventListener('pageshow', () => { leaving = false; });
const patchText = (url, data) => {
  const keepalive = (leaving || document.hidden) && new Blob([JSON.stringify(data)]).size < 60000;
  return api.patch(url, data, keepalive ? { adapter: 'fetch', fetchOptions: { keepalive } } : {}).then(r => r.data);
};

export const openLive = () => new WebSocket(`${window.location.origin.replace(/^http/, 'ws')}${INGRESS_PATH}/api/live`);
// Tells the server which saves are this page's own.
export const setLiveId = (id) => { api.defaults.headers.common['X-Live-Id'] = id; };

export const getChanges = () => api.get('/changes').then(r => r.data);

export const getFolders = (includeArchived = false) =>
  api.get('/folders/', { params: { include_archived: includeArchived } }).then(r => r.data);
export const createFolder = (data) => api.post('/folders/', data).then(r => r.data);
export const updateFolder = (id, data) => api.patch(`/folders/${id}`, data).then(r => r.data);
export const deleteFolder = (id) => api.delete(`/folders/${id}`);

export const getLists = (params = {}) =>
  api.get('/lists/', { params }).then(r => r.data);
export const createList = (data) => api.post('/lists/', data).then(r => r.data);
export const updateList = (id, data) => api.patch(`/lists/${id}`, data).then(r => r.data);
export const deleteList = (id) => api.delete(`/lists/${id}`);

export const getItems = (params = {}) =>
  api.get('/items/', { params }).then(r => r.data);
export const getItem = (id) => api.get(`/items/${id}`).then(r => r.data);
export const createItem = (data) => api.post('/items/', data).then(r => r.data);
export const updateItem = (id, data) => patchText(`/items/${id}`, data);
export const deleteItem = (id) => api.delete(`/items/${id}`);
export const completeItem = (id, completedBy) =>
  api.post(`/items/${id}/complete`, null, { params: completedBy ? { completed_by: completedBy } : {} }).then(r => r.data);
export const reopenItem = (id) => api.post(`/items/${id}/reopen`).then(r => r.data);
export const attachTag = (itemId, name) => api.post(`/items/${itemId}/tags/${encodeURIComponent(name)}`).then(r => r.data);
export const detachTag = (itemId, name) => api.delete(`/items/${itemId}/tags/${encodeURIComponent(name)}`).then(r => r.data);

export const getSubtasks = (itemId) =>
  api.get('/subtasks/', { params: { item_id: itemId } }).then(r => r.data);
export const createSubtask = (data) => api.post('/subtasks/', data).then(r => r.data);
export const updateSubtask = (id, data) => api.patch(`/subtasks/${id}`, data).then(r => r.data);
export const deleteSubtask = (id) => api.delete(`/subtasks/${id}`);
export const toggleSubtask = (id) => api.post(`/subtasks/${id}/toggle`).then(r => r.data);

export const getTags = () => api.get('/tags/').then(r => r.data);
export const updateTag = (id, data) => api.patch(`/tags/${id}`, data).then(r => r.data);
export const deleteTag = (id) => api.delete(`/tags/${id}`);

export const duplicateFolder = (id) => api.post(`/folders/${id}/duplicate`).then(r => r.data);
export const duplicateList = (id, body) => api.post(`/lists/${id}/duplicate`, body || null).then(r => r.data);
export const duplicateItem = (id, body) => api.post(`/items/${id}/duplicate`, body || null).then(r => r.data);

export const getPersons = (includeInactive = false) =>
  api.get('/persons/', { params: { include_inactive: includeInactive } }).then(r => r.data);

// ── AI (Goblin Tools) ───────────────────────────────────────────────────────
// The job makes its changes later, under the step of the request that started it.
const jobSteps = new Map(); // task id → step
const startJob = (url, data) => api.post(url, data).then(r => {
  if (!r.data.reused) jobSteps.set(r.data.task_id, r.config.headers.get(STEP));
  return r.data;
});
export const aiBreakdown = (itemId, spiciness) =>
  startJob('/ai/breakdown', { item_id: itemId, spiciness });
export const aiEstimate = (itemId) =>
  api.post('/ai/estimate', { item_id: itemId }).then(r => r.data);
export const aiCompile = (listId, brainDump) =>
  startJob('/ai/compile', { list_id: listId, brain_dump: brainDump });
export const aiFormalize = (text, tone) =>
  api.post('/ai/formalize', { text, tone }).then(r => r.data);
export const getAiJob = (taskId) => api.get(`/ai/jobs/${taskId}`).then(r => {
  const step = jobSteps.get(taskId);
  if (step && r.data.status === 'done') {
    jobSteps.delete(taskId);
    history.begin(step);
    history.end(step, true);
  }
  return r.data;
});

// ── Notes ──────────────────────────────────────────────────────────────────
export const getNotes = (params = {}) =>
  api.get('/notes/', { params }).then(r => r.data);
export const getNote = (id) => api.get(`/notes/${id}`).then(r => r.data);
export const createNote = (data) => api.post('/notes/', data).then(r => r.data);
export const updateNote = (id, data) => patchText(`/notes/${id}`, data);
export const deleteNote = (id) => api.delete(`/notes/${id}`);
export const duplicateNote = (id) => api.post(`/notes/${id}/duplicate`).then(r => r.data);
export const getBacklinks = (id) => api.get(`/notes/${id}/backlinks`).then(r => r.data);
export const getUnlinkedMentions = (id) =>
  api.get(`/notes/${id}/unlinked_mentions`).then(r => r.data);
export const getOutgoingLinks = (id) =>
  api.get(`/notes/${id}/outgoing`).then(r => r.data);
export const resolveNote = (title) =>
  api.get('/notes/resolve', { params: { title } }).then(r => r.data).catch(e => {
    if (e.response?.status === 404) return null;
    throw e;
  });
// Opening today's note is not something to undo.
export const getOrCreateDailyNote = (date, folderId) =>
  history.within(null, () => api.post('/notes/daily', null, {
    params: {
      ...(date ? { date } : {}),
      ...(folderId != null ? { folder_id: folderId } : {}),
    },
  })).then(r => r.data);
export const getDailyCalendar = (year, month) =>
  api.get('/notes/daily/calendar', { params: { year, month } }).then(r => r.data);
export const getNoteAliases = (noteId) =>
  api.get(`/notes/${noteId}/aliases`).then(r => r.data);
export const addNoteAlias = (noteId, alias) =>
  api.post(`/notes/${noteId}/aliases`, { alias }).then(r => r.data);
export const removeNoteAlias = (noteId, alias) =>
  api.delete(`/notes/${noteId}/aliases/${encodeURIComponent(alias)}`);
export const getNoteGraph = () => api.get('/notes/graph').then(r => r.data);
export const getVaultStats = () => api.get('/notes/vault_stats').then(r => r.data);
export const queryNotes = (payload) =>
  api.post('/notes/query', payload || {}).then(r => r.data);
export const getNoteTags = () => api.get('/notes/tags').then(r => r.data);
export const renameNoteTag = (oldName, newName) =>
  api.post('/notes/tags/rename', { old: oldName, new: newName }).then(r => r.data);
export const getNoteTemplates = (params = {}) =>
  api.get('/note-templates/', { params }).then(r => r.data);
export const applyNoteTemplate = (id, payload) =>
  api.post(`/note-templates/${id}/apply`, payload || null).then(r => r.data);

// ── Note chat ──────────────────────────────────────────────────────────────
export const getAiChats = () => api.get('/ai/chats/').then(r => r.data);
export const getAiChat = (id) => api.get(`/ai/chats/${id}`).then(r => r.data);
export const deleteAiChat = (id) => api.delete(`/ai/chats/${id}`);
export const sendAiMessage = (data) => api.post('/ai/chats/', data).then(r => r.data);
export const stopAiChat = (id) => api.post(`/ai/chats/${id}/stop`);
export const undoAiChanges = (id, turnId, data) =>
  api.post(`/ai/chats/${id}/turns/${turnId}/undo`, data).then(r => r.data);

// ── Boards ─────────────────────────────────────────────────────────────────
export const listBoards = (params = {}) =>
  api.get('/boards/', { params }).then(r => r.data);
export const getBoard = (id) => api.get(`/boards/${id}`).then(r => r.data);
export const createBoard = (payload) => api.post('/boards/', payload).then(r => r.data);
export const updateBoard = (id, patch) => api.patch(`/boards/${id}`, patch).then(r => r.data);
export const deleteBoard = (id) => api.delete(`/boards/${id}`);
export const duplicateBoard = (id) => api.post(`/boards/${id}/duplicate`).then(r => r.data);
export const updateBoardViewport = (id, viewport) =>
  api.patch(`/boards/${id}/viewport`, viewport).then(r => r.data);

// ── Tables ─────────────────────────────────────────────────────────────────
export const listTables = (params = {}) =>
  api.get('/tables/', { params }).then(r => r.data);
export const getTable = (id) => api.get(`/tables/${id}`).then(r => r.data);
export const createTable = (payload) => api.post('/tables/', payload).then(r => r.data);
export const updateTable = (id, patch) => api.patch(`/tables/${id}`, patch).then(r => r.data);
export const saveTableData = (id, data) => api.put(`/tables/${id}/data`, data).then(r => r.data);
export const deleteTable = (id) => api.delete(`/tables/${id}`);
export const duplicateTable = (id) => api.post(`/tables/${id}/duplicate`).then(r => r.data);

// ── Board nodes ────────────────────────────────────────────────────────────
export const createBoardNode = (boardId, payload) =>
  api.post(`/boards/${boardId}/nodes`, payload).then(r => r.data);
export const updateBoardNode = (boardId, nodeId, patch) =>
  api.patch(`/boards/${boardId}/nodes/${nodeId}`, patch).then(r => r.data);
export const deleteBoardNode = (boardId, nodeId) =>
  api.delete(`/boards/${boardId}/nodes/${nodeId}`);
export const bulkUpdateBoardNodePositions = (boardId, positions) =>
  api.post(`/boards/${boardId}/nodes/bulk-positions`, { positions }).then(r => r.data);

// ── Board edges ────────────────────────────────────────────────────────────
export const createBoardEdge = (boardId, payload) =>
  api.post(`/boards/${boardId}/edges`, payload).then(r => r.data);
export const updateBoardEdge = (boardId, edgeId, patch) =>
  api.patch(`/boards/${boardId}/edges/${edgeId}`, patch).then(r => r.data);
export const deleteBoardEdge = (boardId, edgeId) =>
  api.delete(`/boards/${boardId}/edges/${edgeId}`);

// ── Board attachments ──────────────────────────────────────────────────────
export const uploadBoardAttachment = (boardId, file) => {
  const form = new FormData();
  form.append('file', file, file.name || 'upload.bin');
  return api.post(`/boards/${boardId}/attachments`, form, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }).then(r => r.data);
};
export const attachmentUrl = (boardId, filename) =>
  `${INGRESS_PATH}/api/boards/${boardId}/attachments/${encodeURIComponent(filename)}`;

// ── Search + backlinks ─────────────────────────────────────────────────────
export const searchAll = (q, limit = 20) =>
  api.get('/search', { params: { q, limit } }).then(r => r.data);
export const getBoardBacklinks = (boardId) =>
  api.get(`/boards/${boardId}/backlinks`).then(r => r.data);

// ── Board templates ────────────────────────────────────────────────────────
export const getBoardTemplates = (params = {}) =>
  api.get('/board-templates/', { params }).then(r => r.data);
