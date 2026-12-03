# Oráculo Merlin

**One view for coding-assistant sessions, quotas and handoffs.**

Created by **[Diego Sousa Brandão](https://github.com/diegoSbrandao)**. [Português](../README.md)

Oráculo helps make ongoing work, waiting sessions and continuity visible. Merlin, the animated companion, translates session states into visual cues.

This repository includes the **functional Windows application** and a separate **synthetic-data demo**. The functional application connects to local official clients; the demo never connects to accounts.

![Oráculo with synthetic sessions](images/overview.png)

## What does the panel do?

The compact widget shows provider tabs, available quota usage and renewal countdowns, model usage from local Claude/Codex sessions, and Merlin's activity cues. A smaller mini mode helps keep the panel nearby while working.

The expanded view lists last activity, project, assistant, models, tokens, estimated active time and API-equivalent cost. Search projects, filter open sessions or subagents, sort results and pin sessions. Resume opens Git Bash; handoff prepares local context for continuation in another client.

Skills and MCPs are grouped by origin. Practice scores expose their heuristic criteria and evidence. Optional analysis and titles use Codex and consume plan quota; automatic titles start disabled. Preferences cover history periods, pagination, motion reduction, startup and Claude session export.

Amber states draw attention to sessions waiting for a reply. Quota availability depends on the provider client. API-equivalent cost is not subscription billing, and practice scores do not measure a person's productivity. Gemini history is not imported; AWS is outside this edition.

## Run locally

Install Node.js 22.13 or newer and Git, then run:

```sh
git clone https://github.com/diegoSbrandao/Oraculo-Merlin.git
cd Oraculo-Merlin
npm run demo
```

Open http://127.0.0.1:4173 for the browser demo, without package dependencies. For the functional Windows application, run `npm ci` followed by `npm start`. For a desktop demo window, use `npm run demo:desktop`.

## Can I connect my accounts?

**Yes, in the functional application (`npm start`).** Install and authenticate the official clients, open Settings → Accounts and connections, and use Sign in / Verify. The [setup guide](setup.md) covers each provider and optional Claude quota/hooks integration. Credentials remain managed by the official clients.

The demo remains synthetic. The functional application reads local Claude/Codex history, not complete website history; Gemini session history is not imported. Analysis and optional automatic titles send session excerpts through Codex and consume plan quota. Automatic titles start disabled. Never submit authentication files to this repository. AWS remains separate. Connector tests use fixtures. The functional window passed the Windows CI smoke test with synthetic accounts; real provider logins remain untested end to end.

## Explore

- Switch between normal, waiting, simultaneous waiting, high usage and missing-quota scenarios.
- Search, sort and pin synthetic sessions; inspect scores, skills and MCP examples.
- Preview a fictional handoff and a prewritten analysis.
- Switch between compact and expanded layouts.

Values are illustrative, not real billing or performance measurements. Preferences and actions are simulated; no system settings are changed. The renderer may retain display preferences in its local storage; Reset clears them.

## Engineering

The demo uses an in-memory API in browser and Electron. The functional application in `desktop/` uses a dedicated preload bridge, native client connections and background history workers. The demo server binds to loopback and exposes only demo assets.

Run `npm test`, `npm run audit:public` and, after installing dependencies, `npm run test:ui`. Install the test browser with `npx playwright install chromium`. The optional `npm run test:desktop` requires a working graphical environment.

MIT license. Independent project, not affiliated with the services represented in the interface.
