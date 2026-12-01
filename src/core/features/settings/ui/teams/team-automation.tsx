import {TeamSla} from '../../../slas/panel';
import {teamAccess} from '../team-access';
import type { Administration } from '../../../administration/schema';
import { TeamRequestForms } from '../../../request-forms/ui/team-request-forms';
import { TeamEmailIntake } from '../../../email-intake/ui/team-email-intake';
import { TeamHousekeeping } from '../../../housekeeping/panel';
import { GitRules } from './git-rules';

/**
 * Automation: auto-close and auto-archive (Owners and Admins, C3), Git rules and email intake (whoever may change the
 * team's settings). Intake is read only when this tab opens.
 */
export function TeamAutomation({ data, team }: { data: Administration; team: Administration['teams'][number] }) {
  const leads = data.viewer.role === 'owner' || data.viewer.role === 'admin';
  return <div className="team-automation">
    {leads && !team.archivedAt && <TeamHousekeeping data={data} team={team} />}
    {!team.archivedAt && teamAccess(data,team).settings && <TeamSla data={data} team={team}/>}
    {!team.archivedAt && <GitRules teamId={team.id} />}
    {!team.archivedAt && teamAccess(data, team).settings && <TeamRequestForms key={team.id} teamId={team.id} />}
    <TeamEmailIntake teamId={team.id} teamName={team.name} archived={team.archivedAt !== null} />
  </div>;
}
