# MachineRoom

Watch coding agents work on your project as a live 3D machine room in the browser.

![The room with its orchestrator on top, two sub orchestrators and three coders at work](docs/images/overview.jpg)

The room above is a real session: Claude Code leads on top, Gemini 4 Neon (Antigravity) and GPT-6.2 Sol (Codex) lead as sub orchestrators, and Gemini 4 Hydrogen, GPT-6.1 Terra and DeepSeek V4.1 Flash write the code.

## What you see

- Agents: each agent is a wireframe shape in its own colour. Its harness and name float over it, and its model and effort sit under it, with what it is doing right now beneath.
- A team: the orchestrator sits on top. Each sub orchestrator floats over its own arc of the hub ring, with its coders inside it.
- Your project: folder cards orbit the hub slowly, far apart, each drifting on its own. A slider in Settings sets how far apart they sit.
- Work as it happens: a working agent sends a tunnel and a star to the file it touches. A new file or folder is drawn by a light trail as the star lands, and its label pops up when it arrives.
- State at a glance: rings around each agent turn white while it thinks, yellow while a command runs, green when it finishes and red when it fails.
- Sound: stereo machine sounds follow the room: a low tone for each star, a soft beep for each touch, a whir while an agent thinks. Play music, and the room pulses and dances to the beat.

![Close up on the team: the names over the shapes, the models under them](docs/images/team.jpg)

## Quick start

Requires Node 24 or newer, git, a browser with WebGL, and at least one supported harness (Claude Code, Codex, AGY (Antigravity), OpenCode, GitHub Copilot, Hermes or ACP) or a Direct API key.

```
npm install
npm run build
npm link
```

On Linux Mint 22 (and Ubuntu 24.04), apt installs Node 18, which is too old: `npm install` stops on `engine-strict` and scripts stop with `Node 18.19.1 is too old.` Install Node 24 with [nvm](https://github.com/nvm-sh/nvm) instead, then run the commands above again. The repository's `.nvmrc` names the version:

```
nvm install
nvm alias default 24
```

nvm keeps `npm link` per Node version, so run `npm link` again after you switch to another one.

Then from any project folder:

```
machineroom [FOLDER]
```

Without `npm link`, run this in the MachineRoom folder:

```
npm run serve -- up --root FOLDER --open
```

Starting the room in a terminal asks for a pairing value of 16 to 256 characters (press Enter to skip). On the room page, enter that value under Owner controls in Settings or the project picker to unlock owner actions and private reads. A room started with no terminal, with the prompt skipped, or on port 5173 shows the room but refuses owner controls.

The room listens on port 5174 by default (`--port <n>` picks another port). To try the demo tour without another project, start the room here with `npm run serve -- up` (press Enter at the pairing prompt) and open `http://127.0.0.1:5174/?replay&fixture=scenario-i&tour`.

MachineRoom keeps its records, logs and costs on this computer; the agents still send your code to their model providers.

## What you can do

- Watch your own Claude Code, Antigravity, OpenCode, Hermes, Codex and GitHub Copilot sessions live on the project.
- Build a team in Agents: any harness can be an orchestrator, a sub orchestrator or a coder.
- Ask the orchestrator for work and let it plan, start and review lane runs.
- Run tasks on lanes, each in its own git worktree.
- Open any lane's conversation from Agents or its Inspector, with Stop while it runs.
- Review a lane's branch diff and merge it when its checks pass.
- Replay a recorded run or the rolling live session.
- Track this month's cost per lane.

![The Work drawer open on Start](docs/images/drawer.png)

## Docs

- [User guide](docs/GUIDE.md): flags, settings, the orchestrator, lanes, replay, keys and common problems.
- [Contributing](CONTRIBUTING.md): setup for development, tests and the review loop.
- [Architecture](docs/agents/ARCHITECTURE.md): the room, the bridge and the data flow.

## Made with

MachineRoom is built by coding agents under the owner's direction, and the room shows them doing it:

- [Claude Code](https://claude.com/claude-code) as the orchestrator and a coder.
- [Codex](https://openai.com/codex) with GPT-6.2 Sol and GPT-6.1 Terra as coders and reviewers.
- [Antigravity](https://antigravity.google) with Gemini 4 Hydrogen as a coder, and Gemini 4 Neon as the orchestrator in earlier rounds.
- The native DeepSeek lane (`scripts/mr-agent.mjs`) over OpenRouter.
- [OpenCode](https://opencode.ai) and [Hermes Agent](https://github.com/NousResearch/hermes-agent) in earlier rounds.

## Licence

MachineRoom is released under the MIT licence. See [LICENSE](LICENSE).

## History

MachineRoom grew out of [Paperclip](https://github.com/paperclipai/paperclip) as an independent project and now runs its own lane runner and session readers.
