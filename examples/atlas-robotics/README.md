# Atlas Robotics

Atlas is an invented 120-person hardware startup in Berlin. Fleet Reliability
tracks faults from warehouse pilots and bench tests on an autonomous pallet
lift, a tote carrier and a load-test rig. A hardware fault goes to bench
reproduction before the team schedules a fix.

## Start an Atlas checkout

Use a fresh Git worktree or checkout, then apply the example from its root.
The patch changes the app palette, the separately consumed installer and auth
branding, the lobby theme and the sign-in wording. The sign-in sentence and
browser title require product source changes in this seed revision. The patch
targets the installed app and installer.

If the runtime download fails and npm is available, run the commands in a
shell with the seed's pinned Node and pnpm on PATH:

```sh
npx --yes --package node@22.20.0 --package pnpm@10.12.4 --call bash
```

```sh
git apply --check examples/atlas-robotics/branding.patch
git apply --index examples/atlas-robotics/branding.patch
rer install
rer run sources:lock
git add sources.lock.json
rer run sources:check
git commit -m 'Brand the Atlas Robotics checkout [skip ci]'
install -d -m 700 .seed/installer
install -m 600 examples/atlas-robotics/setup-answers.json .seed/installer/atlas-answers.json
rer setup --answers .seed/installer/atlas-answers.json --non-interactive
rer dev
```

Use the private owner link printed by `rer dev` and finish `/setup`. In
development the sign-in page is a persona picker. To review the ordinary
customer sign-in form, stop development, run `rer preview`, and visit its
`/signin` route in a fresh browser session.

## Record and find the affected robot platform

1. Open **Settings → Teams → Fleet Reliability → Fields**. Add a field named
   **Robot platform** with options **Atlas Lift 2**, **Atlas Tote 1** and
   **Bench rig** in that order. The first two are deployed robot platforms.
2. Open the team's **Workflow** tab. Add **Needs bench reproduction** in the
   **Backlog** category. With the new row's reorder handle focused, press
   Arrow Up until it sits above the existing Backlog row and shows **Default**.
   This changes the default for new ordinary issues with no status selected.
   Intake uses the team's Intake default.
3. Choose **New issue**, keep **Fleet Reliability** and use the issue title
   **Lift drops its pallet-present signal after an e-stop reset**. In **Optional
   context**, set **Robot platform** to **Atlas Lift 2** and leave **Status** at
   **Default for team**. Submit and confirm the issue is in **Needs bench
   reproduction**. Copy the resulting issue identifier.
4. In **Issues**, the new row shows **Robot platform: Atlas Lift 2**. In **Search**,
   enter `field:Atlas Lift 2` to find issues with that exact option. Searching
   for an option this way uses its stored assignment even if an issue's prose
   never names the option. A plain text query still searches issue prose.

## Export and restore

Stop development and run the example check with the identifier you copied.

```sh
rer export --output exports/atlas.rer
node examples/atlas-robotics/check-archive.mjs exports/atlas.rer FLEET-1
```

The check joins the issue's field and option IDs to the archived definitions
and verifies that its status is still the team's default Backlog status. It
prints only the result for that issue. The source patch
stays in Git. The installation archive carries the team settings and issue data.
Follow the [backup and upgrade guide](../../docs/ADAPTED-UPGRADES.md) to restore
into an empty checkout with matching source. Repeat the list and Search checks
there. Leave restored effects held during rehearsal.
