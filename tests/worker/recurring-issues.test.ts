import { expect, it } from 'vitest';
import { scheduled } from '../../src/core/app/scheduled';
import { matchesCadence } from '../../src/core/features/recurring-issues/calendar';
import { runRecurringIssues } from '../../src/core/features/recurring-issues/scheduled';
import { listSeries, saveSeries } from '../../src/core/features/recurring-issues/repository';
import { visibilityDatabase } from '../../src/core/features/roles/visibility-database';
import { createUlid } from '../../src/core/shared/ids';
import { bindings } from './base-auth-fixture';
import { json, refused } from './custom-fields-journey';
import { roleWorkspace } from './role-fixture';

const tick = (at: string) => scheduled({ scheduledTime: Date.parse(at) }, bindings);

it('[AUTO-001] a Member schedules a template, creates one issue per workspace-local slot and skips while the previous issue is open', async () => {
  const workspace = await roleWorkspace();
  const { owner, member, guest } = workspace.people;
  const teamId = workspace.team.id;
  const url = `/settings/teams/${teamId}/recurring-issues`;
  await json(owner.call('/settings','PATCH',{timezone:'America/Los_Angeles'}));
  const { projects } = await json(owner.call('/settings/projects','POST',{name:'Recurring review project',leadOperatorId:owner.id}));
  const project = projects.find((item: {name:string}) => item.name === 'Recurring review project');
  const template = await json(owner.call('/issue-templates','POST',{
    name:'Weekly review template', teamId,
    defaults:{title:'Weekly review occurrence',description:'Review open work.',priority:'high'},
    subissues:[{title:'Collect the review inputs'}],
  }),201);

  const input = {
    name:'Weekly review',templateId:template.id,time:'23:45',
    cadence:{kind:'weekly',weekday:0,interval:1}, assigneeOperatorId:member.id,
    projectId:project.id,dueOffsetDays:2,skipWhileOpen:true,
  };
  await refused(() => guest.call(url,'POST',input),403,'Guest cannot create a recurring series');
  const foreign = (await json(owner.call('/settings/teams','POST',{
    name:'Private recurrence team',identifierPrefix:'PRC',isPrivate:true,
  }))).teams.find((team: {identifierPrefix:string}) => team.identifierPrefix==='PRC');
  await refused(() => member.call(`/settings/teams/${foreign.id}/recurring-issues`,'POST',input),404,'Private team is concealed');
  const series = await json(member.call(url,'POST',input),201);
  const read = async () => (await json(member.call(url))).series.find((item: {id:string}) => item.id === series.id);
  const issues = async () => {
    const query = `/issues?team=${teamId}&q=Weekly%20review%20occurrence`;
    const lists = await Promise.all([json(member.call(query)),json(member.call(query+'&category=completed'))]);
    return lists.flatMap(list=>list.issues);
  };
  const update = (method: 'PUT' | 'PATCH', body: unknown) => member.call(url+'/'+series.id,method,body);

  // The workspace’s Sunday slot runs on Monday in UTC.
  await tick('2030-03-04T07:44:00Z');
  expect(await issues()).toHaveLength(0);
  await tick('2030-03-04T07:45:00Z');
  await tick('2030-03-04T07:45:00Z');
  const first = await issues();
  expect(first).toHaveLength(1);
  const issue = await json(member.call('/issues/'+first[0].identifier));
  expect(issue).toMatchObject({
    title:'Weekly review occurrence', description:'Review open work.', priority:'high',
    team:{id:teamId}, assignee:{id:member.id}, project:{id:project.id}, dueDate:'2030-03-05',
  });
  expect(issue.activity).toEqual(expect.arrayContaining([
    expect.objectContaining({kind:'issue.created',actor:expect.stringMatching(/^Recurring issue automation · Owner: /)}),
  ]));
  expect((await json(member.call('/issues/'+issue.identifier+'/subissues'))).children)
    .toMatchObject([{title:'Collect the review inputs'}]);
  expect(await read()).toMatchObject({lastSlot:'2030-03-03',lastOutcome:'created'});

  // The local time stays fixed when daylight saving starts.
  await tick('2030-03-11T06:44:00Z');
  expect(await read()).toMatchObject({lastSlot:'2030-03-03'});
  await tick('2030-03-11T06:45:00Z');
  expect(await issues()).toHaveLength(1);
  expect(await read()).toMatchObject({lastSlot:'2030-03-10',lastOutcome:'skipped_open'});

  const completed = workspace.team.statuses.find(status => status.category === 'completed')!;
  await json(member.call('/issues/'+issue.identifier,'PATCH',{expectedVersion:issue.version,statusId:completed.id}));
  await tick('2030-03-11T06:46:00Z');
  expect(await issues()).toHaveLength(1);

  const paused = await json(update('PATCH',{action:'pause',expectedVersion:series.version}));
  await refused(() => update('PUT',{...input,expectedVersion:series.version}),409,'Stale edit cannot overwrite a pause');
  const edited = await json(update('PUT',{...input,dueOffsetDays:0,expectedVersion:paused.version}));
  expect(edited).toMatchObject({state:'paused',dueOffsetDays:0});
  await tick('2030-03-18T06:45:00Z');
  expect(await issues()).toHaveLength(1);

  const resumed = await json(update('PATCH',{action:'resume',expectedVersion:edited.version}));
  await tick('2030-03-25T06:45:00Z');
  const all = await issues();
  expect(all).toHaveLength(2);
  expect(all.find((item: {id:string}) => item.id !== issue.id)).toMatchObject({dueDate:'2030-03-24'});
  const ended = await json(update('PATCH',{action:'end',expectedVersion:resumed.version}));
  await refused(() => update('PATCH',{action:'resume',expectedVersion:ended.version}),409,'An ended series cannot resume');
  await tick('2030-04-01T06:45:00Z');
  expect(await read()).toMatchObject({state:'ended',lastSlot:'2030-03-24'});
  expect(await issues()).toHaveLength(2);
}, 90_000);

it('[AUTO-001] overlapping daily slots recheck the previous occurrence before creating an issue', async () => {
  const { team, people: { owner } } = await roleWorkspace();
  await json(owner.call('/settings','PATCH',{timezone:'UTC'}));
  const template = await json(owner.call('/issue-templates','POST',{
    name:'Concurrent daily template', teamId:team.id, defaults:{title:'Concurrent daily occurrence'},
  }),201);
  const url = `/settings/teams/${team.id}/recurring-issues`;
  await json(owner.call(url,'POST',{
    name:'Concurrent daily',templateId:template.id,time:'00:00',cadence:{kind:'daily'},
    projectId:null,assigneeOperatorId:null,dueOffsetDays:null,skipWhileOpen:true,
  }),201);
  const early = new Date('2031-02-01T23:59:00Z');
  const late = new Date('2031-02-02T00:00:00Z');
  await Promise.all([runRecurringIssues(bindings,early),runRecurringIssues(bindings,late)]);
  await runRecurringIssues(bindings,late);
  const list = await json(owner.call(`/issues?team=${team.id}&q=Concurrent%20daily%20occurrence`));
  expect(list.issues).toHaveLength(1);
  expect((await json(owner.call(url))).series[0]).toMatchObject({lastSlot:'2031-02-02'});
}, 90_000);

it('[AUTO-001] a failed occurrence rolls back its issue and stays visible until retried', async () => {
  const { team, people: { owner } } = await roleWorkspace();
  await json(owner.call('/settings','PATCH',{timezone:'UTC'}));
  const template = await json(owner.call('/issue-templates','POST',{
    name:'Retry template',teamId:team.id,defaults:{title:'Retry occurrence'},subissues:[{title:'Retry child'}],
  }),201);
  const url = `/settings/teams/${team.id}/recurring-issues`;
  const series = await json(owner.call(url,'POST',{
    name:'Retry daily',templateId:template.id,time:'12:00',cadence:{kind:'daily'},
    projectId:null,assigneeOperatorId:null,dueOffsetDays:null,skipWhileOpen:false,
  }),201);
  const db = bindings.DB;
  const count = async () => db.prepare('SELECT count(*) n FROM issues WHERE team_id=?').bind(team.id).first<number>('n');
  const read = async () => (await json(owner.call(url))).series.find((item:{id:string})=>item.id===series.id);
  await db.prepare(`CREATE TRIGGER test_recurring_receipt_failure BEFORE UPDATE OF last_slot ON recurring_issue_series
    WHEN OLD.team_id='${team.id}' BEGIN SELECT RAISE(ABORT,'test occurrence receipt failure'); END`).run();
  try {
    await runRecurringIssues(bindings,new Date('2032-04-01T12:00:00Z'));
    expect(await count()).toBe(0);
    expect(await read()).toMatchObject({lastSlot:null,failedSlot:'2032-04-01'});
  } finally {
    await db.prepare('DROP TRIGGER test_recurring_receipt_failure').run();
  }
  await runRecurringIssues(bindings,new Date('2032-04-01T12:01:00Z'));
  expect(await count()).toBe(2);
  expect(await read()).toMatchObject({lastSlot:'2032-04-01',lastOutcome:'created',failedSlot:null});
}, 90_000);

it('[AUTO-001 ROLE-002] series respect private projects and workspace boundaries', async () => {
  const { team, people: { owner, member } } = await roleWorkspace();
  const { teams } = await json(owner.call('/settings/teams','POST',{
    name:'Confidential recurrence team',identifierPrefix:'CONFR',isPrivate:true,
  }));
  const hiddenTeam = teams.find((item: {identifierPrefix:string}) => item.identifierPrefix === 'CONFR');
  const { projects } = await json(owner.call('/settings/projects','POST',{
    name:'Confidential recurrence project',leadOperatorId:owner.id,
  }));
  const project = projects.find((item: {name:string}) => item.name === 'Confidential recurrence project');
  await json(owner.call('/issues','POST',{teamId:hiddenTeam.id,projectId:project.id,title:'Private project issue'}),201);
  const template = await json(owner.call('/issue-templates','POST',{name:'Workspace recurrence template'}),201);
  const input = {
    name:'Project recurrence',templateId:template.id,time:'09:00',cadence:{kind:'daily' as const},
    projectId:project.id,assigneeOperatorId:null,dueOffsetDays:null,skipWhileOpen:false,
  };
  const hiddenUrl = `/settings/teams/${hiddenTeam.id}/recurring-issues`;
  await json(owner.call(hiddenUrl,'POST',input),201);
  await refused(() => member.call(hiddenUrl),404,'Private team series remain hidden');
  const url = `/settings/teams/${team.id}/recurring-issues`;
  const series = await json(owner.call(url,'POST',input),201);
  expect((await json(member.call(url))).series[0]).toMatchObject({id:series.id,projectId:null,projectUnavailable:true});
  expect((await json(owner.call(url))).series[0]).toMatchObject({id:series.id,projectId:project.id,projectUnavailable:false});
  await json(member.call(`${url}/${series.id}`,'PATCH',{action:'pause',expectedVersion:series.version}));

  const now = new Date();
  const [otherWorkspace, otherTeam, otherTemplate] = [createUlid(now),createUlid(now),createUlid(now)];
  const at = now.toISOString();
  const db = bindings.DB;
  await db.batch([
    db.prepare("INSERT INTO workspace_settings(id,name,timezone,created_at,updated_at) VALUES(?,'Other company','UTC',?,?)").bind(otherWorkspace,at,at),
    db.prepare("INSERT INTO teams(id,workspace_id,name,identifier_prefix,created_at,updated_at) VALUES(?,?,'Other team','OTHER',?,?)").bind(otherTeam,otherWorkspace,at,at),
    db.prepare("INSERT INTO issue_templates(id,workspace_id,name,defaults_json,subissues_json,created_at,updated_at) VALUES(?,?,'Other template','{}','[]',?,?)").bind(otherTemplate,otherWorkspace,at,at),
  ]);
  // Native installation admission allows just one workspace per deployment.
  // Check the repository's own scope with two tenants in the fixture database.
  const scoped = visibilityDatabase(db,owner.id);
  await expect(listSeries(scoped,owner.id,otherTeam)).rejects.toMatchObject({status:404});
  await expect(saveSeries(scoped,owner.id,otherTeam,input)).rejects.toMatchObject({status:404});
  await expect(saveSeries(scoped,owner.id,team.id,{...input,templateId:otherTemplate})).rejects.toMatchObject({status:404});
}, 90_000);

it('[AUTO-001] follows weekdays, alternate weeks and month boundaries on the local calendar', () => {
  const anchor = '2030-01-01';
  expect(matchesCadence('2030-02-01',anchor,{kind:'daily'})).toBe(true);
  expect(matchesCadence('2030-02-01',anchor,{kind:'weekdays'})).toBe(true);
  expect(matchesCadence('2030-02-02',anchor,{kind:'weekdays'})).toBe(false);
  const weekly = {kind:'weekly',weekday:1,interval:2} as const;
  expect(['2030-01-07','2030-01-14','2030-01-21'].map(day => matchesCadence(day,anchor,weekly))).toEqual([true,false,true]);
  expect(matchesCadence('2030-02-28',anchor,{kind:'monthly_date',day:31})).toBe(false);
  expect(matchesCadence('2030-03-31',anchor,{kind:'monthly_date',day:31})).toBe(true);
  expect(matchesCadence('2030-02-19',anchor,{kind:'monthly_weekday',weekday:2,ordinal:3})).toBe(true);
  expect(matchesCadence('2030-02-19',anchor,{kind:'monthly_weekday',weekday:2,ordinal:-1})).toBe(false);
  expect(matchesCadence('2030-02-26',anchor,{kind:'monthly_weekday',weekday:2,ordinal:-1})).toBe(true);
  expect(matchesCadence('2030-02-25',anchor,{kind:'monthly_weekday',weekday:1,ordinal:5})).toBe(false);
  expect(matchesCadence('2030-04-29',anchor,{kind:'monthly_weekday',weekday:1,ordinal:5})).toBe(true);
});
