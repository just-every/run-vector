# Harbour & Vine

Harbour & Vine is an invented Melbourne wine bar and bottle shop with 18 staff
across two venues, Fitzroy and Carlton. Both venues share one operations team.
Staff use Vector for stock discrepancies, equipment repairs and handoffs between
the shops.

## Set up a fresh local copy

Run these commands from the root of a fresh Vector checkout or worktree. First
follow [Start from an existing checkout](../../docs/INSTALLER.md#start-from-an-existing-checkout)
through `rer install`. Copy the example branding into the edition's editable
files and place the setup answers in the checkout's private installer directory:

```sh
cp examples/harbour-and-vine/config.ts src/ext/config.ts
cp examples/harbour-and-vine/branding.json src/branding.json
install -d -m 700 .seed/installer
install -m 600 examples/harbour-and-vine/setup-answers.json .seed/installer/harbour-and-vine.json
rer setup --answers .seed/installer/harbour-and-vine.json --non-interactive
rer dev
```

In a Linux container where setup claims the owner but fails during shutdown,
see [the subreaper instructions](../../docs/INSTALLER.md#setup-in-a-linux-container).

Open the private `RER_OPEN` link on the same computer. The review names Harbour &
Vine, uses `Australia/Melbourne`, and starts with the **Venue operations** team
and `HV` issue prefix. Choose **Open my workspace**. The wine-red accent has a
lighter equivalent for dark mode.

## Categorise issues and move the daily reminder

1. In **Settings → Labels**, create **Site: Fitzroy** (`#762C46`) and
   **Site: Carlton** (`#3E644D`). Add both labels to work that affects both venues.
2. In **Settings → Workspace**, set **Daily reminder** to **15:30**. The shared
   time zone is Melbourne, so staff on the workspace zone get due reminders
   before the 16:00 evening handover. Reload Settings to confirm it saved.
3. Create **Check tasting fridge seal** with **Site: Fitzroy**, and **Reconcile
   Thursday bottle delivery** with **Site: Carlton**. On **New issue**, expand
   **Optional context** to find **Labels**. On **Issues**, use the **Label**
   filter to see only the corresponding issue. In **Search**, enter
   `label:Site: Fitzroy` or `label:Site: Carlton` to find it by site.
4. Stop dev with Ctrl-C in its terminal. Run
   `rer export --output exports/harbour-and-vine.jsonl --non-interactive`. Check
   that `labels` contains both sites and that the `issue_labels` rows link each
   exported issue to its selected site. Use a new output path on a repeat run.
5. Run `rer preview` and open `/signin` at the preview address in a fresh
   browser session to review the Harbour & Vine shift-operations wording. Stop
   the preview when finished.

The category and reminder use native workspace settings. The name, sign-in
copy and palette use the edition's [branding extension points](../../docs/ADAPTING.md).
The example includes a synthetic local owner and uses the local mail
configuration.
