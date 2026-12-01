#!/usr/bin/env node
// Solo HQ installer: sets up HQ (Second Boss + dashboard) and your team folders.
// Plain Node, no packages.
//
//   node setup.js --dir "<your business folder>" --name "Your Business" --owner "Your name"
//   node setup.js --dir "<folder>" --example northwind          (the fictional Northwind Candles demo business)
//   node setup.js --dir "<folder>" --config my-org.json          (your own teams, see examples/northwind-candles/org.json)
//   node setup.js --dir "<folder>" --update                      (refresh the engine; keeps your org, rules, data)
//
// Other flags: --about "what the business does"  --mailbox you@example.com  --rule "extra hard rule" (repeatable)
//              --force (overwrite existing CLAUDE.md / agent files)  --dry (show what would be written)
'use strict';
const fs = require('fs');
const path = require('path');

const HERE = __dirname;
const TPL = path.join(HERE, 'template');
const args = process.argv.slice(2);
const opt = {}; const rules = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (!a.startsWith('--')) continue;
  const k = a.slice(2), v = args[i + 1] && !args[i + 1].startsWith('--') ? args[++i] : true;
  if (k === 'rule') rules.push(String(v)); else opt[k] = v;
}
const die = m => { console.error('setup: ' + m); process.exit(1); };
if (opt.help || opt.h || !opt.dir) {
  console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 12).map(l => l.replace(/^\/\/ ?/, '')).join('\n'));
  process.exit(opt.dir ? 0 : 1);
}

const ROOT = path.resolve(String(opt.dir));
const HQ = path.join(ROOT, 'HQ');
const fwd = p => p.replace(/\\/g, '/');
const HQJS = fwd(path.join(HQ, 'scripts', 'hq.js'));
const HOOK = fwd(path.join(HQ, 'scripts', 'hook.js'));
const written = [];
function write(f, body, { keep = false } = {}) {
  if (keep && fs.existsSync(f) && !opt.force) return;
  written.push(fwd(path.relative(ROOT, f)) || f);
  if (opt.dry) return;
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, body);
}
function copyDir(src, dst) {
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d);
    else if (e.name === 'CLAUDE.md.tmpl') continue;
    else if (e.name === 'gitignore') write(path.join(dst, '.gitignore'), fs.readFileSync(s));
    else write(d, fs.readFileSync(s));
  }
}
const fill = (tpl, vars) => tpl.replace(/\{\{(\w+)\}\}/g, (_, k) => (vars[k] ?? ''));
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// ---------- the organisation ----------
const orgFile = path.join(HQ, 'org.json');
let org;
if (opt.update) {
  if (!fs.existsSync(orgFile)) die(`no ${fwd(orgFile)} — run setup without --update first`);
  org = JSON.parse(fs.readFileSync(orgFile, 'utf8'));
} else {
  const src = opt.config ? path.resolve(String(opt.config))
    : path.join(HERE, 'examples', 'northwind-candles', 'org.json'); // default starter teams
  try { org = JSON.parse(fs.readFileSync(src, 'utf8')); } catch (e) { die(`cannot read ${src}: ${e.message}`); }
  if (!opt.example && !opt.config) { // starter teams with your business name
    org.company = 'Your Business'; org.about = 'a one-person business'; org.owner = { name: 'the owner', title: 'Owner' }; org.rules = [];
  }
  if (opt.name) org.company = String(opt.name);
  if (opt.about) org.about = String(opt.about);
  if (opt.owner) org.owner = { ...(org.owner || {}), name: String(opt.owner) };
  if (opt.mailbox) org.mailbox = String(opt.mailbox);
  if (rules.length) org.rules = [...(org.rules || []), ...rules];
  if (!Array.isArray(org.teams) || !org.teams.length) die('org.json needs at least one team');
  for (const t of org.teams) {
    if (!t.id || !t.name || !t.folder) die('every team needs id, name and folder');
    t.lead = t.lead || `${t.name} Lead`; t.agents = t.agents || []; t.addDirs = t.addDirs || [];
  }
  if (fs.existsSync(orgFile) && !opt.force) die(`${fwd(orgFile)} already exists. Use --update to refresh the engine, or --force to overwrite your org.`);
}

// ---------- HQ engine ----------
copyDir(path.join(TPL, 'HQ'), HQ);
if (!opt.update) write(orgFile, JSON.stringify(org, null, 2) + '\n');

const teamsTable = org.teams.map(t => `| \`${t.id}\` | ${t.name} | ${t.lead} | \`${t.folder}/\`${t.addDirs.length ? ` (+ ${t.addDirs.map(d => '`' + d + '/`').join(', ')})` : ''} | ${t.owns || ''} |`).join('\n');
const rulesMd = (org.rules || []).map(r => `- ${r}`).join('\n');
const mailboxLine = org.mailbox
  ? `the business mailbox is **${org.mailbox}** (Microsoft 365 connector). "update" → \`.claude/commands/update.md\` (read-only briefing). Mail orders → \`order.md\` step 0c: scan the mailbox, post a preview card, and apply it only after the Boss's OK. hook.js blocks any mailbox change unless the Boss OK'd it, and blocks sending except through Send now.`
  : 'no business mailbox is set (`mailbox` in `org.json` is empty), so skip mail. "update" still reports on orders and follow-ups.';
const vars = {
  COMPANY: org.company, ABOUT: org.about || 'a one-person business',
  OWNER: [org.owner?.name, org.owner?.title].filter(Boolean).join(', ') || 'the owner',
  TEAMS_TABLE: teamsTable, RULES: rulesMd, MAILBOX_LINE: mailboxLine, HQJS,
};
write(path.join(HQ, 'CLAUDE.md'), fill(fs.readFileSync(path.join(TPL, 'HQ', 'CLAUDE.md.tmpl'), 'utf8'), vars), { keep: true });

// Claude Code hooks (absolute paths, so they work from any folder)
const hook = id => ({ type: 'command', command: `node "${HOOK}" ${id}` });
function settings(id, extra = {}) {
  const h = [hook(id)];
  return JSON.stringify({
    ...extra,
    hooks: {
      SessionStart: [{ hooks: h }],
      ...(id === 'hq' ? { UserPromptSubmit: [{ hooks: h }] } : {}),
      PreToolUse: [{ matcher: '*', hooks: h }],
      PostToolUse: [{ matcher: 'Agent|Task', hooks: h }],
      Stop: [{ hooks: h }],
    },
  }, null, 2) + '\n';
}
write(path.join(HQ, '.claude', 'settings.json'), settings('hq', {
  model: org.secondBoss?.model || 'claude-opus-5-5',
  permissions: { allow: ['Bash(node scripts/hq.js *)', 'Bash(node scripts/hq.js)', 'Bash(node dashboard/server.js*)'] },
}));

// ---------- team folders ----------
const designSection = `
## Filing designs (the Boss browses them on the dashboard)
The dashboard's **Design library** shows every folder of images or PDFs in this team's folder as one collection.
- **One folder per concept set**, named \`<Client-or-Theme>_<Concept>/\` (e.g. \`Autumn_Labels/\`, \`Wholesale_Catalogue_2027/\`). No loose files. Editable sources go in a \`src/\` subfolder, which the library hides.
- **Add \`collection.json\`:** \`{"kind":"Concepts","for":"Wholesale","concept":"autumn labels","order":"D-0007","private":true}\`. \`kind\` is one of Concepts, Mock-ups, Final artwork, Brand, Photos, AI generated or Blueprints; \`private: true\` marks anything not yet cleared for posting or sale.
- **Add a \`README.md\`:** a \`# Title\` line, then one short paragraph saying what it is and what it's for.
- **PDFs** (blueprints, catalogues, decks) at the top of the folder show as documents. For a preview tile, save a PNG in \`src/\` named like the PDF (e.g. \`prev_01_Label.png\` for \`Autumn_01_Label.pdf\`).
- **In your result file,** name the folder path so the order links to the collection.
`;
for (const t of org.teams) {
  const dir = path.join(ROOT, t.folder);
  const others = org.teams.filter(x => x.id !== t.id).map(x => `| \`${x.id}\` | ${x.name} | ${x.owns || ''} |`).join('\n');
  const tvars = {
    ...vars, TEAM_NAME: t.name, LEAD: t.lead, FOLDER: t.folder,
    PERSONA_LINE: t.persona ? `Work like ${t.persona}.` : '',
    OWNS: (t.owns || 'the work HQ gives this team').split(/,\s*/).map(x => `- ${x}`).join('\n'),
    ADD_DIRS: t.addDirs.length ? t.addDirs.map(d => '`' + d + '/`').join(', ') : 'nothing else',
    DESIGN_SECTION: t.id === (org.designTeam || 'design') ? designSection : '',
    AGENTS_LIST: t.agents.length ? t.agents.map(a => `- \`${a.id}\`: ${a.title}${a.does ? ' — ' + a.does : ''}`).join('\n') : '- (none yet: add some in `.claude/agents/`)',
    OTHER_TEAMS: others || '| — | (no other teams) | |',
  };
  write(path.join(dir, 'CLAUDE.md'), fill(fs.readFileSync(path.join(TPL, 'team', 'CLAUDE.md.tmpl'), 'utf8'), tvars), { keep: true });
  write(path.join(dir, '.claude', 'settings.json'), settings(t.id, { model: t.model || 'claude-opus-5-5' }));
  for (const a of t.agents) {
    write(path.join(dir, '.claude', 'agents', `${slug(a.id)}.md`), `---
name: ${slug(a.id)}
description: ${a.title}. ${a.does || 'Specialist in the ' + t.name + ' team.'}
model: ${a.model || 'sonnet'}
tools: Read, Glob, Grep, Write, Edit, Bash, WebSearch, WebFetch
---
You are the ${a.title} in the ${t.name} team at ${org.company}. You work for the ${t.lead}.

Your job: ${a.does || 'the focused pieces of work the lead gives you'}.

Rules: public sources only. Never send, post, push, deploy or spend. Never store people's names or emails in this folder (they go in HQ/private/). Mark numbers Confirmed / Reported / Estimate with a source. Return a concise result to the lead: what you did, file paths, open questions.
`, { keep: true });
  }
  for (const sub of ['inbox', 'outbox']) { const d = path.join(dir, '_team', sub); if (!opt.dry) fs.mkdirSync(d, { recursive: true }); }
  for (const d of t.addDirs) if (!opt.dry) fs.mkdirSync(path.join(ROOT, d), { recursive: true });
}

// ---------- done ----------
console.log(`${opt.dry ? 'Would write' : 'Wrote'} ${written.length} files in ${fwd(ROOT)}`);
if (opt.dry) console.log(written.map(f => '  ' + f).join('\n'));
console.log(`
${org.company} HQ is ${opt.update ? 'updated' : 'ready'}.

Next:
  1. cd "${fwd(HQ)}"
  2. node dashboard/server.js          → open http://localhost:4600
  3. node scripts/hq.js demo           → watch a free demo order (no credits)
  4. claude                            → you are now talking to your Second Boss. Try:
       /order Find 10 local gift shops that could stock our products

Optional:
  - Plan limits on the dashboard: add this to ~/.claude/settings.json →
      "statusLine": { "type": "command", "command": "node \\"${fwd(path.join(HQ, 'scripts', 'statusline.js'))}\\"" }
  - Email features: set "mailbox" in HQ/org.json and connect Microsoft 365 in Claude (claude.ai → Connectors).
  - Edit your teams any time in HQ/org.json, then run: node setup.js --dir "${fwd(ROOT)}" --update
`);
