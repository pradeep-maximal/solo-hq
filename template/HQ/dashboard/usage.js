// Solo HQ — live Claude usage, read from Claude Code's own session logs.
// ~/.claude/projects/<folder>/<session>.jsonl holds every reply with its token counts.
// We follow those files (team folders, HQ, and the business folder itself), attribute each reply to
// a team / task / sub-agent / model, and price it with the `pricing` table in org.json.
// Cost is an API-equivalent ESTIMATE; on a subscription the real limit is the plan %.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const L = require('../scripts/lib');

const PROJECTS = process.env.HQ_CLAUDE_PROJECTS || path.join(os.homedir(), '.claude', 'projects'); // override for demos/tests
const KEEP_MS = 8 * 864e5;                 // keep a week (+1 day) of replies in memory
const LIMITS_FILE = path.join(L.HQ, 'usage', 'limits.json');
const enc = p => p.replace(/[^A-Za-z0-9]/g, '-');   // Claude Code's project-folder naming

const files = new Map();     // file path -> { offset, rest, owner, session, agent }
const sessions = new Map();  // session id -> { task, title, owner }
const msgs = new Map();      // message id -> reply record

function sources() {
  const o = L.org();
  const list = [{ owner: 'cos', dir: L.HQ }, { owner: 'boss', dir: L.ROOT }];
  for (const t of o.teams) list.push({ owner: t.id, dir: L.teamDir(t) });
  return list.map(s => ({ ...s, proj: path.join(PROJECTS, enc(s.dir)) }));
}

function price(model) {
  const P = L.org().pricing || {};
  const m = String(model || '');
  let p = P[m];
  if (!p) { const fam = ['fable', 'mythos', 'opus', 'sonnet', 'haiku'].find(f => m.includes(f)); p = fam && P[fam]; }
  return p || null;
}
function cost(u, model) {
  const p = price(model); if (!p) return 0;
  const cc = u.cache_creation || {};
  const w1h = cc.ephemeral_1h_input_tokens || 0;
  const w5m = cc.ephemeral_5m_input_tokens ?? Math.max(0, (u.cache_creation_input_tokens || 0) - w1h);
  return ((u.input_tokens || 0) * p.input + (u.output_tokens || 0) * p.output + w5m * p.cacheWrite5m
    + w1h * p.cacheWrite1h + (u.cache_read_input_tokens || 0) * p.cacheRead) / 1e6;
}

function ingest(f, st, line) {
  let j; try { j = JSON.parse(line); } catch { return; }
  const sid = st.session;
  if (j.type === 'custom-title' || j.type === 'agent-name') {
    const s = sessions.get(sid) || {}; const title = j.customTitle || j.agentName || '';
    const m = title.match(/T-\d{4}-\d+/);
    sessions.set(sid, { ...s, title, task: s.task || (m && m[0]) || null });
    return;
  }
  const msg = j.message;
  if (!msg || !msg.usage || !msg.id || j.type !== 'assistant') return;
  if (msg.model === '<synthetic>') return;
  const t = Date.parse(j.timestamp) || Date.now();
  if (Date.now() - t > KEEP_MS) return;
  const u = msg.usage;
  const cw = u.cache_creation_input_tokens || 0, cr = u.cache_read_input_tokens || 0;
  msgs.set(msg.id, {
    t, owner: st.owner, session: sid, agent: st.agent, model: msg.model,
    input: u.input_tokens || 0, output: u.output_tokens || 0, cacheWrite: cw, cacheRead: cr,
    tokens: (u.input_tokens || 0) + (u.output_tokens || 0) + cw + cr,
    cost: cost(u, msg.model),
  });
}

function follow(f, st) {
  let size; try { size = fs.statSync(f).size; } catch { return; }
  if (size < st.offset) { st.offset = 0; st.rest = ''; }
  if (size === st.offset) return;
  const fd = fs.openSync(f, 'r');
  try {
    const CH = 8 << 20; // read in 8 MB slices so huge sessions don't spike memory
    while (st.offset < size) {
      const n = Math.min(CH, size - st.offset), buf = Buffer.alloc(n);
      fs.readSync(fd, buf, 0, n, st.offset); st.offset += n;
      const text = st.rest + buf.toString('utf8');
      const lines = text.split('\n'); st.rest = lines.pop();
      for (const line of lines) if (line) ingest(f, st, line);
    }
  } finally { fs.closeSync(fd); }
}

function track(f, owner, session, agent) {
  if (files.has(f)) return;
  try { if (Date.now() - fs.statSync(f).mtimeMs > KEEP_MS) return; } catch { return; }
  files.set(f, { offset: 0, rest: '', owner, session, agent });
  if (!sessions.has(session)) sessions.set(session, { owner, task: null });
}

let lastScan = 0;
function scan() {
  for (const s of sources()) {
    let names; try { names = fs.readdirSync(s.proj); } catch { continue; }
    for (const n of names) {
      const full = path.join(s.proj, n);
      if (n.endsWith('.jsonl')) track(full, s.owner, n.slice(0, -6), null);
      else {
        const sub = path.join(full, 'subagents');
        let subs; try { subs = fs.readdirSync(sub); } catch { continue; }
        for (const a of subs) if (a.endsWith('.jsonl')) {
          let agent = 'sub-agent';
          try { agent = JSON.parse(fs.readFileSync(path.join(sub, a.replace(/\.jsonl$/, '.meta.json')), 'utf8')).agentType || agent; } catch {}
          track(path.join(sub, a), s.owner, n, agent);
        }
      }
    }
  }
  lastScan = Date.now();
}

function poll() {
  if (Date.now() - lastScan > 10000) scan();
  for (const [f, st] of files) follow(f, st);
  const cut = Date.now() - KEEP_MS;
  for (const [id, m] of msgs) if (m.t < cut) msgs.delete(id);
}

function readLimits() {
  try { return JSON.parse(fs.readFileSync(LIMITS_FILE, 'utf8')); } catch { return null; }
}

const add = (o, k, m) => { const x = o[k] || (o[k] = { tokens: 0, output: 0, cost: 0, msgs: 0 }); x.tokens += m.tokens; x.output += m.output; x.cost += m.cost; x.msgs++; return x; };
function summary() {
  const now = Date.now(), d0 = new Date(); d0.setHours(0, 0, 0, 0);
  const win = { today: d0.getTime(), h5: now - 5 * 36e5, week: now - 7 * 864e5 };
  const totals = {}, perOwner = {}, perModel = {}, perTask = {}, live = {};
  const perMin = new Array(60).fill(0), perMinCost = new Array(60).fill(0);
  for (const m of msgs.values()) {
    const s = sessions.get(m.session) || {};
    for (const [k, since] of Object.entries(win)) if (m.t >= since) add(totals, k, m);
    if (m.t >= win.today) { add(perOwner, m.owner, m); add(perModel, m.model, m); }
    if (m.t >= win.week && s.task) { const x = add(perTask, s.task, m); x.team = m.owner; }
    const ago = Math.floor((now - m.t) / 60000);
    if (ago >= 0 && ago < 60) { perMin[59 - ago] += m.tokens; perMinCost[59 - ago] += m.cost; }
    if (now - m.t < 90000) {
      const key = m.session + '|' + (m.agent || '');
      const x = live[key] || (live[key] = { owner: m.owner, task: s.task || null, title: s.title || null, agent: m.agent, model: m.model, tokens60: 0, cost60: 0, last: 0 });
      if (now - m.t < 60000) { x.tokens60 += m.tokens; x.cost60 += m.cost; }
      x.last = Math.max(x.last, m.t); x.model = m.model;
    }
  }
  for (const k of Object.keys(win)) totals[k] = totals[k] || { tokens: 0, output: 0, cost: 0, msgs: 0 };
  const r = v => Math.round(v * 10000) / 10000;
  for (const o of [totals, perOwner, perModel, perTask]) for (const x of Object.values(o)) x.cost = r(x.cost);
  return {
    totals, perOwner, perModel, perTask,
    perMin, perMinCost: perMinCost.map(r),
    live: Object.values(live).sort((a, b) => b.last - a.last),
    limits: readLimits(),
    priced: !!L.org().pricing,
  };
}

module.exports = { poll, summary, LIMITS_FILE };

if (require.main === module) { poll(); console.log(JSON.stringify(summary(), null, 2)); }
