// Solo HQ shared library: org, directives, tasks, approvals, events.
// Plain Node (no packages). Every file is small JSON so parallel team
// leads never write to the same file.
'use strict';
const fs = require('fs');
const path = require('path');

const HQ = path.resolve(__dirname, '..');
const ROOT = path.resolve(HQ, '..'); // the business folder (HQ sits inside it, next to the team folders)
const DIRS = {
  directives: path.join(HQ, 'directives'),
  tasks: path.join(HQ, 'tasks'),
  approvals: path.join(HQ, 'approvals'),
  events: path.join(HQ, 'events'),
  logs: path.join(HQ, 'logs'),
};
const EVENTS_FILE = path.join(DIRS.events, 'events.jsonl');
for (const d of Object.values(DIRS)) fs.mkdirSync(d, { recursive: true });

const TASK_STATES = ['waiting', 'queued', 'in_progress', 'needs_review', 'needs_approval', 'approved', 'blocked', 'done', 'cancelled'];

function now() { return new Date().toISOString(); }
function readJson(f, fallback = null) {
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fallback; }
}
function writeJson(f, obj) {
  const tmp = f + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, f);
}
function listJson(dir) {
  return fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort()
    .map(f => readJson(path.join(dir, f))).filter(Boolean);
}

// ---------- org ----------
function org() { return readJson(path.join(HQ, 'org.json')); }
function team(id) {
  const t = org().teams.find(t => t.id === id);
  if (!t) throw new Error(`Unknown team "${id}". Teams: ${org().teams.map(t => t.id).join(', ')}`);
  return t;
}
function teamDir(t) { return path.join(ROOT, t.folder); }

// ---------- events ----------
// actor/target are node ids on the org chart: boss, cos, planner, reviewer,
// approvals-clerk, <team>, <team>/<agent>
function emit(ev) {
  const e = { ts: now(), ...ev };
  try { fs.appendFileSync(EVENTS_FILE, JSON.stringify(e) + '\n'); } catch {}
  return e;
}
function readEvents(limit = 300) {
  try {
    const lines = fs.readFileSync(EVENTS_FILE, 'utf8').trim().split('\n').filter(Boolean);
    return lines.slice(-limit).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}

// ---------- ids ----------
function nextNum(dir, prefix) {
  // also count archived orders (HQ/archive/<date>/<dir>) so ids never repeat
  const dirs = [dir];
  try { for (const a of fs.readdirSync(path.join(HQ, 'archive'))) dirs.push(path.join(HQ, 'archive', a, path.basename(dir))); } catch {}
  const nums = dirs.flatMap(d => { try { return fs.readdirSync(d); } catch { return []; } }).map(f => (f.match(new RegExp('^' + prefix + '-(\\d+)')) || [])[1]).filter(Boolean).map(Number);
  return (nums.length ? Math.max(...nums) : 0) + 1;
}
const pad = n => String(n).padStart(4, '0');

// ---------- directives ----------
function dFile(id) { return path.join(DIRS.directives, id + '.json'); }
function getDirective(id) {
  const d = readJson(dFile(id));
  if (!d) throw new Error(`No directive ${id}`);
  return d;
}
function createDirective(order, title) {
  const id = 'D-' + pad(nextNum(DIRS.directives, 'D'));
  const d = { id, title: (title || order).replace(/\s+/g, ' ').slice(0, 80), order, created: now(), state: 'open', summary: '' };
  if (process.env.HQ_REQUEST) d.request = process.env.HQ_REQUEST; // order placed from the dashboard
  writeJson(dFile(id), d);
  emit({ type: 'order', actor: 'boss', target: 'cos', directive: id, text: `Ordered ${id}: ${d.title}` });
  return d;
}
const DIRECTIVE_STATES = ['open', 'question', 'reported', 'cancelled'];
function setDirective(id, state, summary) {
  if (!DIRECTIVE_STATES.includes(state)) throw new Error(`State must be one of: ${DIRECTIVE_STATES.join(', ')}`);
  const d = getDirective(id);
  if (state === 'question') {
    // the Planning Desk needs the Boss to answer before it can plan
    d.state = 'question'; d.question = summary || 'The Second Boss has a question about this order.'; d.updated = now();
    writeJson(dFile(id), d);
    emit({ type: 'question', actor: 'cos', target: 'boss', directive: id, text: `${id} question for you: ${d.question}` });
    return d;
  }
  if (d.state === 'question' && state === 'open') { d.answeredQuestion = d.question; delete d.question; }
  d.state = state; if (summary) d.summary = summary; d.updated = now();
  writeJson(dFile(id), d);
  if (state === 'cancelled') {
    for (const t of listTasks().filter(t => t.directive === id && !['done', 'cancelled'].includes(t.status))) {
      t.status = 'cancelled'; t.updated = now(); t.notes.push({ ts: t.updated, status: 'cancelled', text: 'order cancelled' });
      writeJson(tFile(t.id), t); writeTeamStatus(t.team);
    }
    for (const a of listApprovals().filter(a => a.directive === id && a.status === 'pending')) {
      a.status = 'rejected'; a.decided = now(); a.note = 'order cancelled'; writeJson(aFile(a.id), a);
    }
  }
  // finished / cancelled orders are filed in HQ memory (knowledge/) for future planning
  if (['reported', 'cancelled'].includes(state)) { try { require('./knowledge').rebuild(); } catch {} }
  if (state === 'reported') emit({ type: 'report', actor: 'cos', target: 'boss', directive: id, text: `${id} reported to you: ${summary || d.title}` });
  else emit({ type: 'directive', actor: 'cos', directive: id, text: `${id} → ${state}${summary ? ': ' + summary : ''}` });
  return d;
}
// One review + approval chain per order: the Boss decides ONCE, when every team has finished.
// 'review' = everything is in and waiting for that single decision (results + any outward actions).
function directiveStatus(d, tasks) {
  if (d.archived) return 'archived'; // filed in HQ memory by the Boss (HQ/knowledge), off the live board
  if (['reported', 'cancelled', 'question'].includes(d.state)) return d.state;
  const ts = tasks.filter(t => t.directive === d.id && t.status !== 'cancelled');
  if (!ts.length) return 'planning';
  const has = s => ts.some(t => t.status === s);
  if (has('blocked')) return 'blocked';
  if (ts.every(t => t.status === 'done')) return 'done';
  if (ts.every(t => ['done', 'needs_review', 'needs_approval'].includes(t.status))) return 'review';
  return 'in_progress';
}
const READY = ['needs_review', 'needs_approval'];

// The Boss's single decision on a whole order.
//   approve  → every result accepted + every outward action approved (Second Boss carries those out)
//   sendback → note required; the chosen (default: all) finished tasks go back to their teams,
//              requested actions are dropped (teams re-request them if still needed)
//   decline  → the order is stopped: open tasks ended, actions rejected
function decideOrder(dId, decision, note, onlyTasks, onlyActions) {
  const d = getDirective(dId);
  note = String(note || '').trim();
  const tasks = listTasks().filter(t => t.directive === dId && t.status !== 'cancelled');
  const pend = listApprovals().filter(a => a.directive === dId && a.status === 'pending');
  if (decision === 'decline') {
    for (const a of pend) { a.status = 'rejected'; a.decided = now(); a.note = 'order declined' + (note ? ': ' + note : ''); writeJson(aFile(a.id), a); }
    const open = tasks.filter(t => !['done', 'cancelled'].includes(t.status) && !t.requestedBy);
    for (const t of open) { try { if (!['done', 'cancelled'].includes(getTask(t.id).status)) endTask(t.id, note || 'order declined'); } catch {} }
    if (!['reported', 'cancelled'].includes(getDirective(dId).state)) setDirective(dId, 'cancelled', 'declined by you' + (note ? ': ' + note : ''));
    emit({ type: 'review', actor: 'boss', target: 'cos', directive: dId, text: `You declined ${dId}${note ? ': ' + note.slice(0, 100) : ''}` });
    return getDirective(dId);
  }
  if (directiveStatus(d, listTasks()) !== 'review') throw new Error(`${dId} is not ready for your decision yet — teams are still working.`);
  const ready = tasks.filter(t => READY.includes(t.status) && !t.requestedBy);
  if (decision === 'approve') {
    // onlyActions: the actions the Boss ticked; the rest are dropped (e.g. a duplicate email)
    const go = Array.isArray(onlyActions) ? pend.filter(a => onlyActions.includes(a.id)) : pend;
    for (const a of pend.filter(a => !go.includes(a))) { a.status = 'rejected'; a.decided = now(); a.note = 'not chosen when you approved the order'; writeJson(aFile(a.id), a); }
    emit({ type: 'review', actor: 'boss', target: 'cos', directive: dId, text: `You approved ${dId}${go.length ? ` with ${go.length} action(s)` : ''}${note ? ': ' + note.slice(0, 100) : ''}` });
    for (const a of go) decideApproval(a.id, 'approve', note || 'approved with the order'); // → task 'approved'
    for (const t of ready) if (!go.some(a => a.task === t.id)) setTask(t.id, 'done', note ? `approved by you — ${note}` : 'approved by you', 'boss');
    const left = listTasks().filter(t => t.directive === dId && !['done', 'cancelled'].includes(t.status));
    if (!left.length) setDirective(dId, 'reported', note ? `approved by you — ${note}` : 'approved by you');
    return getDirective(dId);
  }
  if (decision === 'sendback') {
    if (!note) throw new Error('Say what needs fixing.');
    const pick = onlyTasks && onlyTasks.length ? ready.filter(t => onlyTasks.includes(t.id)) : ready;
    if (!pick.length) throw new Error('Pick at least one task to send back.');
    for (const a of pend.filter(a => !a.task || pick.some(t => t.id === a.task))) { a.status = 'rejected'; a.decided = now(); a.note = 'sent back with the work: ' + note; writeJson(aFile(a.id), a); }
    for (const t of pick) {
      if (t.status === 'needs_approval') setTask(t.id, 'needs_review', 'outward action dropped — sent back', 'boss');
      reviewTask(t.id, 'sendback', note);
    }
    return getDirective(dId);
  }
  throw new Error('decision must be approve, sendback or decline');
}

// ---------- tasks ----------
function tFile(id) { return path.join(DIRS.tasks, id + '.json'); }
function getTask(id) {
  const t = readJson(tFile(id));
  if (!t) throw new Error(`No task ${id}`);
  return t;
}
// opts.dependsOn: [T-ids] — planned hand-off: waits until those are done, then gets their results
// opts.requestedBy: T-id   — help request from another team's lead (see askHelp)
function addTask(directiveId, teamId, title, brief, opts = {}) {
  const dir = getDirective(directiveId);
  const tm = team(teamId);
  const dependsOn = (opts.dependsOn || []).filter(Boolean);
  for (const d of dependsOn) getTask(d); // must exist
  const n = fs.readdirSync(DIRS.tasks).filter(f => f.startsWith('T-' + directiveId.slice(2) + '-')).length + 1;
  const id = `T-${directiveId.slice(2)}-${n}`;
  const t = {
    id, directive: directiveId, team: teamId, title, brief,
    status: dependsOn.length ? 'waiting' : 'queued', created: now(), updated: now(),
    output: `_team/outbox/${id}.md`, notes: [], dependsOn, requestedBy: opts.requestedBy || null, waitingFor: [],
  };
  writeJson(tFile(id), t);
  // write the brief into the team's inbox
  const inbox = path.join(teamDir(tm), '_team', 'inbox');
  fs.mkdirSync(path.join(inbox, 'help'), { recursive: true });
  fs.mkdirSync(path.join(teamDir(tm), '_team', 'outbox'), { recursive: true });
  const from = opts.requestedBy ? `${team(getTask(opts.requestedBy).team).lead} (${team(getTask(opts.requestedBy).team).name}) — help request for ${opts.requestedBy}` : 'Second Boss (Chief of Staff)';
  fs.writeFileSync(path.join(inbox, id + '.md'),
    `# ${id}: ${title}\n\nDirective: ${directiveId} — ${dir.title}\nTeam: ${tm.name}\nFrom: ${from}\nCreated: ${t.created}\n` +
    (dependsOn.length ? `Starts after: ${dependsOn.join(', ')} (their results will be copied into _team/inbox/help/)\n` : '') +
    `\n## Brief\n${brief}\n\n## Deliver\nWrite your result to \`_team/outbox/${id}.md\` (short summary first, then detail, sources, open questions).\n` +
    (opts.requestedBy ? `Your result goes straight back to the team that asked. Answer exactly what they need; keep it tight.\n` : ''));
  if (!opts.requestedBy) emit({ type: 'task', actor: 'planner', target: teamId, directive: directiveId, task: id, text: `${id} ${dependsOn.length ? 'planned (after ' + dependsOn.join(', ') + ')' : 'queued'} for ${tm.name}: ${title}` });
  writeTeamStatus(teamId);
  return t;
}

// A team lead asks another team for help in the middle of its own task.
const MAX_HELP_PER_TASK = 3;
function askHelp(fromTaskId, toTeamId, title, brief) {
  const from = getTask(fromTaskId);
  if (from.requestedBy) throw new Error('A help task cannot ask other teams for more help. Say what is missing in your result instead.');
  if (toTeamId === from.team) throw new Error('Use your own sub-agents for work inside your team.');
  team(toTeamId);
  const asked = listTasks().filter(t => t.requestedBy === from.id);
  if (asked.length >= MAX_HELP_PER_TASK) throw new Error(`This task already asked for help ${asked.length} times (limit ${MAX_HELP_PER_TASK}). Escalate with: task set ${from.id} blocked "<what you need>"`);
  const h = addTask(from.directive, toTeamId, title, brief, { requestedBy: from.id });
  const f2 = getTask(from.id);
  f2.waitingFor = Array.from(new Set([...(f2.waitingFor || []), h.id]));
  writeJson(tFile(f2.id), f2);
  emit({ type: 'collab', actor: from.team, target: toTeamId, directive: from.directive, task: h.id, text: `${team(from.team).name} asked ${team(toTeamId).name} for help: ${title} (${h.id})` });
  setTask(from.id, 'waiting', `waiting for ${team(toTeamId).name} (${h.id})`);
  dispatchTask(getTask(h.id));
  return h;
}

// copy a finished task's result into another team's inbox/help folder
function handOff(src, dst, kind) {
  const srcFile = path.join(teamDir(team(src.team)), '_team', 'outbox', `${src.id}.md`);
  const dstDir = path.join(teamDir(team(dst.team)), '_team', 'inbox', 'help');
  fs.mkdirSync(dstDir, { recursive: true });
  const body = fs.existsSync(srcFile) ? fs.readFileSync(srcFile, 'utf8') : `(No result file was written by ${src.id}. Last note: ${src.notes?.slice(-1)[0]?.text || 'none'})`;
  fs.writeFileSync(path.join(dstDir, `${dst.id}--${src.id}.md`),
    `# ${kind === 'help' ? 'Help' : 'Hand-off'} from ${team(src.team).name} (${src.id}) for ${dst.id}\n\nOriginal file: ${srcFile.replace(/\\/g, '/')}\n\n---\n\n${body}`);
  emit({ type: 'handoff', actor: src.team, target: dst.team, directive: src.directive, task: dst.id, text: `${team(src.team).name} handed ${src.id} to ${team(dst.team).name} for ${dst.id}` });
}

function onFinished(t) {
  // 0. one review per order: a task whose result feeds a later team is passed on straight away
  //    (no separate Boss review); the Boss sees everything together at the end.
  if (t.status === 'needs_review' && !t.requestedBy) {
    const deps = listTasks().filter(x => x.status === 'waiting' && (x.dependsOn || []).includes(t.id));
    const hasAction = listApprovals().some(a => a.task === t.id && a.status === 'pending');
    if (deps.length && !hasAction) { setTask(t.id, 'done', `passed on to ${deps.map(x => x.id).join(', ')} — you review the whole order at the end`, 'cos'); return; }
  }
  // 1. help task finished → deliver to the asking team, wake it when all its help is in
  if (t.requestedBy) {
    const req = getTask(t.requestedBy);
    handOff(t, req, 'help');
    const t2 = getTask(t.id);
    if (t2.status !== 'done') {
      t2.status = 'done'; t2.updated = now(); t2.notes.push({ ts: t2.updated, status: 'done', text: `delivered to ${req.id}` });
      writeJson(tFile(t2.id), t2); writeTeamStatus(t2.team);
    }
    const pending = (req.waitingFor || []).filter(id => getTask(id).status !== 'done');
    if (req.status === 'waiting' && !pending.length) {
      setTask(req.id, 'queued', `help arrived from ${(req.waitingFor || []).join(', ')}`, t.team);
      dispatchTask(getTask(req.id));
    }
  }
  // 2. planned hand-off: tasks that start after this one
  if (t.status === 'done') {
    for (const dep of listTasks().filter(x => x.status === 'waiting' && (x.dependsOn || []).includes(t.id))) {
      if (!dep.dependsOn.every(id => getTask(id).status === 'done')) continue;
      for (const id of dep.dependsOn) handOff(getTask(id), dep, 'handoff');
      setTask(dep.id, 'queued', `inputs ready from ${dep.dependsOn.join(', ')}`, 'cos');
      dispatchTask(getTask(dep.id));
    }
  }
}

// start a team lead for one task (background process; see run-lead.js)
function dispatchTask(t) {
  const { spawn } = require('child_process');
  if (!t.requestedBy) emit({ type: 'dispatch', actor: 'cos', target: t.team, directive: t.directive, task: t.id, text: `Sent ${t.id} to ${team(t.team).name}` });
  if (process.env.HQ_DRY) return; // demo mode: animate only, never start a real lead
  const fd = fs.openSync(path.join(DIRS.logs, `${t.id}.log`), 'a');
  const child = spawn(process.execPath, [path.join(__dirname, 'run-lead.js'), t.id], {
    cwd: HQ, detached: true, stdio: ['ignore', fd, fd], windowsHide: true,
  });
  child.unref();
}

function setTask(id, status, note, actor) {
  if (!TASK_STATES.includes(status)) throw new Error(`Status must be one of: ${TASK_STATES.join(', ')}`);
  const t = getTask(id);
  if (t.status === 'cancelled' && status !== 'cancelled' && actor !== 'boss') throw new Error(`${id} was ended (cancelled). Stop working on it.`);
  t.status = status; t.updated = now();
  if (note) t.notes.push({ ts: t.updated, status, text: note });
  writeJson(tFile(id), t);
  const who = actor || t.team;
  const target = t.requestedBy && status === 'needs_review' ? team(getTask(t.requestedBy).team).id
    : ['needs_review', 'done', 'blocked', 'needs_approval'].includes(status) ? (status === 'needs_review' ? 'reviewer' : 'cos') : undefined;
  emit({ type: 'task_status', status, actor: who, target, directive: t.directive, task: id, text: `${id} → ${status.replace('_', ' ')}${note ? ': ' + note : ''}` });
  writeTeamStatus(t.team);
  if (['needs_review', 'done'].includes(status)) { try { onFinished(getTask(id)); } catch (e) { emit({ type: 'error', actor: 'cos', text: `hand-off problem for ${id}: ${e.message}` }); } }
  return t;
}
function listTasks() { return listJson(DIRS.tasks); }

// remember the running lead's process so the Boss can stop it
function markRunning(id, pid) { const t = getTask(id); t.pid = pid || null; writeJson(tFile(id), t); }

// The Boss ends a task at any stage: stops the lead if it is running, cancels the task,
// rejects its pending approvals, ends tasks that were waiting for its result,
// and closes the order when nothing is left. Never restarts anyone (no credits).
// by = 'boss' (default) or 'cos': the Second Boss may end open tasks that a newer Boss order
// cancels or replaces (see .claude/commands/order.md) — it must give the reason.
function endTask(id, note, _cascade, by = 'boss') {
  const t = getTask(id);
  if (['done', 'cancelled'].includes(t.status)) throw new Error(`${id} is already ${t.status}.`);
  const why = String(note || '').trim();
  if (by === 'cos' && !why) throw new Error('The Second Boss must give a reason, e.g. "superseded by D-0007: the Boss dropped the wholesale idea".');
  const byTxt = by === 'cos' ? 'by the Second Boss' : 'by you';
  if (t.status === 'in_progress' && t.pid) {
    try {
      if (process.platform === 'win32') require('child_process').execSync(`taskkill /PID ${Number(t.pid)} /T /F`, { stdio: 'ignore' });
      else process.kill(t.pid);
    } catch {} // already gone
  }
  t.status = 'cancelled'; t.updated = now(); t.pid = null;
  t.notes.push({ ts: t.updated, status: 'cancelled', by: _cascade ? undefined : by, text: _cascade || (why ? `ended ${byTxt} — ${why}` : `ended ${byTxt}`) });
  writeJson(tFile(id), t); writeTeamStatus(t.team);
  emit({ type: 'task_status', status: 'cancelled', actor: by, target: t.team, directive: t.directive, task: id, text: `${id} → ended${_cascade ? ' (' + _cascade + ')' : ' ' + byTxt}${why && !_cascade ? ': ' + why : ''}` });
  for (const a of listApprovals().filter(a => a.task === id && a.status === 'pending')) {
    a.status = 'rejected'; a.decided = now(); a.note = `task ended ${byTxt}${why ? ': ' + why : ''}`; writeJson(aFile(a.id), a);
  }
  // tasks that were waiting for this one's result can never start
  for (const dep of listTasks().filter(x => x.status === 'waiting' && (x.dependsOn || []).includes(id))) endTask(dep.id, '', `its input ${id} was ended`, by);
  // a help task: tell the team that asked instead of leaving it waiting forever
  if (t.requestedBy) {
    const req = getTask(t.requestedBy);
    if (req.status === 'waiting') setTask(req.id, 'blocked', `help task ${id} (${team(t.team).name}) was ended ${byTxt} — tell the team how to continue`, 'boss');
  }
  // nothing left on the order → close it as cancelled
  const left = listTasks().filter(x => x.directive === t.directive && !['done', 'cancelled'].includes(x.status));
  const any = listTasks().filter(x => x.directive === t.directive && x.status !== 'cancelled');
  if (!left.length) {
    const d = getDirective(t.directive);
    if (!['reported', 'cancelled'].includes(d.state)) {
      if (any.length) setDirective(d.id, 'reported', `finished — remaining tasks ended ${byTxt}`);
      else setDirective(d.id, 'cancelled', `all tasks ended ${byTxt}${by === 'cos' && why ? ' — ' + why : ''}`);
    }
  }
  return getTask(id);
}

// The Boss reviews a finished task (dashboard or `hq.js review`).
//   accept   → done (starts any hand-offs)
//   sendback → fixes appended to the team's inbox brief, task re-queued and the lead restarted
//   comment  → note on the task + in the inbox brief (the lead sees it next run); status unchanged
function inboxFile(t) { return path.join(teamDir(team(t.team)), '_team', 'inbox', t.id + '.md'); }
function reviewTask(id, decision, note) {
  const t = getTask(id);
  note = String(note || '').trim();
  const stamp = new Date().toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' });
  const appendInbox = (heading, text) => { try { fs.appendFileSync(inboxFile(t), `\n\n## ${heading} (${stamp})\n${text}\n`); } catch {} };
  if (decision === 'comment') {
    if (!note) throw new Error('Write a comment first.');
    t.notes.push({ ts: now(), status: 'comment', by: 'boss', text: note }); t.updated = now();
    writeJson(tFile(id), t);
    appendInbox('Boss comments', note);
    emit({ type: 'review', actor: 'boss', target: t.team, directive: t.directive, task: id, text: `You commented on ${id}: ${note.slice(0, 100)}` });
    return getTask(id);
  }
  if (t.status !== 'needs_review') throw new Error(`${id} is "${t.status.replace('_', ' ')}", not waiting for review.`);
  if (decision === 'accept') {
    emit({ type: 'review', actor: 'boss', target: 'cos', directive: t.directive, task: id, text: `You accepted ${id}${note ? ': ' + note.slice(0, 100) : ''}` });
    return setTask(id, 'done', note ? `accepted by you — ${note}` : 'accepted by you', 'boss');
  }
  if (decision === 'sendback') {
    if (!note) throw new Error('Say what needs fixing.');
    appendInbox('Fixes requested by the Boss', note);
    emit({ type: 'review', actor: 'boss', target: t.team, directive: t.directive, task: id, text: `You sent ${id} back: ${note.slice(0, 100)}` });
    setTask(id, 'queued', `sent back by you — ${note}`, 'boss');
    dispatchTask(getTask(id));
    return getTask(id);
  }
  throw new Error('decision must be accept, sendback or comment');
}

// ---------- approvals ----------
function aFile(id) { return path.join(DIRS.approvals, id + '.json'); }
function newApproval(taskId, action, details) {
  const t = taskId ? getTask(taskId) : null;
  const id = 'A-' + pad(nextNum(DIRS.approvals, 'A'));
  const a = { id, task: taskId || null, team: t ? t.team : 'hq', directive: t ? t.directive : null, action, details: details || '', status: 'pending', created: now() };
  writeJson(aFile(id), a);
  emit({ type: 'approval', actor: a.team === 'hq' ? 'cos' : a.team, target: 'boss', directive: a.directive, task: taskId, approval: id, text: `${id} needs your OK: ${action}` });
  // one chain: the action goes to the Boss together with the finished order, not as a separate stop
  if (t) { const t2 = getTask(t.id); t2.notes.push({ ts: now(), status: 'note', text: `asked for ${id}: ${action} — decided with the order` }); writeJson(tFile(t.id), t2); }
  return a;
}
function decideApproval(id, decision, note) {
  const a = readJson(aFile(id));
  if (!a) throw new Error(`No approval ${id}`);
  if (!['approve', 'reject'].includes(decision)) throw new Error('decision must be approve or reject');
  a.status = decision === 'approve' ? 'approved' : 'rejected';
  a.decided = now(); if (note) a.note = note;
  writeJson(aFile(id), a);
  emit({ type: 'decision', actor: 'boss', target: a.team === 'hq' ? 'cos' : 'cos', directive: a.directive, task: a.task, approval: id, text: `You ${a.status} ${id}: ${a.action}` });
  if (a.task) setTask(a.task, a.status === 'approved' ? 'approved' : 'needs_review', `${id} ${a.status}${note ? ' — ' + note : ''}`, 'boss');
  return a;
}
function listApprovals() { return listJson(DIRS.approvals); }
function getApproval(id) { const a = readJson(aFile(id)); if (!a) throw new Error(`No approval ${id}`); return a; }

// The email draft an approval points to (path in its details), parsed into From/To/Cc/Subject/body.
// Returns null when there is no email draft (e.g. a social post) — those are done from chat.
function readOutwardDraft(a) {
  const text = `${a.details || ''} ${a.action || ''}`;
  const m = text.match(/[\w./\\-]+\.md\b/g) || [];
  const t = a.task ? getTask(a.task) : null;
  const bases = [t ? teamDir(team(t.team)) : null, ROOT, HQ].filter(Boolean);
  for (const rel of m.sort((x, y) => /email/i.test(y) - /email/i.test(x))) {
    for (const b of bases) {
      const p = path.resolve(b, rel.replace(/^_team\//, '_team/'));
      const inside = p.startsWith(path.resolve(ROOT) + path.sep);
      if (!inside || !fs.existsSync(p)) continue;
      const src = fs.readFileSync(p, 'utf8').replace(/\r/g, '');
      const field = k => (src.match(new RegExp(`^\\**${k}:?\\**:?\\s*(.+)$`, 'im')) || [])[1]?.replace(/\*+/g, '').trim() || '';
      const emails = s => (s.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) || []).map(x => x.toLowerCase());
      const to = emails(field('To')), subject = field('Subject');
      const cut = src.search(/^---\s*$/m);
      const body = (cut >= 0 ? src.slice(cut).replace(/^---\s*\n/, '') : '').trim();
      if (!to.length || !subject || !body) continue;
      return { path: path.relative(ROOT, p).replace(/\\/g, '/'), from: emails(field('From'))[0] || '', to, cc: emails(field('Cc')), subject, body };
    }
  }
  return null;
}
// Record the outcome of carrying out an approved action (dashboard "Send now" or the Second Boss).
function markExecuted(id, status, note) {
  if (!['sending', 'sent', 'failed'].includes(status)) throw new Error('status must be sending, sent or failed');
  const a = getApproval(id);
  if (a.status !== 'approved') throw new Error(`${id} is ${a.status}, not approved.`);
  a.exec = { status, at: now(), note: String(note || '').slice(0, 500) };
  writeJson(aFile(id), a);
  emit({ type: status === 'sent' ? 'outward' : 'decision', actor: 'cos', target: 'boss', directive: a.directive, task: a.task, approval: id,
    text: status === 'sent' ? `${id} carried out: ${a.action}` : status === 'failed' ? `${id} could not be carried out: ${a.exec.note}` : `${id} sending…` });
  if (status === 'sent' && a.task) {
    const others = listApprovals().filter(x => x.task === a.task && x.id !== id && x.status === 'approved' && x.exec?.status !== 'sent');
    const t = getTask(a.task);
    if (!others.length && !['done', 'cancelled'].includes(t.status)) setTask(a.task, 'done', `carried out: ${a.action}${note ? ' — ' + note : ''}`, 'cos');
    const d = a.directive && getDirective(a.directive);
    if (d && !['reported', 'cancelled'].includes(d.state) && !listTasks().some(x => x.directive === d.id && !['done', 'cancelled'].includes(x.status)))
      setDirective(d.id, 'reported', `done — ${a.action}`);
  }
  return a;
}

// ---------- team status ----------
function writeTeamStatus(teamId) {
  try {
    const tm = team(teamId);
    const mine = listTasks().filter(t => t.team === teamId && !['done', 'cancelled'].includes(t.status));
    const s = {
      team: teamId, name: tm.name, updated: now(),
      state: mine.some(t => t.status === 'in_progress') ? 'working' : mine.some(t => t.status === 'needs_approval') ? 'needs_approval' : mine.some(t => t.status === 'blocked') ? 'blocked' : mine.some(t => t.status === 'waiting') ? 'waiting' : mine.length ? 'has_work' : 'idle',
      open: mine.map(t => ({ id: t.id, title: t.title, status: t.status })),
    };
    const dir = path.join(teamDir(tm), '_team');
    fs.mkdirSync(dir, { recursive: true });
    writeJson(path.join(dir, 'status.json'), s);
  } catch {}
}

// ---------- whole picture (dashboard + /status) ----------
function snapshot() {
  const tasks = listTasks();
  const directives = listJson(DIRS.directives).map(d => ({ ...d, status: directiveStatus(d, tasks), tasks: tasks.filter(t => t.directive === d.id) }));
  return { org: org(), directives, approvals: listApprovals(), events: readEvents(300) };
}

module.exports = {
  HQ, ROOT, DIRS, EVENTS_FILE, TASK_STATES, now, readJson, writeJson,
  org, team, teamDir, emit, readEvents,
  createDirective, getDirective, setDirective, directiveStatus,
  addTask, askHelp, dispatchTask, getTask, setTask, listTasks, reviewTask, inboxFile, endTask, markRunning, decideOrder,
  newApproval, decideApproval, listApprovals, getApproval, readOutwardDraft, markExecuted, writeTeamStatus, snapshot,
};
