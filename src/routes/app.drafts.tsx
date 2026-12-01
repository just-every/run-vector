import { createFileRoute } from '@tanstack/react-router'
import { DraftsPage } from '../core/features/drafts/drafts-page'
import { editorLeaf } from '../core/editor/leaf'

export const Route = createFileRoute('/app/drafts')({
  component: editorLeaf(DraftsPage),
})
