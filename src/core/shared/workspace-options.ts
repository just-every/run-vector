import { z } from 'zod'
import { roles } from '../features/roles/matrix'

export const workspaceOptionsSchema = z.object({
  labelsPerIssue: z.number(),
  canCreateLabels: z.boolean(),
  savedViewsPerOperator: z.number(),
  bulkEditIssuesPerOperation: z.number(),
  workspace: z.object({ id: z.string(), name: z.string() }),
  operator: z.object({ id: z.string(), role:z.enum(roles) }),
  teams: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      identifierPrefix: z.string(),
      cyclesEnabled: z.boolean(),
      canCreateLabels: z.boolean().default(false),
    }),
  ),
  operators: z.array(z.object({ id: z.string(), name: z.string() })),
  labels: z.array(
    z.object({ id: z.string(), name: z.string(), color: z.string(), teamId: z.string().nullable().optional() }),
  ),
  projects: z.array(
    z.object({ id: z.string(), name: z.string(), lifecycle: z.string() }),
  ),
  milestones: z.array(z.object({ id: z.string(), projectId: z.string(), name: z.string(), completed: z.boolean() })),
  statuses: z.array(
    z.object({
      id: z.string(),
      teamId: z.string(),
      name: z.string(),
      category: z.string(),
      position: z.number(),
    }),
  ),
  cycles: z.array(
    z.object({
      id: z.string(),
      teamId: z.string(),
      name: z.string(),
      startsAt: z.string(),
      endsAt: z.string(),
    }),
  ),
  savedViews: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      isShared: z.boolean(),
      surface: z.string(),
    }),
  ),
})

export type WorkspaceOptions = z.output<typeof workspaceOptionsSchema>

export type LabelOption = WorkspaceOptions['labels'][number]

export function labelsForTeam(labels: LabelOption[], teamId: string | null) {
  return labels.filter(label => !label.teamId || label.teamId === teamId)
}

export function labelOptionName(label: LabelOption, teams: WorkspaceOptions['teams']) {
  const team = label.teamId && teams.find(team => team.id === label.teamId)
  return team ? `${label.name} · ${team.name}` : label.name
}
