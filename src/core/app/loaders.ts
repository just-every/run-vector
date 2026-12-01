import { createServerFn } from '@tanstack/react-start'
import { redirect } from '@tanstack/react-router'
import type { WorkerBindings } from './bindings'
import type { Role } from '../features/roles/matrix'
export const loadOperator = createServerFn({ method: 'GET' }).inputValidator((href: string) => href).handler(
  async ({ data: href }) => {
    const { currentOperator } = await import('./request.server')
    const operator = await currentOperator()
    if (!operator) throw redirect({ to: '/signin' })
    const { env } = await import('cloudflare:workers')
    const bindings = env as WorkerBindings
    if (operator.setupCompleted == null) throw Error('Workspace is unavailable')
    if (!operator.setupCompleted) throw redirect({ to: '/setup' })
    const { pageResources } = await import('./page-resources.server')
    const { getRequest } = await import('@tanstack/react-start/server')
    const { readAppearance } = await import('../features/settings/appearance')
    const { visibilityDatabase } = await import('../features/roles/visibility-database')
    const [resources, appearance, profile] = await Promise.all([
      pageResources(bindings, getRequest(), operator, href), readAppearance(bindings.DB, operator.id),
      visibilityDatabase(bindings.DB,operator.id).prepare('SELECT name,role FROM operators WHERE id=?').bind(operator.id).first<{ name: string; role: Role }>()])
    if (!profile) throw redirect({ to: '/signin' })
    return { id: operator.id, ...profile, resources, theme: appearance.theme,
      editorConfigured: Boolean(bindings.RER_MANAGEMENT_ORIGIN && bindings.RER_INSTALLATION_ID) }
  },
)
