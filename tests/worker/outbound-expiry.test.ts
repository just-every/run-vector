import { env } from 'cloudflare:workers';
import { expect, it, vi } from 'vitest';
import { scheduled } from '../../src/core/app/scheduled';
import { setupIntegrations } from './integration-fixture';
import { bindings, request } from './base-auth-fixture';
import { channelEdge } from './channel-edge-fixture';

type Fixture = Awaited<ReturnType<typeof setupIntegrations>>;
const destinations = '/settings/integrations/destinations';

// Hold real Settings attempts at the receiver. No delivery or attempt is seeded.
async function withSlowReceiver(
  f: Fixture,
  count: number,
  check: (path: string, ids: Set<string>, tick: () => Promise<void>) => Promise<void>,
) {
  const registered = await f.call(destinations, 'POST', {
    name: 'Slow receiver',
    url: 'https://receiver.example.com/test',
  });
  expect(registered.status).toBe(201);
  const path = destinations + '/' + ((await registered.json()) as { id: string }).id;
  const reply = Promise.withResolvers<void>(),
    ids = new Set<string>();
  let sends = 0;
  const current = {
    ...bindings,
    INTEGRATION_EGRESS_POLICY: 'public-dns-pinned-tls-v1',
    INTEGRATION_EGRESS: {
      async send(wire: { headers: Record<string, string> }) {
        sends++;
        ids.add(wire.headers['webhook-id']);
        if (sends <= count) await reply.promise;
        return { status: 204, headers: {}, body: '' };
      },
    },
  };
  const pending = Array.from({ length: count }, () =>
    request('/api' + path + '/test', 'POST', {}, f.cookie, current),
  );
  try {
    await vi.waitFor(() => expect(ids.size).toBe(count), { timeout: 15000 });
    await check(path, ids, () => scheduled({ scheduledTime: Date.now() }, current));
  } finally {
    reply.resolve();
    await Promise.all(pending);
  }
  expect(sends).toBe(count);
}

it('[WEBHOOK-001] scheduled expiry drains interrupted tests after the final destination is revoked, without releasing restore holds', async () => {
  const f = await setupIntegrations();
  const history = async () => {
    const response = await f.call('/settings/integrations');
    expect(response.status).toBe(200);
    return (
      (await response.json()) as {
        deliveries: { id: string; state: string; attempts: number; httpStatus: number | null }[];
      }
    ).deliveries;
  };
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    await withSlowReceiver(f, 42, async (path, ids, tick) => {
      const [held] = ids;
      await env.DB.prepare(
        'INSERT INTO vector_webhook_restore_holds(namespace,id) SELECT namespace,id FROM integration_deliveries WHERE id=?',
      )
        .bind(held)
        .run();
      vi.setSystemTime(Date.now() + 60_000);
      await tick();
      const remaining = (await history()).filter((d) => ids.has(d.id) && d.id !== held && d.state === 'sending');
      expect(remaining).toHaveLength(21);
      expect((await f.call(path, 'DELETE')).status).toBe(200);
      for (const left of [1, 0]) {
        vi.setSystemTime(Date.now() + 60_000);
        await tick();
        const page = (await history()).filter((d) => ids.has(d.id) && d.id !== held);
        expect(page.filter((d) => d.state === 'sending')).toHaveLength(left);
        expect(
          page.filter((d) => d.state === 'uncertain' && d.attempts === 1 && d.httpStatus === null),
        ).toHaveLength(41 - left);
      }
      const { id } = remaining[0];
      const resolve = () =>
        f.call('/settings/integrations/deliveries/' + id + '/resolve', 'POST', {
          kind: 'accepted',
          evidenceCode: 'receiver-confirmed',
        });
      expect((await resolve()).status).toBe(200);
      expect((await resolve()).status).toBe(409);
      await tick();
      expect(await history()).toContainEqual(
        expect.objectContaining({ id, state: 'accepted', attempts: 1, httpStatus: null }),
      );
      expect(
        (
          await env.DB.prepare(
            "SELECT json_extract(outcome,'$.code') code FROM integration_attempts WHERE delivery_id=?",
          )
            .bind(id)
            .all()
        ).results,
      ).toEqual([{ code: 'claim_expired' }]);
      expect(
        await env.DB.prepare('SELECT finished_at,outcome FROM integration_attempts WHERE delivery_id=?')
          .bind(held)
          .first(),
      ).toEqual({ finished_at: null, outcome: null });
    });
  } finally {
    vi.useRealTimers();
  }
}, 60000);

it('a late leadership tick uses its calendar slot but times Slack claims and cooldowns from actual dispatch and reply', async () => {
  const f = await setupIntegrations(),
    edge = channelEdge('TFIXTURE');
  const posts = () => edge.calls.filter((c) => c.method === 'chat.postMessage').length;
  const setup = async (path: string, body: unknown, method = 'POST') =>
    expect((await f.call(path, method, body)).ok).toBe(true);
  try {
    await setup('/settings/integrations/slack', { botToken: edge.token });
    const email = await env.DB.prepare('SELECT email FROM operators WHERE id=?')
      .bind(f.owner)
      .first<string>('email');
    edge.users(email!, 'UDIGEST1', 'synthetic-vector-4003');
    await setup('/settings/notifications/slack/link', { slackUserId: 'UDIGEST1' });
    await setup('/settings/notifications/leadership-digest', { email: false, slack: true }, 'PUT');
    await setup(
      '/settings/personal-time',
      { timezone: 'UTC', workingHoursStart: '09:00', workingHoursEnd: '17:00', workingDays: [1, 2, 3, 4, 5] },
      'PATCH',
    );
    await setup('/initiatives', { name: 'Weekly status', ownerOperatorId: f.owner });
    vi.useFakeTimers({ toFake: ['Date'] });
    // Start next Monday, after the slow receiver's Settings claims have expired.
    const monday = new Date();
    monday.setUTCDate(monday.getUTCDate() + 8 - (monday.getUTCDay() || 7));
    let calendar = monday.setUTCHours(16, 59, 0, 0);
    const tick = () => scheduled({ scheduledTime: calendar }, bindings);
    const uncertain: string[] = [];
    const run = async (
      mode: 'accepted' | 'retry',
      delay: number,
      compete: boolean,
      stage = 'chat.postMessage',
    ) => {
      const slot = new Date(calendar).toISOString().slice(0, 10);
      const attempts = async () =>
        (
          await env.DB.prepare(
            `SELECT r.id,r.status,d.state,a.started_at,a.finished_at,d.next_at,json_extract(a.outcome,'$.code') code
             FROM leadership_digest_receipts r JOIN integration_deliveries d ON d.namespace=r.workspace_id AND d.id=r.id
             JOIN integration_attempts a ON a.namespace=d.namespace AND a.delivery_id=d.id
             WHERE r.slot=? AND r.recipient_id=? AND r.channel='slack' ORDER BY a.number`,
          )
            .bind(slot, f.owner)
            .all()
        ).results;
      const start = calendar + 120_000,
        reply = start + delay,
        before = posts();
      vi.setSystemTime(start);
      edge.postMode(mode);
      edge.beforeCall(async (method) => {
        if (method !== stage) return;
        edge.beforeCall();
        vi.setSystemTime(reply);
        if (compete) await tick();
      });
      await tick();
      edge.postMode('accepted');
      const expired = delay >= 60_000,
        retry = !expired && mode === 'retry';
      const sent = stage === 'chat.postMessage' ? 1 : 0;
      expect(posts() - before).toBe(sent);
      expect(await attempts()).toMatchObject([
        {
          started_at: start,
          finished_at: reply,
          status: expired ? 'uncertain' : retry ? 'claimed' : 'accepted',
          state: expired ? 'uncertain' : retry ? 'queued' : 'accepted',
          code: expired ? 'claim_expired' : retry ? 'provider_rate_limited' : 'provider_accepted',
          ...(retry ? { next_at: reply + 60_000 } : {}),
        },
      ]);
      vi.setSystemTime(reply + 59_999);
      await tick();
      expect(posts() - before).toBe(sent);
      vi.setSystemTime(reply + 60_000);
      if (retry && compete) {
        // A quiet-hours tick must not let generic dispatch consume a digest retry.
        await scheduled({ scheduledTime: Date.now() }, bindings);
        expect(await attempts()).toHaveLength(1);
        const morning = new Date(calendar);
        morning.setUTCDate(morning.getUTCDate() + 1);
        vi.setSystemTime(morning.setUTCHours(9, 0, 0, 0));
        await scheduled({ scheduledTime: Date.now() }, bindings);
      } else await tick();
      await tick();
      expect(posts() - before).toBe(sent + Number(retry));
      const final = await attempts();
      expect(final).toHaveLength(1 + Number(retry));
      expect(final.at(-1)).toMatchObject({
        status: expired ? 'uncertain' : 'accepted',
        state: expired ? 'uncertain' : 'accepted',
      });
      if (expired) uncertain.push(String(final[0].id));
      calendar += 7 * 86_400_000;
    };
    // A competing sweep cannot be relied on to reach this claim in its first page.
    await withSlowReceiver(f, 85, async () => run('retry', 61_000, true));
    for (const compete of [false, true]) {
      for (const mode of ['accepted', 'retry'] as const) {
        await run(mode, 2_000, compete);
        await run(mode, 60_000, compete);
      }
    }
    await run('accepted', 61_000, false, 'conversations.open');
    vi.useRealTimers();
    const history = await f.call('/settings/notifications/leadership-digest');
    expect(history.status).toBe(200);
    expect(await history.json()).toMatchObject({
      deliveries: uncertain.reverse().map((id) => ({ id, channel: 'slack', status: 'uncertain', attempts: 1 })),
    });
  } finally {
    vi.useRealTimers();
    edge.restore();
  }
}, 90000);
