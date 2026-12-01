# Upgrade an adapted Vector checkout

Keep the exact Vector release you started from in your adaptation notes. An adapted checkout has its own commits. Merge the next release into a candidate checkout so you can review the source and rehearse the data upgrade while your installation still has its original source.

## Preserve the starting point

1. Read the target entries in [CHANGELOG.md](../CHANGELOG.md) and [RELEASE.json](../RELEASE.json), including any releases you skipped. Note the CLI pin, migration range, and provider setting changes.
2. Commit your customization and record its full SHA and starting Vector tag. Record which changes live in Settings and which live in source. Workspace choices such as teams, labels and cycle settings travel with the data. Provider credentials need fresh entry after restore. Branding and source patches travel with the Git revision.
3. Stop local writers and take a [stopped installation backup](ARCHIVES.md#rehearse-a-local-restore). Retain private settings and installation-key custody separately. For a hosted installation, retain deployment receipts, D1 and R2 backups, and a native archive from the [authenticated export](ARCHIVES.md). Rehearse without the live provider credentials or traffic.

## Merge in a candidate worktree

From the adapted checkout, use the official seed as `upstream`. If it is already named `origin`, skip adding a remote and fetch from `origin`. The commands below bring in v0.5.1.

```sh
git remote add upstream https://github.com/just-every/run-vector.git
git fetch upstream tag v0.5.1
git worktree add -b upgrade/vector-v0.5.1 ../vector-v0.5.1-candidate HEAD
cd ../vector-v0.5.1-candidate
git merge --no-ff --no-commit v0.5.1
git status --short
```

Review the diff even when Git merges it automatically. Files unique to the business merge cleanly, as do changes to different lines. In a shared file such as `src/ext/config.ts` or an app page, keep the business values and integrate upstream changes to the surrounding contract and behavior. A source merge cannot resolve a data-schema disagreement. Keep applied migrations byte for byte. If your fork added migrations, check the recorded ledger and ordering with the new release before continuing. Restore the old archive with matching source if the candidate refuses it, then rehearse forward migrations on that isolated copy.

Treat `sources.lock.json` as generated. If it conflicts, take the target release's lock as a starting point (`git checkout --theirs -- sources.lock.json` during the merge), stage it and the deliberately resolved files, then regenerate it from the combined source.

```sh
rer install
rer run sources:lock
git add sources.lock.json .edition
rer run sources:check
git diff --cached --check
git commit -m "Merge Vector v0.5.1 into the adapted installation"
rer verify
```

Resolve dependency manifest changes before updating the package lock with the pinned package manager. For a contract change, regenerate the touched clause views using [AGENTS.md](../AGENTS.md#lander-regenerate). Check the resulting merge with `git diff v0.5.1 HEAD` to see what the business still owns.

## Rehearse with the installation's data

- First restore and compare on the **matching** customized revision. This establishes a known-good recovery point.
- Repeat restoration with the candidate. If its schema changed, use the archive upgrade path in [Archives](ARCHIVES.md), or advance an isolated copy restored at the original revision. The archive comparison command covers same-schema pairs. For changed schemas, inspect the forward migration result and run the checks for your business data and workflow.
- Sign in freshly as the historical owner. Check existing issue identifiers, attachment bytes, saved views, settings and the permissions of a second operator. Keep integrations and future effects held during rehearsal.
- Adopt the reviewed candidate commit only once those checks pass. Preserve the last matching source and backup. A rollback to earlier code is possible only when that code can read the applied schema. Otherwise restore matching source, D1 and R2 together in separate resources and account for any writes made since the backup.

See [Northwind Freight](../examples/northwind-freight/README.md) for the v0.5.0 → v0.5.1 rehearsal.
