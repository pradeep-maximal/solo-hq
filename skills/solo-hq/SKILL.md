---
name: solo-hq
description: Set up and run Solo HQ, a company-style organisation for a one-person business. The user is the Boss, Claude is the Second Boss, and AI teams (sales, marketing, design, operations…) work in their own folders, watched on a live dashboard with one approval per order. Use when the user wants to "set up Solo HQ", "run my business like a company", "create AI teams for my business", add or change a team, start the HQ dashboard, or asks how Solo HQ works.
---

# Solo HQ

Solo HQ turns a business folder into a small company:

```
YOU (Boss) ──orders / approvals──▶ SECOND BOSS (Claude in HQ/) ──tasks──▶ TEAM LEADS (one Claude per team folder) ──▶ specialists (sub-agents)
```

- Every order gets a short plan card with 1-3 questions **before** any team starts.
- Teams work in the background, hand work to each other and ask each other for help.
- The Boss decides each order **once**, when every team on it has finished: all results and all outward actions together.
- Nothing outward (email, posts, pushes, deploys, spending) happens without the Boss's OK. A hook enforces this.
- A live dashboard at http://localhost:4600 shows everything, including on the phone.

The installer is `setup.js` at the root of this plugin/repo: two folders up from this skill's base directory. Call that path `<repo>`.

## When the user wants to set it up

1. **Ask briefly, then go.** Use one question round (AskUserQuestion if available) with sensible defaults:
   - **Business folder:** default: a new `SoloHQ` folder in their home or Documents. Team folders and `HQ/` go inside it. If they already have folders for the business, use that parent folder.
   - **Business name** and **one line about it** ("a one-person online shop selling …").
   - **Owner name/title** (optional; only used in the prompts, stays local).
   - **Teams:** the default starter set is Sales & Customers, Marketing & Social, Design & Brand and Operations & Products. Offer to rename, drop or add teams. 3-5 teams is the sweet spot.
   - **Business mailbox** (optional, enables "update", mail tidy and Send now). It needs the Microsoft 365 connector in Claude.
   - **Extra hard rules** (optional), e.g. "public sources only for my day-job employer; never use its confidential information".
2. **Default teams:** run
   `node "<repo>/setup.js" --dir "<folder>" --name "<name>" --about "<one line>" --owner "<owner>" [--mailbox <addr>] [--rule "<rule>"]...`
   **Custom teams:** copy `<repo>/examples/northwind-candles/org.json`, edit `company`, `about`, `owner` and `teams`. Each team has an id, name, lead, folder, owns, persona and agents with id/title/does; `designTeam` names the team that owns the Design library. Save it, then run `node "<repo>/setup.js" --dir "<folder>" --config <that file>`.
3. **Start the dashboard** in the background from `<folder>/HQ`: `node dashboard/server.js`. Give the user http://localhost:4600.
4. **Show it working for free:** `node scripts/hq.js demo` animates a fake order through the chart. No credits are used.
5. **Tell them how to work from now on:** open a terminal in `<folder>/HQ` and run `claude`; that session is the Second Boss. Orders go in with `/order …` or the dashboard's order box; decisions in **Waiting for approval** or `/approve`; `/status` reviews; `update` gives a briefing.
6. **Optional extras** (offer, don't push):
   - Plan-limit meters: add the `statusLine` line that setup printed to `~/.claude/settings.json`. Ask first: it is the user's settings file.
   - Phone access: the header's **📱 Open on phone** button shows a QR code (same Wi-Fi, private key).
   - Background runs after the sign-in expires: `claude setup-token`, saved to `HQ/private/claude_token.txt` (Windows helper: `HQ/scripts/save-claude-token.ps1`).

Want to look around first? `node "<repo>/setup.js" --dir "<temp folder>" --example northwind`, then `node "<repo>/examples/northwind-candles/seed.js" --dir "<temp folder>"`, gives a fictional candle shop with orders, an email draft and designs.

## Changing things later
- **Add / change a team:** edit `HQ/org.json`, then `node "<repo>/setup.js" --dir "<folder>" --update`. New team folders, hooks and agents are created; existing CLAUDE.md files are kept. Use `--force` to regenerate them.
- **Upgrade the engine:** pull the repo, then run the same `--update` command. Orders, memory and private files are untouched.
- **Rules for everyone:** HQ rules are in `HQ/CLAUDE.md` ("Hard rules"); each team's rules are in its own `CLAUDE.md`.

## Safety model (explain when asked)
- `HQ/scripts/hook.js` runs on every tool call in every team folder. Outward actions are blocked and turned into approval cards; in HQ, Claude Code asks the Boss.
- **Send now** sends exactly one approved email (same recipients and subject, once).
- Personal contact data lives only in `HQ/private/`. That folder, `knowledge/`, `uploads/`, `logs/` and `events/` are git-ignored.
- The dashboard listens on this PC. Other devices need the private phone key; `HQ_LAN=0` turns network access off.
- Each team-lead run has a budget cap (`budgetUsd` in `org.json`).

## Troubleshooting
- **Dashboard empty / not updating:** is `node dashboard/server.js` running in `HQ/`? Is port 4600 free? Use `HQ_PORT=4700` for another port.
- **Teams never start:** check that the `claude` CLI is on PATH and signed in, and look at `HQ/logs/<task>.log`.
- **"Send now" missing:** the approval must point to one draft file with a real `**To:**` address (see the team CLAUDE.md rule), and `mailbox` must be set.
- **Test without spending credits:** set `HQ_DRY=1` and nothing starts Claude.
