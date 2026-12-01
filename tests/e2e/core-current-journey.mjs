import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { beforePrivateNavigation, settleReads } from './collaboration-navigation.mjs';
import { boardApi } from './core-board-support.mjs';
import { publicRequest, withOperatorClient } from './operator-request.mjs';
import { inviteReader } from './role-reader-support.mjs';
import { readLocalD1 } from './local-d1-read.mjs';

const socketPath = '/api/issue-sync';
const row = (page, issue) => page.locator('#issue-row-' + issue.identifier);

async function observeSocket(page) {
  let connected;
  const ready = new Promise(resolve => { connected = resolve; });
  const frames = [];
  const frameTimes = [];
  // Observe the native socket without proxying live frames through Playwright.
  // Retain the client solely to close it in the simulated outage below.
  await page.addInitScript(path => {
    const probe = window.vectorIssueSyncProbe = { socket: null, closeCode: null, offline: false, reconnectAttempts: 0 };
    window.WebSocket = new Proxy(window.WebSocket, {
      construct(NativeSocket, args) {
        if (new URL(args[0], location.href).pathname !== path) return new NativeSocket(...args);
        if (probe.offline) {
          probe.reconnectAttempts++;
          const refused = new EventTarget();
          refused.readyState = NativeSocket.CLOSED;
          queueMicrotask(() => refused.dispatchEvent(new CloseEvent('close', { code: 4001 })));
          return refused;
        }
        const socket = new NativeSocket(...args);
        probe.socket = socket;
        socket.addEventListener('close', event => { probe.closeCode = event.code; });
        return socket;
      },
    });
  }, socketPath);
  page.on('websocket', socket => {
    if (new URL(socket.url()).pathname !== socketPath) return;
    socket.on('framereceived', ({ payload }) => {
      frames.push(payload);
      frameTimes.push(Date.now());
      connected();
    });
  });
  return {
    frames,
    frameTimes,
    ready,
    async disconnect() {
      await page.evaluate(() => {
        const probe = window.vectorIssueSyncProbe;
        probe.offline = true;
        probe.socket.close(4001, 'Transport offline');
      });
      await page.waitForFunction(() => window.vectorIssueSyncProbe.closeCode !== null &&
        window.vectorIssueSyncProbe.reconnectAttempts > 0, null, { timeout: 5000 });
    },
  };
}

async function observeTitle(page, issue, title, inspector) {
  return page.evaluateHandle(({ id, title, inspector }) => ({
    visible: new Promise((resolve, reject) => {
      const observer = new MutationObserver(() => {
        const element = document.getElementById(id);
        if (!element?.textContent.includes(title) || !element.getClientRects().length) return;
        if (inspector && document.getElementById('issue-title')?.textContent !== title) return;
        observer.disconnect();
        window.clearTimeout(deadline);
        resolve(Date.now());
      });
      const deadline = window.setTimeout(() => {
        observer.disconnect();
        reject(new Error('Issue title did not update: ' + title));
      }, 6000);
      observer.observe(document.body, { childList: true, characterData: true, subtree: true });
    }),
  }), { id: 'issue-row-' + issue.identifier, title, inspector });
}

export async function currentJourney(owner, context, base, teamId, evidence, record, { state }) {
  const api = boardApi(context, base);
  const suffix = Date.now().toString(36).toUpperCase().replace(/\d/g, digit => String.fromCharCode(65 + Number(digit)));
  const marker = 'Live Current ' + suffix;
  const upgrade = { Upgrade: 'websocket', Origin: base };
  assert.equal((await publicRequest(base + socketPath, { headers: upgrade })).status, 401);
  assert.equal(await withOperatorClient(context, async client =>
    (await client.get(base + socketPath, { headers: { ...upgrade, Origin: 'https://other.vector.test' } })).status()), 403);

  const member = await inviteReader({ owner, browser: context.browser(), runtime: { base, state, sql: query => readLocalD1(state, query) },
    name: marker + ' Member', email: 'live-sync-' + suffix.toLowerCase() + '@vector.test', role: 'member' });
  const ownerUrl = owner.url();
  try {
    const privateTeam = (await api('/settings/teams', 'POST', {
      name: marker + ' Private', identifierPrefix: 'LS' + suffix.slice(-6), isPrivate: true,
    })).teams.find(team => team.name === marker + ' Private');
    assert.ok(privateTeam);
    const hidden = await api('/intake', 'POST', { title: marker + ' secret', teamId: privateTeam.id });
    let issue = await api('/intake', 'POST', { title: marker + ' visible', teamId });
    // The writer uses its native session and the normal edit endpoint. Keep
    // the measured workspace views in the reader's context alone.
    await beforePrivateNavigation(owner, base + '/docs');
    await owner.goto(base + '/docs');
    const current = member.page;
    const currentUrl = base + '/app/current/' + issue.identifier;
    const surfaces = [
      ['Current', current, currentUrl],
      ['Issues', await member.context.newPage(), base + '/app/issues?q=' + encodeURIComponent(marker)],
      ['Board', await member.context.newPage(), base + '/app/board?team=' + teamId + '&q=' + issue.identifier],
    ];
    await beforePrivateNavigation(current, currentUrl);
    const views = await Promise.all(surfaces.map(async ([name, page, url]) => {
      if (page !== current) page.on('pageerror', error => member.errors.push(error.message));
      const socket = await observeSocket(page);
      await page.goto(url);
      await row(page, issue).waitFor();
      await Promise.race([socket.ready, page.waitForEvent('close', { timeout: 10000 })]);
      await settleReads(page);
      return { name, page, socket, document: await page.evaluate(() => performance.timeOrigin) };
    }));
    const subscriptionOwner = await current.getByRole('group', { name: 'Your issue notifications', exact: true }).elementHandle();
    assert.ok(subscriptionOwner);
    await current.getByRole('heading', { name: issue.title, exact: true }).waitFor();
    const poll = () => current.waitForResponse(response => response.url() === base + '/api/current' && response.status() === 200);
    const update = (updated, title) => api('/issues/' + updated.identifier, 'PATCH', { expectedVersion: updated.version, title });

    await current.bringToFront();
    const baseline = views.map(({ socket }) => socket.frames.length);
    await update(hidden, marker + ' private mutation');
    await (await poll()).finished();
    assert.deepEqual(views.map(({ socket }) => socket.frames.length), baseline, 'No socket signals a private-team edit to a nonmember');
    for (const { page } of views) assert.equal(await row(page, hidden).count(), 0);
    await member.api('/issues/' + hidden.identifier, 'GET', undefined, 404);

    const samples = [];
    const mutationMs = [], frameMs = [];
    for (let n = 0; n < 20; n++) {
      const title = marker + ' update ' + String(n).padStart(2, '0');
      const watchers = await Promise.all(views.map(({ name, page }) => observeTitle(page, issue, title, name === 'Current')));
      const frameCounts = views.map(({ socket }) => socket.frames.length);
      const mutation = await owner.evaluate(async ({ identifier, version, title }) => {
        const started = Date.now();
        const response = await fetch('/api/issues/' + identifier, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ expectedVersion: version, title }),
        });
        return { started, responded: Date.now(), status: response.status, issue: await response.json() };
      }, { identifier: issue.identifier, version: issue.version, title });
      assert.equal(mutation.status, 200);
      issue = mutation.issue;
      const visibleAt = await Promise.all(watchers.map(watcher => watcher.evaluate(state => state.visible)));
      await Promise.all(watchers.map(watcher => watcher.dispose()));
      samples.push(visibleAt.map(at => at - mutation.started));
      mutationMs.push(mutation.responded - mutation.started);
      frameMs.push(views.map(({ socket }, i) => socket.frameTimes[frameCounts[i]] - mutation.started));
      for (const [index, { socket }] of views.entries())
        assert.equal(socket.frames.length, frameCounts[index] + 1, 'The live frame reaches each open surface');
    }
    const p95 = Object.fromEntries(views.map(({ name }, index) => {
      const ordered = samples.map(sample => sample[index]).sort((a, b) => a - b);
      return [name, ordered[Math.ceil(ordered.length * 0.95) - 1]];
    }));
    console.info('[Live sync p95] ' + JSON.stringify(p95));

    // Force an actual reverse transport close and keep the reconnect offline.
    // Commit immediately after a successful Current poll for the longest wait.
    const framesBeforeDisconnect = views[0].socket.frames.length;
    await views[0].socket.disconnect();
    await (await poll()).finished();
    const pollCompletedAt = Date.now();
    const requestStartedAt = Date.now();
    await api('/issues/' + issue.identifier + '/defer', 'POST', {
      expectedVersion: issue.version, returnAt: new Date(Date.now() + 600000).toISOString(), reason: 'Decision after socket disconnect',
    });
    const decisionRespondedAt = Date.now();
    await row(current, issue).waitFor({ state: 'detached', timeout: 5000 });
    const visibleAt = Date.now();
    assert.equal(current.url(), currentUrl);
    assert.ok(await subscriptionOwner.evaluate(node => node.isConnected), 'Selected inspector retains its subscription after its Current row leaves');
    await current.getByRole('heading', { name: issue.title, exact: true }).waitFor();
    const proof = { identifier: issue.identifier, p95, samples, mutationMs, frameMs, pollCompletedAt, requestStartedAt, decisionRespondedAt, visibleAt,
      blockedReconnects: await current.evaluate(() => window.vectorIssueSyncProbe.reconnectAttempts),
      fromDecisionResponseMs: visibleAt - decisionRespondedAt, fromRequestStartMs: visibleAt - requestStartedAt,
      alignmentMs: requestStartedAt - pollCompletedAt };
    await writeFile(evidence + '/current-freshness.json', JSON.stringify(proof, null, 2));
    console.info('[Current freshness] ' + JSON.stringify(proof));
    for (const { page, socket, document } of views) {
      assert.equal(await page.evaluate(() => performance.timeOrigin), document, 'The live view never reloads');
      assert.ok(socket.frames.every(frame => frame === 'refresh'), 'The socket carries no issue fields or identifiers');
    }
    for (const [view, ms] of Object.entries(p95)) assert.ok(ms < 1000, `${view} p95 was ${ms}ms`);
    assert.ok(proof.blockedReconnects > 0, 'Current attempted to reconnect during the transport outage');
    assert.equal(views[0].socket.frames.length, framesBeforeDisconnect, 'Current received no live frame during the outage');
    assert.ok(proof.fromRequestStartMs <= 5000, 'Already-open Current polls the issue change within five seconds while disconnected');
    assert.deepEqual(member.errors, []);

    const signOut = await withOperatorClient(member.context, client =>
      client.post(base + '/auth/signout', { headers: { Origin: base }, data: {}, maxRedirects: 0 }).then(response => response.status()));
    assert.equal(signOut, 204, 'The other session signs out through its native door');
    await Promise.all(views.slice(1).map(({ page }) =>
      page.waitForFunction(() => window.vectorIssueSyncProbe.closeCode === 1008, null, { timeout: 5000 })));
    record('SYNC-001', 'Two native sessions measure 20 socket-driven updates in Current (including its inspector), Issues and Board, reject unauthorized upgrades, conceal private-team changes from the Member, and close the session’s sockets on sign-out.');
    record('CURR-008', 'After a real socket disconnect, already-open Current observes a separate-session intake decision within five seconds, without navigation or reload.');
  } finally {
    await member.context.close();
  }
  await owner.goto(ownerUrl);
  await settleReads(owner);
}
