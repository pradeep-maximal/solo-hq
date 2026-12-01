// Solo HQ business memory: HQ/knowledge/ (git-ignored, local only, because it holds contacts).
//   orders/<D-id>.md : one case file per finished or archived order: what was asked, what the
//                      teams did, what was sent to whom and when, the Boss's feedback, and the files.
//   index.md         : one line per order, newest first; the Second Boss reads it before planning.
//   lessons.md       : every piece of Boss feedback (send-backs, rejections, comments, answers).
//   followups.json   : archived orders with a follow-up date and what is still open.
// Everything is rebuilt from the order, task and approval files, so it is safe to run any time.
'use strict';
const fs = require('fs');
const path = require('path');
const L = require('./lib');

const KB = path.join(L.HQ, 'knowledge');
const ORD = path.join(KB, 'orders');

function listDir(dir) { try { return fs.readdirSync(dir).filter(f => f.endsWith('.json')).map(f => L.readJson(path.join(dir, f))).filter(Boolean); } catch { return []; } }
// live files plus the older bulk archive (HQ/archive/<date>/{directives,tasks,approvals})
function allOf(kind) {
  const out = new Map();
  let olds = []; try { olds = fs.readdirSync(path.join(L.HQ, 'archive')).sort(); } catch {}
  for (const a of olds) for (const x of listDir(path.join(L.HQ, 'archive', a, kind))) out.set(x.id, x);
  for (const x of listDir(L.DIRS[kind])) out.set(x.id, x);
  return [...out.values()];
}
const day = ts => ts ? new Date(ts).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
const ymd = ts => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
function readSafe(f) { try { return fs.readFileSync(f, 'utf8').replace(/\r/g, ''); } catch { return ''; } }
function teamOf(id) { try { return L.team(id); } catch { return null; } }
// the short part of a team result: "## Summary" (+ "## Decision needed"), else the first lines
function summaryOf(text) {
  if (!text) return '';
  const parts = text.split(/^(?=#{1,3}\s)/m);
  const key = parts.filter(p => /^#{1,3}\s*(summary|decision needed|recommendation)\b/i.test(p));
  return (key.length ? key.join('\n') : text.split('\n').slice(0, 10).join('\n')).trim().slice(0, 2500);
}
function bossAnswers(id) {
  return L.readEvents(20000).filter(e => e.directive === id && e.type === 'boss_says' && /^You answered/.test(e.text || ''))
    .map(e => ({ ts: e.ts, text: e.text.replace(/^You answered [^:]+:\s*/, '') }));
}
function feedbackOf(d, tasks, apps) {
  const fb = [];
  for (const a of bossAnswers(d.id)) fb.push({ ts: a.ts, kind: 'answer', text: a.text });
  for (const t of tasks) for (const n of t.notes || []) {
    if (n.by === 'boss' || /\bby you\b/i.test(n.text) || n.status === 'comment') {
      const text = String(n.text).replace(/^(sent back|accepted|commented) by you\s*[—:-]?\s*/i, '');
      if (text && !/^(accepted|approved)( by you)?$/i.test(text)) fb.push({ ts: n.ts, kind: n.status === 'comment' ? 'comment' : /sent back/i.test(n.text) ? 'sent back' : 'note', text: `${t.id}: ${text}` });
    }
  }
  for (const a of apps) if (a.status === 'rejected' && a.note && !/superseded|order cancelled|sent back with the work$/i.test(a.note))
    fb.push({ ts: a.decided, kind: 'rejected', text: `${a.id} (${clip(a.action, 80)}): ${a.note.replace(/^sent back with the work:\s*/i, '')}` });
  // same words reach a task and its approvals: keep one copy; skip bare OKs ("go ahead", "ended by you")
  const seen = new Set();
  const noise = t => /^(T-[\d-]+:\s*)?(ended by you|task ended by you|reject|rejected)$/i.test(t) || /:\s*(task ended( by you)?|decided on dashboard)$/i.test(t)
    || /^(go ahead as proposed[^.]*\.?|ok|okay|yes|go ahead|approved?)\s*$/i.test(t.trim());
  return fb.filter(f => !noise(f.text)).filter(f => { const k = f.text.replace(/^[A-Z]-[\d-]+[^:]*:\s*/, '').toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
}
function caseFile(d, tasks, apps, status) {
  const ts = tasks.filter(t => t.status !== 'cancelled' || t.notes?.length > 2);
  const fb = feedbackOf(d, tasks, apps);
  const open = apps.filter(a => a.status === 'approved' && a.exec?.status !== 'sent');
  const files = new Set();
  const L1 = [];
  L1.push(`# ${d.id} · ${d.title}`, '');
  L1.push(`- **Ordered:** ${day(d.created)}`, `- **Status:** ${status}${d.summary ? ` — ${d.summary}` : ''}`);
  if (d.archived) L1.push(`- **Archived:** ${day(d.archived.at)}${d.archived.note ? ` — ${d.archived.note}` : ''}`);
  if (d.archived?.followUp) L1.push(`- **Follow up on:** ${d.archived.followUp}`);
  L1.push(`- **Teams:** ${[...new Set(ts.map(t => teamOf(t.team)?.name || t.team))].join(', ') || '—'}`, '');
  L1.push('## The order (the Boss\'s words)', '', d.order || d.title, '');
  if (d.answeredQuestion) L1.push('## Plan questions the Second Boss asked', '', d.answeredQuestion.slice(0, 2000), '');
  if (fb.length) { L1.push('## The Boss\'s feedback and decisions (lessons)', ''); for (const f of fb) L1.push(`- ${day(f.ts)} · ${f.kind}: ${f.text}`); L1.push(''); }
  if (apps.length) {
    L1.push('## Emails, messages and posts', '');
    for (const a of apps) {
      const st = a.exec?.status === 'sent' ? `SENT ${day(a.exec.at)}${a.exec.note ? ` (${a.exec.note})` : ''}` : a.status === 'approved' ? 'approved, NOT sent yet' : a.status;
      L1.push(`- **${a.id}** ${a.action} — ${st}${a.status === 'rejected' && a.note ? ` — ${a.note}` : ''}`);
      for (const m of `${a.details || ''}`.match(/[\w./\\-]+\.md\b/g) || []) files.add(m);
    }
    L1.push('');
  }
  if (open.length) { L1.push('## Still open', ''); for (const a of open) L1.push(`- ${a.id} ${a.action}${a.details ? ` — ${clip(a.details, 200)}` : ''}`); L1.push(''); }
  L1.push('## What the teams did', '');
  for (const t of ts) {
    const tm = teamOf(t.team);
    const rel = tm ? `${tm.folder}/_team/outbox/${t.id}.md` : '';
    const res = tm ? readSafe(path.join(L.teamDir(tm), '_team', 'outbox', t.id + '.md')) : '';
    if (res) files.add(rel);
    L1.push(`### ${t.id} · ${tm?.name || t.team} · ${t.status}`, '', `**Task:** ${t.title}`, '');
    if (res) L1.push(summaryOf(res), '', `Full result: \`${rel}\``, '');
    else L1.push('(no result file)', '');
  }
  if (files.size) { L1.push('## Files', ''); for (const f of files) L1.push(`- \`${f}\``); L1.push(''); }
  L1.push(`_Case file rebuilt ${day(L.now())} from HQ records. Source of truth: HQ/directives, HQ/tasks, HQ/approvals._`);
  return { text: L1.join('\n'), fb, open };
}

// which orders belong in memory: finished, cancelled with work done, or archived by the Boss
function rebuild() {
  fs.mkdirSync(ORD, { recursive: true });
  const tasks = allOf('tasks'), apps = allOf('approvals');
  const dirs = allOf('directives').sort((a, b) => String(b.created).localeCompare(String(a.created)));
  const idx = [], lessons = [], follow = [];
  for (const d of dirs) {
    const st = L.directiveStatus(d, tasks);
    const ts = tasks.filter(t => t.directive === d.id), as = apps.filter(a => a.directive === d.id);
    if (!(d.archived || st === 'reported' || (st === 'cancelled' && ts.length))) continue;
    const label = d.archived ? 'archived' : st === 'reported' ? 'finished' : 'cancelled';
    const c = caseFile(d, ts, as, label);
    fs.writeFileSync(path.join(ORD, d.id + '.md'), c.text);
    idx.push(`- **${d.id}** ${day(d.created)} · ${label}${d.archived?.followUp ? ` · follow up ${d.archived.followUp}` : ''} · ${clip(d.title, 70)}${d.summary ? ` — ${clip(d.summary, 140)}` : ''} → \`orders/${d.id}.md\``);
    if (c.fb.length) lessons.push(`## ${d.id} · ${d.title} (${day(d.created)})`, ...c.fb.map(f => `- ${f.kind}: ${f.text}`), '');
    if (d.archived?.followUp) follow.push({ directive: d.id, title: d.title, followUp: d.archived.followUp, note: d.archived.note || '', open: c.open.map(a => `${a.id} ${a.action}`), caseFile: `knowledge/orders/${d.id}.md` });
  }
  fs.writeFileSync(path.join(KB, 'index.md'), [
    '# Solo HQ memory — past orders (newest first)', '',
    'Read this before planning an order. Open the case file of any related order (same buyer, product, channel or idea) and reuse what worked; never repeat what the Boss rejected (see lessons.md).', '',
    ...idx, '', `_Rebuilt ${day(L.now())}. ${idx.length} orders._`].join('\n'));
  fs.writeFileSync(path.join(KB, 'lessons.md'), [
    '# Lessons from the Boss — feedback on past orders', '',
    'Every send-back, rejection, comment and plan answer the Boss gave. Treat them as standing preferences: apply them to new plans and team briefs, and say "applied lesson from D-xxxx" when you do.', '',
    ...(lessons.length ? lessons : ['(no feedback recorded yet)'])].join('\n'));
  follow.sort((a, b) => a.followUp.localeCompare(b.followUp));
  L.writeJson(path.join(KB, 'followups.json'), follow);
  return { orders: idx.length, lessons: lessons.filter(l => l.startsWith('- ')).length, followups: follow.length };
}

const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
function archiveOrder(id, note, followUp) {
  const d = L.getDirective(id);
  if (d.archived) throw new Error(`${id} is already archived`);
  const running = L.listTasks().filter(t => t.directive === id && t.status === 'in_progress');
  if (running.length) throw new Error(`${running.map(t => t.id).join(', ')} still working — wait for it or end it first`);
  if (followUp && !isDate(followUp)) throw new Error('follow-up date must be YYYY-MM-DD');
  d.archived = { at: L.now(), note: String(note || '').trim().slice(0, 500), followUp: followUp || '', status: L.directiveStatus(d, L.listTasks()) };
  d.updated = L.now();
  L.writeJson(path.join(L.DIRS.directives, id + '.json'), d);
  L.emit({ type: 'directive', actor: 'boss', target: 'cos', directive: id, text: `${id} archived${followUp ? ` — follow up ${followUp}` : ''}${d.archived.note ? `: ${d.archived.note}` : ''}` });
  rebuild();
  return d;
}
function unarchiveOrder(id) {
  const d = L.getDirective(id);
  if (!d.archived) throw new Error(`${id} is not archived`);
  d.history = [...(d.history || []), { archived: d.archived, reopened: L.now() }];
  delete d.archived; d.updated = L.now();
  L.writeJson(path.join(L.DIRS.directives, id + '.json'), d);
  L.emit({ type: 'directive', actor: 'boss', target: 'cos', directive: id, text: `${id} reopened from the archive` });
  rebuild();
  return d;
}
function readCase(id) { if (!/^D-\d{4,}$/.test(id)) return ''; return readSafe(path.join(ORD, id + '.md')); }
function followups() { return L.readJson(path.join(KB, 'followups.json'), []); }

module.exports = { KB, rebuild, archiveOrder, unarchiveOrder, readCase, followups };
