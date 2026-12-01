import { createFileRoute } from '@tanstack/react-router'
import { editorLeaf } from '../core/editor/leaf'
import { CustomersPage } from '../core/features/customers/ui/pages'

export const Route = createFileRoute('/app/customers/')({ component: editorLeaf(CustomersPage) })
