import { createContext, useEffect, useRef, type ReactNode, type Ref } from "react";
import type { IssueDetailData } from "./data";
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
/** The card to show after an issue closes, and the version its last save returned. */
export type CardReturn = { identifier: string; version: number };
type ShowCard = (card: CardReturn) => void;
/** A mounted board shows the card itself: it may have to change column first. */
export const BoardReturn = createContext<Ref<ShowCard>>(null);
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
  const showCard = useRef<ShowCard | null>(null);
  const saved = useRef(new Map<string, number>());
  const returned = useRef<string | null>(null);
  const changed = (issue?: IssueDetailData) => {
    if (issue) {
      saved.current.set(issue.identifier, issue.version);
      // Going back can win the race with the save itself.
      if (returned.current === issue.identifier) showCard.current?.(issue);
    }
    onChanged?.();
  };
  useEffect(() => {
    if (identifier) {
      returnRow.current = returnIdentifier ?? identifier;
      returned.current = null;
      window.scrollTo(0, 0);
      pane.current?.focus();
    } else if (returnRow.current) {
      // Restore focus when the list is visible, including after browser Back.
      const row = returned.current = returnRow.current;
      if (showCard.current) showCard.current({ identifier: row, version: saved.current.get(row) ?? 0 });
      else focusIssueRow(row);
      returnRow.current = null;
    }
  }, [identifier, returnIdentifier]);
  return (
    <>
      <div hidden={identifier !== null}>
        <BoardReturn.Provider value={showCard}>{children}</BoardReturn.Provider>
      </div>
      {identifier && (
        <main
          ref={pane}
          className="direct-issue-page"
          tabIndex={-1}
          aria-label={`Issue ${identifier}`}
        >
          <IssueDetail identifier={identifier} onBack={onClose} onChanged={changed} />
        </main>
      )}
    </>
  );
}
