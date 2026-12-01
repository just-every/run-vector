# Back up and upgrade an adapted checkout

Keep two kinds of state. Commit your product configuration and source changes on
your adaptation branch. Workspace settings, team workflows, field definitions,
issue values, activity and original files live in the installation archive.
Provider credentials, sessions and installation keys have separate custody.
Keep the three together in your recovery plan.

## Take a backup at the running version

Stop the app before exporting or copying its local state. Use the source revision
that last ran the installation, since local export can apply the migrations in
the checkout. Keep the archive and commit ID in the same owner-only directory.
Run these commands from the root of the adapted checkout with a clean Git status.

```sh
VECTOR_BACKUP="$(dirname "$PWD")/vector-backup-$(date -u +%Y%m%dT%H%M%SZ)"
(umask 077 && mkdir "$VECTOR_BACKUP")
rer export --output "$VECTOR_BACKUP/workspace.rer"
git rev-parse HEAD > "$VECTOR_BACKUP/source-sha.txt"
```

Retain the commit in your source repository or make a private Git bundle with
`git bundle create "$VECTOR_BACKUP/source.bundle" HEAD`. For local recovery of the
same installation, also keep a stopped copy of the entire `.wrangler/state`
directory, including D1 and R2, and the corresponding `.dev.vars` in private
storage. Keep `.rer/deploy` with hosted recovery material if it exists. Keep
these private files out of Git and the archive. Record the historical owner's
email in your private recovery notes.

## Rehearse an upstream update

1. Start with a separate checkout or Git worktree at your adaptation commit. Keep
   its local data directory empty. Merge the upstream release or commit you intend
   to adopt. Resolve changes to your extension files there and retain the existing
   migration files byte for byte. Review incoming migrations and [release notes](../CHANGELOG.md).
2. Run `rer install` and `rer verify` from the candidate checkout. Copy the archive
   to its ignored `exports/` directory. Run `rer import --input exports/workspace.rer --yes`
   **before** `rer setup` or `rer dev`. For supported older v2 archives, import
   applies the original schema and then the candidate's forward migrations in
   isolated resources. See [Archives](ARCHIVES.md) for refusal and format details.
3. Run `rer setup --owner-email EMAIL --non-interactive` with the historical owner
   and start `rer dev`. Check the adapted surfaces, team rules, a known issue and
   its field values, and an original attachment. Review **Settings → Restore**.
   Keep effects held in the rehearsal checkout.
4. Keep the rehearsal result and the backup until the upgrade on the retained
   installation passes the same checks. For a local in-place update, stop the app,
   take a fresh backup if data changed during rehearsal, switch to the verified
   source, and run `rer install`, `rer setup` with the same owner, and `rer dev`.
   For hosted installations use the matching [deployment upgrade path](../README.md#update-an-installation).

On failure, retain the backup and candidate separately. Keep applied migrations
and their ledgers intact. Rehearse a restore of the pre-upgrade archive with its
matching source in empty resources if you need to recover that version.
