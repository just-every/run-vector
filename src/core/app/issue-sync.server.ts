import { DurableObject } from 'cloudflare:workers';
import { AuthError } from '../../../vendor/base/operator-auth/index.mjs';
import { requireOperator } from '../features/auth/service';
import { nativeSessionAdmission } from '../features/auth/projection-admission';
import { visibleTeam } from '../features/roles/visibility-sql';
import type { WorkerBindings } from './bindings';

type Operator = NonNullable<Awaited<ReturnType<typeof requireOperator>>>;
type Admission = Pick<Operator, 'id' | 'workspaceId' | 'fence'>;
type Subscription = Admission & { revision: string };

const internalOrigin = 'https://issue-sync.internal';
const noStore = { 'Cache-Control': 'no-store' };

function coordinator(env: WorkerBindings) {
  const namespace = env.ISSUE_SYNC;
  return namespace?.get(namespace.idFromName('installation'));
}

export async function openIssueSync(request: Request, env: WorkerBindings) {
  if (request.method !== 'GET') return new Response(null, { status: 405, headers: { ...noStore, Allow: 'GET' } });
  if (request.headers.get('origin') !== env.APP_ORIGIN)
    return new Response(null, { status: 403, headers: noStore });
  if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket')
    return new Response(null, { status: 426, headers: { ...noStore, Upgrade: 'websocket' } });
  let operator: Operator | null;
  try {
    operator = await requireOperator(env, request);
  } catch (error) {
    if (!(error instanceof AuthError)) throw error;
    return new Response(null, { status: error.status, headers: noStore });
  }
  if (!operator) return new Response(null, { status: 401, headers: noStore });
  const stub = coordinator(env);
  if (!stub) return new Response(null, { status: 503, headers: noStore });
  // Only Worker code can reach this binding. Forward the admitted identity,
  // without the browser's cookies, request body or client-supplied headers.
  const { id, workspaceId, fence } = operator;
  return stub.fetch(internalOrigin + '/connect', {
    headers: { Upgrade: 'websocket', 'X-Vector-Admission': JSON.stringify({ id, workspaceId, fence }) },
  });
}

export async function signalIssueSync(env: WorkerBindings) {
  try {
    const response = await coordinator(env)?.fetch(internalOrigin + '/refresh', { method: 'POST' });
    if (response && !response.ok) throw new Error('Issue sync coordinator unavailable');
  } catch {
    // The issue transaction has settled. Clients still have their read clocks.
    console.error('Issue sync notification failed; clients will refresh through polling.');
  }
}

function snapshot(db: D1Database, { id, workspaceId, fence }: Admission) {
  // A socket outlives the request that authenticated it. Recheck provider
  // generation and pins in the same D1 read as the subscription's scope.
  const session = nativeSessionAdmission(fence, { checkProvider: true });
  return db.prepare(`SELECT (
    SELECT json_group_array(json_array(id,revision)) FROM (
      SELECT t.id, COALESCE(r.revision,0) AS revision
      FROM teams t LEFT JOIN issue_sync_revisions r ON r.team_id=t.id
      WHERE t.workspace_id=actor.workspace_id AND ${visibleTeam('actor', 't.id')}
      ORDER BY t.id
    )) AS revision
    FROM operators actor
    WHERE actor.id=? AND actor.workspace_id=? AND actor.removed_at IS NULL AND ${session.sql}
    AND (NOT EXISTS(SELECT 1 FROM vector_restore_status)
      OR EXISTS(SELECT 1 FROM vector_restore_operator_grants g
        JOIN vector_auth_operators m ON m.auth_id=g.auth_id WHERE m.operator_id=actor.id))`)
    .bind(id, workspaceId, ...session.values);
}

async function digest(revision: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(revision));
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

export class VectorIssueSync extends DurableObject<WorkerBindings> {
  private refreshPending = false;
  private refreshing: Promise<void> | undefined;

  async fetch(request: Request) {
    const path = new URL(request.url).pathname;
    if (path === '/refresh' && request.method === 'POST') {
      this.refreshPending = true;
      await (this.refreshing ??= Promise.resolve().then(() => this.refresh()));
      return new Response(null, { status: 204 });
    }
    const identity = request.headers.get('X-Vector-Admission');
    if (path !== '/connect' || request.headers.get('upgrade') !== 'websocket' || !identity)
      return new Response(null, { status: 404 });
    const admission: Admission = JSON.parse(identity);
    const current = await snapshot(this.env.DB, admission).first<{ revision: string }>();
    if (!current) return new Response(null, { status: 401, headers: noStore });
    const revision = await digest(current.revision);
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ ...admission, revision } satisfies Subscription);
    // Cover commits between the page read and the live subscription.
    server.send('refresh');
    return new Response(null, { status: 101, webSocket: client, headers: noStore });
  }

  private async refresh() {
    try {
      while (this.refreshPending) {
        this.refreshPending = false;
        const sessions = new Map<string, { socket: WebSocket; subscription: Subscription }[]>();
        for (const socket of this.ctx.getWebSockets()) {
          const subscription: Subscription = socket.deserializeAttachment();
          const id = subscription.fence.sessionId;
          const sockets = sessions.get(id) ?? [];
          sockets.push({ socket, subscription });
          sessions.set(id, sockets);
        }
        const groups = [...sessions.values()];
        for (let start = 0; start < groups.length; start += 50) {
          const batch = groups.slice(start, start + 50);
          const states = await this.env.DB.batch<{ revision: string }>(
            batch.map(([{ subscription }]) => snapshot(this.env.DB, subscription)),
          );
          await Promise.all(batch.map(async (sockets, index) => {
            const current = states[index].results[0];
            const revision = current ? await digest(current.revision) : null;
            for (const { socket, subscription } of sockets) {
              if (socket.readyState !== WebSocket.OPEN) continue;
              if (revision === null) socket.close(1008, 'Session expired');
              else if (revision !== subscription.revision) {
                socket.send('refresh');
                socket.serializeAttachment({ ...subscription, revision });
              }
            }
          }));
        }
      }
    } finally {
      this.refreshing = undefined;
    }
  }

  webSocketMessage(socket: WebSocket) {
    socket.close(1008, 'Read-only connection');
  }

  webSocketClose(socket: WebSocket, code: number, reason: string) {
    if (socket.readyState === WebSocket.CLOSED) return;
    // Complete the peer's close handshake in runtimes that do not auto-reply.
    if (code === 1000 || (code >= 3000 && code <= 4999)) socket.close(code, reason);
    else socket.close();
  }
}
