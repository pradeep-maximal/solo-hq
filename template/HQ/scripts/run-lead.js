#!/usr/bin/env node
// Runs one team lead (headless Claude Code) for one task, inside the team's
// folder, then checks it reported back. Started by `hq.js dispatch`.
'use strict';
const path = require('path');
const os = require('os');
const fs = require('fs');
const { spawn } = require('child_process');
const L = require('./lib');

const taskId = process.argv[2];
const t = L.getTask(taskId);
const tm = L.team(t.team);
const cwd = L.teamDir(tm);
const hqjs = path.join(L.HQ, 'scripts', 'hq.js').replace(/\\/g, '/');
const resumed = t.status === 'approved';
const helpDir = path.join(cwd, '_team', 'inbox', 'help');
const helpFiles = fs.existsSync(helpDir) ? fs.readdirSync(helpDir).filter(f => f.startsWith(t.id + '--')) : [];
const notesFile = path.join(cwd, '_team', 'outbox', `${t.id}.notes.md`);
const others = L.org().teams.filter(x => x.id !== tm.id).map(x => `${x.id} (${x.name})`).join(', ');

const O = L.org();
const prompt = `You are the ${tm.lead}, Team Lead of the ${tm.name} team at ${O.company || "the business"} HQ.${tm.persona ? " Work like " + tm.persona + "." : ""}
Your task is ${t.id}. Read the brief in _team/inbox/${t.id}.md now, and follow this folder's CLAUDE.md.
${resumed ? `The Boss APPROVED the outward action for this task (see the notes in: node "${hqjs}" task show ${t.id}). Do NOT perform the outward action yourself: prepare everything so the Second Boss can carry it out, then report.\n` : ''}${helpFiles.length ? `You are RESUMING this task. Input from other teams has arrived: ${helpFiles.map(f => '_team/inbox/help/' + f).join(', ')}. ${fs.existsSync(notesFile) ? `Your earlier progress notes are in _team/outbox/${t.id}.notes.md. ` : ''}Read them and finish the task.\n` : ''}${t.requestedBy ? `This is a HELP REQUEST from another team (for ${t.requestedBy}). Deliver exactly what they asked; you cannot ask a third team for help.\n` : ''}
How to work:
1. Plan briefly, then delegate focused pieces to your sub-agents with the Agent tool (they are defined in .claude/agents). Do quick things yourself.
2. Write your result to _team/outbox/${t.id}.md. The Boss reads it on the dashboard, so keep it SHORT, in this exact shape:
   ## Summary
   - 3-5 bullets, max 60 words total: what you did, the key numbers, your recommendation.
   ## Decision needed
   - one line (or "None").
   ## Detail
   - only what the Boss needs to act: max ~250 words, tables over prose. Put long material (full research, drafts, lists) in separate files and just link their paths here. Sources as a short list at the end.
3. When finished run:  node "${hqjs}" task set ${t.id} needs_review "<one line, max 15 words>"
4. Anything outward-facing (sending email or messages, LinkedIn or Instagram posting, git push, deploying, publishing, spending money, creating accounts) is NOT yours to do. Run:  node "${hqjs}" approval new ${t.id} "<the exact action>" "<why, and where the draft is>"  then finish your report and still do step 3. The Boss decides the result and the action together, once, for the whole order.
5. If you are blocked, run:  node "${hqjs}" task set ${t.id} blocked "<reason>"  and stop.
${t.requestedBy ? '' : `6. If part of the work belongs to another team (${others}), see "Working with other teams" in CLAUDE.md: save progress to _team/outbox/${t.id}.notes.md, run  node "${hqjs}" ask ${t.id} <team-id> "<title>" "<exactly what you need>"  and STOP. You will be restarted with their answer.`}
Be concise. Mark numbers as Confirmed / Reported / Estimate with sources.`;

const addDirs = [...(tm.addDirs || []).map(d => path.join(L.ROOT, d)), path.join(L.HQ, 'uploads')].filter(d => fs.existsSync(d)); // uploads: images the Boss attached to orders
const allowed = [
  'Read', 'Write', 'Edit', 'Glob', 'Grep', 'WebSearch', 'WebFetch', 'Agent', 'TodoWrite', 'Skill',
  'Bash(node *)', 'Bash(python *)', 'Bash(py *)', 'Bash(pdftotext *)', 'Bash(ls *)', 'Bash(mkdir *)', 'Bash(cp *)',
  'Bash(git status*)', 'Bash(git diff*)', 'Bash(git log*)', 'Bash(git add *)', 'Bash(git commit *)',
];
const denied = [
  'Bash(git push*)', 'Bash(gh *)', 'Bash(npm publish*)', 'Bash(vercel *)', 'Bash(netlify *)',
  'mcp__claude_ai_Gmail__send_message', 'mcp__claude_ai_Gmail__reply', 'mcp__claude_ai_Gmail__forward',
  'mcp__claude_ai_Microsoft_365__outlook_send_mail', 'mcp__claude_ai_Microsoft_365__outlook_send_draft',
  'mcp__claude_ai_Microsoft_365__outlook_forward_mail', 'mcp__claude_ai_Microsoft_365__teams_send_chat_message',
  'mcp__claude_ai_Microsoft_365__teams_send_channel_message', 'mcp__claude-in-chrome__computer', 'mcp__claude-in-chrome__form_input',
];

const args = ['-p', prompt, '--model', tm.model, '--permission-mode', 'acceptEdits', '--name', `${tm.name} · ${t.id}`];
if (tm.budgetUsd) args.push('--max-budget-usd', String(tm.budgetUsd));
if (addDirs.length) args.push('--add-dir', ...addDirs);
args.push('--allowedTools', ...allowed, '--disallowedTools', ...denied);

L.setTask(t.id, 'in_progress', resumed ? 'lead resumed after your approval' : 'lead started', t.team);
console.log(`[${L.now()}] starting ${tm.lead} for ${t.id} in ${cwd}`);

const exe = process.platform === 'win32' ? path.join(os.homedir(), '.local', 'bin', 'claude.exe') : 'claude';
const child = spawn(fs.existsSync(exe) ? exe : 'claude', args, {
  cwd, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true,
  env: { ...process.env, HQ_TASK: t.id, HQ_TEAM: t.team, HQ_ACTOR: t.team },
});
try { L.markRunning(t.id, child.pid); } catch {}
child.on('error', e => { L.setTask(t.id, 'blocked', `could not start Claude: ${e.message}`, t.team); });
child.on('exit', code => {
  console.log(`[${L.now()}] lead exited with code ${code}`);
  const after = L.getTask(t.id);
  if (after.status === 'cancelled') console.log(`[${L.now()}] task was ended by the Boss`);
  if (after.status === 'in_progress') {
    const outFile = path.join(cwd, '_team', 'outbox', `${t.id}.md`);
    if (code === 0 && fs.existsSync(outFile)) L.setTask(t.id, 'needs_review', 'lead finished (auto-detected outbox file)', t.team);
    else L.setTask(t.id, 'blocked', `lead stopped without reporting (exit ${code}); see HQ/logs/${t.id}.log`, t.team);
  }
  L.emit({ type: 'idle', actor: t.team, text: `${tm.lead} finished working on ${t.id}` });
});
