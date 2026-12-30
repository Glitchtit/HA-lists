// The live connection to the server (app/live.py): hears at once that something was
// saved, and carries pointers and dragged cards. While it is down the server is asked
// for its change counter instead, as often as before there was a connection.

const POLL_MS = 2000;
const OWN_MS = 2000; // this page's own saves reload it no more often than this
const PING_MS = 20000;
const DEAD_MS = 30000; // nothing heard for so long: the connection is gone

// connect: () → WebSocket. changed: () → reload. emit: (message) → everything else.
export function createLive({ connect, getChanges, changed, emit, hidden }) {
  let ws = null;
  let open = false;
  let id = null; // the server's name for this connection
  let started = false;
  let last = null; // the change counter this page has seen
  let firedAt = -Infinity;
  let heardAt = 0;
  let fails = 0;
  let pollTimer, retryTimer, pingTimer;
  let ownTimer = null;

  const fire = () => {
    clearTimeout(ownTimer);
    ownTimer = null;
    firedAt = Date.now();
    changed();
  };
  const seen = (version, own = false) => {
    if (version === last) return;
    const first = last === null;
    last = version;
    if (first) return;
    const wait = own ? firedAt + OWN_MS - Date.now() : 0;
    if (wait <= 0) fire();
    else ownTimer ??= setTimeout(fire, wait);
  };

  const poll = async () => {
    clearTimeout(pollTimer);
    if (!started || open || hidden()) return;
    try {
      const { version } = await getChanges();
      if (!started || open) return;
      seen(version);
    } catch { /* offline or restarting: the next one tries again */ }
    clearTimeout(pollTimer); // becoming visible may have started a second one
    pollTimer = setTimeout(poll, POLL_MS);
  };

  const hangUp = () => {
    clearTimeout(retryTimer);
    if (ws) {
      ws.onmessage = ws.onclose = null;
      ws.close();
      ws = null;
    }
    const was = open;
    open = false;
    if (was) emit({ t: 'down' });
    if (!started || hidden()) return;
    if (was) poll();
    retryTimer = setTimeout(dial, Math.min(30000, 1000 * 2 ** fails++) * (0.5 + Math.random() / 2));
  };

  const dial = () => {
    clearTimeout(retryTimer);
    if (!started || ws || hidden()) return;
    heardAt = Date.now();
    ws = connect();
    ws.onclose = hangUp;
    ws.onmessage = (e) => {
      heardAt = Date.now();
      const msg = JSON.parse(e.data);
      if (msg.t === 'pong') return;
      if (msg.t === 'changed') { seen(msg.v, msg.own); return; }
      if (msg.t === 'hello') {
        open = true;
        id = msg.id;
        fails = 0;
        clearTimeout(pollTimer);
        seen(msg.v); // what was saved while there was no connection
      }
      emit(msg);
    };
  };

  const ping = () => {
    if (!ws) return;
    if (Date.now() - heardAt > DEAD_MS) hangUp();
    else if (open) ws.send('{"t":"ping"}');
  };

  return {
    id: () => id,
    // More than a moment's worth waits to be sent: new steps would only arrive late.
    isBehind: () => open && ws.bufferedAmount > 16384,
    send: (msg) => { if (open) ws.send(JSON.stringify(msg)); },
    // Hidden pages have no connection: nobody is looking, and phones cut it anyway.
    visibility: () => {
      if (hidden()) { hangUp(); return; }
      fails = 0;
      poll();
      dial();
    },
    start: () => {
      started = true;
      poll();
      dial();
      pingTimer = setInterval(ping, PING_MS);
    },
    stop: () => {
      started = false;
      clearInterval(pingTimer);
      clearTimeout(pollTimer);
      clearTimeout(ownTimer);
      ownTimer = null;
      hangUp();
    },
  };
}
