const listeners = new Set<() => void>();
let socket: WebSocket | undefined;
let retry: number | undefined;
let delay = 1000;
let authLost = false;

function connect() {
  if (socket || retry !== undefined || authLost || !listeners.size) return;
  const url = new URL('/api/issue-sync', window.location.href);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  const connection = new WebSocket(url);
  socket = connection;
  connection.addEventListener('open', () => {
    if (socket !== connection) connection.close();
  });
  connection.addEventListener('message', event => {
    if (socket !== connection || event.data !== 'refresh') return;
    delay = 1000;
    for (const listener of listeners) listener();
  });
  connection.addEventListener('close', event => {
    if (socket !== connection) return;
    socket = undefined;
    if (!listeners.size || authLost || event.code === 1008) return;
    retry = window.setTimeout(() => {
      retry = undefined;
      connect();
    }, delay);
    delay = Math.min(delay * 2, 30_000);
  });
}

function disconnect() {
  window.clearTimeout(retry);
  retry = undefined;
  const connection = socket;
  socket = undefined;
  if (connection?.readyState === WebSocket.OPEN) connection.close();
}

function endSession() {
  authLost = true;
  disconnect();
}

export function onIssueSync(refresh: () => void) {
  if (!listeners.size) {
    authLost = false;
    delay = 1000;
    window.addEventListener('vector:auth-lost', endSession);
  }
  listeners.add(refresh);
  queueMicrotask(connect);
  return () => {
    listeners.delete(refresh);
    if (listeners.size) return;
    window.removeEventListener('vector:auth-lost', endSession);
    // Route changes can replace the last resource in the same effect pass.
    queueMicrotask(() => { if (!listeners.size) disconnect(); });
  };
}
