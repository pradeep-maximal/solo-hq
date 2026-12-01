#!/usr/bin/env node
// Claude Code status line → saves your plan limits for the Solo HQ dashboard.
// Claude Code pipes session JSON (model, cost, rate_limits) to this script on every update.
// We write HQ/usage/limits.json and print one short status line. Never fails loudly.
'use strict';
const fs = require('fs');
const path = require('path');

let raw = '';
process.stdin.on('data', c => { raw += c; });
process.stdin.on('end', () => {
  let j = {};
  try { j = JSON.parse(raw || '{}'); } catch {}
  const rl = j.rate_limits || {};
  const ms = v => (v == null ? null : (Number(v) < 1e12 ? Number(v) * 1000 : Number(v)));
  const win = w => (w ? { pct: w.used_percentage ?? null, resetsAt: ms(w.resets_at) } : null);
  const five = win(rl.five_hour), week = win(rl.seven_day);
  const model = j.model?.display_name || j.model?.id || '';

  if (five || week) {
    const dir = path.join(__dirname, '..', 'usage');
    try {
      fs.mkdirSync(dir, { recursive: true });
      const out = { at: Date.now(), fiveHour: five, sevenDay: week, model, cwd: j.workspace?.current_dir || j.cwd || '' };
      const f = path.join(dir, 'limits.json'), tmp = f + '.' + process.pid + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(out, null, 2));
      fs.renameSync(tmp, f);
    } catch {}
  }

  const pct = w => (w && w.pct != null ? Math.round(w.pct) + '%' : '–');
  const parts = [model];
  if (five || week) parts.push(`5h ${pct(five)}`, `week ${pct(week)}`);
  const ctx = j.context_window?.used_percentage;
  if (ctx != null) parts.push(`context ${Math.round(ctx)}%`);
  process.stdout.write(parts.filter(Boolean).join(' · '));
});
