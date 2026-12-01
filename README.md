# Solo HQ

**Run your one-person business like a company, with Claude Code.**
You are the **Boss**. Claude is your **Second Boss** (chief of staff), and it runs AI teams for sales, marketing, design and operations. Each team works in its own folder. You watch it all on a live dashboard and approve anything that leaves the building.

<p align="center">
  <img src="docs/demo.gif" alt="Solo HQ demo: an order travels from the Boss through the Second Boss to the teams, which hand work to each other, then an approval card appears" width="860">
</p>

<p align="center"><sub>The free demo (no credits used): an order is planned, Design makes the visuals, Marketing writes the posts after asking Sales for facts, and the result waits for one decision. <a href="docs/demo.mp4">MP4 version</a>.</sub></p>

---

## Why

Running a business alone means being the salesperson, marketer, designer and operations manager at once. Solo HQ gives each job to a Claude "team lead" with its own specialists, and keeps **you** in charge:

- **Clarify first.** Every order gets a short plan card with 1-3 questions. No team starts until you answer.
- **One decision per order.** When every team on an order has finished, you get one card with all results and every email or post they want to send. Approve, send back with a note, or decline.
- **Nothing goes out without you.** Emails, posts, pushes, deploys and spending become approval cards. A hook enforces it, not just a prompt.
- **It learns.** Finished orders become case files, and your feedback becomes lessons the planner reads before every new order.
- **You can see everything.** A live org chart shows who is working on what, with costs, history, an archive and a design library. It also works on your phone.

## Screenshots

| | |
|---|---|
| ![Overview: order box, order progress and the org chart](docs/images/overview.png) | ![Waiting for approval: a plan card with questions, and an order ready for one decision](docs/images/approvals.png) |
| **Overview.** Give an order; follow each one through Received → Planning → Working → Your decision → Done. | **Waiting for approval.** Plan questions first, then one decision per finished order. |
| ![Email preview: From, To, Subject and the full text before you approve](docs/images/email-preview.png) | ![Design library: collections of labels, mock-ups and a PDF catalogue](docs/images/design-library.png) |
| **Email preview.** Read exactly what will be sent; **Send now** sends that email once and nothing else. | **Design library.** Every design and PDF the design team makes, grouped by concept, with full-screen viewing. |
| ![Live org chart in dark mode with teams and specialists](docs/images/org-chart-dark.png) | ![Archive and HQ memory with a follow-up date](docs/images/archive-memory.png) |
| **Org chart.** Teams glow while they work; dashed arcs show teams helping each other. | **Archive and memory.** File an order with a follow-up date; HQ remembers it for later. |

<p align="center"><img src="docs/images/phone.png" alt="Solo HQ on a phone" width="260"></p>

## Quick start (5 minutes)

You need [Claude Code](https://docs.claude.com/en/docs/claude-code/overview) (signed in) and [Node.js](https://nodejs.org) 18 or later. There is nothing else to install: Solo HQ has no dependencies.

### Option A: as a Claude Code plugin (easiest)

In Claude Code:

```
/plugin marketplace add pradeep-maximal/solo-hq
/plugin install solo-hq@solo-hq
```

Then just say: **"Set up Solo HQ for my business."** Claude asks a few questions (business name, teams, optional mailbox), builds everything and starts the dashboard.

### Option B: by hand

```bash
git clone https://github.com/pradeep-maximal/solo-hq.git
node solo-hq/setup.js --dir ~/MyBusiness --name "My Business" --about "a one-person online shop" --owner "Sam"

cd ~/MyBusiness/HQ
node dashboard/server.js        # → http://localhost:4600
node scripts/hq.js demo         # free animated demo, no credits
claude                          # you're now talking to your Second Boss
```

Then give your first order:

```
/order Find 10 local gift shops that could stock our products, and draft a short intro email
```

### Just want to look around?

```bash
node solo-hq/setup.js --dir ~/NorthwindDemo --example northwind
node solo-hq/examples/northwind-candles/seed.js --dir ~/NorthwindDemo
cd ~/NorthwindDemo/HQ && HQ_DRY=1 node dashboard/server.js
```

This gives you **Northwind Candles**, a fictional candle shop with orders, a plan question, an email waiting for approval, designs and an archived order. `HQ_DRY=1` means nothing ever starts Claude, so it is free.

## How it works

```
                      YOU (Boss)
                          │  orders · one decision per order
        SECOND BOSS (Claude in HQ/)  ── Planning Desk · Quality Reviewer · Approvals Clerk
                          │  tasks (with hand-offs)
   ┌──────────────┬───────┴──────┬──────────────┐
 Sales &        Marketing &    Design &       Operations &      ← team leads (one Claude per folder)
 Customers      Social         Brand          Products
 Sales/         Marketing/     Design/        Operations/
 3 specialists  3 specialists  2 specialists  2 specialists     ← sub-agents
      ◄──────── teams ask each other for help / hand work on ────────►
```

1. **You order.** Use `/order …` in the HQ terminal, or the dashboard's order box (with images if you like).
2. **The Second Boss plans.** It sends you a plan card with questions. You answer, or tap **Go ahead as proposed**.
3. **Teams work in the background.** Each team lead is a headless Claude Code run in its own folder, with its own specialists, rules and budget cap. Teams can hand work on (Design → Marketing) or ask each other for help.
4. **The Quality Reviewer checks** every result and sends weak work back before you see it.
5. **You decide once.** Approve, send back ticked teams with a note, or decline. Approved emails go out with **Send now**; everything else is carried out with you watching.
6. **HQ remembers.** A case file per order, your feedback as lessons and follow-up dates all live in `HQ/knowledge/`.

More detail is in [docs/how-it-works.md](docs/how-it-works.md).

## What you get

| Feature | Where |
|---|---|
| Plan card + questions before any team starts | dashboard → **Waiting for approval**, or the terminal |
| One decision per order (results + outward actions together) | dashboard, or `/approve D-0007 approve` |
| Live org chart, per-order progress, history by day | dashboard |
| Email and DM previews; **Send now** for approved emails (guarded: same recipients, same subject, once) | dashboard |
| Design library: images and PDFs grouped by concept, full-screen viewer | click your design team |
| Attach images to an order (📎, paste or drag-and-drop) | order box |
| Archive with follow-up dates, case files, lessons | 🗄 **Archive** |
| `update` briefing: what changed, important mail, follow-ups due | 📰 **Update**, or type `update` |
| Mail tidy with a preview first (optional, Microsoft 365) | type "tidy my inbox" as an order |
| Live Claude usage: tokens, estimated cost, plan limits | right-hand panel |
| Phone access over Wi-Fi with a private key and QR code | 📱 header button |
| Free demo and dry-run mode (`HQ_DRY=1`) | **Run free demo** |

## Make it yours

- **Teams:** edit `HQ/org.json` to rename teams, add one or change the specialists, then run `node setup.js --dir <folder> --update`. See [docs/customise.md](docs/customise.md).
- **Rules:** add hard rules for every team with `--rule "…"`, or edit the "Hard rules" in `HQ/CLAUDE.md`. Example: "public sources only, never use confidential information from my day job".
- **Persona:** give each team lead a `persona` ("an experienced wholesale buyer…") so it thinks like the expert you would hire.
- **Email (optional):** set `"mailbox"` in `org.json` and connect Microsoft 365 in Claude to switch on `update`, mail tidy and **Send now**.

## Safety and privacy

- **Approval-gated.** `HQ/scripts/hook.js` runs on every tool call of every team. Outward actions become approval cards, and in HQ Claude Code asks you.
- **Local only.** Your orders, results and memory are plain files in your folder. Contacts live in `HQ/private/`, which is git-ignored along with `knowledge/`, `uploads/`, `logs/` and `events/`.
- **Locked dashboard.** It answers this PC only; other devices need the private phone key. Set `HQ_LAN=0` to turn network access off.
- **Spending caps.** Every team-lead run has a `budgetUsd` cap.

Read [docs/safety.md](docs/safety.md) for the details. If you publish your own fork, run `node tools/privacy-scan.js --deny my-private-words.txt` first.

## FAQ

**Does it cost money?** Team leads are Claude Code runs and use your Claude plan or API credits. The demo and `HQ_DRY=1` are free. The dashboard shows estimated cost per team and per order.

**Which OS?** It runs on Windows, macOS and Linux (Node.js only). The token helper `save-claude-token.ps1` is for Windows; on macOS and Linux run `claude setup-token` and save the token to `HQ/private/claude_token.txt`.

**Can teams post to social media or send email on their own?** No. They prepare drafts, and you approve. Approved emails go out only through **Send now** (or with you watching in the terminal). Social posts are copy-paste-ready for you to post.

**Can I use it for a non-shop business?** Yes. Teams are just folders plus a rules file, so a consultancy might use Clients, Delivery, Marketing and Admin.

## Licence

MIT. See [LICENSE](LICENSE). Northwind Candles and everything in `examples/` is fictional.
