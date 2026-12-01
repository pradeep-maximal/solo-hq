# Make Solo HQ yours

## Your teams: `HQ/org.json`

Start from [`examples/northwind-candles/org.json`](../examples/northwind-candles/org.json). The important fields:

```jsonc
{
  "company": "Northwind Candles",
  "about": "a one-person online shop selling hand-poured soy candles",
  "owner": { "name": "Alex", "title": "Founder" },
  "mailbox": "",                       // optional: enables update / mail tidy / Send now (Microsoft 365 connector)
  "rules": ["Public sources only. Never use confidential information from the Boss's day job."],
  "designTeam": "design",              // which team owns the Design library
  "designDirs": [],                    // extra folders (next to HQ) whose PDFs/images the library may show
  "teams": [
    {
      "id": "sales", "name": "Sales & Customers", "lead": "Sales Lead",
      "folder": "Sales", "addDirs": ["Products"],          // folders it may also read
      "model": "claude-opus-5-5", "budgetUsd": 5, "color": "#e0a458",
      "persona": "an experienced small-business sales manager",
      "owns": "wholesale leads, outreach drafts, pricing and margins",
      "agents": [
        { "id": "lead-researcher", "title": "Lead Researcher", "model": "sonnet", "does": "finds and qualifies leads" }
      ]
    }
  ]
}
```

Apply your changes:

```bash
node setup.js --dir ~/MyBusiness --update          # new teams, folders, hooks and agents; keeps your edited files
node setup.js --dir ~/MyBusiness --update --force  # also regenerates every CLAUDE.md and agent file
```

## Examples of team sets

| Business | Teams |
|---|---|
| Online shop | Sales & Customers · Marketing & Social · Design & Brand · Operations & Products |
| Consultant / freelancer | Clients & Proposals · Delivery · Marketing · Admin & Finance |
| Maker / artist | Commissions · Studio (design) · Shop & Social · Suppliers |
| Local service | Bookings & Customers · Marketing · Operations · Finance |

## Specialists
Each `agents` entry becomes `<Team>/.claude/agents/<id>.md`. Edit those files freely: they are normal Claude Code sub-agents. Keep them focused, one job each.

## Rules
- **For everyone:** `--rule "…"` at setup, or edit "Hard rules" in `HQ/CLAUDE.md` and each team's `CLAUDE.md`.
- **For one team:** edit that team's `CLAUDE.md`, e.g. "Prices always in AUD incl. GST".

## The design library
- Any folder of images or PDFs inside the design team's folder becomes a collection.
- Add a `collection.json` (`kind`, `for`, `concept`, `order`, `private`) and a `README.md` for a nice title and description.
- A PNG in `src/` named like a PDF (`prev_<name>.png`) becomes its preview tile.

## Plan-limit meters
Add the status line that `setup.js` prints to `~/.claude/settings.json`. Claude Code then reports your 5-hour and weekly plan usage to the dashboard.
