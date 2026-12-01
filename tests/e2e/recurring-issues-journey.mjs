import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { beforePrivateNavigation } from './collaboration-navigation.mjs';
import { withOperatorClient } from './operator-request.mjs';

export async function recurringIssuesJourney({page:owner,peer:page,memberId,project,runtime}) {
  const base = runtime.base;
  const api = (actor,path,method='GET',data) => withOperatorClient(actor.context(),async client => {
    const response = await client.fetch(base+'/api'+path,{method,headers:{Origin:base},...(data===undefined?{}:{data})});
    assert.ok(response.ok(),method+' '+path+' '+response.status());
    return response.json();
  });
  const {teams} = await api(owner,'/settings/teams','POST',{name:'Public recurring work',identifierPrefix:'RECUR'});
  const team = teams.find(team=>team.identifierPrefix==='RECUR');
  assert.ok(!team.members.some(member=>member.operatorId===memberId));
  const template = await api(owner,'/issue-templates','POST',{
    name:'Weekly review template',teamId:team.id,defaults:{title:'Review open work'},
  });
  const replacement = await api(owner,'/issue-templates','POST',{
    name:'Updated review template',teamId:team.id,defaults:{title:'Review pending work',assigneeOperatorId:null,projectId:null},
  });
  const url = base+'/app/settings/teams/'+team.id+'/planning';
  await beforePrivateNavigation(page,base+'/app/settings/teams');
  await page.goto(base+'/app/settings/teams');
  await page.getByRole('link',{name:team.name,exact:true}).click();
  await expect(page).toHaveURL(url);
  const panel = page.getByRole('region',{name:'Recurring issues',exact:true});
  await panel.getByRole('button',{name:'New recurring issue',exact:true}).click();
  const form = panel.getByRole('form',{name:'Recurring issue schedule'});
  await form.getByLabel('Series name').fill('Weekly review');
  await form.getByLabel('Issue template').selectOption(template.id);
  await form.getByLabel('Day of week').selectOption('3');
  await form.getByLabel('Local time').fill('14:30');
  await form.getByLabel('Assignee').selectOption(memberId);
  await form.getByLabel('Project').selectOption(project.id);
  await form.getByLabel('Due in (days)').fill('2');
  await form.getByLabel('Skip while the previous issue is open').check();
  await form.getByRole('button',{name:'Save schedule'}).click();
  const row = panel.getByRole('listitem').filter({hasText:'Weekly review'});
  await expect(row).toContainText('Weekly on Wednesday at 14:30');
  await page.reload();

  await row.getByRole('button',{name:'Edit Weekly review'}).click();
  await expect(form.getByLabel('Issue template')).toHaveValue(template.id);
  await expect(form.getByLabel('Assignee')).toHaveValue(memberId);
  await expect(form.getByLabel('Project')).toHaveValue(project.id);
  await expect(form.getByLabel('Due in (days)')).toHaveValue('2');
  await expect(form.getByLabel('Skip while the previous issue is open')).toBeChecked();
  await form.getByLabel('Issue template').selectOption(replacement.id);
  await expect(form.getByLabel('Assignee')).toHaveValue(memberId);
  await expect(form.getByLabel('Project')).toHaveValue(project.id);
  await form.getByLabel('Repeat every (weeks)').fill('2');
  await form.getByRole('button',{name:'Save schedule'}).click();
  await expect(row).toContainText('Every 2 weeks on Wednesday');
  await row.getByRole('button',{name:'Pause Weekly review'}).click();
  await expect(row.getByRole('button',{name:'Resume Weekly review'})).toBeVisible();
  await row.getByRole('button',{name:'Resume Weekly review'}).click();
  await expect(row.getByRole('button',{name:'Pause Weekly review'})).toBeVisible();
  await row.getByRole('button',{name:'End Weekly review'}).click();
  await row.getByRole('button',{name:'Confirm end'}).click();
  await expect(row).toContainText('Ended');
  const saved = (await api(page,'/settings/teams/'+team.id+'/recurring-issues')).series[0];
  assert.equal(saved.state,'ended');
  assert.equal(saved.templateId,replacement.id);
}
