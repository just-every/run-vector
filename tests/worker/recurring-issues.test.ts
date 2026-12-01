import { expect, it } from 'vitest';
import { scheduled } from '../../src/core/app/scheduled';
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
  const issues = async () => (await json(member.call(`/issues?team=${teamId}&scope=created&q=Weekly%20review%20occurrence`))).issues;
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
