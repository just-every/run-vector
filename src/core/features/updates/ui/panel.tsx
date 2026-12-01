import { useEffect, useRef, useState, type FormEvent } from "react";
import { useLocation } from "@tanstack/react-router";
import { fetchJson, isMissingResourceError, useApiResource } from "../../../app/api-client";
import { useHydrated } from "../../../app/initial-resources";
import { useViewerTime } from "../../../app/viewer-time";
import { SafeMarkdown } from "../../markdown/ui/markdown";
import {
  postUpdateInput, scheduleInput, updatesPanelSchema, updateStatusNames, updatesPath, weekdays,
  type UpdateKind, type UpdatesPanelData,
} from "../schema";
import "./updates.css";

export function UpdatesPanel({ kind, id, computedHealth, onPosted }: {
  kind: UpdateKind; id: string; computedHealth?: string; onPosted?: () => void;
}) {
  const url = updatesPath(kind, id);
  const panel = useApiResource(url, updatesPanelSchema);
  const hydrated = useHydrated();
  const search = useLocation({ select: location => location.searchStr });
  const openFromInbox = new URLSearchParams(search).get("draft") === "update";
  const { formatInstant } = useViewerTime();
  const [open, setOpen] = useState(openFromInbox);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const editor = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (openFromInbox) setOpen(true);
  }, [openFromInbox]);

  const canFocus = open && !!panel.data?.draft && hydrated;
  useEffect(() => {
    if (canFocus && openFromInbox) {
      editor.current?.scrollIntoView({ block: "center" });
      editor.current?.focus({ preventScroll: true });
    }
  }, [canFocus, openFromInbox]);

  async function save(event: FormEvent<HTMLFormElement>, schedule: boolean) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    try {
      const input = schedule
        ? scheduleInput.parse(form.get("cadence") ? {
          cadence: form.get("cadence"), weekday: Number(form.get("weekday")),
        } : null)
        : postUpdateInput.parse({ status: form.get("status"), body: form.get("body") });
      const data = await fetchJson(url + (schedule ? "/schedule" : ""), updatesPanelSchema, {
        method: schedule ? "PUT" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      });
      panel.publishReceipt(() => data);
      if (!schedule) {
        setOpen(false);
        onPosted?.();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The update could not be saved.");
    } finally {
      setPending(false);
    }
  }

  const data = panel.data;
  if (isMissingResourceError(panel.error)) return null;
  return (
    <section id="updates" className="updates-panel" aria-labelledby="updates-heading">
      <h2 id="updates-heading">Updates</h2>
      {panel.loading && !data && <p role="status">Loading updates…</p>}
      {panel.error && <p role="alert">{panel.error.message} <button type="button" onClick={panel.reload}>Retry updates</button></p>}
      {error && <p role="alert">{error}</p>}
      {data && <>
        {data.missedSince && <p role="status" className="update-missed">
          Update missed since <time dateTime={data.missedSince}>{data.missedSince}</time>.
        </p>}
        {data.canWrite && <ScheduleForm
          key={String(data.schedule?.cadence) + ":" + String(data.schedule?.weekday)}
          data={data} disabled={pending || !hydrated} onSave={event => void save(event, true)}
        />}
        {data.draft && (open ? <form aria-label="Post an update" onSubmit={event => void save(event, false)}>
          <fieldset disabled={pending || !hydrated}>
            <legend>Draft update</legend>
            {computedHealth && <p>Computed health: {computedHealth}</p>}
            <label>Update status
              <select name="status" defaultValue={data.draft.status}>
                {Object.entries(updateStatusNames).map(([status, label]) => <option key={status} value={status}>{label}</option>)}
              </select>
            </label>
            <label>Update (Markdown)
              <textarea ref={editor} name="body" required rows={9} maxLength={100_000} defaultValue={data.draft.body} />
            </label>
            <button type="submit">Post update</button>{" "}
            <button type="button" onClick={() => setOpen(false)}>Cancel</button>
          </fieldset>
        </form> : <button type="button" disabled={!hydrated} onClick={() => setOpen(true)}>Draft update</button>)}
        {computedHealth && data.updates.length > 0 && <p>Current computed health: {computedHealth}</p>}
        {data.updates.length ? <ol className="update-history">{data.updates.map(update => <li key={update.id}>
          <strong>{updateStatusNames[update.status]}</strong>
          <p>{update.author} · <time dateTime={update.createdAt}>{formatInstant(update.createdAt)}</time></p>
          <SafeMarkdown>{update.body}</SafeMarkdown>
        </li>)}</ol> : <p>No updates posted yet.</p>}
      </>}
    </section>
  );
}

function ScheduleForm({ data, disabled, onSave }: {
  data: UpdatesPanelData; disabled: boolean; onSave: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const [cadence, setCadence] = useState(data.schedule?.cadence ?? "");
  return (
    <form aria-label="Update reminder schedule" onSubmit={onSave}>
      <fieldset disabled={disabled}>
        <legend>Inbox reminders</legend>
        <label>Cadence
          <select name="cadence" value={cadence} onChange={event => setCadence(event.target.value as typeof cadence)}>
            <option value="">Off</option>
            <option value="weekly">Weekly</option>
            <option value="fortnightly">Every two weeks</option>
          </select>
        </label>
        <label>Weekday
          <select name="weekday" defaultValue={data.schedule?.weekday ?? 1} disabled={!cadence}>
            {weekdays.map((day, index) => <option key={day} value={index + 1}>{day}</option>)}
          </select>
        </label>
        {cadence && <p>Reminders start at {data.time} ({data.timezone}).</p>}
        <button type="submit">Save schedule</button>
      </fieldset>
    </form>
  );
}
