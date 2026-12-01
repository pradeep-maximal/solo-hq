#!/usr/bin/env node
// Claude Code hook for every Solo HQ folder:  node ".../HQ/scripts/hook.js" <team-id|hq>
// 1. Guardrail: outward actions (push, deploy, send) are blocked in team
//    folders and turned into an approval card for the Boss. In HQ the Boss
//    is present, so Claude Code simply asks.
// 2. Emits a dashboard event for session / tool / sub-agent activity.
// Never fails the session: any error exits 0.
'use strict';
let L;
try { L = require('./lib'); } catch { process.exit(0); }

const teamId = process.argv[2] || 'hq';
const lead = teamId === 'hq' ? 'cos' : teamId;
const task = process.env.HQ_TASK || undefined;

const OUTWARD_BASH = [
  /\bgit\s+push\b/, /\bgh\s+(pr|release|repo)\s+(create|merge|edit|delete)\b/, /\bnpm\s+publish\b/,
  /\bvercel\b/, /\bnetlify\s+deploy\b/, /\bfirebase\s+deploy\b/, /\bwrangler\s+(deploy|publish)\b/,
];
const OUTWARD_TOOL = /(send_message|send_mail|send_draft|forward|__reply$|teams_send|_post_|sharepoint_upload)/i;

function outwardReason(tool, input) {
  if (tool === 'Bash' || tool === 'PowerShell') {
    const c = String(input.command || '');
    const hit = OUTWARD_BASH.find(r => r.test(c));
    return hit ? `run "${c.slice(0, 160)}"` : null;
  }
  if (tool.startsWith('mcp__') && OUTWARD_TOOL.test(tool)) return `use ${tool.replace(/^mcp__/, '')}`;
  return null;
}

function short(v, n = 90) { v = String(v || '').replace(/\s+/g, ' ').trim(); return v.length > n ? v.slice(0, n - 1) + '…' : v; }

let raw = '';
process.stdin.on('data', c => (raw += c));
process.stdin.on('end', () => {
  try {
    const h = JSON.parse(raw || '{}');
    const ev = h.hook_event_name;
    const tool = h.tool_name || '';
    const input = h.tool_input || {};
    const isAgent = tool === 'Agent' || tool === 'Task';
    const sub = isAgent ? (input.subagent_type || 'general-purpose') : null;
    const subNode = sub ? (teamId === 'hq' ? sub : `${teamId}/${sub}`) : null;

    if (ev === 'PreToolUse') {
      // Dashboard "Send now": one exact, already-approved email may go out — nothing else.
      const execId = process.env.HQ_EXEC_APPROVAL;
      if (execId && outwardReason(tool, input)) {
        const deny = r => { process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `Blocked: ${r}. Run: node scripts/hq.js exec ${execId} failed "${r}" and stop.` } })); process.exit(0); };
        if (tool !== 'mcp__claude_ai_Microsoft_365__outlook_send_mail') deny(`only the approved Outlook email may be sent (${tool} is not allowed)`);
        let a; try { a = L.getApproval(execId); } catch { deny(`approval ${execId} not found`); }
        if (a.status !== 'approved' || a.exec?.status !== 'sending') deny(`${execId} is not approved-and-sending (already sent or not approved)`);
        const d = L.readOutwardDraft(a);
        if (!d) deny('no email draft found for this approval');
        const lc = x => String(x || '').trim().toLowerCase();
        const allowed = new Set([...d.to, ...d.cc]);
        const rcpts = [...(input.to || []), ...(input.cc || []), ...(input.bcc || [])].map(lc);
        if (!rcpts.length || rcpts.some(r => !allowed.has(r))) deny(`recipients ${rcpts.join(', ')} do not match the approved draft (${[...allowed].join(', ')})`);
        if (!d.to.every(r => (input.to || []).map(lc).includes(r))) deny('not every approved recipient is in To');
        if (lc(input.subject) !== lc(d.subject)) deny('subject differs from the approved draft');
        // one send only: flip to "sent pending confirmation" so a second call is refused
        a.exec = { ...a.exec, status: 'sent', at: L.now(), note: 'sent (confirming)' }; L.writeJson(require('path').join(L.DIRS.approvals, execId + '.json'), a);
        L.emit({ type: 'outward', actor: 'cos', target: 'boss', directive: a.directive, task: a.task, approval: execId, text: `Sending approved email ${execId} to ${d.to.join(', ')}` });
        process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: `Approved by the Boss (${execId}).` } }));
        return process.exit(0);
      }
      // Mail tidying (trash / tag / move / filters / auto-reply) in a background run: only after the
      // Boss OK'd a preview card (the dashboard sets HQ_MAIL_WRITE on that run). Team leads: never.
      if (/__outlook_(batch_delete|trash|batch_modify|modify_labels|modify_thread|create_label|delete_label|update_label|create_filter|delete_filter|set_vacation|untrash)/.test(tool)
          && (task || (process.env.HQ_REQUEST && !process.env.HQ_MAIL_WRITE))) {
        process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'Mailbox changes need the Boss\'s OK on a preview first. Show the preview with: node scripts/hq.js directive ask <D-id> "<preview>" — then stop.' } }));
        return process.exit(0);
      }
      const why = outwardReason(tool, input);
      if (why) {
        if (teamId === 'hq' || !task) {
          // the Boss is at the keyboard (HQ, or working in a team folder directly): Claude Code asks
          L.emit({ type: 'approval', actor: lead, target: 'boss', task, text: `${teamId === 'hq' ? 'Second Boss' : L.team(teamId).lead} asks your OK to ${why}` });
          process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: 'Outward action: the Boss must approve.' } }));
        } else {
          const a = L.newApproval(task || null, `${L.team(teamId).name} wants to ${why}`, 'Blocked by the Solo HQ guardrail.');
          process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `Outward actions need the Boss's approval. I created approval ${a.id}. Do not retry; finish your report and stop.` } }));
        }
        return process.exit(0);
      }
      if (isAgent) L.emit({ type: 'agent_start', actor: lead, target: subNode, task, text: `${sub} started: ${short(input.description || input.prompt, 70)}` });
      else L.emit({ type: 'tool', actor: lead, task, text: `${tool}${input.file_path ? ' ' + require('path').basename(input.file_path) : input.query ? ': ' + short(input.query, 60) : input.command ? ': ' + short(input.command, 60) : ''}` });
    } else if (ev === 'PostToolUse' && isAgent) {
      L.emit({ type: 'agent_done', actor: subNode, target: lead, task, text: `${sub} finished` });
    } else if (ev === 'SessionStart') {
      L.emit({ type: 'session', actor: lead, task, text: `${teamId === 'hq' ? 'Second Boss' : L.team(teamId).lead} is online` });
    } else if (ev === 'UserPromptSubmit' && teamId === 'hq' && !task) {
      L.emit({ type: 'boss_says', actor: 'boss', target: 'cos', text: `You: ${short(h.prompt, 100)}` });
    } else if (ev === 'Stop') {
      L.emit({ type: 'idle', actor: lead, task, text: `${teamId === 'hq' ? 'Second Boss' : L.team(teamId).lead} is waiting` });
    }
  } catch {}
  process.exit(0);
});
