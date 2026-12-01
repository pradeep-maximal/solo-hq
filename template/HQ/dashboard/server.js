#!/usr/bin/env node
// Solo HQ Live — local dashboard server (no packages needed).
//   node dashboard/server.js        → http://localhost:4600
// Streams events.jsonl + order state to the browser (Server-Sent Events),
// and lets the Boss place orders and decide approvals from the page.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { spawn } = require('child_process');
const L = require('../scripts/lib');
const U = require('./usage');
const K = require('../scripts/knowledge');

const PORT = Number(process.env.HQ_PORT || 4600);
const TOKEN = crypto.randomBytes(16).toString('hex'); // blocks other websites from posting to us
const PUBLIC = path.join(__dirname, 'public');
const clients = new Set();

// ---- phone / other devices on your Wi-Fi ----
// This PC can always open the dashboard. Any other device needs the secret phone key once
// (http://<pc-ip>:4600/?key=…); it is then remembered in a cookie for 30 days.
// HQ_LAN=0 switches network access off (this PC only).
const LAN = process.env.HQ_LAN !== '0';
const KEY_FILE = path.join(L.HQ, 'private', 'dashboard_phone_key.txt'); // HQ/private is git-ignored
function phoneKey() {
  try { const k = fs.readFileSync(KEY_FILE, 'utf8').trim(); if (k.length >= 16) return k; } catch {}
  const k = crypto.randomBytes(12).toString('hex');
  fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true }); fs.writeFileSync(KEY_FILE, k + '\n');
  return k;
}
const KEY = phoneKey();
const isLocal = req => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
const same = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const cookieKey = req => (String(req.headers.cookie || '').match(/(?:^|;\s*)hqk=([a-f0-9]+)/) || [])[1];
function lanIPs() {
  // skip virtual adapters (VMware, VirtualBox, Hyper-V Default Switch, WSL) — a phone can't reach those
  return Object.entries(os.networkInterfaces())
    .filter(([name]) => !/vmware|virtualbox|vboxnet|default switch|wsl|loopback|docker/i.test(name))
    .flatMap(([, a]) => a)
    .filter(i => i && i.family === 'IPv4' && !i.internal && !/^169\.254\./.test(i.address)).map(i => i.address);
}
const phoneLinks = () => lanIPs().map(ip => `http://${ip}:${PORT}/?key=${KEY}`);
// returns true when the request may continue
function gate(req, res, url) {
  if (isLocal(req)) return true;
  if (same(url.searchParams.get('key'), KEY)) {
    res.writeHead(302, { Location: '/', 'Set-Cookie': `hqk=${KEY}; Max-Age=2592000; Path=/; HttpOnly; SameSite=Strict`, 'Cache-Control': 'no-store' });
    res.end(); return false;
  }
  if (same(cookieKey(req), KEY)) return true;
  send(res, 401, '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Solo HQ — locked</title><body style="font:16px system-ui;padding:24px;background:#faf7f0;color:#222"><h2>Solo HQ is locked</h2><p>Open the <b>phone link</b> shown on your PC’s dashboard (header button “Phone”).</p>', 'text/html; charset=utf-8');
  return false;
}

function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}
// orders placed from this page that the Second Boss hasn't turned into a D-id yet
const requests = {}; // id -> { id, text, log, at, exited, code, tail }
function tailFile(f, bytes = 4000) {
  try {
    const st = fs.statSync(f), n = Math.min(bytes, st.size), fd = fs.openSync(f, 'r'), b = Buffer.alloc(n);
    fs.readSync(fd, b, 0, n, st.size - n); fs.closeSync(fd);
    return b.toString('utf8');
  } catch { return ''; }
}
function state() {
  const s = L.snapshot(); delete s.events;
  s.briefing = { ...(briefing || {}), loginValid: loginValid(), loginExp: isFinite(authCache.exp) ? authCache.exp : null, tokenSet: (() => { try { return !!fs.readFileSync(TOKEN_FILE, 'utf8').trim(); } catch { return false; } })(), running: !!briefRun, runningSince: briefRun ? briefRun.at : null };
  s.outward = outwardList(); // approved actions ready to carry out (+ ones sent in the last 6 h)
  const linked = new Set(s.directives.map(d => d.request).filter(Boolean));
  const settled = r => r.kind === 'answer'
    ? (() => { const d = s.directives.find(x => x.id === r.directive); return !d || d.tasks.length || d.state === 'question'; })()
    : linked.has(r.id);
  s.requests = Object.values(requests).filter(r => !settled(r) && Date.now() - r.at < 6 * 3600e3 && !(r.exited && r.kind === 'answer'))
    .map(r => ({ id: r.id, text: r.text, at: r.at, exited: r.exited, code: r.code, tail: r.exited ? tailFile(r.log, 1200) : '', kind: r.kind, directive: r.directive }));
  return s;
}
// read a file inside the business folder only, capped
function readSafe(f, cap = 200 * 1024) {
  const abs = path.resolve(f);
  if (!abs.startsWith(path.resolve(L.ROOT) + path.sep)) return null;
  try {
    const st = fs.statSync(abs);
    if (st.size > cap) return fs.readFileSync(abs, 'utf8').slice(0, cap) + '\n\n…(file is longer — open it in the folder to read the rest)';
    return fs.readFileSync(abs, 'utf8');
  } catch { return null; }
}
function taskDetail(id) {
  if (!/^T-\d{4}-\d+$/.test(id)) throw new Error('bad task id');
  const t = L.getTask(id), tm = L.team(t.team), dir = path.join(L.teamDir(tm), '_team');
  const helpDir = path.join(dir, 'inbox', 'help');
  let inputs = [];
  try { inputs = fs.readdirSync(helpDir).filter(f => f.startsWith(id + '--')).map(f => ({ name: f, text: readSafe(path.join(helpDir, f), 60 * 1024) || '' })); } catch {}
  return {
    task: t, team: { id: tm.id, name: tm.name, folder: tm.folder, lead: tm.lead, budgetUsd: tm.budgetUsd },
    brief: readSafe(path.join(dir, 'inbox', id + '.md')),
    result: readSafe(path.join(dir, 'outbox', id + '.md')),
    progress: readSafe(path.join(dir, 'outbox', id + '.notes.md')),
    inputs,
    events: L.readEvents(3000).filter(e => e.task === id).slice(-80),
    log: tailFile(path.join(L.DIRS.logs, id + '.log'), 3000),
    resultPath: `${tm.folder}/_team/outbox/${id}.md`,
    images: imagesIn(`${readSafe(path.join(dir, 'outbox', id + '.md')) || ''}\n${readSafe(path.join(dir, 'outbox', id + '.notes.md')) || ''}`, [L.teamDir(tm)]),
  };
}

// ---- previews: designs (images) and drafts (email / DM) for the drawer ----
// Only files inside the business folder, never HQ/private, images only for /api/file.
const IMG_RE = /\.(png|jpe?g|webp|gif|svg)$/i;
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml' };
const PRIV = path.join(L.HQ, 'private');
const ROOTR = path.resolve(L.ROOT);
const okPath = p => p.startsWith(ROOTR + path.sep) && !p.startsWith(PRIV + path.sep) && !/[\\/](node_modules|\.git)[\\/]/.test(p);
const relRoot = p => path.relative(ROOTR, p).replace(/\\/g, '/');
function isFile(p) { try { return fs.statSync(p).isFile(); } catch { return false; } }
function cleanRef(r) {
  r = r.replace(/\\/g, '/').replace(/^[`'"(<]+|[`'")>.,;:]+$/g, '');
  const root = path.basename(ROOTR) + '/'; const i = r.toLowerCase().indexOf(root.toLowerCase()); if (i >= 0) r = r.slice(i + root.length);
  return r.replace(/^\.?\//, '');
}
function resolveRef(ref, bases) {
  ref = cleanRef(ref); if (!ref) return null;
  for (const b of bases) { const p = path.resolve(b, ref); if (okPath(p) && isFile(p)) return p; }
  return null;
}
function findByName(dir, name, depth = 3) {
  let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  const hit = ents.find(e => e.isFile() && e.name.toLowerCase() === name.toLowerCase()); if (hit) return path.join(dir, hit.name);
  if (depth <= 0) return null;
  for (const e of ents) if (e.isDirectory() && !/^(node_modules|\.git|_team|private)$/.test(e.name)) { const f = findByName(path.join(dir, e.name), name, depth - 1); if (f) return f; }
  return null;
}
// image paths mentioned in a text (full paths, `quoted names with spaces`, or bare file names)
function imagesIn(text, bases = []) {
  text = String(text || '');
  const refs = [...(text.match(/`[^`\n]+\.(?:png|jpe?g|webp|gif|svg)`/gi) || []).map(s => s.slice(1, -1)),
    ...(text.match(/[^\s`'"()<>\[\]|*]+\.(?:png|jpe?g|webp|gif|svg)\b/gi) || [])];
  // folders named in the text (e.g. Design/Autumn_Labels/) help find bare file names
  const dirs = (text.match(/[\w.\\/-]+[\\/](?=[\s`'")|,]|$)/gm) || []).map(cleanRef)
    .flatMap(d => [...bases, ROOTR].map(b => path.resolve(b, d))).filter(d => okPath(d + path.sep) && fs.existsSync(d));
  const all = [...new Set(dirs), ...bases, ROOTR, L.HQ];
  const seen = new Set(), out = [];
  for (const r of refs) {
    if (out.length >= 24) break;
    let p = resolveRef(r, all);
    if (!p && !/[\\/]/.test(cleanRef(r))) for (const b of [...new Set(dirs), ...bases]) { p = findByName(b, cleanRef(r)); if (p) break; }
    if (!p || !okPath(p) || seen.has(p)) continue;
    seen.add(p); out.push({ p: relRoot(p), name: path.basename(p) });
  }
  // a result that names a design folder ("made 5 concepts in Designs/X/") shows that folder's images
  for (const d of new Set(dirs)) {
    if (/[\\/](src|source|_team|inbox|outbox)$/i.test(d)) continue;
    let files = []; try { files = fs.readdirSync(d).filter(f => IMG_RE.test(f)).sort(); } catch {}
    for (const f of files.slice(0, 12)) {
      const p = path.join(d, f);
      if (out.length >= 24 || seen.has(p) || !okPath(p)) continue;
      seen.add(p); out.push({ p: relRoot(p), name: f });
    }
  }
  return out;
}
// an outbox draft: "# title", **Field:** lines, then the message between the first two --- lines
function parseDraft(p) {
  const src = (readSafe(p, 80 * 1024) || '').replace(/\r/g, '');
  const field = k => (src.match(new RegExp(`^\\**${k}:?\\**:?\\s*(.+)$`, 'im')) || [])[1]?.replace(/\*+/g, '').trim() || '';
  const parts = src.split(/^---\s*$/m);
  const title = (src.match(/^#\s+(.+)$/m) || [])[1] || path.basename(p);
  const kind = /\bdm\b|instagram|whatsapp|linkedin message/i.test(path.basename(p) + ' ' + title) ? 'dm' : /email|mail/i.test(path.basename(p) + ' ' + title) ? 'email' : 'doc';
  return {
    path: relRoot(p), kind, title,
    from: field('From'), to: field('To'), cc: field('Cc'), subject: field('Subject'), rules: field('Rules'),
    message: parts.length >= 2 ? parts[1].trim() : '',
    notes: parts.length >= 3 ? parts.slice(2).join('\n---\n').trim() : '',
    text: src,
    images: imagesIn(src, [path.dirname(p)]),
  };
}
function approvalDetail(id) {
  if (!/^A-\d{4,}$/.test(id)) throw new Error('bad approval id');
  const a = L.getApproval(id);
  let t = null, tm = null; try { if (a.task) { t = L.getTask(a.task); tm = L.team(t.team); } } catch {}
  const bases = [tm && L.teamDir(tm), tm && path.join(L.teamDir(tm), '_team', 'outbox'), ROOTR, L.HQ].filter(Boolean);
  const text = `${a.action || ''}\n${a.details || ''}`;
  const docs = [];
  for (const r of new Set(text.match(/[\w./\\-]+\.md\b/g) || [])) {
    const p = resolveRef(r, bases); if (p && !docs.some(d => d.path === relRoot(p))) docs.push(parseDraft(p));
  }
  const inDocs = new Set(docs.flatMap(d => d.images.map(i => i.p)));
  let ready = null; try { ready = L.readOutwardDraft(a); } catch {}
  // the sendable draft itself (HQ/private/<D>-*.email.md): shown to the Boss so they read exactly what Send now sends
  if (ready && !docs.some(d => d.path === ready.path)) { try { docs.unshift(parseDraft(path.join(ROOTR, ready.path))); } catch {} }
  return {
    approval: a, task: t && { id: t.id, title: t.title, status: t.status, team: t.team }, teamName: tm?.name || '',
    docs, images: imagesIn(text, bases).filter(i => !inDocs.has(i.p)), sendable: !!ready,
  };
}
function orderDetail(id) {
  if (!/^D-\d{4,}$/.test(id)) throw new Error('bad order id');
  const d = L.getDirective(id);
  const tasks = L.listTasks().filter(t => t.directive === id);
  const seen = new Set(), images = [];
  for (const i of imagesIn(d.order || '', [ROOTR, L.HQ])) if (!seen.has(i.p)) { seen.add(i.p); images.push({ ...i, task: 'attached by you' }); }
  for (const t of tasks) {
    let tm; try { tm = L.team(t.team); } catch { continue; }
    const dir = path.join(L.teamDir(tm), '_team', 'outbox');
    for (const i of imagesIn(`${readSafe(path.join(dir, t.id + '.md')) || ''}`, [L.teamDir(tm)])) if (!seen.has(i.p)) { seen.add(i.p); images.push({ ...i, task: t.id }); }
  }
  return { directive: d, images, caseFile: K.readCase(id) };
}
// ---- design library: every folder with images under the design folders = one collection ----
// Optional <folder>/collection.json: { "kind": "Concepts", "for": "Wholesale", "concept": "…", "order": "D-0007", "private": true }
let libCache = null;
// the design team's folders (its own folder + designDirs from org.json): the only places PDFs are served from
const DOC_RE = /\.pdf$/i;
function designRoots() {
  // org.json: "designTeam": "design", "designDirs": ["Brand"] (extra folders next to HQ, optional)
  const O = L.org(); let tm; try { tm = L.team(O.designTeam || 'design'); } catch { return []; }
  return [L.teamDir(tm), ...(O.designDirs || []).map(d => path.join(L.ROOT, d))].filter(d => fs.existsSync(d)).map(d => path.resolve(d));
}
const pdfAllowed = p => DOC_RE.test(p) && okPath(p) && !/[\\/](compliance|_team|private)[\\/]/i.test(p) && designRoots().some(r => p.startsWith(r + path.sep));
// a PDF's preview picture: an image in its folder or src/ named like it (prev_01_Tote.png ↔ Blueprint_01_Tote.pdf)
function pdfThumb(dir, pdf) {
  const key = s => s.toLowerCase().replace(/\.[^.]+$/, '').replace(/^(prev(iew)?|thumb(nail)?)[_ -]?/, '');
  const k = key(pdf);
  for (const d of [dir, path.join(dir, 'src'), path.join(dir, 'previews')]) {
    let fl; try { fl = fs.readdirSync(d); } catch { continue; }
    const hit = fl.find(f => IMG_RE.test(f) && key(f).length >= 4 && (k.endsWith(key(f)) || key(f).endsWith(k)));
    if (hit) return relRoot(path.join(d, hit));
  }
  return '';
}
function designLibrary() {
  if (libCache && Date.now() - libCache.at < 15000) return libCache.data;
  const roots = designRoots();
  if (!roots.length) return { collections: [] };
  const SKIP = /^(_team|src|source|node_modules|\.git|inbox|outbox|private|compliance)$/i;
  const dirs = [];
  const walk = (dir, depth) => {
    let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    if (ents.some(e => e.isFile() && (IMG_RE.test(e.name) || DOC_RE.test(e.name)))) dirs.push(dir);
    if (depth > 0) for (const e of ents) if (e.isDirectory() && !SKIP.test(e.name)) walk(path.join(dir, e.name), depth - 1);
  };
  for (const r of roots) walk(r, 2);
  // which orders made / used each folder: team results that mention it
  const results = [];
  for (const t of L.listTasks()) {
    let tm; try { tm = L.team(t.team); } catch { continue; }
    const txt = readSafe(path.join(L.teamDir(tm), '_team', 'outbox', t.id + '.md'), 60 * 1024);
    if (txt) results.push({ t, txt: txt.replace(/\\/g, '/') });
  }
  const pretty = s => s.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\s+/g, ' ').trim();
  const collections = dirs.map(dir => {
    const rel = relRoot(dir), base = path.basename(dir);
    const meta = L.readJson(path.join(dir, 'collection.json'), {}) || {};
    const readme = readSafe(path.join(dir, 'README.md'), 40 * 1024) || '';
    const h1 = (readme.match(/^#\s+(.+)$/m) || [])[1] || '';
    const desc = (readme.replace(/^#.*$/gm, '').split(/\n\s*\n/).map(s => s.trim()).find(s => s && !/^[|`-]/.test(s)) || '').replace(/\s+/g, ' ').slice(0, 260);
    const images = fs.readdirSync(dir).filter(f => IMG_RE.test(f)).map(f => { const st = fs.statSync(path.join(dir, f)); return { p: relRoot(path.join(dir, f)), name: f, mtime: st.mtimeMs }; }).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const docs = fs.readdirSync(dir).filter(f => DOC_RE.test(f)).map(f => { const st = fs.statSync(path.join(dir, f)); return { p: relRoot(path.join(dir, f)), name: f, mtime: st.mtimeMs, size: st.size, thumb: pdfThumb(dir, f) }; }).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const kind = meta.kind || (/blueprint|tech[_ -]?pack|pattern/i.test(base) ? 'Blueprints' : /concept/i.test(base) ? 'Concepts' : /ai[_ -]?gen/i.test(base) ? 'AI generated' : /photo/i.test(base) ? 'Photos' : /brand|logo/i.test(rel) ? 'Brand' : /mock/i.test(base) ? 'Mock-ups' : 'Designs');
    const forWho = meta.for || (/concept/i.test(base) ? pretty(base.replace(/[_-]?concepts?$/i, '')) : /brand|logo/i.test(rel) ? (L.org().company || 'Our brand') : '');
    const used = results.filter(r => r.txt.includes(rel + '/') || r.txt.includes(rel + '`') || r.txt.includes(rel + ' ') || (meta.order && r.t.directive === meta.order));
    const orders = [...new Set([meta.order, ...used.map(r => r.t.directive), ...(h1 + ' ' + readme.slice(0, 400)).match(/\bD-\d{4}\b/g) || []].filter(Boolean))];
    const tasks = [...new Set([...used.map(r => r.t.id), ...((h1.match(/\bT-\d{4}-\d+\b/g)) || [])])];
    return {
      id: rel, title: meta.title || (h1 ? h1.replace(/\s*\(.*\)\s*$/, '') : pretty(base)), kind, for: forWho, concept: meta.concept || '',
      private: meta.private ?? /\bprivate\b|not for posting/i.test(h1 + ' ' + readme.slice(0, 600)),
      desc, readme, orders, tasks, count: images.length, updated: Math.max(0, ...images.map(i => i.mtime), ...docs.map(d => d.mtime)), images, docs,
    };
  }).sort((a, b) => b.updated - a.updated);
  libCache = { at: Date.now(), data: { collections } };
  return libCache.data;
}
function sendFile(res, rel) {
  const p = path.resolve(ROOTR, cleanRef(String(rel || '')));
  if (DOC_RE.test(p)) { // PDFs: only from the design team's folders, shown in the browser's own viewer
    if (!pdfAllowed(p) || !isFile(p)) return send(res, 404, { error: 'not found' });
    res.writeHead(200, { 'Content-Type': 'application/pdf', 'Cache-Control': 'private, max-age=60', 'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': `inline; filename="${path.basename(p).replace(/[^\w.-]+/g, '_')}"` });
    return fs.createReadStream(p).pipe(res);
  }
  if (!okPath(p) || !IMG_RE.test(p) || !isFile(p)) return send(res, 404, { error: 'not found' });
  res.writeHead(200, { 'Content-Type': MIME[path.extname(p).slice(1).toLowerCase()], 'Cache-Control': 'private, max-age=60',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", 'X-Content-Type-Options': 'nosniff' });
  fs.createReadStream(p).pipe(res);
}
function broadcast(msg) {
  const line = `data: ${JSON.stringify(msg)}\n\n`;
  for (const c of clients) c.write(line);
}
// images the Boss attaches to an order: stored in HQ/uploads/<date>/ (git-ignored)
const UPLOADS = path.join(L.HQ, 'uploads');
const UP_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
const UP_MAGIC = {
  png: b => b[0] === 0x89 && b[1] === 0x50, jpg: b => b[0] === 0xff && b[1] === 0xd8,
  webp: b => b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP', gif: b => b.slice(0, 3).toString() === 'GIF',
};
function readRaw(req, max) {
  return new Promise((resolve, reject) => {
    const parts = []; let n = 0;
    req.on('data', c => { n += c.length; if (n > max) { reject(Object.assign(new Error('image is too big (max 15 MB)'), { code: 413 })); req.destroy(); } else parts.push(c); });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}
async function saveUpload(req, url) {
  const ext = UP_TYPES[String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase()];
  if (!ext) throw Object.assign(new Error('only PNG, JPG, WebP or GIF images'), { code: 415 });
  const buf = await readRaw(req, 15e6);
  if (!buf.length || !UP_MAGIC[ext](buf)) throw Object.assign(new Error('that file is not a valid image'), { code: 415 });
  const base = String(url.searchParams.get('name') || 'image').replace(/\.[^.]*$/, '').replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'image';
  const dir = path.join(UPLOADS, new Date().toISOString().slice(0, 10));
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, `${Date.now().toString(36)}_${base}.${ext}`);
  fs.writeFileSync(f, buf);
  return { ok: true, p: relRoot(f), name: path.basename(f), size: buf.length };
}
// only images stored in HQ/uploads may be attached to an order
function attachedImages(list) {
  return (Array.isArray(list) ? list : []).slice(0, 8).map(r => path.resolve(ROOTR, String(r)))
    .filter(f => f.startsWith(UPLOADS + path.sep) && IMG_RE.test(f) && isFile(f));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let b = '';
    req.on('data', c => { b += c; if (b.length > 1e5) reject(new Error('too big')); });
    req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch (e) { reject(e); } });
  });
}

// ---- follow events.jsonl ----
let offset = 0;
try { offset = fs.statSync(L.EVENTS_FILE).size; } catch {}
let lastStateSig = '';
setInterval(() => {
  let size = 0;
  try { size = fs.statSync(L.EVENTS_FILE).size; } catch { return; }
  if (size < offset) offset = 0; // file was reset
  if (size > offset) {
    const fd = fs.openSync(L.EVENTS_FILE, 'r');
    const buf = Buffer.alloc(size - offset);
    fs.readSync(fd, buf, 0, buf.length, offset);
    fs.closeSync(fd);
    offset = size;
    for (const line of buf.toString('utf8').split('\n')) {
      if (!line.trim()) continue;
      try { broadcast({ kind: 'event', event: JSON.parse(line) }); } catch {}
    }
  }
}, 350);
// state changes (also catches edits made outside the event stream)
setInterval(() => {
  const s = state();
  const sig = JSON.stringify(s);
  if (sig !== lastStateSig) { lastStateSig = sig; broadcast({ kind: 'state', state: s }); }
}, 1000);
// live Claude usage (tokens, est. cost, plan limits) — see usage.js
let lastUsage = null, lastUsageSig = '';
function usageNow() {
  try { U.poll(); lastUsage = U.summary(); } catch (e) { console.error('usage:', e.message); }
  return lastUsage;
}
usageNow();
setInterval(() => {
  const u = usageNow(); if (!u) return;
  const sig = JSON.stringify(u);
  if (sig !== lastUsageSig) { lastUsageSig = sig; broadcast({ kind: 'usage', usage: u }); }
}, 2000);
// keep-alive
setInterval(() => { for (const c of clients) c.write(': ping\n\n'); }, 20000);

// start a headless Second Boss in HQ for one job; tracked as a "request" until it makes/updates a directive
// Outlook (business mailbox) tools for background runs. Reading is always allowed;
// tidying (trash / tag / move) only in a run started by the Boss's OK on a preview card
// (hook.js enforces it). Sending is never allowed here — that is "Send now" only.
const MAIL_READ = ['mcp__claude_ai_Microsoft_365__get_me', 'mcp__claude_ai_Microsoft_365__outlook_email_search',
  'mcp__claude_ai_Microsoft_365__read_resource', 'mcp__claude_ai_Microsoft_365__outlook_calendar_search'];
const MAIL_TIDY = ['mcp__claude_ai_Microsoft_365__outlook_batch_delete_messages', 'mcp__claude_ai_Microsoft_365__outlook_batch_modify_labels',
  'mcp__claude_ai_Microsoft_365__outlook_modify_labels', 'mcp__claude_ai_Microsoft_365__outlook_create_label'];
// Long-lived token for background runs (from `claude setup-token`), kept in HQ/private (git-ignored).
const TOKEN_FILE = path.join(L.HQ, 'private', 'claude_token.txt');
// The long-lived token runs Claude but does NOT carry the claude.ai connectors (Outlook).
// So use the normal sign-in while it is valid, and the token only once it has expired.
let authCache = { at: 0, exp: 0 };
function loginValid() {
  if (Date.now() - authCache.at > 10 * 60e3) {
    try {
      const out = require('child_process').execFileSync(claudeExe(), ['auth', 'status'], { encoding: 'utf8', timeout: 15000, windowsHide: true });
      const j = JSON.parse(out.slice(out.indexOf('{')));
      authCache = { at: Date.now(), exp: j.loggedIn && j.loginExpiresAt ? new Date(j.loginExpiresAt).getTime() : (j.loggedIn ? Infinity : 0) };
    } catch { authCache = { at: Date.now(), exp: Infinity }; } // unknown: keep the normal sign-in
  }
  return Date.now() < authCache.exp - 5 * 60e3;
}
function bgEnv(extra) {
  const env = { ...process.env, ...extra };
  delete env.CLAUDE_CODE_OAUTH_TOKEN;
  if (!loginValid()) { try { const t = fs.readFileSync(TOKEN_FILE, 'utf8').trim(); if (t) env.CLAUDE_CODE_OAUTH_TOKEN = t; } catch {} }
  return env;
}
const stripAuthWarn = t => String(t || '').replace(/^Warning: this sign-in ends[^\n]*\n?/m, '').trim();
function claudeExe() {
  const exe = process.platform === 'win32' ? path.join(os.homedir(), '.local', 'bin', 'claude.exe') : 'claude';
  return fs.existsSync(exe) ? exe : 'claude';
}
function spawnSecondBoss(prompt, name, req) {
  const d = L.org();
  const exe = process.platform === 'win32' ? path.join(os.homedir(), '.local', 'bin', 'claude.exe') : 'claude';
  const log = path.join(L.DIRS.logs, `${req.kind}-${Date.now()}.log`);
  Object.assign(req, { log, at: Date.now(), exited: false });
  requests[req.id] = req;
  if (process.env.HQ_DRY) { // test mode: never start Claude
    fs.writeFileSync(log, `[dry run] would start the Second Boss with:\n${prompt}\n`);
    setTimeout(() => { req.exited = true; req.code = 0; }, 1500);
    return path.basename(log);
  }
  const fd = fs.openSync(log, 'a');
  const child = spawn(fs.existsSync(exe) ? exe : 'claude', [
    '-p', prompt, '--model', d.secondBoss.model, '--permission-mode', 'acceptEdits', '--name', name,
    '--allowedTools', 'Bash(node scripts/hq.js *)', 'Agent', 'Read', 'Glob', 'Grep', ...MAIL_READ, ...(req.kind === 'answer' ? MAIL_TIDY : []),
  ], { cwd: L.HQ, detached: true, stdio: ['ignore', fd, fd], windowsHide: true,
    env: bgEnv({ HQ_REQUEST: req.id, ...(req.kind === 'answer' ? { HQ_MAIL_WRITE: '1' } : {}) }) });
  child.on('exit', code => { req.exited = true; req.code = code; });
  child.on('error', () => { req.exited = true; req.code = -1; });
  child.unref();
  return path.basename(log);
}
// Dashboard "Send now": a headless Second Boss sends ONE approved email exactly as drafted.
// hook.js only lets the Outlook send through when it matches the approved draft, once.
function executeApproval(id) {
  const a = L.getApproval(id);
  if (a.status !== 'approved') throw new Error(`${id} is not approved.`);
  if (a.exec && a.exec.status !== 'failed') throw new Error(`${id} is already ${a.exec.status}.`);
  const dr = L.readOutwardDraft(a);
  if (!dr) throw new Error('No email draft found for this action — ask in the Claude chat to carry it out.');
  L.markExecuted(id, 'sending', 'started from dashboard');
  const log = path.join(L.DIRS.logs, `exec-${id}-${Date.now()}.log`);
  if (process.env.HQ_DRY) {
    fs.writeFileSync(log, `[dry run] would send ${id} to ${dr.to.join(', ')}\n`);
    setTimeout(() => L.markExecuted(id, 'failed', 'dry run — nothing sent'), 1500);
    return path.basename(log);
  }
  const prompt = `You are carrying out ONE action the Boss approved on the dashboard: ${id} — "${a.action}".
The email draft is ${dr.path} (relative to ${ROOTR.replace(/\\/g, '/')}/). Do exactly this and nothing else:
1. Call mcp__claude_ai_Microsoft_365__get_me. If its mail is not "${dr.from || L.org().mailbox || '(the mailbox in org.json)'}", run: node scripts/hq.js exec ${id} failed "signed-in mailbox is <mail>, not the approved sender" — and stop.
2. Read the draft file. Call mcp__claude_ai_Microsoft_365__outlook_send_mail ONCE with to=${JSON.stringify(dr.to)}${dr.cc.length ? `, cc=${JSON.stringify(dr.cc)}` : ''}, subject exactly "${dr.subject.replace(/"/g, '\\"')}", bodyType "html", and the body = the text after the '---' line, word for word, as simple HTML (each paragraph in <p>, list items in <ul><li>, line breaks in the signature as <br>). Do not add, remove or reword anything.
3. If it succeeded run: node scripts/hq.js exec ${id} sent "sent to ${dr.to.join(', ')}". If it failed run: node scripts/hq.js exec ${id} failed "<the error in a few words>".
Never retry a send. Never send anything else.`;
  const exe = process.platform === 'win32' ? path.join(os.homedir(), '.local', 'bin', 'claude.exe') : 'claude';
  const fd = fs.openSync(log, 'a');
  const child = spawn(fs.existsSync(exe) ? exe : 'claude', [
    '-p', prompt, '--model', L.org().secondBoss.model, '--name', `Send ${id}`,
    '--allowedTools', 'mcp__claude_ai_Microsoft_365__get_me', 'mcp__claude_ai_Microsoft_365__outlook_send_mail', 'Read', 'Bash(node scripts/hq.js *)',
  ], { cwd: L.HQ, detached: true, stdio: ['ignore', fd, fd], windowsHide: true, env: bgEnv({ HQ_EXEC_APPROVAL: id }) });
  const settle = code => {
    try {
      const x = L.getApproval(id);
      if (x.exec?.status === 'sending') L.markExecuted(id, 'failed', `stopped before sending (exit ${code}) — see logs/${path.basename(log)}`);
      else if (x.exec?.status === 'sent' && x.exec.note === 'sent (confirming)') L.markExecuted(id, 'sent', 'sent (confirmed by the guardrail)');
    } catch {}
  };
  child.on('exit', settle); child.on('error', () => settle(-1));
  child.unref();
  return path.basename(log);
}
function outwardList() {
  const taskSt = id => { try { return L.getTask(id).status; } catch { return null; } };
  const recentSent = a => a.exec?.status === 'sent' && Date.now() - new Date(a.exec.at) < 6 * 3600e3;
  // ready = approved, its task is waiting to be carried out (not ended / already done by hand)
  const archived = new Set(fs.readdirSync(L.DIRS.directives).filter(f => f.endsWith('.json')).map(f => L.readJson(path.join(L.DIRS.directives, f))).filter(d => d && d.archived).map(d => d.id));
  return L.listApprovals().filter(a => a.status === 'approved' && !archived.has(a.directive) && (recentSent(a) || (a.exec?.status !== 'sent' && a.task && taskSt(a.task) === 'approved')))
    .map(a => { let draft = null; try { draft = L.readOutwardDraft(a); } catch {} return { ...a, draft }; });
}
// "update" briefing: a read-only headless Second Boss run; its final answer is the briefing.
const BRIEF_FILE = path.join(L.HQ, 'usage', 'briefing.json');
let briefing = (() => { try { return JSON.parse(fs.readFileSync(BRIEF_FILE, 'utf8')); } catch { return null; } })();
let briefRun = null;
const isUpdateCmd = t => /^\s*\/?(update|updates|give me (an |the )?update)\s*[.!?]?\s*$/i.test(t);
function runUpdate() {
  if (briefRun) return 'already running';
  const since = briefing?.at ? new Date(briefing.at).toISOString() : null;
  const log = path.join(L.DIRS.logs, `update-${Date.now()}.log`);
  briefRun = { at: Date.now(), log };
  L.emit({ type: 'boss_says', actor: 'boss', target: 'cos', text: 'You: update' });
  const finish = (ok, text) => {
    briefing = { at: new Date().toISOString(), ok, text, startedAt: new Date(briefRun.at).toISOString() };
    try { fs.writeFileSync(BRIEF_FILE, JSON.stringify(briefing, null, 2)); } catch {}
    briefRun = null;
    broadcast({ kind: 'state', state: state() });
  };
  if (process.env.HQ_DRY) {
    fs.writeFileSync(log, '[dry run] update briefing');
    setTimeout(() => finish(true, `## Update — ${new Date().toLocaleString()}
**Orders:** (dry run)
**Mail:** (dry run)
**Follow-ups:** none
**Needs you:** Nothing`), 1500);
    return path.basename(log);
  }
  const prompt = `The Boss typed "update" on the dashboard. Follow .claude/commands/update.md exactly. Last update was: ${since || 'never (use the last 24 hours)'}. Now: ${new Date().toISOString()}. Your final message is shown to the Boss as the briefing, so it must be only the briefing.`;
  const fd = fs.openSync(log, 'a');
  const child = spawn(claudeExe(), ['-p', prompt, '--model', L.org().secondBoss.model, '--name', 'Second Boss · update',
    '--allowedTools', 'Bash(node scripts/hq.js *)', 'Read', 'Glob', 'Grep', ...MAIL_READ,
  ], { cwd: L.HQ, detached: true, stdio: ['ignore', fd, fd], windowsHide: true, env: bgEnv({ HQ_REQUEST: 'update' }) });
  const done = code => {
    if (!briefRun) return;
    const out = stripAuthWarn(tailFile(log, 8000));
    finish(code === 0 && !!out, out || `The update run stopped (exit ${code}). See logs/${path.basename(log)}.`);
  };
  child.on('exit', done); child.on('error', () => done(-1));
  child.unref();
  return path.basename(log);
}
function placeOrder(text, imgs = []) {
  if (isUpdateCmd(text) && !imgs.length) return runUpdate();
  // the attachment line becomes part of the order text, so it is kept in the directive and shown on its order view
  if (imgs.length) text += `\n\nAttached image${imgs.length > 1 ? 's' : ''}: ${imgs.map(f => '`' + relRoot(f) + '`').join(', ')}`;
  const look = imgs.length ? `\n\nThe Boss attached ${imgs.length} image${imgs.length > 1 ? 's' : ''}. Look at each one with the Read tool before planning:\n${imgs.map(f => '- ' + f).join('\n')}\nKeep the "Attached image" line in the order text you record. In each team brief that needs the images, list their full paths and say what to use them for (team leads can read HQ/uploads).` : '';
  const prompt = `The Boss placed this order from the dashboard. Follow .claude/commands/order.md exactly for it.\n\nThe Boss's order: ${text}${look}`;
  const log = spawnSecondBoss(prompt, 'Second Boss · new order', { id: 'R-' + Date.now(), kind: 'order', text });
  L.emit({ type: 'boss_says', actor: 'boss', target: 'cos', text: `You (dashboard): ${text.slice(0, 100)}` });
  return log;
}
function answerQuestion(id, text) {
  const d = L.getDirective(id);
  if (d.state !== 'question') throw new Error(`${id} has no open question.`);
  const q = d.question;
  L.setDirective(id, 'open');
  const prompt = `The Boss answered the Planning Desk's question on the dashboard for the EXISTING directive ${id} ("${d.title}").\n\nQuestion: ${q}\nThe Boss's answer: ${text}\n\nFollow .claude/commands/order.md from step 2b for ${id} (do NOT create a new directive): plan it with this answer ("go ahead" = use your suggested defaults), add the tasks, dispatch. Only ask again (directive ask) if the answer created a real blocker. If this is a MAIL order (order.md step 0c) and the Boss OK'd the preview, apply exactly that preview with the Outlook tools now, then mark the directive reported with the counts.\n\nOriginal order: ${d.order}`;
  L.emit({ type: 'boss_says', actor: 'boss', target: 'cos', directive: id, text: `You answered ${id}: ${text.slice(0, 100)}` });
  // a directive already exists, so this request only shows until the Second Boss adds tasks
  return spawnSecondBoss(prompt, `Second Boss · ${id} answer`, { id: 'R-' + Date.now(), kind: 'answer', text, directive: id });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (!gate(req, res, url)) return;
  try {
    if (req.method === 'GET' && url.pathname === '/api/phone') {
      // only this PC may see the phone key
      if (!isLocal(req)) return send(res, 403, { error: 'only on the PC' });
      return send(res, 200, { lan: LAN, links: LAN ? phoneLinks() : [] });
    }
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8').replace('__HQ_TOKEN__', TOKEN);
      return send(res, 200, html, 'text/html; charset=utf-8');
    }
    if (req.method === 'GET' && url.pathname === '/api/state') {
      return send(res, 200, { ...state(), events: L.readEvents(200) });
    }
    if (req.method === 'GET' && url.pathname === '/api/usage') return send(res, 200, usageNow() || {});
    if (req.method === 'GET' && url.pathname.startsWith('/api/task/')) {
      try { return send(res, 200, taskDetail(decodeURIComponent(url.pathname.slice(10)))); }
      catch (e) { return send(res, 404, { error: e.message }); }
    }
    if (req.method === 'GET' && url.pathname.startsWith('/api/approval/')) {
      try { return send(res, 200, approvalDetail(decodeURIComponent(url.pathname.slice(14)))); }
      catch (e) { return send(res, 404, { error: e.message }); }
    }
    if (req.method === 'GET' && url.pathname.startsWith('/api/order/')) {
      try { return send(res, 200, orderDetail(decodeURIComponent(url.pathname.slice(11)))); }
      catch (e) { return send(res, 404, { error: e.message }); }
    }
    if (req.method === 'GET' && url.pathname === '/api/file') return sendFile(res, url.searchParams.get('p'));
    if (req.method === 'GET' && url.pathname.startsWith('/api/designs/')) return send(res, 200, designLibrary());
    if (req.method === 'GET' && url.pathname === '/api/stream') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write(`data: ${JSON.stringify({ kind: 'state', state: state() })}\n\n`);
      if (lastUsage) res.write(`data: ${JSON.stringify({ kind: 'usage', usage: lastUsage })}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (req.method === 'POST') {
      if (req.headers['x-hq-token'] !== TOKEN) return send(res, 403, { error: 'bad token — reload the page' });
      if (url.pathname === '/api/upload') {
        try { return send(res, 200, await saveUpload(req, url)); } catch (e) { return send(res, e.code || 400, { error: e.message }); }
      }
      const body = await readBody(req);
      if (url.pathname === '/api/approval') {
        const a = L.decideApproval(String(body.id), body.decision === 'approve' ? 'approve' : 'reject', body.note || 'decided on dashboard');
        return send(res, 200, a);
      }
      if (url.pathname === '/api/order') {
        const imgs = attachedImages(body.images);
        const text = String(body.text || '').trim() || (imgs.length ? `Please look at the attached image${imgs.length > 1 ? 's' : ''}.` : '');
        if (text.length < 5) return send(res, 400, { error: 'order is too short' });
        return send(res, 200, { ok: true, log: placeOrder(text, imgs) });
      }
      if (url.pathname === '/api/update') return send(res, 200, { ok: true, log: runUpdate() });
      if (url.pathname === '/api/review') {
        const decision = String(body.decision || '');
        if (!['accept', 'sendback', 'comment'].includes(decision)) return send(res, 400, { error: 'bad decision' });
        try { const t = L.reviewTask(String(body.id), decision, String(body.note || '').slice(0, 4000)); return send(res, 200, { ok: true, status: t.status }); }
        catch (e) { return send(res, 400, { error: e.message }); }
      }
      if (url.pathname === '/api/execute') {
        try { return send(res, 200, { ok: true, log: executeApproval(String(body.id)) }); }
        catch (e) { return send(res, 400, { error: e.message }); }
      }
      if (url.pathname === '/api/archive') {
        try { K.archiveOrder(String(body.directive || ''), body.note, body.followUp || ''); return send(res, 200, { ok: true }); }
        catch (e) { return send(res, 400, { error: e.message }); }
      }
      if (url.pathname === '/api/unarchive') {
        try { K.unarchiveOrder(String(body.directive || '')); return send(res, 200, { ok: true }); }
        catch (e) { return send(res, 400, { error: e.message }); }
      }
      if (url.pathname === '/api/handdone') {
        // the Boss did an approved action by hand (e.g. sent the Instagram DM): record it, nothing is sent from here
        try {
          const id = String(body.id || ''); if (!/^A-\d{4,}$/.test(id)) throw new Error('bad id');
          const a = L.getApproval(id); if (a.exec?.status === 'sent') throw new Error(`${id} is already marked done`);
          L.markExecuted(id, 'sent', 'done by hand by the Boss');
          return send(res, 200, { ok: true });
        } catch (e) { return send(res, 400, { error: e.message }); }
      }
      if (url.pathname === '/api/decide') {
        const decision = String(body.decision || '');
        if (!['approve', 'sendback', 'decline'].includes(decision)) return send(res, 400, { error: 'bad decision' });
        try { const d = L.decideOrder(String(body.directive), decision, String(body.note || '').slice(0, 4000), Array.isArray(body.tasks) ? body.tasks.map(String) : null, Array.isArray(body.actions) ? body.actions.map(String) : null); return send(res, 200, { ok: true, state: d.state }); }
        catch (e) { return send(res, 400, { error: e.message }); }
      }
      if (url.pathname === '/api/end') {
        try { L.endTask(String(body.id), String(body.note || '').slice(0, 2000)); return send(res, 200, { ok: true }); }
        catch (e) { return send(res, 400, { error: e.message }); }
      }
      if (url.pathname === '/api/answer') {
        const text = String(body.text || '').trim();
        if (text.length < 2) return send(res, 400, { error: 'write your answer first' });
        try { return send(res, 200, { ok: true, log: answerQuestion(String(body.directive), text.slice(0, 4000)) }); }
        catch (e) { return send(res, 400, { error: e.message }); }
      }
      if (url.pathname === '/api/close') {
        try {
          const d = L.snapshot().directives.find(x => x.id === String(body.directive));
          if (!d) return send(res, 404, { error: 'no such order' });
          if (d.status !== 'done') return send(res, 400, { error: 'every task must be done first' });
          L.setDirective(d.id, 'reported', String(body.summary || '').trim().slice(0, 300) || 'closed by you on the dashboard');
          return send(res, 200, { ok: true });
        } catch (e) { return send(res, 400, { error: e.message }); }
      }
      if (url.pathname === '/api/dismiss') { delete requests[String(body.id)]; return send(res, 200, { ok: true }); }
      if (url.pathname === '/api/demo') {
        const child = spawn(process.execPath, [path.join(L.HQ, 'scripts', 'hq.js'), 'demo'], { cwd: L.HQ, detached: true, stdio: 'ignore', windowsHide: true });
        child.unref();
        return send(res, 200, { ok: true });
      }
    }
    send(res, 404, { error: 'not found' });
  } catch (e) {
    send(res, 500, { error: e.message });
  }
});

server.on('error', e => {
  if (e.code === 'EADDRINUSE') { console.log(`Solo HQ Live is already running at http://localhost:${PORT}`); process.exit(0); }
  throw e;
});
server.listen(PORT, LAN ? '0.0.0.0' : '127.0.0.1', () => {
  console.log(`Solo HQ Live → http://localhost:${PORT}`);
  if (LAN) for (const l of phoneLinks()) console.log(`  phone (same Wi-Fi) → ${l}`);
});
