import { digestRecipients, effectsAllowed, type DigestRecipient } from '../notifications/digest-repository';
import { initiativeSubscriptions } from '../subscriptions/repository';
export { effectsAllowed };
export type LeadershipChannel = 'email'|'slack';

// Use the same live channel and clock predicates for reservation and admission.
export const eligibleChannels = `SELECT o.id,o.workspace,o.timezone,o.personalTimezone,o.workspaceTimezone,
    o.workingHoursStart,o.workingHoursEnd,o.workingDays,person.email,p.revision,l.slack_user_id slackUserId,c.channel
    FROM (${digestRecipients}) o JOIN operators person ON person.id=o.id
    JOIN leadership_digest_preferences p ON p.operator_id=o.id
    LEFT JOIN vector_slack_member_links l ON l.operator_id=o.id AND l.workspace_id=o.workspace
    CROSS JOIN (SELECT 'email' channel UNION ALL SELECT 'slack') c
    WHERE person.role<>'guest' AND ${effectsAllowed} AND (
      c.channel='email' AND p.email_enabled=1 AND COALESCE((SELECT email_enabled FROM notification_preferences WHERE operator_id=o.id),1)=1
      OR c.channel='slack' AND p.slack_enabled=1 AND l.slack_user_id IS NOT NULL
        AND EXISTS(SELECT 1 FROM vector_slack_installations s WHERE s.workspace_id=o.workspace AND s.enabled=1 AND s.slack_team_id=l.slack_team_id)
    )`;
export async function leadershipRecipient(db: D1Database, id: string, channel: LeadershipChannel) {
  const row = await db.prepare(`SELECT * FROM (${eligibleChannels}) WHERE id=? AND channel=?`)
    .bind(id,channel).first<Omit<DigestRecipient,'workingDays'> & {workingDays:string; email:string; revision:string; slackUserId:string|null}>();
  return row ? {...row,workingDays:JSON.parse(row.workingDays)} : null;
}
/** Unioning source identities deduplicates initiative owners who also subscribe. */
export async function recipientInitiatives(db: D1Database, actor: string, workspace: string) {
  const subscribed = await initiativeSubscriptions(db,actor,workspace);
  return (await db.prepare(`SELECT id,name,status,target_date targetDate,
    (SELECT json_group_array(project_id) FROM (SELECT project_id FROM initiative_projects
      WHERE initiative_id=initiatives.id ORDER BY project_id)) projectIds FROM initiatives
    WHERE workspace_id=? AND (owner_operator_id=? OR id IN(SELECT value FROM json_each(?))) ORDER BY name,id`)
    .bind(workspace,actor,JSON.stringify(subscribed)).all<{id: string; name: string; status: string; targetDate: string|null; projectIds: string}>()).results;
}
