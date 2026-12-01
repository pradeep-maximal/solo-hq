#!/usr/bin/env node
// Solo HQ command line. Used by the Second Boss, the team leads, and you.
//
//   node scripts/hq.js order "<what you want>" [--title "short title"]
//   node scripts/hq.js task add <D-id> <team> "<title>" "<brief>" [--after T-id,T-id]   planned hand-off
//   node scripts/hq.js task set <T-id> <status> ["note"]
//   node scripts/hq.js ask <T-id> <team> "<title>" "<what you need>"   a lead asks another team for help
//   node scripts/hq.js dispatch <D-id|T-id>          start team lead(s) in the background
//   node scripts/hq.js directive set <D-id> <open|reported|cancelled> ["summary"]
//   node scripts/hq.js directive ask <D-id> "<question>"   planner needs the Boss's answer (shows on the dashboard)
//   node scripts/hq.js review <T-id> accept|sendback|comment ["note"]   the Boss's own review
//   node scripts/hq.js decide <D-id> approve|sendback|decline ["note"]   the Boss's ONE decision per order
//   node scripts/hq.js end <T-id> ["reason"]          the Boss stops and cancels a task (no restart, no credits)
//   node scripts/hq.js supersede <T-id> <new D-id> "<why>"   Second Boss ends an old task the Boss's newer order cancels
//   node scripts/hq.js approval new <T-id|-> "<action>" ["details"]
//   node scripts/hq.js approval decide <A-id> <approve|reject> ["note"]
//   node scripts/hq.js event <type> <actor> <target|-> "<text>"
//   node scripts/hq.js status [--json]
//   node scripts/hq.js archive <D-id> ["note"] [--followup YYYY-MM-DD]   file an order in HQ memory (leaves In progress)
//   node scripts/hq.js unarchive <D-id>              reopen an archived order
//   node scripts/hq.js knowledge                     rebuild HQ memory (knowledge/: case files, lessons, follow-ups)
//   node scripts/hq.js demo                          animate a fake order (costs nothing)
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const L = require('./lib');

const [, , cmd, ...rest] = process.argv;
const out = (...a) => console.log(...a);
const die = m => { console.error('hq: ' + m); process.exit(1); };

function flag(name) {
  const i = rest.indexOf('--' + name);
  if (i === -1) return undefined;
  const v = rest[i + 1];
  rest.splice(i, 2);
  return v;
}

function dispatch(id) {
  const tasks = id.startsWith('D-')
    ? L.listTasks().filter(t => t.directive === id && ['queued', 'approved'].includes(t.status))
    : [L.getTask(id)];
  if (!tasks.length) return out(`Nothing queued to dispatch for ${id}.`);
  for (const t of tasks) {
    L.dispatchTask(t);
    out(`Dispatched ${t.id} → ${L.team(t.team).name} (log: logs/${t.id}.log)`);
  }
  const waiting = id.startsWith('D-') ? L.listTasks().filter(t => t.directive === id && t.status === 'waiting') : [];
  for (const t of waiting) out(`Waiting  ${t.id} → ${L.team(t.team).name} starts automatically after ${(t.dependsOn || []).join(', ')}`);
}

function status(json) {
  const s = L.snapshot();
  if (json) return out(JSON.stringify(s, null, 2));
  const open = s.directives.filter(d => !['reported', 'cancelled', 'archived'].includes(d.status));
  out(`ORDERS (${open.length} open)`);
  for (const d of s.directives.slice(-15)) {
    out(`  ${d.id} [${d.status}] ${d.title}`);
    for (const t of d.tasks) out(`     ${t.id} ${t.team.padEnd(8)} ${t.status.padEnd(15)} ${t.title}`);
  }
  const pend = s.approvals.filter(a => a.status === 'pending');
  out(`\nWAITING FOR YOU (${pend.length})`);
  for (const a of pend) out(`  ${a.id} ${a.team}: ${a.action}${a.task ? ' (' + a.task + ')' : ''}`);
  const today = new Date().toISOString().slice(0, 10);
  const fu = require('./knowledge').followups();
  if (fu.length) {
    out(`\nFOLLOW-UPS (${fu.filter(f => f.followUp <= today).length} due)`);
    for (const f of fu) out(`  ${f.followUp <= today ? 'DUE ' : '    '}${f.followUp} ${f.directive} ${f.title}${f.open.length ? ' · open: ' + f.open.join('; ') : ''}`);
  }
  out('\nHQ memory: knowledge/index.md (past orders) · knowledge/lessons.md (your feedback)');
}

async function demo() {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  process.env.HQ_DRY = '1'; // never start real team leads in the demo
  // pick three teams from org.json: a design-ish team, a marketing-ish team and a sales-ish team (any teams work)
  const O = L.org(), teams = O.teams;
  if (teams.length < 2) die('the demo needs at least 2 teams in org.json');
  const pick = (re, not) => teams.find(t => re.test(t.id + ' ' + t.name) && !not.includes(t)) || teams.find(t => !not.includes(t)) || teams[0];
  const A = pick(/design|brand|creative/i, []), B = pick(/market|social|content/i, [A]), C = pick(/sales|customer|client|ops|product/i, [A, B]);
  const ag = (t, i) => (t.agents && t.agents.length ? t.agents[Math.min(i, t.agents.length - 1)].id : 'specialist');
  const work = async (tm, agent, text, ms = 1700) => {
    L.emit({ type: 'agent_start', actor: tm.id, target: `${tm.id}/${agent}`, directive: d.id, text: `${agent} started: ${text}` });
    await wait(ms);
    L.emit({ type: 'agent_done', actor: `${tm.id}/${agent}`, target: tm.id, directive: d.id, text: `${agent} finished` });
    await wait(600);
  };
  const d = L.createDirective('DEMO: Launch posts for our new autumn product range on Instagram and our newsletter', 'DEMO: Autumn range launch posts');
  await wait(1500);
  L.emit({ type: 'think', actor: 'cos', target: 'planner', directive: d.id, text: `Planning Desk: ${A.name} makes the visuals, then ${B.name} writes the posts` });
  await wait(1800);
  const t1 = L.addTask(d.id, A.id, 'Product visuals for the autumn range', 'Demo task.');
  await wait(700);
  const t2 = L.addTask(d.id, B.id, 'Instagram + newsletter launch posts', 'Demo task.', { dependsOn: [t1.id] });
  await wait(1200);
  L.dispatchTask(t1); L.setTask(t1.id, 'in_progress', 'lead started (demo)');
  await wait(900);
  await work(A, ag(A, 0), 'choosing and cropping product photos');
  await work(A, ag(A, 1), 'checking logo and colours', 1200);
  L.setTask(t1.id, 'needs_review', 'visuals ready (demo)');
  await wait(1200);
  L.emit({ type: 'review', actor: 'reviewer', target: 'cos', directive: d.id, task: t1.id, text: `Reviewer passed ${t1.id}` });
  L.setTask(t1.id, 'done', `reviewed (demo) — hands off to ${B.name}`, 'reviewer'); // → hand-off arc
  await wait(1800);
  L.setTask(t2.id, 'in_progress', 'lead started with the visuals (demo)');
  await work(B, ag(B, 0), 'planning the launch week');
  const t3 = L.askHelp(t2.id, C.id, 'Key selling facts for the autumn range', 'Demo task.'); // → collab arc
  await wait(1600);
  L.setTask(t3.id, 'in_progress', `helping ${B.name} (demo)`);
  await work(C, ag(C, 0), 'prices, stock and delivery times');
  L.setTask(t3.id, 'needs_review', 'facts ready (demo)'); // → delivered back, the asking lead restarts
  await wait(1800);
  L.setTask(t2.id, 'in_progress', `resumed with ${C.name} facts (demo)`);
  await work(B, ag(B, 1), 'writing the Instagram caption and newsletter blurb');
  await work(B, ag(B, 2), 'pairing images and alt text', 1300);
  L.setTask(t2.id, 'needs_review', 'posts drafted (demo)');
  await wait(1200);
  L.newApproval(t2.id, `DEMO: publish the launch post on the ${O.company || 'company'} Instagram account`, 'This is a demo approval. Approve or reject it on the dashboard.');
  out(`Demo running as ${d.id}. Approve/reject the demo approval on the dashboard, then: node scripts/hq.js directive set ${d.id} cancelled`);
}

(async () => {
  try {
    switch (cmd) {
      case 'order': {
        const title = flag('title');
        const text = rest.join(' ').trim();
        if (!text) die('usage: order "<what you want>"');
        const d = L.createDirective(text, title);
        return out(d.id);
      }
      case 'ask': {
        const [from, toTeam, title, brief] = rest;
        if (!brief) die('usage: ask <your T-id> <team> "<title>" "<what you need, inputs, format>"');
        const h = L.askHelp(from, toTeam, title, brief);
        return out(`${h.id} sent to ${L.team(toTeam).name}. Your task ${from} is now waiting; you will be restarted with the answer in _team/inbox/help/. Stop now.`);
      }
      case 'task': {
        const after = flag('after');
        const [sub, a, b, c, d] = rest;
        if (sub === 'add') { if (!d) die('usage: task add <D-id> <team> "<title>" "<brief>" [--after T-id,T-id]'); return out(L.addTask(a, b, c, d, { dependsOn: after ? after.split(',').map(s => s.trim()) : [] }).id); }
        if (sub === 'set') { if (!b) die('usage: task set <T-id> <status> ["note"]'); L.setTask(a, b, c, process.env.HQ_ACTOR); return out(`${a} → ${b}`); }
        if (sub === 'show') return out(JSON.stringify(L.getTask(a), null, 2));
        return die('task add|set|show');
      }
      case 'end': {
        const [id, note] = rest;
        if (!id) die('usage: end <T-id> ["reason"]   (the Boss stops and cancels a task)');
        L.endTask(id, note);
        return out(`${id} ended.`);
      }
      case 'decide': {
        const only = flag('tasks');
        const [id, decision, note] = rest;
        if (!decision) die('usage: decide <D-id> approve|sendback|decline ["note"] [--tasks T-id,T-id]');
        const d = L.decideOrder(id, decision, note, only ? only.split(',').map(s => s.trim()) : null);
        return out(`${id} → ${decision} (order now ${L.directiveStatus(d, L.listTasks())})`);
      }
      case 'exec': {
        const [id, st, note] = rest;
        if (!['sent', 'failed'].includes(st)) die('usage: exec <A-id> sent|failed "note"   (record that an approved action was carried out)');
        L.markExecuted(id, st, note);
        return out(`${id} → ${st}`);
      }
      case 'supersede': {
        const [id, newD, reason] = rest;
        if (!reason || !/^D-\d+$/.test(newD || '')) die('usage: supersede <old T-id> <new D-id> "<why the new order cancels it>"');
        L.getDirective(newD); // must exist
        L.endTask(id, `superseded by ${newD}: ${reason}`, undefined, 'cos');
        return out(`${id} ended by the Second Boss (superseded by ${newD}). Its pending approvals were rejected.`);
      }
      case 'review': {
        const [id, decision, note] = rest;
        if (!decision) die('usage: review <T-id> accept|sendback|comment ["note"]');
        const t = L.reviewTask(id, decision, note);
        return out(`${id} → ${t.status}`);
      }
      case 'dispatch': if (!rest[0]) die('usage: dispatch <D-id|T-id>'); return dispatch(rest[0]);
      case 'directive': {
        const [sub, id, state, summary] = rest;
        if (sub === 'set') { L.setDirective(id, state, summary); return out(`${id} → ${state}`); }
        if (sub === 'ask') { if (!state) die('usage: directive ask <D-id> "<question for the Boss>"'); L.setDirective(id, 'question', state); return out(`${id} is waiting for the Boss to answer. Stop now.`); }
        if (sub === 'show') return out(JSON.stringify(L.getDirective(id), null, 2));
        return die('directive set|show');
      }
      case 'approval': {
        const [sub, a, b, c] = rest;
        if (sub === 'new') { if (!b) die('usage: approval new <T-id|-> "<action>" ["details"]'); return out(L.newApproval(a === '-' ? null : a, b, c).id); }
        if (sub === 'decide') { L.decideApproval(a, b, c); return out(`${a} ${b}d`); }
        if (sub === 'list') return out(JSON.stringify(L.listApprovals().filter(x => x.status === 'pending'), null, 2));
        return die('approval new|decide|list');
      }
      case 'event': {
        const [type, actor, target, text] = rest;
        L.emit({ type, actor, target: target === '-' ? undefined : target, text });
        return;
      }
      case 'status': return status(rest.includes('--json'));
      case 'archive': {
        const fu = flag('followup'); const [id, note] = rest;
        if (!id) die('usage: archive <D-id> ["note"] [--followup YYYY-MM-DD]');
        require('./knowledge').archiveOrder(id, note, fu);
        return out(`${id} archived${fu ? ', follow up ' + fu : ''}. Case file: knowledge/orders/${id}.md`);
      }
      case 'unarchive': { if (!rest[0]) die('usage: unarchive <D-id>'); require('./knowledge').unarchiveOrder(rest[0]); return out(`${rest[0]} reopened`); }
      case 'knowledge': { const r = require('./knowledge').rebuild(); return out(`HQ memory rebuilt: ${r.orders} orders, ${r.lessons} lessons, ${r.followups} follow-ups → knowledge/`); }
      case 'demo': return demo();
      default:
        out(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 21).map(l => l.replace(/^\/\/ ?/, '')).join('\n'));
    }
  } catch (e) { die(e.message); }
})();
