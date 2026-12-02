# The Linear API file

Linear's CSV export ([Exporting data](https://linear.app/docs/exporting-data))
carries issues and their parent references. Linear’s GraphQL API also provides
comments, attachment links, relations and issue subscribers. You can produce one JSON file with
them, on your own machine with your own Linear API key, and Vector merges it
with the CSV in the same reviewed run (`--format linear-api-json`, or "Linear CSV
with API file" in Settings → Move in).

Vector never calls Linear, never holds your Linear key, and never fetches a
link from the file.

## Make the file

Create a personal API key in Linear (Settings → Security & access). The API
takes it in the `Authorization` header with no `Bearer` prefix
([GraphQL API](https://linear.app/developers/graphql)). From this checkout:

```sh
LINEAR_API_KEY=lin_api_your_key node scripts/data/linear-api-file.mjs --team ENG --out /absolute/linear-api.json
```

`--team` is the team key (the `ENG` in `ENG-123`). Run it once per team you move.
The script pages through every issue of that team, including archived ones, and
through any issue with more than 50 comments, attachments, relations or subscribers, then
writes the file with mode 0600. Your key stays in the environment variable; it is
never printed or written.

The script sends this query to `https://api.linear.app/graphql`, 25 issues at a
time, following `pageInfo.endCursor` while `hasNextPage` is true
([Pagination](https://linear.app/developers/pagination)):

```graphql
query VectorMoveIn($team: String!, $after: String) {
  issues(first: 25, after: $after, includeArchived: true, filter: { team: { key: { eq: $team } } }) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id
      identifier
      sortOrder
      parent { identifier }
      team { visibility }
      comments(first: 50) { pageInfo { hasNextPage endCursor } nodes { body createdAt user { displayName name } externalUser { name } botActor { name } } }
      attachments(first: 50) { pageInfo { hasNextPage endCursor } nodes { title url } }
      relations(first: 50) { pageInfo { hasNextPage endCursor } nodes { type relatedIssue { identifier } } }
      subscribers(first: 50, includeDisabled: true) { pageInfo { hasNextPage endCursor } nodes { id email } }
    }
  }
}
```

For a longer connection it asks for the next page of that one connection:

```graphql
query VectorMoveInMore($id: String!, $after: String) {
  issue(id: $id) { comments(first: 50, after: $after) { pageInfo { hasNextPage endCursor } nodes { body createdAt user { displayName name } externalUser { name } botActor { name } } } }
}
```

(with `attachments`, `relations`, or `subscribers` in place of `comments`). The field names come
from Linear's published schema: `Issue.identifier`, `Issue.parent`,
`Comment.body`, `Comment.createdAt`, `Comment.user`, `Comment.externalUser`,
`Comment.botActor`, `Attachment.title`, `Attachment.url`, `IssueRelation.type`
(`blocks`, `duplicate`, `related`, `similar`) and `IssueRelation.relatedIssue`.

## The shape Vector accepts

```json
{
  "format": "vector-linear-api-v1",
  "issues": [
    {
      "identifier": "ENG-123",
      "parent": { "identifier": "ENG-100" },
      "team": { "visibility": "public" },
      "subscribers": { "nodes": [{ "id": "00000000-0000-4000-8000-000000000001", "email": "jane@example.com" }] },
      "comments": { "nodes": [ { "body": "Markdown text", "createdAt": "2025-03-04T10:11:12.000Z", "user": { "displayName": "Jane", "name": "Jane Doe" } } ] },
      "attachments": { "nodes": [ { "title": "Design", "url": "https://docs.example.com/design" } ] },
      "relations": { "nodes": [ { "type": "blocks", "relatedIssue": { "identifier": "ENG-124" } } ] }
    }
  ]
}
```

`parent` may be `null`; `comments`, `attachments` and `relations` may be absent.
A comment's author is the first of `user.displayName`, `user.name`,
`externalUser.name` and `botActor.name`.

## What Vector does with it

Each API issue joins the CSV row with the same `ID`, and travels with that row:
the reviewed fingerprint, retained originals (both files, byte for byte) and the
"changed file conflicts" rule cover it like any column.

- **Comments** become imported comments with their original body and creation
  time. The author's name is kept as a read-only name snapshot, shown as
  "Jane (imported)". No operator is created for that person, no mention resolves,
  no notification, mail or webhook is sent.
- **Issue subscribers** become followers if their exact email matches an active Vector member who can already see the team. The review lists inaccessible, missing, inactive and repeated subscribers by source issue row and user ID. A known source team with different destination visibility blocks issue preview.
- **Attachments** become named links through the same HTTPS-only rule as links a
  person adds (ISSUE-009). Vector never fetches them. Any other scheme
  (`javascript:`, `http:`, `file:`, or a URL with credentials) is refused with its
  row, and nothing of the run is written until it is fixed.
- **Relations.** `blocks` becomes a dependency (the related issue is blocked) and
  `duplicate` makes the issue a duplicate of the related issue, when both issues
  are in the run. When the other issue is not in the run, the relation is not
  linked and the reconciliation report lists it with its row. `related` becomes a symmetric related link without blocking when both issues
  are imported in this run. Reciprocal entries produce one pair. `similar` has
  no matching link and remains in the report.
- **Parent** fills in a parent the CSV left empty.
- **Attachment file bytes** are not in the API file (it lists links), and the
  report says so.

Refused before anything is written, each with its position and Linear ID: an
issue in the API file that is not a row of the CSV, a comment for such an issue,
an unsafe link, a malformed node, or a repeated identifier.

No owner API file has been supplied. This is tested with files from the
generator in `tests/fixtures/import/linear/generate.mjs` and with the export
script against a local stand-in for Linear's endpoint, not against Linear.

## Move people before issues

The roster command accepts a GraphQL JSON response. Linear’s separate Settings → Administration → Members CSV export is unsupported. Use the workspace owner’s read-only GraphQL export of `users`. Save the JSON response and follow `pageInfo.endCursor` until both the workspace users and every user’s team memberships are complete. Combine each connection’s nodes and keep its final `pageInfo`. Vector refuses incomplete responses and responses with GraphQL errors. The published API documents both the GraphQL [schema](https://linear.app/developers/graphql) and [pagination](https://linear.app/developers/pagination).

```graphql
query VectorRoster($after: String) {
  users(first: 50, after: $after, includeArchived: true, includeDisabled: true) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id name email active owner admin guest app disableReason createdAt archivedAt
      teamMemberships(first: 50) {
        pageInfo { hasNextPage endCursor }
        nodes { id owner createdAt team { key visibility } }
      }
    }
  }
}
```

If a member’s team connection has additional pages, use `user(id: …) { teamMemberships(first: 50, after: …) { … } }` and request the same fields. The file retains the GraphQL response shape `data.users.nodes`. Up to 300 people and 400 combined people and team memberships fit one reviewed roster file.

Prepare destination teams with matching privacy. The default matches team keys to Vector identifier prefixes. To reserve Linear keys as unambiguous issue aliases, choose distinct Vector prefixes and pass `--mapping` with a JSON object such as `{"ENG":"VENG"}` at roster preview. Restricted teams have no matching Vector visibility. Memberships with ambiguous legacy privacy are reported. A Vector Owner can see every private team, so the roster reports an owner whose source memberships do not cover them. Use your private owner session and absolute paths for all files.

```sh
pnpm run import:issues -- roster-preview --origin "$VECTOR_ORIGIN" --session-file "$OWNER_SESSION_FILE" --file "$LINEAR_USERS_FILE" --review "$ROSTER_REVIEW_FILE"
pnpm run import:issues -- roster-apply --origin "$VECTOR_ORIGIN" --session-file "$OWNER_SESSION_FILE" --review "$ROSTER_REVIEW_FILE" --yes
```

Preview and apply return counts and source IDs for people and memberships. Review the reported reasons before approving. Active people become eligible for Vector’s ordinary sign-in immediately. Suspended people stay inactive. Pending invites and application accounts are reported. An existing account keeps its name, role and grants. Guest rows require all listed source teams to match. The import creates no invitation, login credential, session or outbound message. Apply the issue file with the regular preview and apply commands after the reviewed roster is in place. Keep the two private reviews for exact replay and a local installation archive for whole-move recovery.
