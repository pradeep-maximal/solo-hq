# Safety and privacy

Solo HQ lets AI teams do real work for your business, so the guardrails are part of the code, not just the prompts.

## Outward actions need you
- `HQ/scripts/hook.js` is a Claude Code hook in **every** team folder and in HQ. On every tool call it checks for outward actions:
  - `git push`, `gh pr/release/repo create`, `npm publish`, `vercel`, `netlify deploy` and similar;
  - mail and message tools that send, forward or reply.
- **In a team folder** (a background run) the action is **denied** and becomes an approval card for you.
- **In HQ** (you at the keyboard) Claude Code **asks** you.
- Team leads also run with a deny list for send tools and browser clicking (`run-lead.js`).
- **Send now** on the dashboard starts one guarded run. The hook allows exactly one send whose recipients and subject match the approved draft, and refuses a second send.
- Mail changes (delete, tag, move) are allowed only in a run started by your OK on a preview card.

## Your data stays local
- Orders, results, memory and drafts are files in your business folder. Nothing is uploaded anywhere except to Claude while it works.
- People's names and email addresses belong in `HQ/private/`. The team rules forbid storing them in team folders.
- `HQ/.gitignore` excludes `private/`, `knowledge/`, `uploads/`, `logs/`, `events/` and `usage/`, so you can version your HQ without leaking contacts.

## The dashboard
- It answers requests from this PC. Other devices need the private phone key (stored in `HQ/private/`), which is remembered in a cookie for 30 days. `HQ_LAN=0` turns network access off completely.
- Every state-changing request needs a per-session token, so other websites can't post to it.
- File previews are limited:
  - images inside your business folder, never `HQ/private/`;
  - PDFs only from the design team's folders;
  - the one email draft an approval points to.
- Uploaded images are type-checked by their content, limited to 15 MB, and stored in `HQ/uploads/`.

## Costs
- Every team-lead run has a `budgetUsd` cap in `org.json`.
- The dashboard estimates cost per team, task and order from Claude Code's own logs.
- The demo and `HQ_DRY=1` never start Claude.

## Publishing your own fork
Run the privacy scan before you push:

```bash
node tools/privacy-scan.js --deny ~/my-private-words.txt --secret-file ~/MyBusiness/HQ/private/dashboard_phone_key.txt
```

It fails on email addresses (except example.com), personal paths, LAN IPs, phone numbers, API keys, media metadata and any word in your private list. Keep that list outside the repo.
