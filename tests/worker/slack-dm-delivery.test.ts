import { env } from 'cloudflare:workers';
import { expect, it, vi } from 'vitest';
import { scheduled } from '../../src/core/app/scheduled';
import { actor, bindings, invite, request, signIn } from './base-auth-fixture';
import { channelEdge } from './channel-edge-fixture';
import { setupIntegrations } from './integration-fixture';

const preferences = '/settings/notifications/leadership-digest';
const tick = (at: number) => {
  vi.setSystemTime(at);
  return scheduled({ scheduledTime: at }, bindings);
};
async function api(cookie: string, path: string, method = 'GET', body?: unknown) {
  const response = await request('/api' + path, method, body, cookie);
  expect(response.ok, path).toBe(true);
  return response;
}

async function setup(edge: ReturnType<typeof channelEdge>, twoDigests: boolean) {
  const f = await setupIntegrations();
  const email = (twoDigests ? 'subscriber' : 'assignee') + '@vector.test';
  const cookie = await invite(email, f.cookie);
  const owner = { cookie: f.cookie, id: f.owner, user: 'UDIGEST1' };
  const peer = { cookie, id: await actor(cookie), user: twoDigests ? 'UDIGEST2' : 'UASSIGNEE' };
  await api(f.cookie, '/settings/integrations/slack', 'POST', { botToken: edge.token });
  const initiative = await api(f.cookie, '/initiatives', 'POST', {
    name: 'Weekly status ' + peer.user,
    ownerOperatorId: f.owner,
  });
  if (twoDigests) {
    const { id } = (await initiative.json()) as { id: string };
    await api(cookie, '/subscriptions', 'POST', { subjectType: 'initiative', subjectId: id });
  }
  for (const person of [owner, peer]) {
    const address = await env.DB.prepare('SELECT email FROM operators WHERE id=?')
      .bind(person.id)
      .first<string>('email');
    edge.users(address!, person.user, 'Weekly');
    await api(person.cookie, '/settings/notifications/slack/link', 'POST', { slackUserId: person.user });
    if (person === peer && !twoDigests) {
      await api(cookie, '/settings/notifications', 'PATCH', { slackKinds: ['assignment'] });
      continue;
    }
    await api(person.cookie, preferences, 'PUT', { email: false, slack: true });
    await api(person.cookie, '/settings/personal-time', 'PATCH', {
      timezone: 'UTC',
      workingHoursStart: '09:00',
      workingHoursEnd: '17:00',
      workingDays: [1, 2, 3, 4, 5],
    });
  }
  return { f, owner, peer };
}

it('assignment and leadership DMs respect Retry-After on open and post even when the 429 body fails', async () => {
  const edge = channelEdge('TFIXTURE');
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    let start = Date.parse('2027-01-04T10:00:00Z');
    vi.setSystemTime(start);
    const { f, peer } = await setup(edge, false);
    for (const [stage, body] of [
      ['conversations.open', null],
      ['chat.postMessage', ''],
      ['chat.postMessage', null],
      ['conversations.open', ''],
      ['conversations.open', 'slow down'],
      ['conversations.open', '{"ok":false,"error":"ratelimited"}'],
    ] as const) {
      vi.setSystemTime(start);
      const sender = await signIn();
      const before = edge.calls.length;
      const calls = () =>
        edge.calls
          .slice(before)
          .filter((c) => ['conversations.open', 'chat.postMessage'].includes(c.method))
          .map((c) => c.body.users ?? c.body.channel);
      edge.beforeCall(async (method) => {
        if (method !== stage) return;
        vi.setSystemTime(Date.now() + 2_000);
        const stream = body ?? new ReadableStream({ pull(controller) { controller.error(Error('Lost body')); } });
        return new Response(stream, { status: 429, headers: { 'Retry-After': '180' } });
      });
      await api(sender, '/issues', 'POST', {
        title: 'Weekly assignment',
        teamId: f.initial.teams[0].id,
        assigneeOperatorId: peer.id,
      });
      await scheduled({ scheduledTime: start }, bindings);
      edge.beforeCall();
      const dmReply = start + 2_000,
        digestReply = start + 4_000;
      const rows = await env.DB.prepare(
        `SELECT d.next_at,a.finished_at,json_extract(a.outcome,'$.code') code
         FROM integration_deliveries d JOIN integration_attempts a ON a.namespace=d.namespace AND a.delivery_id=d.id
         WHERE d.state='queued' AND a.number=1 ORDER BY a.finished_at`,
      ).all();
      expect(rows.results).toEqual(
        [dmReply, digestReply].map((reply) => ({
          next_at: reply + 180_000,
          finished_at: reply,
          code: 'provider_rate_limited',
        })),
      );
      const opened = stage === 'conversations.open'
        ? ['UASSIGNEE', 'UDIGEST1']
        : ['UASSIGNEE', 'DASSIGNEE', 'UDIGEST1', 'DDIGEST1'];
      expect(calls()).toEqual(opened);
      await tick(dmReply + 90_000);
      await tick(digestReply + 90_000);
      expect(calls()).toEqual(opened);
      await tick(dmReply + 180_000);
      expect(calls()).toEqual([...opened, 'UASSIGNEE', 'DASSIGNEE']);
      const delivered = [...opened, 'UASSIGNEE', 'DASSIGNEE', 'UDIGEST1', 'DDIGEST1'];
      await tick(digestReply + 180_000);
      expect(calls()).toEqual(delivered);
      await tick(digestReply + 240_000);
      expect(calls()).toEqual(delivered);
      start += 7 * 86_400_000;
    }
  } finally {
    vi.useRealTimers();
    edge.restore();
  }
});

it('turning off Slack after a leadership post preserves the live claim and the expired attempt in personal history', async () => {
  const edge = channelEdge('TFIXTURE');
  const start = Date.parse('2027-03-01T10:00:00Z');
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(start);
    const { owner, peer } = await setup(edge, true);
    const posts = () => edge.calls.filter((c) => c.method === 'chat.postMessage').map((c) => c.body.channel);
    const reply = Promise.withResolvers<void>();
    edge.beforeCall(async (method) => {
      if (method !== 'chat.postMessage') return;
      edge.postMode(posts().length === 1 ? 'retry' : 'accepted');
      if (posts().length === 2) await reply.promise;
    });
    const pending = tick(start);
    try {
      await vi.waitFor(() => expect(posts()).toHaveLength(2), { timeout: 10000 });
      // Receipts sort by random id within a slot. A is the first actual poster.
      const [first, second] = posts();
      expect(first).not.toBe(second);
      const [a, b] = first === 'DDIGEST1' ? [owner, peer] : [peer, owner];
      const attempts = async () =>
        (
          await env.DB.prepare(
            `SELECT r.id,r.status,d.state,d.attempts,d.claim=a.id claimed,a.finished_at,json_extract(a.outcome,'$.code') code
         FROM leadership_digest_receipts r JOIN integration_deliveries d ON d.namespace=r.workspace_id AND d.id=r.id
         JOIN integration_attempts a ON a.namespace=d.namespace AND a.delivery_id=d.id
         WHERE r.slot='2027-03-01' AND r.channel='slack' ORDER BY r.recipient_id=?,a.number`,
          )
            .bind(b.id)
            .all()
        ).results;
      const live = await attempts();
      expect(live).toMatchObject([
        { status: 'claimed', state: 'queued', code: 'provider_rate_limited' },
        { status: 'claimed', state: 'sending', attempts: 1, claimed: 1, finished_at: null, code: null },
      ]);
      await api(b.cookie, preferences, 'PUT', { email: false, slack: false });
      await tick(start + 30_000);
      expect(await attempts()).toEqual(live);
      for (const elapsed of [70_000, 130_000]) {
        await tick(start + elapsed);
        expect(await attempts()).toMatchObject([
          { status: 'accepted', state: 'accepted', attempts: 2, code: 'provider_rate_limited' },
          { status: 'accepted', state: 'accepted', attempts: 2, code: 'provider_accepted' },
          {
            status: 'uncertain',
            state: 'uncertain',
            attempts: 1,
            claimed: null,
            finished_at: start + 70_000,
            code: 'claim_expired',
          },
        ]);
        expect(await (await api(b.cookie, preferences)).json()).toMatchObject({
          slack: false,
          deliveries: [{ id: live[1].id, channel: 'slack', status: 'uncertain', attempts: 1 }],
        });
        expect(await (await api(a.cookie, preferences)).json()).toMatchObject({ deliveries: [] });
        expect(posts()).toEqual([first, second, first]);
      }
    } finally {
      reply.resolve();
      await pending;
    }
  } finally {
    vi.useRealTimers();
    edge.restore();
  }
});
