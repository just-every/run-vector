import { reminderCalendar } from '../../../due-reminders/calendar';
import { aliasKey } from '../../aliases/identity';
import { add, date, text, time, type ImportState, type Person, type Project } from './catalogue';
import { gid, list, object, type SourceRecord } from './source';

type Task = { row: SourceRecord; id: string; identifier: string; project: Project };
const sourceKey = (id: string) => 'ASANA-' + id;

function taskProjects(row: SourceRecord) {
  // Asana exposes each placement twice. Match occurrences across the two
  // representations, retaining duplicates within either one for reconciliation.
  const links = list(row, 'projects').map(gid);
  const unmatched = new Map<string | undefined, number>();
  for (const link of links) unmatched.set(link, (unmatched.get(link) ?? 0) + 1);
  for (const membership of list(row, 'memberships')) {
    const link = gid(object(membership)?.project);
    const count = unmatched.get(link) ?? 0;
    if (count) unmatched.set(link, count - 1);
    else links.push(link);
  }
  return links;
}
function taskReason(row: SourceRecord, projects: Map<string, Project>, links: (string | undefined)[]) {
  if (row.resource_subtype !== 'default_task') return 'task_subtype_cannot_be_preserved';
  if (!links.length || links.some(link => !link || !projects.has(link))) return 'task_has_unverified_project_visibility';
  if (!text(row.name, 500, true) || row.notes != null && text(row.notes, 100000) === undefined)
    return 'title_or_notes_outside_vector_bounds';
  if (typeof row.completed !== 'boolean' || !time(row.created_at) || !time(row.modified_at) ||
      time(row.modified_at)! < time(row.created_at)!) return 'invalid_or_missing_task_state_or_timestamps';
  return undefined;
}

function taskDate(state: ImportState, row: SourceRecord, kind: 'due' | 'start') {
  const dayField = kind + '_on', timeField = kind + '_at';
  const day = date(row[dayField]), instant = time(row[timeField]);
  if (row[dayField] != null && !day) state.report.difference('tasks', row.gid, dayField, 'invalid_date');
  if (row[timeField] == null) return day;
  state.report.difference('tasks', row.gid, timeField, !instant ? 'invalid_timestamp' :
    day ? 'explicit_calendar_date_kept' : 'kept_workspace_calendar_date_without_time');
  return day ?? (instant ? reminderCalendar(new Date(instant), state.destination.timezone).date : null);
}

export function planTasks(state: ImportState, rows: SourceRecord[], projects: Map<string, Project>, people: Map<string, Person>) {
  const { actor, report, writes, at, id, source } = state;
  const tasks = new Map<string, Task>();
  const numbers = new Map<string, number>();
  const seen = new Set<string>();
  let hasAliases = false;
  const fullSource = 'vector-import:' + source;
  for (const row of rows) {
    const links = taskProjects(row);
    const reason = seen.has(row.gid) ? 'duplicate_resource' : taskReason(row, projects, links);
    seen.add(row.gid);
    report.record('tasks', row.gid, reason);
    report.unknown('tasks', row.gid, row, 'gid resource_type resource_subtype workspace name notes assignee completed completed_at created_at modified_at start_on due_on start_at due_at permalink_url projects memberships parent dependencies followers stories attachments tags custom_fields', reason);
    const seenLinks = new Set<string | undefined>();
    for (const [index, link] of links.entries()) {
      report.record('taskProjects', row.gid + ':' + (link ?? 'unknown'),
        reason ? 'task_not_carried' : seenLinks.has(link) ? 'duplicate_placement' : index ? 'vector_has_one_project_per_issue' : undefined);
      seenLinks.add(link);
    }
    for (const [index, membership] of list(row, 'memberships').entries()) {
      const section = object(membership)?.section;
      if (section) report.record('sectionPlacements', row.gid + ':' + (gid(section) ?? index + 1),
        reason ? 'task_not_carried' : 'project_section_has_no_equivalent');
    }
    if (reason) {
      for (const [field, entity] of [['followers','followers'], ['stories','stories'], ['attachments','attachments'],
        ['dependencies','dependencies'], ['tags','taskTags'], ['custom_fields','taskCustomFields']] as const) {
        for (const [index, entry] of list(row, field).entries()) {
          const kind = field === 'stories' && object(entry)?.resource_subtype === 'comment_added' ? 'comments' : entity;
          report.record(kind, row.gid + ':' + (gid(entry) ?? index + 1), 'task_not_carried');
        }
      }
      if (row.parent) report.record('parents', row.gid, 'task_not_carried');
      continue;
    }
    const project = projects.get(links[0]!)!;
    const { team } = project;
    const sequence = (numbers.get(team.id) ?? 0) + 1;
    numbers.set(team.id, sequence);
    const issue = id('issue', row.gid), identifier = team.prefix + '-' + sequence;
    tasks.set(row.gid, { id: issue, identifier, project, row });
    const assigneeId = gid(row.assignee);
    const assignee = assigneeId ? people.get(assigneeId)?.id ?? null : null;
    const created = time(row.created_at)!, modified = time(row.modified_at)!;
    const completedAt = row.completed === true ? time(row.completed_at) ?? modified : null;
    const start = taskDate(state, row, 'start'), due = taskDate(state, row, 'due');
    const datesConsistent = !start || !due || start <= due;
    if (row.assignee && !assignee) report.difference('tasks', row.gid, 'assignee', 'person_not_carried');
    if (row.completed === true && !time(row.completed_at)) report.difference('tasks', row.gid, 'completed_at', 'used_modified_time');
    if (row.completed === false && row.completed_at) report.difference('tasks', row.gid, 'completed_at', 'task_is_currently_incomplete');
    if (!datesConsistent) report.difference('tasks', row.gid, row.start_on ? 'start_on' : 'start_at', 'start_after_due_date');
    report.missing('tasks', row, 'notes assignee followers stories attachments dependencies tags custom_fields parent memberships projects start_on start_at due_on due_at');
    const status = row.completed ? 'completed' : 'unstarted';
    add(writes, 'issues', 'id,identifier,origin_prefix,sequence_number,team_id,title,description,status_id,priority,assignee_operator_id,project_id,start_date,due_date,completed_at,created_at,updated_at',
      issue, identifier, team.prefix, sequence, team.id, String(row.name), String(row.notes ?? ''), team.statuses[status],
      'none', assignee, project.id, datesConsistent ? start : null, due, completedAt, created, modified);
    const key = sourceKey(row.gid);
    add(writes, 'issue_activity', 'id,issue_id,actor_operator_id,kind,next_value_json,created_at,updated_at',
      id('activity', row.gid), issue, actor.id, 'issue.imported',
      JSON.stringify({ source, sourceId: row.gid, sourceKey: key, runId: id('run', source), statusCategory: status }), at, at);
    for (const value of [key, row.gid]) {
      hasAliases = true;
      add(writes, 'issue_aliases', 'workspace_id,source,source_key,prefix,issue_id', actor.workspace, fullSource, value, 'ASANA', issue);
    }
    if (row.permalink_url && (typeof row.permalink_url !== 'string' || aliasKey(row.permalink_url) !== key))
      report.difference('tasks', row.gid, 'permalink_url', 'unsupported_asana_task_permalink');
    if (assignee && due && !row.completed) {
      for (const kind of ['due_today', 'overdue'])
        add(writes, 'due_reminder_suppressions', 'issue_id,due_date,kind,operator_id,created_at', issue, due, kind, assignee, at);
    }
    taskDiscussion(state, row, issue, people);
    for (const [field, entity] of [['tags','taskTags'], ['custom_fields','taskCustomFields']] as const)
      for (const [index, entry] of list(row, field).entries())
        report.record(entity, row.gid + ':' + (gid(entry) ?? index + 1), 'no_approved_vector_field_mapping');
  }
  if (hasAliases) add(writes, 'issue_alias_prefixes', 'workspace_id,prefix,active', actor.workspace, 'ASANA', 1);

  for (const [team, last] of numbers)
    add(writes, 'team_issue_sequences', 'team_id,last_sequence,updated_at', team, last, at);
  planRelations(state, tasks);
  return tasks;
}

function taskDiscussion(state: ImportState, row: SourceRecord, issue: string, people: Map<string, Person>) {
  const { report, id, writes, at, actor } = state;
  const follows = new Set<string>();
  for (const [index, value] of list(row, 'followers').entries()) {
    const user = gid(value), follower = user ? people.get(user) : undefined;
    const reason = !follower ? 'person_not_carried' : follows.has(follower.id) ? 'duplicate_subscription' : undefined;
    report.record('followers', row.gid + ':' + (user ?? index + 1), reason);
    if (reason || !follower) continue;
    follows.add(follower.id);
    add(writes, 'issue_followers', 'issue_id,operator_id,created_at', issue, follower.id, at);
  }
  const comments = new Set<string>();
  for (const [index, value] of list(row, 'stories').entries()) {
    const story = object(value), storyGid = gid(value), sourceId = row.gid + ':' + (storyGid ?? index + 1);
    if (story?.resource_subtype !== 'comment_added') {
      report.record('stories', sourceId, 'system_history_has_no_equivalent');
      continue;
    }
    const createdAt = time(story.created_at), body = text(story.text, 100000, true);
    const author = text(object(story.created_by)?.name, 200, true);
    const reason = !storyGid || !createdAt || !body || !author ? 'comment_missing_id_time_text_or_author'
      : comments.has(storyGid) ? 'duplicate_comment' : undefined;
    report.record('comments', sourceId, reason);
    if (reason || !storyGid || !createdAt || !body || !author) continue;
    comments.add(storyGid);
    const edited = story.is_edited === true ? time(story.modified_at) : null;
    if (story.is_edited === true && !edited) report.difference('comments', sourceId, 'is_edited', 'edit_time_not_exported');
    add(writes, 'issue_comments', 'id,issue_id,actor_operator_id,body,imported_author_name,created_at,updated_at,edited_at',
      id('comment', sourceId), issue, actor.id, body, author, createdAt, edited ?? createdAt, edited);
    report.unknown('comments', sourceId, story, 'gid resource_type resource_subtype created_at created_by text is_edited modified_at');
  }
  for (const [index, value] of list(row, 'attachments').entries())
    report.record('attachments', row.gid + ':' + (gid(value) ?? index + 1), 'resource_export_has_no_attachment_bytes_or_durable_url');
}

function planRelations(state: ImportState, tasks: Map<string, Task>) {
  const { report, writes } = state;
  const parents = new Map<string, Set<string>>();
  const dependencies = new Map<string, Set<string>>();
  function edge(graph: Map<string, Set<string>>, entity: string, task: Task, value: unknown, index = 0) {
    const targetGid = gid(value), target = targetGid && tasks.get(targetGid);
    const sourceId = task.row.gid + ':' + (targetGid ?? index + 1);
    const current = graph.get(task.id) ?? new Set<string>();
    const reason = !target ? 'related_task_not_carried' : current.has(target.id) ? 'duplicate_relationship'
      : reaches(graph, target.id, task.id) ? 'relationship_would_create_cycle' : undefined;
    report.record(entity, sourceId, reason);
    if (reason || !target) return;
    current.add(target.id);
    graph.set(task.id, current);
    const createdAt = time(task.row.created_at)!;
    if (entity === 'parents')
      add(writes, 'issue_parents', 'issue_id,parent_issue_id,created_at', task.id, target.id, createdAt);
    else
      add(writes, 'issue_dependencies', 'blocked_issue_id,blocking_issue_id,created_at', task.id, target.id, createdAt);
  }
  for (const task of tasks.values()) {
    if (task.row.parent) edge(parents, 'parents', task, task.row.parent);
    for (const [index, dependency] of list(task.row, 'dependencies').entries())
      edge(dependencies, 'dependencies', task, dependency, index);
  }
}
function reaches(graph: Map<string, Set<string>>, start: string, goal: string) {
  const seen = new Set<string>();
  const remaining = [start];
  while (remaining.length) {
    const next = remaining.pop()!;
    if (next === goal) return true;
    if (seen.has(next)) continue;
    seen.add(next);
    for (const edge of graph.get(next) ?? []) remaining.push(edge);
  }
  return false;
}
