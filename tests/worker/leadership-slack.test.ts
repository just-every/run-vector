import { env } from 'cloudflare:workers';
import { expect, it, vi } from 'vitest';
import { scheduled } from '../../src/core/app/scheduled';
import { actor, bindings, invite, request } from './base-auth-fixture';
import { channelEdge } from './channel-edge-fixture';
import { setupIntegrations } from './integration-fixture';

const preferences = '/settings/notifications/leadership-digest';
const rateLimit = () => new Response(null, { status: 429, headers: { 'Retry-After': '3600' } });
const tick = (at: number) => scheduled({ scheduledTime: at }, bindings);

async function subscribers(
  edge: ReturnType<typeof channelEdge>,
  group: string,
  fixture?: Awaited<ReturnType<typeof setupIntegrations>>,
) {
  const f = fixture ?? (await setupIntegrations());
  expect((await f.call('/settings/integrations/slack', 'POST', { botToken: edge.token })).ok).toBe(true);
  const initiative = await f.call('/initiatives', 'POST', { name: group, ownerOperatorId: f.owner });
  expect(initiative.status).toBe(201);
  const { id } = (await initiative.json()) as { id: string };
  return async (number: number) => {
    const name = group + number,
      email = name.toLowerCase() + '@vector.test';
    const cookie = await invite(email, f.cookie);
    const call = async (path: string, method: string, body?: unknown) => {
      const response = await request('/api' + path, method, body, cookie);
      expect(response.ok, path).toBe(true);
      return response;
    };
    edge.users(email, 'U' + name, name);
    await call('/settings/notifications/slack/link', 'POST', { slackUserId: 'U' + name });
    await call('/subscriptions', 'POST', { subjectType: 'initiative', subjectId: id });
    const enable = (slack: boolean) => call(preferences, 'PUT', { email: false, slack });
    await enable(true);
    const history = async () => {
      const result = (await (await call(preferences, 'GET')).json()) as { deliveries: { id: string }[] };
      return result.deliveries;
    };
    return { id: await actor(cookie), channel: 'D' + name, enable, history };
  };
}

it('a stale pending receipt cannot cancel an outstanding post or hide its outcome after opt-out', async () => {
  const edge = channelEdge('TFIXTURE');
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    let calendar = Date.parse('2027-01-04T10:00:00Z');
    vi.setSystemTime(calendar);
    const subscribe = await subscribers(edge, 'RACE');
    const people = [await subscribe(1), await subscribe(2)];
    for (const [outcome, code] of [
      ['before', null],
      ['accepted', 'provider_accepted'],
      ['lost', 'response_unknown'],
      ['expired', 'claim_expired'],
    ] as const) {
      const slot = new Date(calendar).toISOString().slice(0, 10);
      const posts: string[] = [];
      const first = Promise.withResolvers<void>(),
        second = Promise.withResolvers<void>();
      edge.beforeCall(async (method, body) => {
        if (method !== 'chat.postMessage') return;
        posts.push(body.channel);
        if (posts.length === 1) {
          await first.promise;
          return rateLimit();
        }
        await second.promise;
        if (outcome === 'lost') throw Error('Lost acknowledgement');
      });
      const x = tick(calendar);
      let y: Promise<void> | undefined;
      try {
        await vi.waitFor(() => expect(posts).toHaveLength(1), { timeout: 10000 });
        // X selected both pending receipts. Y skips the first live post and claims the second.
        const b = people.find((person) => person.channel !== posts[0])!;
        if (outcome !== 'before') {
          y = tick(calendar);
          await vi.waitFor(() => expect(posts[1]).toBe(b.channel), { timeout: 10000 });
        }
        await b.enable(false);
        first.resolve();
        await x;
        const query = env.DB.prepare(
          `SELECT r.id,r.status,r.attempts,d.state,d.attempts deliveryAttempts,a.number,a.finished_at,
             json_extract(a.outcome,'$.code') code
           FROM leadership_digest_receipts r
           LEFT JOIN integration_deliveries d ON d.namespace=r.workspace_id AND d.id=r.id
           LEFT JOIN integration_attempts a ON a.namespace=d.namespace AND a.delivery_id=d.id
           WHERE r.recipient_id=? AND r.slot=? AND r.channel='slack'`,
        ).bind(b.id, slot);
        const ledger = async () => (await query.all()).results;
        const live = await ledger();
        expect(live).toMatchObject([
          outcome === 'before'
            ? { status: 'suppressed', attempts: 0, state: null, number: null }
            : {
                status: 'claimed',
                attempts: 1,
                state: 'sending',
                deliveryAttempts: 1,
                number: 1,
                finished_at: null,
                code: null,
              },
        ]);
        if (outcome === 'expired') {
          vi.setSystemTime(Date.now() + 70_000);
          await tick(calendar);
        }
        second.resolve();
        await y;
        vi.setSystemTime(Date.now() + 130_000);
        await tick(calendar);
        const final = await ledger();
        const status = outcome === 'accepted' ? 'accepted' : 'uncertain';
        if (outcome === 'before') expect(final).toEqual(live);
        else
          expect(final).toMatchObject([
            {
              status,
              attempts: 1,
              state: status,
              deliveryAttempts: 1,
              number: 1,
              finished_at: expect.any(Number),
              code,
            },
          ]);
        const history = (await b.history()).filter((item) => item.id === live[0].id);
        expect(history).toMatchObject(
          outcome === 'lost' || outcome === 'expired'
            ? [{ channel: 'slack', status: 'uncertain', attempts: 1 }]
            : [],
        );
        expect(posts).toHaveLength(outcome === 'before' ? 1 : 2);
        await b.enable(true);
      } finally {
        first.resolve();
        second.resolve();
        await Promise.all([x, y]);
      }
      calendar += 7 * 86_400_000;
    }
    for (const person of people) await person.enable(false);
  } finally {
    vi.useRealTimers();
    edge.restore();
  }
});

it('a tick paused before enqueue cannot suppress a post made under the same receipt claim', async () => {
  const edge = channelEdge('TFIXTURE');
  const start = Date.parse('2027-01-29T10:00:00Z');
  const reply = Promise.withResolvers<void>();
  let other: Promise<void> | undefined;
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(start);
    const subscribe = await subscribers(edge, 'CLAIM');
    const person = await subscribe(1);
    const posts = () => edge.calls.filter((c) => c.method === 'chat.postMessage');
    edge.beforeCall(async (method) => {
      if (method !== 'chat.postMessage') return;
      await reply.promise;
      return new Response(
        new ReadableStream({
          pull(controller) {
            controller.error(Error('Lost body'));
          },
        }),
      );
    });
    await scheduled({ scheduledTime: start }, bindings, {
      async beforeAdmission() {
        other = tick(start);
        await vi.waitFor(() => expect(posts()).toHaveLength(1), { timeout: 10000 });
        await person.enable(false);
      },
    });
    reply.resolve();
    await other;
    vi.setSystemTime(start + 180_000);
    await tick(Date.now());
    expect(posts()).toHaveLength(1);
    expect(await person.history()).toMatchObject([{ channel: 'slack', status: 'uncertain', attempts: 1 }]);
  } finally {
    reply.resolve();
    await other;
    vi.useRealTimers();
    edge.restore();
  }
});

// Count executed statements, including every member of a batch. Observe the
// actual D1 transaction boundary without replacing storage or delivery logic.
function scheduledDatabase(beforeClaim?: () => Promise<void>) {
  let calls = 0,
    statements = 0;
  const originals = new WeakMap<D1PreparedStatement, D1PreparedStatement>();
  const claims = new WeakSet<D1PreparedStatement>();
  function wrap(statement: D1PreparedStatement, sql: string): D1PreparedStatement {
    const observed = new Proxy(statement, {
      get(target, key) {
        if (key === 'bind') return (...values: unknown[]) => wrap(target.bind(...values), sql);
        if (['run', 'first', 'all', 'raw'].includes(String(key)))
          return (...args: unknown[]) => {
            calls++;
            statements++;
            return Reflect.apply(Reflect.get(target, key), target, args);
          };
        return Reflect.get(target, key, target);
      },
    });
    originals.set(observed, statement);
    if (/UPDATE integration_deliveries .*SET state='sending'/i.test(sql)) claims.add(observed);
    return observed;
  }
  const DB = new Proxy(env.DB, {
    get(target, key) {
      if (key === 'prepare') return (sql: string) => wrap(target.prepare(sql), sql);
      if (key === 'batch')
        return async (batch: D1PreparedStatement[]) => {
          calls++;
          statements += batch.length;
          if (batch.some((s) => claims.has(s))) await beforeClaim?.();
          return target.batch(batch.map((s) => originals.get(s)!));
        };
      return Reflect.get(target, key, target);
    },
  });
  return {
    DB,
    check() {
      expect(calls).toBeGreaterThan(0);
      expect(calls).toBeLessThanOrEqual(1000);
      expect(statements).toBeLessThanOrEqual(1000);
    },
  };
}

it('shares the scheduled D1 budget with an issue webhook and drains fresh digests and staggered retries once', async () => {
  const edge = channelEdge('TFIXTURE');
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const start = Date.parse('2027-01-29T12:13:00Z');
    vi.setSystemTime(start);
    const f = await setupIntegrations();
    const subscribe = await subscribers(edge, 'BUDGET', f);
    const people = [];
    const posts = () => edge.calls.filter((c) => c.method === 'chat.postMessage').map((c) => c.body.channel);
    const webhooks: string[] = [];
    const run = async (minute: number) => {
      vi.setSystemTime(start + minute * 60_000);
      const db = scheduledDatabase();
      await scheduled(
        { scheduledTime: Date.now() },
        {
          ...bindings,
          DB: db.DB,
          INTEGRATION_EGRESS_POLICY: 'public-dns-pinned-tls-v1',
          INTEGRATION_EGRESS: {
            async send(wire) {
              webhooks.push(wire.headers['webhook-event']);
              return { status: 204, headers: {}, body: '' };
            },
          },
        },
      );
      db.check();
    };
    for (let i = 0; i < 20; i++) people.push(await subscribe(i));
    edge.beforeCall(async (method) => {
      if (method === 'chat.postMessage') return rateLimit();
    });
    await run(0);
    const first = posts();
    expect(first.length).toBeGreaterThan(0);
    expect(first.length).toBeLessThan(20);
    await run(1);
    const earlier = posts();
    expect(new Set(earlier).size).toBe(20);
    expect(earlier).toHaveLength(20);
    edge.beforeCall();
    // Invite the second cohort in the next confirmation window.
    vi.setSystemTime(start + 180_000);
    for (let i = 20; i < 31; i++) people.push(await subscribe(i));
    expect(
      (
        await f.call('/settings/integrations/destinations', 'POST', {
          name: 'Issue receiver',
          url: 'https://receiver.example.com/events',
        })
      ).status,
    ).toBe(201);
    await f.create();
    await run(3);
    expect(webhooks).toEqual(['issue.created']);
    expect(posts().length).toBeGreaterThan(20);
    await run(4);
    expect(posts()).toHaveLength(31);
    await run(59);
    expect(posts()).toHaveLength(31);
    expect(new Set(posts()).size).toBe(31);
    await run(60);
    expect(posts().slice(31).sort()).toEqual([...first].sort());
    await run(61);
    await run(62);
    expect(posts().slice(31).sort()).toEqual([...earlier].sort());
    expect(webhooks).toEqual(['issue.created']);
    expect(
      (
        await env.DB.prepare(
          `SELECT r.status,r.attempts,d.state,d.attempts actual,count(*) n
      FROM leadership_digest_receipts r JOIN integration_deliveries d ON d.namespace=r.workspace_id AND d.id=r.id
      WHERE r.slot='2027-01-25' AND r.recipient_id IN (SELECT value FROM json_each(?))
      GROUP BY r.status,r.attempts,d.state,d.attempts ORDER BY r.attempts`,
        )
          .bind(JSON.stringify(people.map((person) => person.id)))
          .all()
      ).results,
    ).toEqual([
      { status: 'accepted', attempts: 1, state: 'accepted', actual: 1, n: 11 },
      { status: 'accepted', attempts: 2, state: 'accepted', actual: 2, n: 20 },
    ]);
    for (const person of people) await person.enable(false);
  } finally {
    vi.useRealTimers();
    edge.restore();
  }
}, 60000);

it('an opt-out before a due retry claim preserves the original 429 without a phantom failed attempt', async () => {
  const edge = channelEdge('TFIXTURE');
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(Date.parse('2027-01-29T14:00:00Z'));
    const subscribe = await subscribers(edge, 'WITHDRAW');
    const early = await subscribe(1),
      late = await subscribe(2);
    edge.beforeCall(async (method) => {
      if (method === 'chat.postMessage') return rateLimit();
    });
    await tick(Date.now());
    edge.beforeCall();
    vi.setSystemTime(Date.now() + 3_600_000);
    await early.enable(false);
    let claims = 0;
    const db = scheduledDatabase(async () => {
      claims++;
      await late.enable(false);
    });
    await scheduled({ scheduledTime: Date.now() }, { ...bindings, DB: db.DB });
    expect(claims).toBe(1);
    await tick(Date.now() + 60_000);
    expect(edge.calls.filter((c) => c.method === 'chat.postMessage')).toHaveLength(2);
    for (const person of [early, late]) {
      expect(await person.history()).toEqual([]);
      expect(
        (
          await env.DB.prepare(
            `SELECT r.status,d.state,d.attempts,a.number,json_extract(a.outcome,'$.code') code
        FROM leadership_digest_receipts r JOIN integration_deliveries d ON d.namespace=r.workspace_id AND d.id=r.id
        JOIN integration_attempts a ON a.namespace=d.namespace AND a.delivery_id=d.id
        WHERE r.recipient_id=?`,
          )
            .bind(person.id)
            .all()
        ).results,
      ).toEqual([
        { status: 'suppressed', state: 'queued', attempts: 1, number: 1, code: 'provider_rate_limited' },
      ]);
    }
  } finally {
    vi.useRealTimers();
    edge.restore();
  }
});

it('twenty future Slack retries leave room for a new subscriber before Friday close', async () => {
  const edge = channelEdge('TFIXTURE');
  const friday = Date.parse('2027-02-05T16:55:00Z');
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(friday);
    const subscribe = await subscribers(edge, 'FRIDAY');
    const posts = () => edge.calls.filter((c) => c.method === 'chat.postMessage').map((c) => c.body.channel);
    edge.beforeCall(async (method) => {
      if (method === 'chat.postMessage') return rateLimit();
    });
    // Stagger the earlier posts so no tick needs to project twenty fresh digests.
    let count = 0;
    for (const size of [10, 9, 1]) {
      for (let i = 0; i < size; i++) await subscribe(count++);
      await tick(Date.now());
      expect(posts()).toHaveLength(count);
      vi.setSystemTime(Date.now() + 60_000);
    }
    const earlier = posts();
    expect(earlier).toHaveLength(20);
    expect(new Set(earlier).size).toBe(20);
    edge.beforeCall();
    const last = await subscribe(20);
    for (const elapsed of [180_000, 240_000, 3_720_000]) {
      vi.setSystemTime(friday + elapsed);
      await tick(Date.now());
      expect(posts()).toEqual([...earlier, last.channel]);
    }
    vi.setSystemTime(Date.parse('2027-02-08T08:59:00Z'));
    await tick(Date.now());
    expect(posts()).toEqual([...earlier, last.channel]);
    expect(
      (
        await env.DB.prepare(
          "SELECT status,reason,count(*) n FROM leadership_digest_receipts WHERE slot='2027-02-01' GROUP BY status,reason ORDER BY status",
        ).all()
      ).results,
    ).toEqual([
      { status: 'accepted', reason: null, n: 1 },
      { status: 'suppressed', reason: 'week_expired', n: 20 },
    ]);
  } finally {
    vi.useRealTimers();
    edge.restore();
  }
}, 60000);
