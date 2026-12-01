import { administrationSchema } from "../../administration/schema";
import { useState, type FormEvent } from "react";
import { z } from "zod";
import { labelOptionName, labelsForTeam } from "../../../shared/workspace-options";
import { ApiError, fetchJson } from "../../../app/api-client";
import type { StreamOptions } from "../../streams/ui/data";
import { LabelChip } from "../../../app/ui/label-chip";
import { issueDetailSchema, type IssueDetailData } from "./data";
const createdTeamLabelSchema = z.object({
  id: z.string(), name: z.string(), color: z.string(), teamId: z.string(),
});

export function IssueLabels({
  issue,
  options,
  onRefresh,
  writable = true,
}: {
  writable?: boolean;
  issue: IssueDetailData;
  options: StreamOptions | null;
  onRefresh: () => void;
}) {
  const [createdLabels, setCreatedLabels] = useState<NonNullable<StreamOptions>["labels"]>([]);
  const [labelName, setLabelName] = useState("");
  const [labelColor, setLabelColor] = useState("#8fa3f0");
  const team = options?.teams.find(({ id }) => id === issue.team.id);
  const workspaceCreation = options?.canCreateLabels ?? false;
  const teamCreation = team?.canCreateLabels ?? false;
  const [scope, setScope] = useState("workspace");
  const createForTeam = teamCreation && (!workspaceCreation || scope === "team");
  const availableLabels = labelsForTeam([
    ...(options?.labels ?? []),
    ...createdLabels.filter(label => !options?.labels.some(existing => existing.id === label.id)),
  ], issue.team.id);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(
    issue.labels.map((label) => label.id),
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(issue.version);
  const [conflict, setConflict] = useState(false);
  const stale = open && issue.version > version;
  async function save(event: FormEvent) {
    event.preventDefault();
    if (pending || stale || conflict) return;
    setPending(true);
    setError("");
    try {
      await fetchJson(`/api/issues/${issue.identifier}`, issueDetailSchema, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ expectedVersion: version, labelIds: selected }),
      });
      setOpen(false);
      onRefresh();
    } catch (cause) {
      setConflict(cause instanceof ApiError && cause.status === 409);
      setError(
        cause instanceof ApiError && cause.status === 409
          ? "This issue changed. Reload labels before saving again."
          : cause instanceof Error
            ? cause.message
            : "Labels could not be saved.",
      );
    } finally {
      setPending(false);
    }
  }
  async function create(event: FormEvent) {
    event.preventDefault();
    if (pending || !options || (!workspaceCreation && !teamCreation)) return;
    setPending(true);
    setError("");
    try {
      const request = {
        method: "POST", headers: {"content-type": "application/json"},
        body: JSON.stringify({name: labelName, color: labelColor}),
      };
      const label = createForTeam
        ? await fetchJson(`/api/settings/teams/${issue.team.id}/labels`, createdTeamLabelSchema, request)
        : (await fetchJson("/api/settings/labels", administrationSchema, request))
            .labels.find(label => label.name === labelName.trim());
      if (!label) throw new Error("The created label could not be read. Refresh labels.");
      setCreatedLabels(labels => [...labels, label]);
      if (selected.length < options.labelsPerIssue) setSelected(labels => [...labels, label.id]);
      setLabelName("");
      onRefresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Label could not be created.");
    } finally { setPending(false); }
  }
  async function reload() {
    setPending(true);
    try {
      const current = await fetchJson(
        `/api/issues/${issue.identifier}`,
        issueDetailSchema,
      );
      setSelected(current.labels.map((label) => label.id));
      setVersion(current.version);
      setConflict(false);
      setError("");
      onRefresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Reload failed.");
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="issue-label-control">
      <div className="issue-label-summary">
        {issue.labels.map((label) => (
          <LabelChip key={label.id} name={label.name} color={label.color} />
        ))}
        <button
          type="button"
          disabled={!writable || !options || pending}
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
            setSelected(issue.labels.map((label) => label.id));
            setVersion(issue.version);
            setConflict(false);
            setError("");
          }}
        >
          Labels{issue.labels.length ? ` · ${issue.labels.length}` : ""}
        </button>
      </div>
      {writable && open && (
        <form
          aria-label="Apply issue labels"
          onSubmit={save}
          aria-busy={pending}
        >
          <fieldset disabled={!writable || pending || !options}>
            <legend>Issue labels{options && selected.length >= options.labelsPerIssue - 1 ? ` · ${selected.length} of ${options.labelsPerIssue}` : ""}</legend>
            <div className="issue-label-choices">
              {availableLabels.map((label) => (
                <label key={label.id}>
                  <input
                    type="checkbox"
                    checked={selected.includes(label.id)}
                    disabled={!writable ||
                      !selected.includes(label.id) &&
                      (!options || selected.length >= options.labelsPerIssue)
                    }
                    onChange={(event) =>
                      setSelected(
                        event.target.checked
                          ? [...selected, label.id]
                          : selected.filter((id) => id !== label.id),
                      )
                    }
                  />
                  <LabelChip name={labelOptionName(label, options?.teams ?? [])} color={label.color} />
                </label>
              ))}
            </div>
            <div className="issue-editor-actions">
              <button disabled={!writable || pending || stale || conflict}>
                {pending ? "Saving labels…" : "Save labels"}
              </button>
              <button type="button" onClick={() => setOpen(false)}>
                Cancel
              </button>
            </div>
          </fieldset>
          {(error || stale) && (
            <p role="alert">
              {error ||
                "This issue changed. Your label choices are kept. Reload labels before saving."}{" "}
              <button
                type="button"
                disabled={!writable || pending}
                onClick={() => void reload()}
              >
                Reload labels
              </button>
            </p>
          )}
        </form>
      )}
      {writable && open && (workspaceCreation || teamCreation) && <form className="issue-label-create" aria-label="Create label inline" onSubmit={create}>
        <fieldset disabled={!writable || pending}>
          <legend>{!workspaceCreation && teamCreation ? `Create label for ${team?.name}` : "Create label"}</legend>
          {workspaceCreation && teamCreation && (
            <label>Label scope
              <select value={scope} onChange={event => setScope(event.target.value)}>
                <option value="workspace">Workspace</option>
                <option value="team">{team?.name}</option>
              </select>
            </label>
          )}
          <label>New label name<input required maxLength={120} value={labelName} onChange={event => setLabelName(event.target.value)} /></label>
          <label>New label colour<input type="color" value={labelColor} onChange={event => setLabelColor(event.target.value)} /></label>
          <button>Create label</button>
        </fieldset>
      </form>}
    </div>
  );
}
