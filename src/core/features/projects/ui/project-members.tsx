import { useState } from "react";
import { fetchJson } from "../../../app/api-client";
import { useHydrated } from "../../../app/initial-resources";
import type { Administration } from "../../administration/schema";
import { refreshSubjectSubscriptions } from "../../subscriptions/ui/subscriptions";
import { projectDetailSchema, type ProjectDetailData } from "./data";

export function ProjectMembers({ project, operators, writable, onChanged }: {
  project: ProjectDetailData;
  operators: Administration["operators"];
  writable: boolean;
  onChanged: (project: ProjectDetailData) => void;
}) {
  const hydrated = useHydrated();
  const [selected, setSelected] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const candidates = operators.filter(operator => !project.members.some(member => member.id === operator.id));
  const disabled = !hydrated || pending;

  async function change(operatorId: string, method: "PUT" | "DELETE") {
    if (disabled) return;
    setPending(true);
    setError("");
    try {
      const receipt = await fetchJson(
        `/api/settings/projects/${project.id}/members/${operatorId}`, projectDetailSchema, { method },
      );
      if (method === "PUT") setSelected("");
      onChanged(receipt);
      refreshSubjectSubscriptions();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The project roster could not be saved.");
    } finally {
      setPending(false);
    }
  }

  return <div className="project-members">
    <dt>Members</dt>
    <dd>
      {project.members.length === 0 ? <span>No project members</span> :
        <ul aria-label="Project members">
          {project.members.map(member => <li key={member.id}>
            {member.name}
            {writable && <button type="button" disabled={disabled} aria-label={`Remove ${member.name} from project`}
              onClick={() => void change(member.id, "DELETE")}>Remove</button>}
          </li>)}
        </ul>}
      {writable && candidates.length > 0 && <form onSubmit={event => {
        event.preventDefault();
        if (selected) void change(selected, "PUT");
      }}>
        <select aria-label="Member to add" disabled={disabled} value={selected}
          onChange={event => setSelected(event.target.value)}>
          <option value="">Choose a member</option>
          {candidates.map(operator => <option key={operator.id} value={operator.id}>{operator.name}</option>)}
        </select>
        <button type="submit" disabled={disabled || !selected}>Add member</button>
      </form>}
      {error && <p role="alert">{error}</p>}
    </dd>
  </div>;
}
