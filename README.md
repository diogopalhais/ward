<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/banner-dark.png">
  <img alt="Ward, the control panel for Claude Code: the pixel ward logo and its wordmark, above a row of agent creatures that work, wait and sleep" src="docs/images/banner-light.png">
</picture>

<a href="LICENSE"><img alt="License" src="https://shieldcn.dev/github/license/diogopalhais/ward.svg?variant=secondary&mode=dark"></a> <a href="https://github.com/diogopalhais/ward/commits/main"><img alt="Last commit" src="https://shieldcn.dev/github/last-commit/diogopalhais/ward.svg?variant=secondary&mode=dark"></a> <a href="https://docs.claude.com/en/docs/claude-code/overview"><img alt="For Claude Code" src="https://shieldcn.dev/badge/Claude%20Code-companion.svg?variant=branded&brand=claude&mode=dark"></a>

The control panel for Claude Code on your Mac. It sits beside your terminal and shows where every agent stands, how the day is going across all of them, and which ones wait on you. You act on any of them from the same window.

**Website:** [diogopalhais.xyz/ward](https://diogopalhais.xyz/ward/), with a live demo.

## Features

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/screenshot-dark.png">
  <img alt="Ward in an 811 pixel window, shown as two panes: the top of the page, with the tabs, the day's totals and the list of agents that need you, and the cards further down. Agents that wait on you are orange, with their choices as buttons, and each agent has a pixel creature whose pose shows its state." src="docs/images/screenshot-light.png">
</picture>

Ward does three jobs: it shows the state of each agent, it shows the state of everything at once, and it lets you act without looking for the right terminal tab.

### Each agent

- **Live state:** working, waiting, asking you something, idle or in the background, with the tool it runs now. Agents are grouped by project, in an order that does not change. An agent that is finished, or idle for an hour, folds into one line.
- **Progress:** the steps of its task list, its subagents and the agents it started, and its recent activity.
- **Changes:** every file it changed, also through shell commands and subagents, and how far each one got: uncommitted, not pushed or pushed. Click a file to open it in its default app; scripts and TypeScript open in your editor. Each file shows its lines added and removed, and a click on them shows the diff. This comes from git on your Mac, so a commit, a push or a missing remote never hides a change.
- **Its pull request:** whether it can merge and what stops it, the checks that fail or still run, and the reviews, comments and unresolved threads. It follows the branch the agent pushed, also in another repo or worktree.
- **Cost and limits:** its cost, how full its context is, its model and its permission mode.
- **What Claude reports:** issues, decisions, risks, insights, milestones and follow-ups, which Claude sends as it works.

### Everything at once

- **Today's totals:** one line at the top, which opens to show agents by state, the time they waited on you, the day's cost, lines added and removed, and your plan's usage limits with the time each one resets.
- **Each project in one panel:** an **Agents** tab with its agents, a **Repo** tab with its GitHub details, the pull requests and CI checks that need you and the commits not pushed yet, and a **Services** tab with what its agents left running. A tab's count turns amber when it holds something that waits on you.
- **Standup:** the last two days, per project: the pull requests and commits that shipped, what is still open, what each agent worked on and what Claude left for later. Copy it as text to paste in a chat.
- **No rush:** questions that can wait. Claude asks, says what it assumes and continues. Answer when you like: Ward sends it when the agent is next idle and its input is empty.
- **Services:** every dev server and other process that listens on a port, with who started it (an agent or one of its subagents, you in a terminal, or launchd) and how. Services left by ended agents are marked, so leftovers are easy to find.
- **Insights, scheduled tasks and background jobs** from every agent, in one list each.
- **Your setup:** the CLAUDE.md, settings, MCP and memory files that shape each run, and your skills with 30 days of use. Each file opens in the editor you pick.

### What needs you

- **Needs you:** a list above the projects of every agent that waits, prompts first. Click one to show its card.
- An agent that waits on you turns orange where it is, plays a sound and its creature waves at the top of the window: hover it to see what it asks, click it to open its card. The logo’s eye glows orange while anything waits, and closes when all is quiet. An agent whose last reply ends with a question counts too: answer it, or set it aside with **Not now**.
- **Alerts on this Mac:** choose them with the bell at the top of the window: a sound and a notification when an agent needs you, and a notification when one finishes. A click on a notification opens the agent’s card. Notifications are off until you turn them on, and need Apple’s command line tools (`xcode-select --install`).

### Act from the window

- **Limits:** with the bell, set what an agent may cost and how long it may work without a stop. When one passes a limit, you get a notification and its card says so. The agent continues.
- **Answer:** allow or deny permission prompts, answer questions with an option or your own words, refuse a command and say what to do instead, reply, compact, stop, or jump to the agent's pane. When Claude asks to go ahead, the card shows what it will do, summarised by Claude Haiku, with a button that names it, such as “Commit and push”. When it sends, publishes, merges or deletes something, the button asks for a second click.
- **Undo:** Ward holds an answer, an Ok or a reply for 5 seconds before it sends it. Take it back with Undo or `u`, or press Send now. If the prompt changed in the meantime, Ward does not send it and says so.
- **Start a plan:** when an agent has written a plan for you, its card shows the plan’s title and parts. Open it in your editor, ask for changes, or start it with one click.
- **Take the next step:** each card shows how far the work is (Planned, Changed, Committed, Pushed, PR, Merged) and one button for what comes next: commit, push, create the PR, update the branch, fix the checks, address the comments, mark it ready, merge, clean up. A menu holds the other steps that apply. Each one sends Claude a prompt you can read first, and Claude follows the repo's own rules. A merge asks for a second click. Every repo or worktree the agent works in gets its own line.
- **Close:** ends an agent with /exit, stops its background tasks and the services it started, and removes its card. Stop ends a leftover service with the processes it started.
- **Start:** a new iTerm tab running `claude` in any project or recent folder. A folder that is not on GitHub gets a helper that writes the prompt to publish it.
- **Resume:** opens an ended agent again, with its conversation, in a new iTerm tab: from its card, or from **Standup** when you closed it.
- **Run locally:** when an agent's project has a `dev`, `start` or `serve` script in package.json, or a `dev` or `run` target in a Makefile, its card has a button that runs it in a new iTerm tab. While the project runs, the card links to it instead.
- **Find an agent:** press `/` and type part of its title, project, branch or your last prompt.
- **Keyboard:** ↑ ↓ move between agents, `a` allows, `d` denies, `u` takes an answer back, `s` takes the next step, `r` replies, `j` jumps, `l` runs the project locally, `.` stops, `n` starts a new agent, `?` lists them all.

### From your phone

- **The same view, away from your desk:** your phone shows your agents as the Mac does, with their progress, changes and diffs, checks and pull requests, and a second page for the totals, standup, insights and services. You can answer, reply, undo and stop a turn there. It cannot close, run or merge anything, or open files.
- **Alerts:** your phone shows one when an agent has waited 10 seconds. It names the agent and its project. What the agent asks shows only when you choose it. See [Answer from your phone](#answer-from-your-phone).

Ward has no server of its own and no account. It asks GitHub for repo data through `gh`, and Claude Haiku for the Ok summaries through `claude`. If you turn on phone alerts, they go, encrypted, through the push service of your phone's maker, such as Apple's.

## Install

Ward runs on macOS. It needs Node.js 20.19 or later and pnpm. Actions work in [iTerm](https://iterm2.com) and Rex.

```bash
git clone https://github.com/diogopalhais/ward.git ~/ward
cd ~/ward
pnpm install
pnpm dev
```

Open <http://ward.localhost:29273>. Open <http://ward.localhost:29273/?demo> to see every state with sample agents.

Ward lists your agents with no other setup. **Connect Claude Code**, at the top of the window, adds the hooks and status line that give it prompt details, cost and context. To do it by hand, or to add the tool Claude reports with, see [the setup guide](docs/setup.md).

## Use it as an app

```bash
scripts/install-app.sh              # put Ward.app in ~/Applications
scripts/install-app.sh --uninstall  # remove it
```

Ward then has its own window and a Dock icon that counts the agents that need you, and needs no browser. It starts the server when it is off, and a click on a notification opens it. Links to other sites open in your browser. **Window › Keep on Top** (⇧⌘T) keeps it above your other windows.

The script builds the app on your Mac, so it needs Apple’s command line tools (`xcode-select --install`). Run it again after you move the folder or change a port.

## Update

When GitHub has a newer Ward, **Update** appears at the top of the window, with what is new. **Update and restart** gets it, builds it and restarts the server; your agents keep running, and the page loads again by itself. If a step fails, the version before stays in use.

Ward looks every half hour and when you come back to its window. It updates only a folder that is on `main` and has no changes of its own. If you installed Ward before it had this button, run `scripts/install.sh` once.

## Keep it beside your terminal

```bash
scripts/install.sh              # start Ward at login, add the ward command and iTerm's Toolbelt
scripts/install.sh --uninstall  # remove all three
```

- A login agent starts the server at login and restarts it if it stops. Its log is `~/Library/Logs/ward.log`. It gives out a finished build of the page, so changes to the files show only after an update or a restart.
- The `ward` command opens Ward from any terminal, in its app when you installed it, and starts it first if needed. `ward stop` stops it.
- An iTerm script adds Ward to the Toolbelt each time iTerm starts, and opens the Toolbelt in each window. It needs iTerm's Python runtime (**Scripts › Manage › Install Python Runtime**). Then tick **View › Toolbelt › Ward** once.
- Run the script again after you move the folder, change Node or change a port.

## Answer from your phone

This is off until you set it up. Open the phone panel at the top of the window: it guides you through three steps, and each one completes by itself.

1. **Connect this Mac.** Select the button and sign in to [Tailscale](https://tailscale.com), a private network between your own devices. Ward runs a small Tailscale node of its own, so you need no app, password or VPN on the Mac. It installs Tailscale's command-line tool with Homebrew if it is missing. If your Mac already uses Tailscale, Ward uses that.
2. **Connect your phone.** Scan the code to get the Tailscale app, and sign in with the same account.
3. **Pair your phone.** Scan the code to open Ward. On an iPhone, tap **Share › Add to Home Screen**, open Ward from there and type the code: only the Home Screen app can show alerts.

Then tap **Turn on alerts** on the phone.

If the address does not open on the phone, check that Tailscale is on there. The address does not open on the Mac itself, unless the Mac uses the Tailscale app.

A code pairs one phone and lasts 10 minutes. The panel lists the paired phones, and **Remove** cuts one off at once. Your Mac must be awake, and the agent must run in iTerm or Rex.

**Dev servers on your phone:** tap a service's port to open it, such as `:5174`. It works away from home too, and the server needs no `--host`. Ward passes the requests to `localhost`, only from a browser that a paired phone opened, for 12 hours or until the service stops. A page that calls another `localhost` port itself does not reach it from the phone. Ward's own servers and Node's debugger never open.

Ward's node runs in a macOS sandbox, so other devices can reach only the phone page through it, not the other servers on your Mac. Its name in your network is `ward`. Like every https address, that name appears in a public list of certificates.

A paired phone gets what Ward shows on the Mac, except Setup and Skills: that includes file paths, diffs of changed files and costs. It goes from your Mac to your phone through Tailscale's encrypted connection.

The page has a server of its own on port 29276 (`WARD_PHONE_PORT`), which accepts requests only through Tailscale and only from paired phones. Never share Ward's main port with other devices: it has no login.

## The address

Ward is at <http://ward.localhost:29273>. macOS sends every `*.localhost` name to 127.0.0.1, so the name needs no setup, and the port is Ward's own, so it does not clash with other local services. To open it like an app, add the page to the Dock from Safari or Chrome.

If another program has the port, `ward` names it. To use another port, put `WARD_MAIN_PORT=<number>` in `~/.claude/ward/ports.env` and run `scripts/install.sh` again. The hooks, the status line and the Toolbelt follow. Then restart iTerm, which keeps the Toolbelt's old address until it quits.

**Without a port (optional):** `scripts/install-domain.sh` serves Ward at <http://ward.localhost>. It asks for your password, because it adds a packet filter (pf) rule for port 80. Every connection to port 80 on 127.0.0.1 then reaches Ward, so do not use it beside a container or proxy that needs port 80. `scripts/install-domain.sh --uninstall` removes it.

## Development

```bash
pnpm test        # unit tests
pnpm typecheck
pnpm probe       # print what Ward sees, then exit
```

### Use a branch beside main

The Ward you use every day runs from this folder, on main. A branch runs beside it from a second folder, a git worktree, so work in progress is usable without putting it on main:

| Address | Folder |
|---|---|
| http://ward.localhost:29273 | `~/projects/ward`, on main |
| http://dev.ward.localhost:29274 | `~/projects/ward-dev`, on a branch |

```bash
scripts/dev.sh my-branch   # check out my-branch in ../ward-dev (made from main if new) and serve it
scripts/dev.sh             # serve what ../ward-dev has checked out
scripts/dev.sh --stop      # stop the dev server; the folder stays
```

To change the branch from the window, click the branch name in the dev page's header, or the branch button in the main Ward's header. It refuses while the dev folder has uncommitted files or an agent works in it. Branches from before the dev server cannot run there.

Do the branch work in `~/projects/ward-dev`. A login agent keeps its server running, and it reloads as files change. The main server passes hooks and status lines on, so the dev page shows prompts and cost too. Only the main server plays the sound. The dev page says `dev` and its branch in the header. Merge the branch to main when it is ready, and **Update** in the main Ward brings it in.

## License

MIT. See [LICENSE](LICENSE).
