# Northwind Freight

Northwind Freight is a fictional 60-truck regional carrier based in Columbus, Ohio. Dispatch handles Ohio and nearby Midwest lanes from Columbus, Akron and Toledo. Dispatch coordinator Erin Walsh owns the workspace. Morgan Lee, a customer-service coordinator, needs to read active dispatch work without changing it or seeing private shop work.

## Start the adaptation

Apply the branding patch from a clean checkout of this seed revision on your own branch.

```sh
git apply --check examples/northwind-freight/branding.patch
git apply examples/northwind-freight/branding.patch
rer install
git add public/rer-theme.css src/branding.json src/ext/config.ts
rer run sources:lock
git add sources.lock.json .edition
rer run sources:check
```

The patch sets the app palette, name and installed sign-in copy in `src/ext/config.ts`. Setup uses the configured name. `src/branding.json` sets the local identity and confirmation color. `public/rer-theme.css` sets the Lobby button color. Commit the applied source separately from your installation data. If the pinned Node or pnpm download fails, use the [npm fallback](../../docs/INSTALLER.md#when-a-pinned-download-fails).

On an empty checkout, copy the sample answers to a private, checkout-relative path. These example addresses use the reserved `.test` domain.

```sh
mkdir -p exports
install -m 600 examples/northwind-freight/setup.answers.json exports/northwind.answers.json
rer setup --owner-email erin@northwind-freight.test --answers exports/northwind.answers.json --port 8791 --non-interactive
rer dev
```

Open the private development entry and choose **Open my workspace**. The team is **Dispatch**, its issue prefix is **NWF**, and the workspace clock is **America/New_York**. To review the ordinary sign-in page, stop development, run `rer preview`, then visit `/signin` at the ready address in a signed-out browser. Check **Sign in to Northwind Dispatch** and its email instructions. Stop Preview before resuming development.

## Configure Dispatch

1. In **Settings → Teams → Dispatch → Planning**, turn **Enable cycles** off. Dispatch runs a continuous queue across shifts. This hides the cycle controls and pauses cycle automation for the team while preserving prior commitments and history.
2. In **Settings → Labels**, use **New label** to create **Late arrival** with color `#24574a`. On **New issue**, title an issue **Akron pickup moved to 14:30**, expand **Optional context → Labels**, and select **Late arrival** before creating it. Add a short shift-handoff comment and a text attachment.
3. On **Issues**, set the **Label** filter to **Late arrival**. This is an exact category search. An issue whose title mentions “late arrival” without the label stays out. Global Search can still find the categorized issue by title or identifier. The native archive preserves the issue, label and association in `issues`, `labels` and `issue_labels`.
4. Create a private **Fleet maintenance** team with prefix **NWM** and one synthetic shop issue. In **Settings → People → Invite**, invite Morgan Lee (`morgan@northwind-freight.test`) as a **Viewer** and leave private teams unselected. Use the [local invitation flow](../../docs/guide/team.md#invite-people) to sign in as Morgan. Open the Dispatch issue and confirm its status is read-only and commenting is unavailable. Search for the shop issue and try opening its direct link. Both must keep it hidden.

The cycle switch, category and operator assignment are workspace settings that travel in the archive. The branding patch travels with source.

## Rehearse recovery and upgrade

Use [the archive rehearsal](../../docs/ARCHIVES.md#rehearse-a-local-restore) at the exact revision that produced the archive. Use Erin's email and a different port for the restored checkout. Re-export and compare before setup. After setup, rerun the exact label filter, download the attachment, confirm Dispatch cycles are still off and review Morgan in **Settings → Restore**. Allow Morgan to sign in again and repeat the role check with a fresh session. Leave future effects held.

Use [the upgrade guide](../../docs/ADAPTED-UPGRADES.md) for your candidate. In the original rehearsal, Northwind's adaptation of v0.5.0 merged v0.5.1, which changes hosted mail configuration without new migrations. That rehearsal edited sign-in and setup directly because those tags predate the branding hook. The business and release source merged cleanly, including separate lock entries. Regenerate and check the combined lock after a clean merge too. Repeat the archive restore and business checks on the candidate before adopting it.

A separate rehearsal added Northwind's SendGrid policy on the same line of `DEPLOY.md` that v0.5.1 changed. Git flagged that file. The resolution kept the release's provider choices and the business's narrower policy, then regenerated and checked the lock.
