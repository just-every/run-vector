import type { FormEvent } from 'react';
import { useHydrated } from '../../../../app/initial-resources';
import { projectCategories, projectCategoryNames, type ProjectStatus } from '../../../projects/status';
import { AdministrationFeedback } from '../administration-feedback';
import { useAdministrationAction, type AdministrationAction } from '../administration-action';

const path = '/api/settings/project-statuses';

export function WorkspaceProjectStatuses({ statuses, onChanged }: { statuses: ProjectStatus[]; onChanged: () => void }) {
  const action = useAdministrationAction(onChanged);
  const disabled = !useHydrated() || action.pending;

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (await action.run(path, 'POST', Object.fromEntries(new FormData(form)))) form.reset();
  }

  return <section className="administration-panel" aria-labelledby="workspace-project-statuses">
    <h2 id="workspace-project-statuses">Project statuses</h2>
    <form aria-label="Add project status" onSubmit={add}>
      <fieldset disabled={disabled}>
        <label>Category
          <select name="category">
            {projectCategories.map(category => <option key={category} value={category}>{projectCategoryNames[category]}</option>)}
          </select>
        </label>
        <StatusFields />
        <button>Add status</button>
      </fieldset>
    </form>
    <AdministrationFeedback action={action} />
    {projectCategories.map(category => {
      const group = statuses.filter(status => status.category === category);
      return <section key={category} aria-label={projectCategoryNames[category]}>
        <h3>{projectCategoryNames[category]}</h3>
        {group.map((status, index) => <StatusRow key={status.id} status={status} group={group}
          index={index} disabled={disabled} action={action} />)}
      </section>;
    })}
  </section>;
}

function StatusRow({ status, group, index, disabled, action }: {
  status: ProjectStatus;
  group: ProjectStatus[];
  index: number;
  disabled: boolean;
  action: AdministrationAction;
}) {
  const endpoint = path + '/' + status.id;
  const move = (direction: 'up' | 'down') => void action.run(endpoint + '/order', 'PUT', { direction });
  function submit(method: 'PATCH' | 'DELETE', event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void action.run(endpoint, method, Object.fromEntries(new FormData(event.currentTarget)));
  }
  return <details>
    <summary>{status.name}</summary>
    <form aria-label={'Edit status ' + status.name} onSubmit={event => submit('PATCH', event)}>
      <fieldset disabled={disabled}>
        <StatusFields key={JSON.stringify([status.name, status.color, status.description])} status={status} />
        <div className="admin-actions">
          <button>Save status</button>
          <button type="button" disabled={index === 0} onClick={() => move('up')}>Move up</button>
          <button type="button" disabled={index === group.length - 1} onClick={() => move('down')}>Move down</button>
        </div>
      </fieldset>
    </form>
    {group.length > 1 && <form aria-label={'Remove status ' + status.name} onSubmit={event => submit('DELETE', event)}>
      <fieldset disabled={disabled}>
        <label>Move projects to
          <select name="destinationStatusId" defaultValue="" required>
            <option value="">Choose a status</option>
            {group.filter(destination => destination.id !== status.id).map(destination =>
              <option key={destination.id} value={destination.id}>{destination.name}</option>)}
          </select>
        </label>
        <button>Remove status</button>
      </fieldset>
    </form>}
  </details>;
}

function StatusFields({ status }: { status?: ProjectStatus }) {
  return <>
    <label>Status name<input name="name" defaultValue={status?.name} required maxLength={120} /></label>
    <label>Color<input name="color" type="color" defaultValue={status?.color ?? '#64748b'} /></label>
    <label>Description<textarea name="description" defaultValue={status?.description} maxLength={1000} rows={2} /></label>
  </>;
}
