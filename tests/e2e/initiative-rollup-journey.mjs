import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { navigate } from './collaboration-navigation.mjs';

export async function initiativeRollupJourney({page,base,root,child,projects,team,call,capture}) {
  const [delayed,steady,unreported]=projects;
  const projectPath=project=>'/projects/'+project.id;
  const initiativeUrl=base+'/app/initiatives/'+root.id;
  const management=page.getByRole('form',{name:'Edit project '+delayed.name,exact:true});
  const hierarchy=page.getByRole('region',{name:'Nested initiative projects',exact:true});
  const rows=hierarchy.getByRole('region',{name:'Initiative '+child.name,exact:true}).getByRole('listitem');
  const row=project=>rows.filter({has:page.getByRole('link',{name:project.name,exact:true})});
  const fact=(project,label)=>row(project).locator('dl > div').filter({has:page.getByText(label,{exact:true})}).locator('dd');
  const totals=hierarchy.locator('dl[aria-label="Project lifecycle totals"]');
  const total=label=>totals.locator('div').filter({has:page.getByText(label,{exact:true})}).locator('dd');

  await call('/settings'+projectPath(delayed),'PATCH',{lifecycle:'active',targetDate:'2000-02-25'});
  await call('/settings'+projectPath(steady),'PATCH',{lifecycle:'active',targetDate:'2099-01-01'});
  await call('/issues','POST',{teamId:team.id,projectId:delayed.id,
    statusId:team.statuses.find(status=>status.category==='completed').id,title:'Confirm release follow-up'},201);

  async function post(project,status,text) {
    await navigate(page,base+'/app'+projectPath(project));
    await page.getByText('Post an update',{exact:true}).click();
    const form=page.getByRole('form',{name:'Post project update'});
    await form.getByLabel('Update status',{exact:true}).selectOption(status);
    await form.getByLabel('Update',{exact:true}).fill(text);
    const posted=page.waitForResponse(response=>response.request().method()==='POST'
      && new URL(response.url()).pathname==='/api'+projectPath(project)+'/updates');
    await form.getByRole('button',{name:'Post update',exact:true}).click();
    assert.equal((await posted).status(),201);
    const latest=page.getByRole('article',{name:'Latest project update'});
    await expect(latest).toHaveCount(1);
    await expect(latest).toContainText(text);
  }

  async function editDelayed(change) {
    await navigate(page,base+'/app'+projectPath(delayed));
    await page.getByText('Manage '+delayed.name,{exact:true}).click();
    await change(management);
    const saved=page.waitForResponse(response=>response.request().method()==='PATCH'
      && new URL(response.url()).pathname==='/api/settings'+projectPath(delayed));
    await management.getByRole('button',{name:'Save project',exact:true}).click();
    assert.equal((await saved).status(),200);
    await navigate(page,initiativeUrl);
  }

  await post(delayed,'on-track','Initial delivery plan');
  await post(steady,'at-risk','Waiting for customer confirmation');
  await navigate(page,initiativeUrl);
  await expect(rows.getByRole('link')).toHaveText([steady.name,delayed.name,unreported.name]);
  await expect(fact(steady,'Latest update')).toContainText('At risk');
  await expect(fact(steady,'Computed health')).toHaveText('On track');
  await expect(fact(unreported,'Latest update')).toHaveText('No update');
  await expect(total('Active')).toHaveText('2');
  await expect(total('Planned')).toHaveText('1');

  await post(delayed,'off-track','Revised risk assessment');
  await editDelayed(form=>form.getByLabel('Project target date',{exact:true}).fill('2000-03-01'));
  await expect(rows.getByRole('link')).toHaveText([delayed.name,steady.name,unreported.name]);
  await expect(fact(delayed,'Latest update')).toContainText('Off track');
  await expect(fact(delayed,'Computed health')).toHaveText('At risk');
  await expect(fact(delayed,'Progress')).toContainText('50%');
  await expect(fact(delayed,'Target date').locator('time')).toHaveAttribute('datetime','2000-03-01');
  await expect(fact(delayed,'Target slip')).toHaveText('5 days');
  await expect(fact(steady,'Target slip')).toHaveText('No slip');
  await capture('initiative-project-slip');

  await editDelayed(form=>form.locator('select[name="lifecycle"]').selectOption('paused'));
  await expect(row(delayed)).toContainText('Paused');
  await expect(fact(delayed,'Latest update')).toContainText('Off track');
  await expect(fact(delayed,'Target date').locator('time')).toHaveAttribute('datetime','2000-03-01');
  await expect(fact(delayed,'Computed health')).toHaveCount(0);
  await expect(fact(delayed,'Target slip')).toHaveCount(0);
  await expect(fact(steady,'Computed health')).toHaveText('On track');
  await expect(total('Active')).toHaveText('1');
  await expect(total('Paused')).toHaveText('1');
  await capture('initiative-project-paused');
}
