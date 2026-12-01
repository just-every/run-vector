# Install Vector

You need Git. One line installs the global `rer` launcher, clones Vector and starts it; the installer brings Node and pnpm:

```sh
curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev just-every/run-vector
```

Have Node 22 or later? `npx -y @runeditrun/rer dev just-every/run-vector` is an alternative. The installer links `rer` at `$HOME/.local/bin/rer`. In a new terminal, run `export PATH="$HOME/.local/bin:$PATH"` before the `rer` commands below, or use `"$HOME/.local/bin/rer"` directly. See [the README](../README.md#run-it-on-your-computer) to keep that PATH setting.

Inside this checkout, rer selects the version pinned in `package.json`, independently of the global launcher’s version. Vector release numbers are separate: [tagged releases](https://github.com/just-every/run-vector/tags) use their own recorded CLI pin, while the install line follows `main`. See [the public install guide](guide/install.md) for default-branch and tagged-release choices. Run `rer dev` to try Vector with no setup command or provider account. A fresh checkout initializes the local placeholder owner `owner@run-vector.test`.

## When a pinned download fails

If the launcher cannot fetch Node or pnpm but npm can reach its registry, install the versions declared in this checkout. Run these commands from the checkout with an existing Node and npm, then keep the same `PATH` for setup and development.

```sh
vector_node=$(node -p "require('./package.json').engines.node")
vector_pnpm=$(node -p "require('./package.json').engines.pnpm")
vector_tools="$HOME/.local/share/vector-install-tools/$vector_node-$vector_pnpm"
npm install --prefix "$vector_tools" --no-save "node@$vector_node" "pnpm@$vector_pnpm"
export PATH="$vector_tools/node_modules/.bin:$HOME/.local/bin:$PATH"
rer install
```

## Configure a local owner

To choose your own local owner, optionally run `rer setup --owner-email EMAIL --non-interactive` before the first development run. Setup reads rer-setup.json, creates private .dev.vars, builds without settings, applies forward migrations and prepares one owner/workspace. Supply a private `--answers` JSON file for declared workspace, timezone and team choices. Repeating setup preserves existing settings, owner and data. Setup stops its temporary Worker before returning.

In a Linux container whose init leaves zombie processes behind, setup can claim the owner and still exit with a teardown error. Retry the same setup under a child subreaper. If Tini is available, use `tini -s -- rer setup --owner-email EMAIL --non-interactive` and retain the original `--answers` and `--port` flags if supplied. The retry preserves the existing owner and data.

An initialized placeholder owner cannot be silently replaced by setup. Keep the existing owner and data, or, only for a disposable local installation, stop development, retain any needed export, explicitly run `rer reset --yes`, then setup with the chosen mailbox. Reset deletes local owner, sessions and data.

Run `rer dev` and open the `RER_OPEN` link it prints to enter as the owner. `--as teammate` selects the second dev operator; legacy `--login` uses the same automatic owner entry. Development has no badge, toolbar or captured-mail UI. Keep `RER_OPEN` private: its fragment carries this checkout's dev key. Your first entry returns to `/setup`: review the prepared workspace and choose Open my workspace. If you revisit `/setup`, the completed review links back to the workspace. Local setup needs no provider credential and sends no email. Preview serves production output and prints its ready address without captured-mail sign-in. Stop the background development server with `rer dev --stop`.

The browser installer offers local installation only and rejects hosted-target answers. Deploy separately with `FIRST_OWNER_EMAIL="$OWNER_EMAIL" rer deploy --environment production`, using the owner-account inputs in DEPLOY.md. `OWNER_EMAIL` selects the hosted owner at deployment; the assignment maps it to the current adapter’s internal `FIRST_OWNER_EMAIL` binding. Local setup does not select the hosted owner. With `MAIL_PROVIDER=none`, the hosted owner uses `rer signin` from the deploying checkout with its Cloudflare credentials. See DEPLOY.md for SendGrid and Auth SSO inputs.

README.md gives the fresh-clone steps. SEED-COMMAND-CONTRACT.md lists flags, exits, reset inventory and state custody. DEPLOY.md describes owner-account deployment and its separate credential boundary. Local setup is not hosted deployment or mailbox delivery evidence.
