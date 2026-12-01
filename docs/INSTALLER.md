# Install Vector

You need Git. One line installs the global `rer` launcher, clones Vector and starts it; the installer brings Node and pnpm:

```sh
curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev just-every/run-vector
```

Have Node 22 or later? `npx -y @runeditrun/rer dev just-every/run-vector` is an alternative. The installer links `rer` at `$HOME/.local/bin/rer`. In a new terminal, run `export PATH="$HOME/.local/bin:$PATH"` before the `rer` commands below, or use `"$HOME/.local/bin/rer"` directly. See [the README](../README.md#run-it-on-your-computer) to keep that PATH setting.

Inside this checkout, rer selects the version pinned in `package.json`, independently of the global launcher’s version. Vector release numbers are separate: [tagged releases](https://github.com/just-every/run-vector/tags) use their own recorded CLI pin, while the install line follows `main`. See [the public install guide](guide/install.md) for default-branch and tagged-release choices. Run `rer dev` to try Vector with no setup command or provider account. A fresh checkout initializes the local placeholder owner `owner@run-vector.test`.

## Start from an existing checkout

From the checkout root, install the launcher if `rer` is missing. With Node and npm already available, run `npx -y @runeditrun/rer cli install`. Open a shell with the launcher on PATH:

```sh
export PATH="$HOME/.local/bin:$PATH"
rer install
```

If rer cannot fetch the pinned Node or pnpm directly but your configured npm registry works, provision both pins in a private directory and put them first on PATH. Run this from the checkout root using the system Node and npm:

```sh
vector_tools="$(mktemp -d)"
vector_node="$(node -p 'require("./package.json").engines.node')"
vector_pnpm="$(node -p 'require("./package.json").engines.pnpm')"
npm install --prefix "$vector_tools" --no-save "node@$vector_node" "pnpm@$vector_pnpm"
export PATH="$vector_tools/node_modules/.bin:$HOME/.local/bin:$PATH"
rer install
```

Keep that PATH in the shell you use for setup, development and verification. Once the dependencies are installed, run `rer dev`, or choose your local owner and workspace first using the next section.

## Choose a local owner and workspace

To choose your own local owner, optionally run `rer setup --owner-email EMAIL --non-interactive` before the first development run. Setup reads rer-setup.json, creates private .dev.vars, builds without settings, applies forward migrations and prepares one owner/workspace. Supply a private `--answers` JSON file for declared workspace, timezone and team choices. Repeating setup preserves existing settings, owner and data. Setup stops its temporary Worker before returning.

An initialized placeholder owner cannot be silently replaced by setup. Keep the existing owner and data, or, only for a disposable local installation, stop development, retain any needed export, explicitly run `rer reset --yes`, then setup with the chosen mailbox. Reset deletes local owner, sessions and data.

Run `rer dev` in its own terminal and open the private `RER_OPEN` link on the same computer to enter as the owner. When redirecting stdout or using a runner without a terminal, use the installed launcher's `rer dev --foreground` to keep the server attached. The launcher otherwise starts it in the background and prints its PID. Stop the foreground server with Ctrl-C or signal the reported PID for the background server. `--as teammate` selects the second dev operator; legacy `--login` uses the same automatic owner entry. Development has no badge, toolbar or captured-mail UI. The link fragment carries this checkout's dev key. Keep it out of shared logs. Your first entry returns to `/setup`. Review the prepared workspace and choose **Open my workspace**. If you revisit `/setup`, the completed review links back to the workspace. Local setup needs no provider credential and sends no email. Preview serves production output and prints its ready address without captured-mail sign-in.

## Setup in a Linux container

If setup claims the owner and then reports `Your application is running locally failed (Error)`, check whether the container's init leaves zombie child processes. Rer waits for its temporary runtime's processes to be reaped before reporting success. Use a container with a reaping init, or rerun the same setup command under a Linux subreaper such as Tini if available:

```sh
tini -s -- rer setup --owner-email owner@example.test --non-interactive
```

Reuse your original owner or `--answers` file. The repeat run retains the claimed owner and workspace.

The browser installer offers local installation only and rejects hosted-target answers. Deploy separately with `FIRST_OWNER_EMAIL="$OWNER_EMAIL" rer deploy --environment production`, using the owner-account inputs in DEPLOY.md. `OWNER_EMAIL` selects the hosted owner at deployment; the assignment maps it to the current adapter’s internal `FIRST_OWNER_EMAIL` binding. Local setup does not select the hosted owner. With `MAIL_PROVIDER=none`, the hosted owner uses `rer signin` from the deploying checkout with its Cloudflare credentials. See DEPLOY.md for SendGrid and Auth SSO inputs.

README.md gives the fresh-clone steps. SEED-COMMAND-CONTRACT.md lists flags, exits, reset inventory and state custody. DEPLOY.md describes owner-account deployment and its separate credential boundary. Local setup is not hosted deployment or mailbox delivery evidence.
