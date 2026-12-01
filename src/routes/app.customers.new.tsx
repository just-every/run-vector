import { createFileRoute } from '@tanstack/react-router'
import { editorLeaf } from '../core/editor/leaf'
import { NewCustomerPage } from '../core/features/customers/ui/pages'

export const Route = createFileRoute('/app/customers/new')({ component: editorLeaf(NewCustomerPage) })
