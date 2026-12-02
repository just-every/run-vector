// Local-only Worker entry. vite.config.ts loads it only for `vite dev`; the deployed main stays worker.ts,
// and `rer build` refuses any output that contains the dev layer. It adds dev sign-in, personas without a dev bar.
// Dev labels rewrite HTML, so they must receive the uncompressed document.
// Production applies its compression only after its document decorators finish.
import { documentWorker } from './worker'
export { VectorRestoreCoordinator } from './worker'
import { withDevIdentity } from '../../../vendor/base/operator-auth/dev/index.mjs'
import { authConfig } from '../features/auth/base.server'
import { devPersonas } from '../features/auth/dev-personas'
import { installedCompany } from '../features/first-run/company'
import type { WorkerBindings } from './bindings'
import { requestBindings } from './request-bindings.server'

// Vector names its origin APP_ORIGIN and marks a local runtime by MAIL_MODE; the dev layer reads the common names.
const local = (env: WorkerBindings) => ({ ...env, AUTH_ORIGIN: env.APP_ORIGIN, AUTH_LOCAL: env.MAIL_MODE === 'local-outbox' ? 'true' : 'false' })


const devWorker = withDevIdentity<WorkerBindings, typeof documentWorker>(documentWorker, { bindings: local as (env: WorkerBindings) => WorkerBindings, config: authConfig, personas: devPersonas })

// Apply the selected origin after Wrangler resolves .dev.vars, before either dev auth or host admission.
export default {
  ...devWorker,
  async fetch(request: Request, env: WorkerBindings, execution: ExecutionContext) {
    const bindings = requestBindings(env)
    const response = await devWorker.fetch(request, bindings, execution)
    const url = new URL(request.url)
    // The local launch link supplies no return destination. Keep explicit
    // navigation and the gate's authentication decision intact.
    if (url.pathname === '/auth/dev/enter' && !url.searchParams.has('returnTo') &&
        response.status === 303 && response.headers.get('location') === '/app' &&
        await installedCompany(bindings.DB)) {
      response.headers.set('location', '/app/projects')
    }
    return response
  },
}
