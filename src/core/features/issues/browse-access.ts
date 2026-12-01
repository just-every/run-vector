import {visibleTeam} from '../roles/visibility-sql';
import { IssueAccessError } from "./access";
export async function browseActor(
  db: D1Database,
  actor: string,
  expectedWorkspace?: string,
) {
  const row = await db
    .prepare(
      `SELECT o.workspace_id,w.timezone,o.role,(SELECT json_group_array(id) FROM (SELECT visible.id FROM main.teams visible WHERE visible.workspace_id=o.workspace_id AND ${visibleTeam('o','visible.id')} ORDER BY visible.id)) AS teamScope FROM operators o JOIN workspace_settings w ON w.id=o.workspace_id WHERE o.id=? AND o.removed_at IS NULL`,
    )
    .bind(actor)
    .first<{ workspace_id: string; timezone: string; role:string; teamScope:string }>();
  if (
    !row ||
    (expectedWorkspace !== undefined && row.workspace_id !== expectedWorkspace)
  )
    throw new IssueAccessError(
      "unauthenticated",
      "The operator is no longer active in this workspace. Sign in again.",
      401,
    );
  return row;
}
function workspaceDateFormatter(timezone: string) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return (at: Date | number) => {
    const parts = formatter.formatToParts(at);
    return ["year", "month", "day"]
      .map((type) => parts.find((part) => part.type === type)!.value)
      .join("-");
  };
}
export function workspaceDate(now: Date, timezone: string) {
  return workspaceDateFormatter(timezone)(now);
}
/** Use the first observed local day boundary, including when DST skips midnight. */
export function workspaceDateStart(day: string, timezone: string) {
  const dateAt = workspaceDateFormatter(timezone);
  const utc = Date.parse(day + "T00:00:00Z");
  const margin = 36 * 3_600_000;
  let before = utc - margin, after = utc + margin;
  while (after - before > 1) {
    const instant = Math.floor((before + after) / 2);
    if (dateAt(instant) < day) before = instant;
    else after = instant;
  }
  return new Date(after).toISOString();
}
