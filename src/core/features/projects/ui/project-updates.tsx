import "./project-milestones.css";
import { useState, type FormEvent } from "react";
import { fetchJson } from "../../../app/api-client";
import { useHydrated } from "../../../app/initial-resources";
import { useDateFormat } from "../../../shared/date-format";
import { SafeMarkdown } from "../../markdown/ui/markdown";
import { projectHealthLabels, projectUpdateBodyLimit, projectUpdateDraft,
  projectUpdateLabels, projectUpdateRecord, type ProjectUpdate } from "../update-schema";
import type { ProjectDetailData } from "./data";

export function ProjectUpdates({ project, onPosted }: {
  project: ProjectDetailData;
  onPosted: (update: ProjectUpdate) => void;
}) {
  const { date } = useDateFormat();
  const hydrated = useHydrated();
  const [draft, setDraft] = useState<{ body: string; audience: string; requestId: string } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const path = `/api/projects/${project.id}/updates`;

  async function compose() {
    setPending(true);
    setError("");
    try {
      const prefill = await fetchJson(path + "/draft", projectUpdateDraft);
      setDraft({ ...prefill, requestId: crypto.randomUUID() });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The update draft could not be loaded.");
    } finally {
      setPending(false);
    }
  }

  async function post(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || pending) return;
    const data = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    try {
      const update = await fetchJson(path, projectUpdateRecord, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ requestId: draft.requestId, audience: draft.audience,
          status: data.get("status"), body: data.get("body") }),
      });
      onPosted(update);
      setDraft(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The project update could not be posted.");
    } finally {
      setPending(false);
    }
  }

  return <section className="project-milestones" aria-label="Project updates">
    <header>
      <div>
        <h2>Project updates</h2>
        <p>Computed health · <strong>{projectHealthLabels[project.health]}</strong>
          {project.updates[0] && <> · Latest posted status · <strong>{projectUpdateLabels[project.updates[0].status]}</strong></>}
        </p>
      </div>
      {project.canPostUpdate && !draft &&
        <button type="button" disabled={pending || !hydrated} onClick={() => void compose()}>
          {pending ? "Preparing draft…" : "Write update"}
        </button>}
    </header>
    {error && <p role="alert">{error}</p>}
    {draft && <form aria-label="Post project update" onSubmit={post}>
      <fieldset disabled={pending || !project.canPostUpdate}>
        <label>Posted status<select name="status" required defaultValue="">
          <option value="" disabled>Choose a status</option>
          {Object.entries(projectUpdateLabels).map(([value, label]) =>
            <option value={value} key={value}>{label}</option>)}
        </select></label>
        <label className="project-milestones__description">
          Update (Markdown)
          <textarea name="body" rows={10} required maxLength={projectUpdateBodyLimit} defaultValue={draft.body} />
        </label>
        <div className="project-milestones__actions">
          <button type="submit">Post update</button>
          <button type="button" onClick={() => { setDraft(null); setError(""); }}>Cancel</button>
        </div>
      </fieldset>
    </form>}
    {!project.updates.length && !draft && <p>No updates yet.</p>}
    <ol>{project.updates.map(update => <li key={update.id} id={`update-${update.id}`}>
      <article aria-label={`Update by ${update.author}`}>
        <div className="project-milestones__heading">
          <h3>{projectUpdateLabels[update.status]}</h3>
          <span>{update.author} · <time dateTime={update.createdAt}>{date(update.createdAt)}</time></span>
        </div>
        <SafeMarkdown>{update.body}</SafeMarkdown>
      </article>
    </li>)}</ol>
  </section>;
}
