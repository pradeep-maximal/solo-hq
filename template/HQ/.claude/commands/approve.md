---
description: Decide an order that is ready (results + outward actions together), e.g. /approve D-0007 approve.
argument-hint: [D-id approve|sendback|decline note]
---
Arguments: $ARGUMENTS

One review + approval chain per order: the Boss decides the whole order once.

- If arguments name an order and a decision: run `node scripts/hq.js decide <D-id> <approve|sendback|decline> "<note>"` (sendback needs a note; add `--tasks T-id,T-id` to send back only some teams).
  - On approve: carry out every approved outward action for that order now in this session (the Boss sees the permission prompt), then mark each task done with `node scripts/hq.js task set <T-id> done "<what was done>"` and report the order with `node scripts/hq.js directive set <D-id> reported "<one line>"`.
- If an old approval id (A-xxxx) is given, find its order (`node scripts/hq.js approval list`) and decide that order instead. Use `approval decide` only for an HQ action that has no order.
- If there are no arguments: ask the `approvals-clerk` sub-agent to prepare the orders that are ready (status `review`, plus any `approved` tasks still to carry out), show each as one short card (results in one line per team, the actions included, your recommendation) and ask the Boss to decide.
