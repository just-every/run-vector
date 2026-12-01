import { createFileRoute } from '@tanstack/react-router';
import { editorLeaf } from '../core/editor/leaf';
import { RecentlyDeletedSection } from '../core/features/issue-deletion/recently-deleted';

export const Route = createFileRoute('/app/settings/recently-deleted')({
  validateSearch: (search: Record<string, unknown>): { team?: string } =>
    typeof search.team === 'string' ? { team: search.team } : {},
  component: editorLeaf(Page),
});

function Page() {
  return <RecentlyDeletedSection team={Route.useSearch().team} />;
}
