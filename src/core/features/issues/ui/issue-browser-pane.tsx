import { useEffect, useRef, type ReactNode } from "react";
import { IssueDetail } from "./issue-detail";
/** Return focus to an issue's list row once the list has rendered it again. */
export function focusIssueRow(identifier: string) {
  let frames = 0;
  const attempt = () => {
    const row = document.getElementById(`issue-row-${identifier}`);
    if (row) row.focus();
    else if (frames++ < 120) requestAnimationFrame(attempt);
  };
  requestAnimationFrame(attempt);
}
/** Keep the originating controls mounted while an issue is open. */
export function IssueBrowserPane({
  identifier,
  returnIdentifier,
  onChanged,
  onClose,
  children,
}: {
  identifier: string | null;
  returnIdentifier?: string;
  onChanged?: () => void;
  onClose: () => void | Promise<void>;
  children: ReactNode;
}) {
  const pane = useRef<HTMLElement>(null);
  const returnRow = useRef<string | null>(null);
  useEffect(() => {
    if (identifier) {
      returnRow.current = returnIdentifier ?? identifier;
      window.scrollTo(0, 0);
      pane.current?.focus();
    } else if (returnRow.current) {
      // Restore focus when the list is visible, including after browser Back.
      focusIssueRow(returnRow.current);
      returnRow.current = null;
    }
  }, [identifier, returnIdentifier]);
  return (
    <>
      <div hidden={identifier !== null}>{children}</div>
      {identifier && (
        <main
          ref={pane}
          className="direct-issue-page"
          tabIndex={-1}
          aria-label={`Issue ${identifier}`}
        >
          <IssueDetail identifier={identifier} onBack={onClose} onChanged={onChanged} />
        </main>
      )}
    </>
  );
}
