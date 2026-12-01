import type { FormEvent } from 'react';
import { reminderCalendar } from '../../due-reminders/calendar';
import type { BlockerEtaInbox } from '../../notification-followups/blocker-eta-schema';

export function InboxBlockerEta({ eta, disabled, onPromise }: {
  eta: BlockerEtaInbox;
  disabled: boolean;
  onPromise: (date: string) => void;
}) {
  const today = reminderCalendar(new Date(), eta.timezone).date;
  const tomorrow = new Date(Date.parse(today) + 86_400_000).toISOString().slice(0, 10);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const date = new FormData(event.currentTarget).get('promisedDate');
    if (typeof date === 'string' && date) onPromise(date);
  }

  return (
    <details className="inbox-snooze">
      <summary>
        {eta.promisedDate ? <>Promised for <time dateTime={eta.promisedDate}>{eta.promisedDate}</time></> : "Record promised date"}
        {" · Blocks "}{eta.blockedIdentifier}
      </summary>
      <div className="inbox-snooze-panel">
        <form onSubmit={submit}>
          <label>
            Promised date ({eta.timezone})
            <input type="date" name="promisedDate" required min={tomorrow}
              disabled={disabled} defaultValue={eta.promisedDate ?? ''} />
          </label>
          <button type="submit" disabled={disabled}>Save promised date</button>
        </form>
      </div>
    </details>
  );
}
