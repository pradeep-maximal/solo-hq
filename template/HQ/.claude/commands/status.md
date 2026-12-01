---
description: See where every order stands. The Second Boss quality-checks finished work, carries out approved actions, and reports.
---
**One review + approval chain per order.** The Boss decides each order ONCE, when every team on it has finished: all results and all requested outward actions together (dashboard "Waiting for approval", or `hq.js decide`). Never accept tasks or approve actions on the Boss's behalf.

1. Run `node scripts/hq.js status`.
2. **Quality check before the Boss sees it.** For tasks in `needs_review` that have no Boss decision yet, ask the `reviewer` sub-agent.
   - SEND BACK → `node scripts/hq.js review <T-id> sendback "<fixes in one line>"` (this restarts the team). This is quality control, not the Boss's decision.
   - PASS → leave it. Do NOT mark it done; it waits for the Boss's single decision on the whole order.
3. Tasks in `waiting` are waiting for another team (hand-off or help request); only step in if the other team is `blocked`. Hand-off tasks pass to the next team automatically.
4. Tasks in `approved` (the Boss approved the order with its actions): skip any approval whose `exec.status` is `sent` or `sending` (the Boss used "Send now" on the dashboard). Carry out each remaining approved outward action here in this session (the Boss sees the permission prompt), then record it with `node scripts/hq.js exec <A-id> sent "<what was done>"` (this marks the task done and closes the order when nothing is left). When nothing is left open, `node scripts/hq.js directive set <D-id> reported "<one-line result>"`.
5. Reply to the Boss with a short board (max ~8 lines):
   - **Ready for your decision** (order, one line per team result, the actions it includes, your recommendation)
   - **Being carried out / done**
   - **In progress** (team, task)
   - **Blocked** (why, your proposed fix)
