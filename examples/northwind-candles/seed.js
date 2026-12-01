#!/usr/bin/env node
// Fills a fresh Northwind Candles HQ with a few fictional orders, results, an email draft and designs,
// so you can explore every dashboard screen without spending credits.
//   node setup.js --dir <folder> --example northwind
//   node examples/northwind-candles/seed.js --dir <folder>
// Everything here is made up (example.com addresses, invented shops and numbers).
'use strict';
const fs = require('fs');
const path = require('path');

const i = process.argv.indexOf('--dir');
if (i < 0 || !process.argv[i + 1]) { console.error('usage: node seed.js --dir <business folder>'); process.exit(1); }
const ROOT = path.resolve(process.argv[i + 1]);
const L = require(path.join(ROOT, 'HQ', 'scripts', 'lib.js'));
process.env.HQ_DRY = '1'; // never start real team leads while seeding
if (fs.readdirSync(L.DIRS.directives).some(f => f.endsWith('.json'))) { console.error('This HQ already has orders; seed only a fresh install.'); process.exit(1); }

const w = (rel, body) => { const f = path.join(ROOT, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
const copyDir = (src, dst) => { for (const e of fs.readdirSync(src, { withFileTypes: true })) { const s = path.join(src, e.name), d = path.join(dst, e.name); if (e.isDirectory()) { fs.mkdirSync(d, { recursive: true }); copyDir(s, d); } else fs.copyFileSync(s, d); } };
const result = (team, tid, summary, decision, detail) => w(`${L.team(team).folder}/_team/outbox/${tid}.md`,
  `## Summary\n${summary.map(s => '- ' + s).join('\n')}\n\n## Decision needed\n- ${decision}\n\n## Detail\n${detail}\n`);

// ---- designs (images + a catalogue PDF) ----
copyDir(path.join(__dirname, 'files', 'Design'), path.join(ROOT, 'Design'));
w('Design/Autumn_Labels/collection.json', JSON.stringify({ kind: 'Final artwork', for: 'Northwind Candles', concept: 'Autumn range jar labels', order: 'D-0001' }) + '\n');
w('Design/Autumn_Labels/README.md', '# Autumn range labels\n\nFour jar labels for the autumn range, in the brand colours. Ready for the printer once the Boss approves the proofs.\n');
w('Design/Gift_Boxes/collection.json', JSON.stringify({ kind: 'Mock-ups', for: 'Wholesale', concept: 'Gift box packaging', order: 'D-0001', private: true }) + '\n');
w('Design/Gift_Boxes/README.md', '# Gift box mock-ups\n\nTwo gift box mock-ups for wholesale customers. Private until the box supplier confirms the price.\n');
w('Design/Wholesale_Catalogue/collection.json', JSON.stringify({ kind: 'Final artwork', for: 'Wholesale', concept: 'Wholesale catalogue 2027', order: 'D-0002' }) + '\n');
w('Design/Wholesale_Catalogue/README.md', '# Wholesale catalogue 2027\n\nA two-page catalogue for gift shops: scents, sizes, example prices and order terms.\n');

// ---- D-0001: autumn labels (finished) ----
const d1 = L.createDirective('Design labels and a gift box for the autumn range', 'Autumn range labels and gift box');
const t1 = L.addTask(d1.id, 'design', 'Autumn labels + gift box mock-ups', 'Four jar labels and two gift box mock-ups in brand colours.');
result('design', t1.id, ['4 jar labels and 2 gift box mock-ups are ready.', 'Files: `Design/Autumn_Labels/` and `Design/Gift_Boxes/`.', 'Brand Keeper checked colours, logo and claims.'],
  'None', '| File | Note |\n|---|---|\n| `Design/Autumn_Labels/01_Autumn_Ember_label.png` | 220 g jar |\n| `Design/Gift_Boxes/01_Autumn_Ember_box.png` | wholesale gift box |\n');
L.setTask(t1.id, 'done', 'accepted by the Boss', 'boss');
L.setDirective(d1.id, 'reported', '4 labels + 2 gift box mock-ups in the Design library');

// ---- D-0002: wholesale pitch (waiting for the Boss: result + email) ----
const d2 = L.createDirective('Find 3 gift shops that could stock our candles and draft a short wholesale email', 'Wholesale pitch to 3 gift shops');
const t2 = L.addTask(d2.id, 'sales', 'Shortlist 3 gift shops + email draft', 'Public sources only; one short email; no prices in the first email.');
result('sales', t2.id, ['Shortlisted 3 independent gift shops that already stock home fragrance (Reported, from their websites).', 'Drafted one short email to the best fit, Harbour & Hearth Gifts.', 'Recommendation: send to Harbour & Hearth first; follow up in 7 days.'],
  'Approve the email to Harbour & Hearth Gifts.', '| Shop | Why | Fit |\n|---|---|---|\n| Harbour & Hearth Gifts | stocks 3 small candle brands | High |\n| Juniper Lane Homewares | seasonal gift tables | Medium |\n| The Paper Lantern | stationery + gifts | Medium |\n\nDraft: `HQ/private/D-0002-harbour.email.md` (example address).\n');
w('HQ/private/D-0002-harbour.email.md', `# D-0002 email: Harbour & Hearth Gifts

**From:** hello@northwind-candles.example.com
**To:** buying@harbour-and-hearth.example.com
**Subject:** Hand-poured soy candles for your gift tables

---
Hi Sam,

I'm Alex, founder of Northwind Candles. We hand-pour small-batch soy candles in four autumn scents, and I think they'd sit nicely beside the home fragrance on your gift tables.

Could I drop off two samples next week? I'm happy to leave our wholesale catalogue too.

Kind regards,
Alex
Northwind Candles
`);
L.newApproval(t2.id, 'Send the wholesale email to Harbour & Hearth Gifts from hello@northwind-candles.example.com', 'Draft: HQ/private/D-0002-harbour.email.md. Short intro, asks to drop off 2 samples, no prices.');
L.setTask(t2.id, 'needs_review', 'shortlist + email draft ready');

// ---- D-0003: plan card waiting for the Boss's answer ----
const d3 = L.createDirective('Plan Instagram posts for the autumn launch week', 'Autumn launch week posts');
L.setDirective(d3.id, 'question', '**Understanding:** a 7-day Instagram plan for the autumn launch, with captions and images from the Design library.\n\n**Plan**\n- Marketing → 7 posts (caption, image, best time)\n- Design → 2 new lifestyle images\n\n**Questions**\n1. Launch date? (suggested: next Monday)\n2. Include a launch discount? (suggested: no, free shipping instead)\n\nLearned from D-0001: use the approved autumn labels, not new artwork.');

// ---- D-0004: in progress, with a hand-off ----
const d4 = L.createDirective('Find a cheaper supplier for 220 g amber jars and check stock for the launch', 'Cheaper jar supplier + launch stock');
const t4a = L.addTask(d4.id, 'ops', 'Compare 3 jar suppliers', 'Price per 100, MOQ, lead time. Public sources only.');
const t4b = L.addTask(d4.id, 'sales', 'Update margins with the new jar price', 'Use the ops result.', { dependsOn: [t4a.id] });
L.setTask(t4a.id, 'in_progress', 'lead started');
L.emit({ type: 'agent_start', actor: 'ops', target: 'ops/supplier-scout', directive: d4.id, task: t4a.id, text: 'supplier-scout started: comparing amber jar suppliers' });

// ---- D-0005: archived with a follow-up ----
const d5 = L.createDirective('Ask the local makers market about a stall for the winter fair', 'Winter fair stall enquiry');
const t5 = L.addTask(d5.id, 'sales', 'Stall enquiry email', 'Short enquiry; ask price and dates.');
result('sales', t5.id, ['Enquiry sent to the market organiser (example).', 'Stall fee and dates not yet known.'], 'None', 'Waiting for their reply.');
L.setTask(t5.id, 'done', 'sent', 'boss');
try {
  const K = require(path.join(ROOT, 'HQ', 'scripts', 'knowledge.js'));
  const soon = new Date(Date.now() + 5 * 86400e3).toISOString().slice(0, 10);
  K.archiveOrder(d5.id, 'Waiting for the organiser to reply', soon);
} catch (e) { console.error('archive skipped:', e.message); }

console.log(`Seeded ${ROOT} with 5 fictional orders, an email draft and 3 design collections.`);
console.log('Start the dashboard:  cd HQ && node dashboard/server.js');
