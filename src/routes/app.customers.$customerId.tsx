import { createFileRoute } from '@tanstack/react-router'
import { editorLeaf } from '../core/editor/leaf'
import { CustomerPage } from '../core/features/customers/ui/pages'

export const Route = createFileRoute('/app/customers/$customerId')({ component: editorLeaf(Page) })
function Page() {
  return <CustomerPage id={Route.useParams().customerId} />
}
