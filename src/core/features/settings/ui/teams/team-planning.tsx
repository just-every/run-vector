import type { Administration } from '../../../administration/schema';
import { RecurringIssueSettings } from '../../../recurring-issues/controls';
import { IssueTemplateSettings } from '../../../issue-templates/controls';
import { teamAccess } from '../team-access';
import { TeamAutoAdd } from './team-auto-add';
import { TeamCyclesSwitch } from './team-cycles-switch';
import { TeamSchedule } from './team-schedule';
import { TeamWhoManages } from './team-who-manages';

/**
 * Planning: whether the team uses cycles, the automatic schedule, the two auto-add rules, the issue templates and who manages them. The schedule follows who may plan
 * (`cycles.schedule`); the auto-add rules are saved through the team-settings door, so they are controls for whoever
 * that door admits.
 */
export function TeamPlanning({ data, team }: { data: Administration; team: Administration['teams'][number] }) {
  const access = teamAccess(data, team);
  const open = !team.archivedAt;
  return <div className="team-planning">
    {access.opens && <>
      <TeamCyclesSwitch team={team} editable={access.settings && open} />
      {team.cyclesEnabled && <TeamSchedule data={data} team={team} editable={access.planning && open} />}
      <TeamAutoAdd team={team} editable={access.settings && open} />
      {open && <IssueTemplateSettings teamId={team.id} />}
    </>}
    {access.recurringIssues && <RecurringIssueSettings key={team.id} teamId={team.id} archived={!open} />}
    {access.opens && <TeamWhoManages data={data} team={team} />}
  </div>;
}
