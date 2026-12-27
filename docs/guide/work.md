# Plan and track the work

## Hand off a release check

Try this with two teammates in a workspace. In this example Sarah owns the Cedar launch and Maya takes over device testing. Use your own team's status names and the identifiers Vector gives you. A new local workspace starts with just its owner. You can try the links and board alone, then repeat the handoff when a teammate is available.

1. **Create three issues.** In **Issues → New issue**, choose the team and enter a title. Expand **Optional context** to set **Status** and **Assignee**, then choose **Create issue**. Give Sarah *Cedar launch* (In progress) and *Cedar device check* (Todo). Add *Cedar packaging* (In progress). Packaging can belong to a different team. Leave it unassigned for now.
2. **Link both prerequisites.** Open *Cedar launch* and expand **Relationships → Add dependency**. Enter the device check's **Issue identifier**, choose **This issue is blocked by the other issue** under **Direction**, then **Add dependency**. Repeat for packaging. Expect two open blockers. From the device check the same link reads **Blocks**. A parent, a shared project and **Related, without blocking** don't create blockers.
3. **Hand over the existing check.** Open the device check and change **Assignee** to Maya. It leaves Sarah's **My work → Assigned** and appears once in Maya's **Next**. Sarah can still see it under **Created** or **Subscribed**. **History** records who changed the assignment and both names. Open *Cedar launch* to see Maya's name and the check's status beside the link.
4. **Save a watch list.** On **Board**, choose the launch team, enter `Cedar` in **Title or identifier** and set **Blocked state** to **Blocked**. Choose **Save view**, name it *Cedar held up*, select **Shared with workspace** and choose **Create view**. Both people can return to this view. Two blockers on one launch produce one card.
5. **Work the check.** On the regular **Board**, clear the blocked filter and choose the check's team. On its card choose **Move → Status → In progress**. Maya now sees it in **Now**. Move it to **Done**. If someone else changed the issue first, review the refreshed card before retrying the move.

## Come back the next day

Reopen *Cedar held up*. The launch stays in the view and in Sarah's **Waiting** while packaging is open. Expand **Relationships** to distinguish a **Cleared blocker** from the remaining **Blocked by** link. Follow the **Unassigned** packaging link, give it an owner and complete the work on its team's board. The view now has no Cedar cards. The launch is still In progress and returns to Sarah's **Now**.

If the device check fails again, open **Issues**. Choose **Reset controls** to clear yesterday's filters, then **Status category → Completed**. Open the check and set **Status** back to **In progress**. The original link puts the launch back in **Waiting** and the saved view. Clearing or reopening a prerequisite never moves the launch's own status. **Canceled** and **Duplicate** also clear a blocker. Check why the work ended before deciding to ship.

## Find the right queue

Opening a bookmarked issue can show its details after a handoff. Check **Status** and **Assignee** there. Choose **Back to list** to see your queue.

- **My work → Assigned** puts each open assignment in one section. **Waiting** takes precedence over **Now** (started or overdue) and **Next** (everything else, even unscheduled work). Intake and deferred issues stay out. If the count shows hidden assignments, choose **Reset filters**. Personal filters return with you, independently of a saved view.
- **Current** can still show a started launch in **Now** with **Unresolved dependency**. Filter **Attention reason** by that reason to check the team's list. **Next** here only covers unstarted work due today or within seven days, or in the team's active or next cycle.
- Finished work leaves **Assigned**. In **Current**, filter **Assignee** by name and check **Recently done**. It includes today and the previous seven dates in workspace time. For older completions use **Issues → Status category → Completed**. Canceled and duplicate issues have their own categories.

## Issues

**Issues** is a paged list of work. Filter by status, priority, assignee, team, project, cycle, label, due date, blocked state or parent. Sort and group it the way you need. The default list and board omit completed issues. Choose the **Completed** category or a specific completed status to see them.

Select several rows to change their status, assignee, priority, project, cycle or labels together. If one issue cannot change, the whole batch stays as it was and Vector names the issues that need attention.

Each issue keeps its description, comments, links, files, dependencies, parent and children, and a history of every change.

## The Board

The **Board** shows one team's workflow at a time, a column per status. Choose **Move** on a card to change its status. On a phone, choose which column to see from the column selector.

### Find a job from a paper label

Choose the team and type or paste `Fit maple handle` in **Title or identifier**. If two cards have that title, check their status and issue numbers. Use the identifier on the job sheet, such as `JIG-41`, to narrow the search. If an accented word is hard to match, try another part of the title.

On a phone, check **Board column**. If Review shows **0 on this page, 4 total**, keep Review selected and use **Next** or **Previous** to find those cards. If Review has no matches on any page, choose a column with cards.

If nothing matches, check the filters shown with the empty result. For example, change **Priority** from **Urgent** to **All** to keep the title and include other priorities. Clearing the search leaves the other filters in place. **Reset controls** clears the search and restores the defaults.

**Issues** and **Board** remember their own searches and filters. Switch to **List** and back to **Board** to return to the last Board search. In a saved view, reload to discard temporary changes and return to the saved settings.

## Saved views

Save filters, sorting and grouping as a list or board, privately or shared with the workspace. Under **Saved views**, anyone who can see a shared view can open or copy it. Only the person who saved it can change or delete it.

If you save a view from **Created** or **Subscribed**, each person sees issues they created or follow, including completed issues. **Reset controls** clears the filters and keeps that personal list. To watch the same release together, start from **Issues** or **Board**.

## Projects and cycles

**Projects** group work toward a goal, with a lead, an optional target date and a status you set: Planned, Active, Completed or Canceled. Archiving a project hides it but keeps its issues.

**Cycles** are stretches of time for one team, with an optional capacity. When a cycle ends, unstarted and started work rolls into the next cycle; if there is no next cycle, it is uncommitted and the closed cycle says so. A closed cycle keeps its numbers as they were.

## Search and shortcuts

Search finds issue identifiers and text, projects, labels and saved views. Press Command-K or Ctrl-K to open search anywhere. Press C for a new issue, and G then M, G then C or G then P for My work, Current or Projects.

## Initiatives

Open **Initiatives** from the sidebar or the mobile More menu. Create an initiative with a name, owner, description, target date and Planned, Active or Completed status.

Choose a parent to nest initiatives up to three levels. Vector refuses a fourth level and cycles, including moves of a subtree that would exceed the limit. Choose projects on each initiative; a project can appear in several initiatives. The hierarchy shows nested projects and the teams working on them. Workspace members can see public-team projects across teams.

Owners, Admins and Members can create, edit and attach projects. Guests cannot open initiative pages or API doors. Subscribe to an initiative for new matching issues and status changes in its projects and descendant initiatives, using your normal notification channels.

Slack/Discord bindings, initiative deletion and INIT-002 roll-ups are not available.
