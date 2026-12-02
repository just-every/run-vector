# Move a software team from Asana to Vector

An agent with a Vector Owner session can review and import a downloaded Asana
resource export with two Owner-assembled Asana API files. The import is local to Vector. Use
read-only access when obtaining the source files, and keep them private. The
Vector command needs only the files and the destination Owner session.

## Files

- **Resources** — The gzip JSON Lines download from Asana's resource export.
  Request `task` and `team` for the same workspace. The importer accepts the
  original `.jsonl.gz` or its decompressed `.jsonl`. Include task IDs, subtype,
  workspace, project memberships and privacy context, names, notes, timestamps,
  completion, assignee, followers, parents, dependencies, stories and
  attachments. Include team ID, name, organization, visibility and members.
  Resource exports require an eligible Asana service account on Enterprise+ or
  the Compliance Management add-on. Asana includes only undeleted objects in this export. A reference to a
  deleted task can still have no resolvable target in a handover.
  [Asana resource export](https://developers.asana.com/reference/createresourceexport)
- **Projects** — Save the full `data` array from
  `GET /workspaces/{workspace_gid}/projects`, joining all pages into that array
  and setting `next_page` to `null`. Include both archived and active projects
  by collecting `archived=true` and `archived=false` results.
  Request `gid,resource_type,name,workspace,team,privacy_setting,default_access_level,owner,members,followers,notes,archived,created_at,modified_at,completed,completed_at,start_on,due_on`.
  [Asana workspace projects](https://developers.asana.com/reference/getprojectsforworkspace)
- **Memberships** — Save the full `data` array from
  `GET /workspaces/{workspace_gid}/workspace_memberships`, joining all pages
  into that array and setting `next_page` to `null`. Request
  `workspace,user,user.name,is_active,is_admin,is_guest,is_view_only`.
  The membership response identifies the user and their workspace license.
  Asana counts an outstanding invitation as active.
  [Asana workspace memberships](https://developers.asana.com/reference/getworkspacemembershipsforworkspace)

When assembling the two API files, the Owner or their agent adds these Vector
review fields alongside `data` and `next_page`. Keep the Asana records intact.

- In the memberships file, `vector_confirmed_joined` lists independently
  confirmed, currently joined people. Each entry has the form
  `{"membership_gid":"7201","user_gid":"7101","email":"member@example.test"}`.
  Match the user GID to an authoritative email and a current joined roster
  that distinguishes pending invitations. The users endpoint exposes email.
  The workspace membership endpoint documents a compact user and does not
  list `user.email` among its field options. Matching names or copying all
  `is_active` rows cannot establish who joined. Leave unverified people
  out of the list. The importer checks both GIDs, the license flags and
  any email already present on the source user.
  [Membership status](https://developers.asana.com/reference/getworkspacemembership)
  · [Asana users](https://developers.asana.com/reference/getuser)
- In the projects file, `vector_workspace_editable` lists project GIDs, for
  example `["7400"]`. Include a project only after verifying that people
  who could read or edit its work in the destination have corresponding
  access in Asana. Inspect effective user and team grants, including
  project-specific viewers and commenters. Public visibility and an editor
  default alone cannot establish this. Vector independently checks project
  visibility, default access and the owning team.
  [Project access levels](https://developers.asana.com/reference/getproject)
  · [User and team grants](https://developers.asana.com/reference/getmemberships)

Without these confirmations, preview lists the unverified people and projects
as omissions. Tasks linked to an omitted project are withheld. Correct the
files and preview again before approving a partial move. Apply permanently
binds the receipt to these exact expanded files.

The three files must identify the same workspace. This profile is tested against
a synthetic fixture following Asana's documented format. An actual customer
export has not been used. The business-wide organization export and project menu
CSV/JSON are different inputs.

## Review and apply

Take a Vector archive restore point before applying to an installation with
existing data. Supply an absolute path to a mode-0600 Owner session file
containing the session cookie. The command accepts HTTPS, or loopback HTTP
for a local installation.

```sh
pnpm import:asana preview --origin http://127.0.0.1:8787 --session-file /private/vector-session --resources /private/resources.jsonl.gz --projects /private/projects.json --memberships /private/memberships.json --review /private/asana-review.json
pnpm import:asana apply --origin http://127.0.0.1:8787 --session-file /private/vector-session --resources /private/resources.jsonl.gz --projects /private/projects.json --memberships /private/memberships.json --review /private/asana-review.json --yes
```

The [local rehearsal](IMPORT-EVIDENCE.md#asana-resource-export-and-workspace-api-files)
records the measured counts and sample.

The same operations are available at `POST /api/data/import/asana/preview` and
`POST /api/data/import/asana/apply` with the same-origin Owner session. The JSON
body contains `resources`, `projects` and `memberships` as base64 strings.
Apply also takes the returned `fingerprint`, `effectiveAt` and an explicit
`acknowledgeOmissions` boolean. Preview writes a private review containing counts,
IDs and reasons. Every entity has an input count, a carried count and a count
with a reason for each omitted record. `reused` is part of the carried count.
The receipt also lists field differences, missing requested task fields and Vector defaults. A missing relationship list has unknown cardinality. Successful apply
returns the stored receipt. An identical repeat returns the same receipt with
`replayed: true`. A changed file for that Asana workspace is refused. Repeated source GIDs with conflicting content are refused at preview. Undo a
complete move by restoring the pre-import archive into an empty copy.

## Mapping

| Source | Vector |
| --- | --- |
| Confirmed joined internal workspace member | Active Member, Admin or read-only Viewer according to the exported flags. An existing installation Owner with the same email is reused with their current privileges. Inactive members, guests and other email collisions are reported. |
| Public team and members | Team, native workflow and active members. The installation Owner administers the team. Vector assigns an available AS prefix. |
| Confirmed workspace-editable public project on a carried team | Project with title, plain notes, lead, dates, lifecycle and archive flag. The receipt records where Vector required a lead or an archive timestamp. Project-specific grants and subscriptions are reported. |
| Standard task in carried projects | Issue with exact title and plain notes, creation and modified instants, completion, active assignee, date-only start and due dates, and the first project link. The issue retains its Asana GID and supported task permalink as aliases. When Asana supplies a timestamp alone, Vector keeps the calendar date in the destination workspace timezone and reports the time loss. Additional projects and section placements are reported. |
| Task dependency and parent | Native relation when both tasks arrive and the relation is acyclic. |
| Task followers | Issue follows for active imported people. The import sends no invitations, sign-in messages or notifications. New members start with email off because Asana email preferences are not in these files. Existing imported deadlines do not generate due or overdue reminders. |
| Comment story | Native comment with source author name, text and time, including departed authors. Other story types are reported. |
| Attachment metadata, tags and custom fields | Reported by source ID. The resource export has no file bytes or durable attachment URL. |

Private or unverified team, project and task access is withheld rather than
widened. For a task in more than one project, every project must pass that
access check before the task is eligible. A task with no project has no
verified workspace-public visibility. Preserve source files separately for
historical data and unsupported fields.

The admission limit is 4 MiB across the expanded files, 4,000 top-level
records and 16,000 total records and relationships. The stored receipt is
limited to 512 KiB. Limits return an explicit refusal before publication.
The receipt and all native rows commit in one D1 transaction. Use the
fixture evidence for local scale. Hosted limits have not been measured.
