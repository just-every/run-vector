# Adapt Vector for your business

Start from a fresh checkout or a separate Git worktree. Keep your business
decisions with your edition and follow the [checkout installation
instructions](INSTALLER.md#start-from-an-existing-checkout) for the pinned tools.
The [Harbour & Vine example](../examples/harbour-and-vine/README.md) shows a full
local run using the following extension points.

| What you want to change | Where to change it |
| --- | --- |
| Workspace, timezone, initial team and issue prefix | On first setup, pass an owner-only JSON file to `rer setup --answers PATH --non-interactive`. Use the exact field names in [rer-setup.json](../rer-setup.json). On an existing workspace, use Settings for workspace time and teams. Changing setup answers does not rewrite an initialized database. |
| Installation name, light and dark accent, and sign-in heading and description | Edit [src/ext/config.ts](../src/ext/config.ts) before building or starting dev. `productName` appears in the app and its entry pages. `signIn` is optional. Keep the email instructions accurate for the sign-in you use. |
| Native auth and installer branding | [src/branding.json](../src/branding.json) supplies the native display name and colour. Native frames also read [public/rer-theme.css](../public/rer-theme.css). The standalone Vector marketing site's copy and artwork live under [src/core/app/site](../src/core/app/site). |
| An issue category such as Site, Department or Shift | In **Settings → Labels**, make a workspace label for each value. Choose it in **New issue → Optional context → Labels**, filter the **Issues** list by **Label**, and enter `label:Full label name` in **Search**. Use the Issues filter to page through or save results. |
| Daily due and overdue reminders | In **Settings → Workspace**, select **Daily reminder**. The time is interpreted in each assignee's time zone, which inherits the workspace zone until they select their own. |

Workspace labels work across teams and an issue can carry several. If the
business needs a single typed value, review FIELD-001 and FIELD-002 in
[CONTRACT.md](../CONTRACT.md) first. Team custom fields support issue entry, but
the complete custom-field list, search and import experience is still a target.

To review the sign-in copy, stop dev and run `rer preview`. Open `/signin` in a
fresh browser session at the preview address. Dev uses a local persona picker in
place of the ordinary sign-in page.

To check the category at export, stop the foreground server and run
`rer export --output exports/workspace.jsonl --non-interactive`. Use a new
filename. This is the private portable workspace archive. Label definitions are
`labels` rows, and `issue_labels` rows join `labels.id` to `issues.id`. Keep that
archive and local sign-in links out of commits and shared logs. See [Native
application archives](ARCHIVES.md) for the export and restore contract.

Verify from the real entry points: open the local owner link, finish workspace
setup, create two issues with different category values, filter and search for
each value, then inspect the exported association. Check your workflow change
after reloading Settings. Run `rer verify` for the seed checks.
