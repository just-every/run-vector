import assert from 'node:assert/strict';
import { beforePrivateNavigation, settleReads } from './collaboration-navigation.mjs';

export async function issueRecoveryJourney({ page, context, base, teamId, started, sql, record }) {
  const originalViewport = page.viewportSize();
  const request = (path, method = 'GET', data) => context.request.fetch(base + path, {
    method, headers: { Origin: base }, ...(data === undefined ? {} : { data }),
  });
  const read = async (path, method, data, status = 200) => {
    const response = await request('/api' + path, method, data);
    assert.equal(response.status(), status, `${method ?? 'GET'} ${path}: ${await response.text()}`);
    return response.json();
  };
  const go = async path => {
    await beforePrivateNavigation(page, base + path);
    await page.goto(base + path);
  };

  try {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
      const create = title => read('/issues', 'POST', { teamId, title, statusId: started }, 201);
      const parent = await create(`Parent of report ${width}`);
      const blocked = await create(`Blocked by report ${width}`);
      const original = await create(`Recoverable report file ${width}`);
      const issue = '/issues/' + original.identifier;
      const details = () => read(issue);
      const open = async () => {
        await go('/app' + issue);
        await page.getByRole('heading', { name: original.title, exact: true }).waitFor();
      };
      await read(issue + '/parent', 'PATCH', { expectedVersion: original.version, parentIdentifier: parent.identifier });
      await read(issue + '/dependencies', 'POST', {
        expectedVersion: (await details()).version, relatedVersion: blocked.version,
        relatedIdentifier: blocked.identifier, direction: 'blocks',
      });
      const comment = await read(issue + '/comments', 'POST', { body: 'The report opens as expected.' }, 201);
      await read(issue + '/comments', 'POST', { body: 'Confirmed with the attached output.', parentId: comment.id }, 201);
      await open();
      const attachment = `Report output ${width}.txt`;
      const contents = `Output bytes retained at ${width}px.`;
      await page.getByLabel('Attach a file', { exact: true }).setInputFiles({
        name: attachment, mimeType: 'text/plain', buffer: Buffer.from(contents),
      });
      await page.getByRole('link', { name: attachment, exact: true }).waitFor();
      const filePath = await page.getByRole('link', { name: attachment, exact: true }).getAttribute('href');
      const expectedDiscussion = (await read(issue + '/discussion')).comments;
      await settleReads(page);

      const search = async visible => {
        await go('/app/search');
        await page.getByRole('searchbox', { name: 'Search workspace' }).fill(original.identifier);
        if (visible) await page.getByRole('link', { name: new RegExp(original.title) }).waitFor();
        else await page.getByRole('heading', { name: 'No results', exact: true }).waitFor();
      };
      const current = async visible => {
        await go('/app/current');
        const now = page.getByRole('region', { name: 'Now', exact: true });
        await now.waitFor();
        await now.locator('#issue-row-' + original.identifier).waitFor({ state: visible ? 'visible' : 'detached' });
      };
      const trash = async () => {
        await page.getByRole('button', { name: 'Delete issue', exact: true }).click();
        const response = page.waitForResponse(r => r.url() === base + '/api' + issue + '/trash' && r.request().method() === 'POST');
        await page.getByRole('button', { name: 'Confirm deletion', exact: true }).click();
        const deleted = await response;
        assert.equal(deleted.status(), 200, await deleted.text());
        return deleted.json();
      };
      const restored = async count => {
        await open();
        const data = await details();
        assert.equal(data.id, original.id);
        assert.equal(data.identifier, original.identifier);
        assert.equal(data.parent.identifier, parent.identifier);
        assert.ok(data.dependencies.some(link => link.identifier === blocked.identifier && link.direction === 'blocks'));
        assert.equal(data.activity.filter(a => a.kind === 'issue.restored').length, count);
        assert.deepEqual((await read(issue + '/discussion')).comments, expectedDiscussion);
        await page.locator('summary').filter({ hasText: /^Files · 1$/ }).click();
        await page.getByRole('link', { name: attachment, exact: true }).waitFor();
        await page.getByText('The report opens as expected.', { exact: true }).waitFor();
        await page.getByText('Confirmed with the attached output.', { exact: true }).waitFor();
        const file = await request(filePath);
        assert.equal(file.status(), 200);
        assert.equal(await file.text(), contents);
      };

      await search(true);
      await current(true);
      await page.locator('#issue-row-' + original.identifier).click();
      await page.getByRole('heading', { name: original.title, exact: true }).waitFor();
      await trash();
      await page.locator('#issue-row-' + original.identifier).waitFor({ state: 'detached' });
      const undo = page.getByRole('region', { name: 'Issue Undo', exact: true });
      await undo.getByRole('button', { name: 'Undo', exact: true }).waitFor();
      const reversal = page.waitForResponse(r => r.url().endsWith('/api/issues/undo'));
      if (width === 1440) await undo.getByRole('button', { name: 'Undo', exact: true }).click();
      else await page.keyboard.press('Control+z');
      assert.equal((await reversal).status(), 200);
      await restored(1);

      await trash();
      await search(false);
      await current(false);
      assert.equal((await request('/api' + issue)).status(), 410);
      assert.equal((await request(filePath)).status(), 404);
      await go('/app' + issue);
      await page.getByText('This issue is in Recently deleted.', { exact: true }).waitFor();
      await page.getByRole('link', { name: 'Open Recently deleted', exact: true }).waitFor();
      await go('/app/settings');
      await page.getByRole('link', { name: 'Recently deleted', exact: true }).first().click();
      await page.getByRole('heading', { name: 'Recently deleted', exact: true }).waitFor();
      await settleReads(page);
      await page.reload();
      await page.getByRole('button', { name: `Restore ${original.identifier}` }).click();
      await page.getByRole('status').getByRole('link', { name: original.identifier, exact: true }).waitFor();
      await restored(2);
      await search(true);
      await current(true);

      await open();
      const { purgeAt } = await trash();
      await settleReads(page);
      const scheduled = async time => {
        const response = await request('/cdn-cgi/local/scheduled?cron=*%20*%20*%20*%20*&time=' + time);
        assert.equal(response.status(), 200, await response.text());
      };
      const expiry = Date.parse(purgeAt);
      await scheduled(expiry - 1);
      assert.equal((await request('/api' + issue)).status(), 410);
      await scheduled(expiry);
      await scheduled(expiry + 1);
      assert.equal((await request('/api' + issue)).status(), 404);
      assert.deepEqual(sql(`SELECT action FROM audit_records WHERE subject_id='${original.id}' AND action='issue.purged'`), [{ action: 'issue.purged' }]);
      assert.equal(sql(`SELECT COUNT(*) AS n FROM issue_deletions WHERE issue_id='${original.id}'`)[0].n, 1);
      assert.equal(sql(`SELECT COUNT(*) AS n FROM detached_file_removals WHERE issue_id='${original.id}' AND removal_confirmed_at IS NOT NULL`)[0].n, 1);
      const next = await create(`Issue after retention ${width}`);
      assert.ok(Number(next.identifier.split('-').at(-1)) > Number(original.identifier.split('-').at(-1)));
      record('ISSUE-020', `${width}px: a Member deletes from Current, undoes, restores from Settings after reload, and finds the same ID, thread, file and relations. The scheduled Worker purges the expired issue once and its number stays reserved.`);
    }
  } finally {
    if (originalViewport) await page.setViewportSize(originalViewport);
  }
}
