import {browseActor,workspaceDate} from '../issues/browse-access';
import {visibilityDatabase} from '../roles/visibility-database';
import {projectFieldVersion} from '../administration/project-fields';
import {projectStatus} from '../projects/status';
import {projectPlacement,initiativePlacement} from './placement';
import type {RoadmapData,RoadmapProject} from './schema';
export async function readRoadmap(source:D1Database,actor:string,now=new Date()):Promise<RoadmapData> {
  const db=visibilityDatabase(source,actor),access=await browseActor(db,actor),today=workspaceDate(now,access.timezone);
  const rows=(await db.prepare(`SELECT p.*,s.id AS status_key,s.name AS status_name,s.category AS status_category,
    s.color AS status_color,s.description AS status_description,s.position AS status_position
    FROM projects p LEFT JOIN project_statuses s ON s.workspace_id=p.workspace_id AND s.id=coalesce(p.status_id,(
      SELECT id FROM project_statuses WHERE workspace_id=p.workspace_id
      AND category=CASE p.lifecycle WHEN 'active' THEN 'started' ELSE p.lifecycle END ORDER BY position,id LIMIT 1
    )) WHERE p.workspace_id=? AND p.archived_at IS NULL ORDER BY p.name,p.id`).bind(access.workspace_id).all<Record<string,unknown>>()).results;
  const labels=(await db.prepare('SELECT id,name FROM labels WHERE workspace_id=? AND projects_enabled=1 ORDER BY name,id').bind(access.workspace_id).all<{id:string;name:string}>()).results;
  const [projectLabels,milestoneRows,revisions]=await Promise.all([
    db.prepare('SELECT project_id AS projectId,label_id AS labelId FROM project_labels ORDER BY label_id').all<{projectId:string;labelId:string}>(),
    db.prepare('SELECT project_id AS projectId,id,name,target_date AS targetDate,completed FROM project_milestones ORDER BY position,id').all<{projectId:string;id:string;name:string;targetDate:string|null;completed:number}>(),
    db.prepare("SELECT project_id AS projectId,count(*) || ':' || coalesce(max(id),'') AS revision FROM project_activity GROUP BY project_id").all<{projectId:string;revision:string}>(),
  ]);
  const projects=await Promise.all(rows.map(async row=>{
    const labelIds=projectLabels.results.filter(l=>l.projectId===row.id).map(l=>l.labelId);
    const milestones=milestoneRows.results.filter(m=>m.projectId===row.id).map(m=>({id:m.id,name:m.name,targetDate:m.targetDate,completed:!!m.completed}));
    const status=projectStatus.parse({id:row.status_key,name:row.status_name,category:row.status_category,
      color:row.status_color,description:row.status_description,position:row.status_position});
    const project={id:row.id,name:row.name,startDate:row.start_date,targetDate:row.target_date,lifecycle:row.lifecycle,status,priority:row.priority,labelIds,
      version:await projectFieldVersion(row,labelIds,revisions.results.find(r=>r.projectId===row.id)?.revision??'0:'),milestones} as Omit<RoadmapProject,'placement'>;
    return {...project,placement:projectPlacement(project,today)};
  }));
  // Guests retain their existing team-scoped project reads. Initiatives are
  // workspace metadata, so their existing Guest exclusion also applies here.
  const nodes=access.role==='guest'?[]:(await db.prepare('SELECT id,name,target_date AS targetDate FROM initiatives WHERE workspace_id=? ORDER BY name,id').bind(access.workspace_id).all<{id:string;name:string;targetDate:string|null}>()).results;
  const links=(await db.prepare('SELECT initiative_id AS initiativeId,project_id AS projectId FROM initiative_projects').all<{initiativeId:string;projectId:string}>()).results;
  const initiatives=nodes.map(node=>{
    const children=projects.filter(p=>links.some(link=>link.initiativeId===node.id && link.projectId===p.id));
    return {id:node.id,name:node.name,projectIds:children.map(p=>p.id),placement:initiativePlacement(children,node.targetDate,today)};
  });
  await browseActor(db,actor,access.workspace_id);
  return {today,timezone:access.timezone,canEdit:['owner','admin','member'].includes(access.role),labels,projects,initiatives};
}
