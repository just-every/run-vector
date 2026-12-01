import { useHydrated } from "../../../app/initial-resources";
import { useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useApiResource } from "../../../app/api-client";
import type { ListPreferenceControlsProps } from "../../views/ui/list-preference-controls";
import { useListPreferences } from "../../views/ui/use-list-preferences";
import { SaveView, SavedViewActions } from "../../views/ui/saved-views";
import type { ProjectSavedView } from "../../views/schema";
import { selectPortfolio, type ProjectViewQuery } from "../portfolio-query";
import { projectPortfolioSchema } from "./data";
import {
  defaultPortfolioFilters,
  portfolioMetrics,
  type PortfolioFilters,
} from "./helpers";
import { administrationSchema } from "../../administration/schema";
import { decide } from "../../roles/policy";
import { ProjectCreate } from "./project-administration";
import { ProjectList } from "./project-list";

export function ProjectsWorkspace() {
  const preferences = useListPreferences("projects", {
    filters: defaultPortfolioFilters,
    sort: "newest" as ProjectViewQuery["sort"],
    grouping: "none",
  });
  const preferenceControls = {
    ready: preferences.ready,
    loading: preferences.loading,
    saving: preferences.saving,
    loadError: preferences.loadError,
    saveError: preferences.saveError,
    onRetryLoad: preferences.retryLoad,
    onRetrySave: preferences.retrySave,
    onReset: preferences.reset,
  };
  return <ProjectPortfolio
    filters={preferences.filters}
    sort={preferences.sort}
    onFiltersChange={filters => preferences.update({ filters })}
    onSortChange={sort => preferences.update({ sort })}
    preferenceControls={preferenceControls}
  />;
}

export function SavedProjectPortfolio({ view }: { view: ProjectSavedView }) {
  const signature = JSON.stringify(view.query);
  const [draft, setDraft] = useState<{ signature: string; query: ProjectViewQuery }>();
  const { includeArchived, sort, ...filters } = draft?.signature === signature ? draft.query : view.query;
  const update = (next: PortfolioFilters, sort: ProjectViewQuery["sort"]) => setDraft({
    signature,
    query: { ...next, includeArchived: next.includeArchived ? "true" : "false", sort },
  });
  const visibleFilters = { ...filters, includeArchived: includeArchived === "true" };
  return <ProjectPortfolio
    view={view}
    filters={visibleFilters}
    sort={sort}
    onFiltersChange={next => update(next, sort)}
    onSortChange={next => update(visibleFilters, next)}
  />;
}

function ProjectPortfolio({
  view, filters, sort, onFiltersChange, onSortChange, preferenceControls,
}: {
  view?: ProjectSavedView;
  filters: PortfolioFilters;
  sort: ProjectViewQuery["sort"];
  onFiltersChange: (filters: PortfolioFilters) => void;
  onSortChange: (sort: ProjectViewQuery["sort"]) => void;
  preferenceControls?: ListPreferenceControlsProps;
}) {
  const hydrated = useHydrated();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const createTrigger = useRef<HTMLButtonElement>(null);
  const closeCreate = () => {
    setCreating(false);
    createTrigger.current?.focus();
  };
  const includeArchived = filters.includeArchived;
  const pollMs = view ? 10_000 : undefined;
  const administration = useApiResource(
    "/api/metadata",
    administrationSchema,
    pollMs,
  );
  const portfolio = useApiResource(
    `/api/projects${includeArchived ? "?includeArchived=true" : ""}`,
    projectPortfolioSchema,
    pollMs,
  );
  const changed = () => {
    administration.reload();
    portfolio.reload();
  };
  if (portfolio.loading && portfolio.data === null)
    return (
      <main className="projects-state" aria-live="polite">
        Loading Projects…
      </main>
    );
  if (portfolio.error || portfolio.data === null)
    return (
      <main className="projects-state projects-state--error" role="alert">
        <strong>Unable to load Projects.</strong>
        <span>{portfolio.error?.message}</span>
        <button type="button" onClick={portfolio.reload}>
          Try again
        </button>
      </main>
    );
  if (
    administration.loading &&
    administration.data === null &&
    !administration.error
  )
    return (
      <main className="projects-state" aria-live="polite">
        Loading Projects…
      </main>
    );
  if (administration.error || administration.data === null)
    return (
      <main className="projects-state projects-state--error" role="alert">
        <strong>Unable to load project information.</strong>
        <span>{administration.error?.message}</span>
        <button type="button" onClick={administration.reload}>
          Retry administration
        </button>
      </main>
    );
  const { id: operatorId, role } = administration.data.viewer;
  const actor = { role, memberInvites: false, teams: new Map() };
  const canCreate = !view && decide(actor, { row: "projects.write" }) === "allow";
  const canShare = decide(actor, { row: "views.share" }) === "allow";
  const canSave = decide(actor, { row: "views.private" }) === "allow";
  const controls = {
    surface: "projects",
    layout: "list",
    query: { ...filters, includeArchived: includeArchived ? "true" : "false", sort },
  } as const;
  const projects = selectPortfolio(portfolio.data.projects, controls.query);
  const metrics = portfolioMetrics(projects);
  const lifecycleOptions = [
    ...new Set([
      ...portfolio.data.projects.map((project) => project.lifecycle),
      ...(filters.lifecycle === "all" ? [] : [filters.lifecycle]),
    ]),
  ].sort();
  return (
    <main className="projects-workspace" aria-labelledby="projects-title">
      <header className="projects-header">
        <div>
          <p className="stream-overline">Portfolio</p>
          <h1 id="projects-title">{view?.name ?? "Projects"}</h1>
        </div>
        {canCreate && <button
          ref={createTrigger}
          className="projects-new-project"
          disabled={!hydrated}
          type="button"
          aria-expanded={creating}
          aria-controls="project-create-panel"
          onClick={() => setCreating(true)}
        >
          New project
        </button>}
      </header>
      {canCreate && creating && (
        <section
          id="project-create-panel"
          className="administration-panel project-detail__section"
          aria-label="Project administration"
        >
          <h2>Create project</h2>
          <ProjectCreate
            operators={administration.data.operators}
            labels={administration.data.labels}
            viewerId={administration.data.viewer.id}
            projectIds={administration.data.projects.map(project => project.id)}
            channel={decide({ role: administration.data.viewer.role, memberInvites: false, teams: new Map() }, { row: "channels.create" }) === "allow"}
            onChanged={() => {
              changed();
              closeCreate();
            }}
            onCancel={closeCreate}
          />
        </section>
      )}
      <label className="projects-archived-filter">
        <input
          type="checkbox"
          checked={includeArchived}
          disabled={!hydrated || preferenceControls?.ready === false}
          onChange={(event) => onFiltersChange({ ...filters, includeArchived: event.target.checked })}
        />{" "}
        Include archived projects
      </label>
      <section className="project-metrics" aria-label="Portfolio metrics">
        <Metric label="Projects" value={metrics.total} />
        <Metric label="Blocked" value={metrics.blocked} tone="blocked" />
        <Metric label="At risk" value={metrics.atRisk} tone="at-risk" />
        <Metric label="On track" value={metrics.onTrack} tone="on-track" />
        <Metric label="Unknown" value={metrics.unknown} tone="unknown" />
      </section>
      <div className="project-lifecycle-counts" aria-label="Lifecycle counts">{["planned","active","completed","canceled"].map(lifecycle=><span key={lifecycle}>{lifecycle[0].toUpperCase()+lifecycle.slice(1)}: {projects.filter(project=>project.lifecycle===lifecycle).length}</span>)}</div>
      <ProjectList
        projects={projects}
        hasProjects={administration.data.projects.length > 0}
        filters={filters}
        lifecycleOptions={lifecycleOptions}
        administration={administration.data}
        onChanged={changed}
        sort={sort}
        onSortChange={onSortChange}
        onFiltersChange={onFiltersChange}
        preferenceControls={preferenceControls}
        viewActions={hydrated && preferenceControls?.ready !== false && canSave && (
          view ? <SavedViewActions view={view} operatorId={operatorId} canShare={canShare} controls={controls} />
            : <SaveView canShare={canShare} controls={controls}
                onCreated={viewId => void navigate({ to: "/app/views/$viewId", params: { viewId } })} />
        )}
      />
    </main>
  );
}

function Metric({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: string;
}) {
  return (
    <div className={`project-metric${tone ? ` project-metric--${tone}` : ""}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}
