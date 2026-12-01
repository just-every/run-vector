# Your team and settings

## Invite people

Open **Settings → People → Invite**, enter the person's name and email, then choose a role.

| Role | Access |
| --- | --- |
| Member | Creates and changes work in visible teams. Team settings depend on team ownership and permissions. This is the default. |
| Guest | Reads and contributes in explicitly selected teams. Choose at least one team. Other teams are hidden, including public teams. |
| Viewer | Reads work in every public team and in any private teams you select. Viewers cannot create issues, comment, or change work. Leave private teams unselected for public-only review. |
| Admin | Administers the workspace, including people, teams, and connections. |
| Owner | Also manages Owner and Admin roles and reviews restored installations. |

Owners and Admins can invite Members, Guests and Viewers. Only Owners can invite, promote or remove Owners and Admins. An Owner or Admin can let Members invite other Members. To change a role, open that person's record from **People**. Current access applies to their next request.

In local development with the default mail setting, the invitation is ready in the sign-in chooser. To switch accounts, open **Sign in** from the invitation receipt in the browser already admitted through the private development entry and choose **Sign in as [invitee name]**. To keep both sessions, admit a second browser profile or private window through the private entry on the same computer, then visit `/signin` and select the invitee there. The chooser is available through `rer dev`. Stop Preview first if you used it. On a hosted installation, the invitee uses the single-use email link.

Check a narrower account by opening an allowed issue, looking for a known issue from an excluded team in Search, and attempting to open its direct link. A Viewer can read the allowed issue and cannot change its status or add a comment. A Guest can add a comment in their assigned team, and work in other teams stays hidden.

Removing someone signs them out everywhere, cancels their unused links and invitations, and keeps their past work in the history. The person who installed Vector stays an Owner, and the last Owner can't be demoted or removed.

## Workspace time

Settings sets the workspace timezone. Cycles and due dates use it.

## Teams and workflows

Each team has its own identifier prefix (like `FLW`) and its own workflow. A new team starts with Intake, Backlog, Unstarted, Started, Completed, Canceled and Duplicate. You can add, rename and reorder statuses; removing one asks which status its issues should move to. Archiving a team keeps all its issues and history and stops new work going to it. Only Owners, Admins and the team's owners archive or unarchive a team, whatever else the team lets its members manage.

## Labels

Owners and Admins create, rename, recolour and delete labels in **Settings → Labels**. Merging a workspace label into another rewrites issues, projects and saved-view filters in one transaction. A destination used by projects must have project use enabled. Deleting a label removes it from issues and from saved views.

Members can open **Settings → Labels** to read workspace label names and colours. This read-only list offers no creation, rename, recolour or deletion controls; workspace label management remains with Owners and Admins. Members create labels from an issue’s Labels picker instead. Owners and Admins can change **Who may create labels** in Settings → Labels to restrict creation to themselves; the next browser, session or scoped API creation request follows that permission.

## Notifications

Each person chooses which notifications reach their Inbox and whether assignments and mentions also arrive by email. See [Notifications and email](notifications.md).

Owners and Admins choose **Who may create teams** in Settings → Teams. The default is **Owners and Admins only**. With **Members too**, a Member can create a public team and becomes its first team owner. Restoring the default refuses their next creation request without changing teams already created. Guests cannot create teams. The browser, session and scoped API doors use the same current permission.

A public team can use **Open** membership or **Invite only**. Owners, Admins and that team’s owners choose the mode and can explicitly enable membership requests. An invite-only team refuses immediate self-joining; requesting creates a pending request without membership. The team’s owners and Admins approve or decline requests, and repeated approval has no further effect. Public work remains workspace-visible under either mode. Guests never self-join or request.
