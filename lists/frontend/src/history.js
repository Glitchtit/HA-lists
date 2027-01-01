// What the user did on this page, newest last, so it can be undone and redone.
// The server keeps what each step changed; this only knows the ids, and which
// requests belong to one action.

const LIMIT = 300; // steps, like the server keeps

// Not crypto.randomUUID: that is missing when Home Assistant is opened over plain http.
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

// post(id) asks the server to undo a step and answers { step, label, changes }.
export function createHistory(post) {
  const done = []; // { id, open, recorded } or, for a change the server does not record, { label, go, back }
  let undone = [];
  let current; // the step of the requests being started right now; null: these are not to be undone
  let queue = Promise.resolve();
  let running = 0;
  let waiting = [];
  const savers = new Set();
  const listeners = new Set();

  const emit = (event) => listeners.forEach((fn) => fn(event));

  const recorded = () => {
    undone = []; // a new array: an undo still running adds to the old one
    if (done.length > LIMIT) done.shift();
  };

  // An action or request of step `id` starts / has ended.
  function begin(id) {
    let entry = done.find((e) => e.id === id);
    if (!entry) done.push(entry = { id, open: 0, recorded: false });
    entry.open += 1;
  }
  function end(id, changed = false) {
    const entry = done.find((e) => e.id === id);
    if (!entry) return;
    entry.open -= 1;
    if (changed) { entry.recorded = true; recorded(); }
    if (!entry.open && !entry.recorded) done.splice(done.indexOf(entry), 1);
    waiting.forEach((fn) => fn());
    waiting = [];
  }

  // Requests started by `fn`, before its first await, belong to step `id`, or
  // to the action around it if there is one.
  function within(id, fn) {
    const outer = current;
    if (current === undefined) current = id;
    try { return fn(); } finally { current = outer; }
  }

  // Everything `run` requests is one step. After an await it has to say so
  // again: run(same) wraps such requests in same(() => …).
  async function action(run, id = current || newId()) {
    begin(id);
    const same = (fn) => within(id, fn);
    try { return await same(() => run(same)); } finally { end(id); }
  }

  // An action that is followed by a message with an Undo button.
  async function offer(text, run) {
    const id = newId();
    const result = await action(run, id);
    if (done.some((e) => e.id === id)) emit({ type: 'offer', text, id });
    return result;
  }

  // Everything the user did has reached the server.
  async function settle() {
    await Promise.allSettled([...savers].map((fn) => fn()));
    while (done.some((e) => e.open)) await new Promise((resolve) => { waiting.push(resolve); });
  }

  // One at a time, as each step is made on top of the previous one.
  function step(type, id) {
    running += 1;
    queue = queue.then(async () => {
      await settle();
      const [from, to] = type === 'undone' ? [done, undone] : [undone, done];
      const at = id ? from.findIndex((e) => e.id === id) : from.length - 1;
      if (at < 0) return;
      const [entry] = from.splice(at, 1);
      try {
        if (entry.go) {
          entry.go();
          to.push({ ...entry, go: entry.back, back: entry.go });
          emit({ type, label: entry.label, changes: [] });
        } else {
          const { step: reverse, label, changes } = await post(entry.id);
          to.push({ id: reverse, open: 0, recorded: true });
          emit({ type, label, changes });
        }
      } catch (error) {
        // Without a real answer (offline, restarting) it can be tried again.
        if (!(error.response?.status < 500)) from.splice(at, 0, entry);
        emit({ type: 'failed', of: type, error });
      }
    }).finally(() => { running -= 1; });
    return queue;
  }

  return {
    newId, begin, end, within, action, offer, settle,
    current: () => (current === undefined ? newId() : current),
    // A change the server does not record; both functions make it, one each way.
    local(label, undo, redo) {
      done.push({ label, go: undo, back: redo });
      recorded();
    },
    undo: (id) => step('undone', id),
    redo: () => step('redone'),
    isRunning: () => running > 0,
    // `fn` sends what is waiting to be saved and may return a promise.
    beforeUndo(fn) { savers.add(fn); return () => savers.delete(fn); },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
