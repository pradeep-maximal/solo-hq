---
description: The Boss's "update" briefing — news on orders, important business mail, follow-ups. Read-only.
---
Give the Boss a short **update briefing**. This is READ-ONLY: never send, reply, forward, delete, move or tag mail, and never create an order (no `hq.js order`). Business mailbox only, important mail only, report only.

1. **Orders.** Run `node scripts/hq.js status`. Note what changed since the last update (time given below, or the last 24 h): orders finished or reported, tasks blocked, anything waiting for the Boss (decisions, plan questions, approved emails not yet sent).
2. **Mail.** Call `mcp__claude_ai_Microsoft_365__get_me`. Continue only if it is the `mailbox` in `org.json` (if that is empty, skip mail) — otherwise say so in one line and skip mail. Then `outlook_email_search` with `afterDateTime` = the last update time (or "yesterday"), `order: newest`, paging until done (max 50).
   - **Important:** replies to mail we sent (any recipient in approvals marked sent, newest first), customers, partners, suppliers, shipping/customs, banks/tax, anything with a deadline or payment. Read the full email (`read_resource`) only for these.
   - **Not important:** newsletters, promotions, platform reminders — one count line.
   - Mail the hard rules in `HQ/CLAUDE.md` put off-limits (e.g. from your day-job employer): mention only that it exists ("1 email from <org> — not opened"). Never summarise it.
   - Never copy contact details beyond the sender's name and company.
3. **Follow-ups.** First the Boss's own follow-up dates: the `FOLLOW-UPS` block of `hq.js status` (from `knowledge/followups.json`). For each one due today or overdue, open its case file (`knowledge/orders/<D-id>.md`), search the mailbox for a reply from those contacts, and say "reply in — reopen D-xxxx?" or "no reply yet — suggest …". Then sent emails with no reply after 5+ days (from approvals with `exec.status = sent`): suggest a follow-up date. Research results (team outbox) finished since the last update: one line each.
4. **Reply in at most 10 lines,** in this format:

## Update — <date, time>
**Orders:** …
**Mail:** …
**Follow-ups:** …
**Needs you:** … (or "Nothing")

End with ONE suggestion the Boss can type as an order (e.g. "draft a reply to the wholesale buyer"). Do nothing else.
