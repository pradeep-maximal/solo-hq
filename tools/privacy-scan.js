#!/usr/bin/env node
// Privacy scan: run before every push so no personal or customer details leak into the public repo.
//   node tools/privacy-scan.js                     scan the repo with the built-in checks
//   node tools/privacy-scan.js --deny words.txt    also fail on every word/phrase in words.txt (one per line;
//                                                  keep that file OUTSIDE the repo: it lists what must never appear)
//   node tools/privacy-scan.js --secret-file f     also fail if the exact contents of file f (a token, a key) appear
// Exit code 1 on any finding. Findings are printed with the matched text partly masked.
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const deny = [], secrets = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--deny') deny.push(...fs.readFileSync(args[++i], 'utf8').split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.startsWith('#')));
  if (args[i] === '--secret-file') { const s = fs.readFileSync(args[++i], 'utf8').trim(); if (s.length >= 8) secrets.push(s); }
}
const SKIP_DIRS = new Set(['.git', 'node_modules']);
const TEXT = /\.(js|json|md|html|css|txt|tmpl|ps1|sh|yml|yaml|svg)$|^(gitignore|\.gitignore|\.gitattributes|LICENSE)$/i;
const BIN = /\.(png|jpe?g|gif|webp|mp4|pdf)$/i;

// built-in checks (generic: safe to publish)
const CHECKS = [
  { name: 'email address', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+/g,
    ok: m => /@([\w-]+\.)*example\.com$|@users\.noreply\.github\.com$|^noreply@anthropic\.com$/i.test(m) || /^[\w.-]+@[\d.]+$/.test(m) || /\.(png|jpe?g|svg|js)$/i.test(m) },
  { name: 'Windows user path', re: /[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s"'`]+/gi },
  { name: 'home path', re: /\/(home|Users)\/[a-z][\w.-]+\//g, ok: m => /\/(Users|home)\/(you|me|user|example|alex|runner)\//i.test(m) },
  { name: 'OneDrive path', re: /OneDrive[\\/]/gi },
  { name: 'private LAN IP', re: /\b(192\.168|10\.\d{1,3}|172\.(1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/g },
  { name: 'phone number', re: /\+\d{1,3}[\s-]?\(?\d{1,4}\)?[\s-]?\d{3,4}[\s-]?\d{3,4}\b/g },
  { name: 'API key / token', re: /\b(sk-ant-[\w-]{10,}|sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|xox[bp]-[\w-]{10,}|AKIA[0-9A-Z]{16})\b/g },
  { name: 'hex secret', re: /\b[a-f0-9]{24,}\b/g, ok: m => /^0+$/.test(m) },
];
const mask = s => s.length <= 4 ? '****' : s.slice(0, 2) + '…' + s.slice(-2);
const findings = [];
function scanText(rel, text, bin = false) {
  for (const c of CHECKS) if (!(bin && c.name === 'hex secret')) for (const m of text.matchAll(c.re)) if (!(c.ok && c.ok(m[0])) && !(bin && c.name === 'email address' && !/^[a-z0-9._%+-]{2,}@[a-z0-9-]{2,}.[a-z]{2,}(.[a-z]{2,})?$/.test(m[0]))) findings.push(`${rel}: ${c.name}: ${mask(m[0])}`);
  const low = text.toLowerCase();
  for (const d of deny) if (low.includes(d.toLowerCase())) findings.push(`${rel}: denied word: ${mask(d)}`);
  for (const s of secrets) if (text.includes(s)) findings.push(`${rel}: secret file contents`);
}
function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const p = path.join(dir, e.name), rel = path.relative(ROOT, p).replace(/\\/g, '/');
    if (e.isDirectory()) { walk(p); continue; }
    if (rel === 'tools/privacy-scan.js') continue; // the patterns themselves
    if (TEXT.test(e.name)) scanText(rel, fs.readFileSync(p, 'utf8'));
    else if (BIN.test(e.name)) {
      // metadata inside media files (author, GPS, software, comments) shows up as readable text
      const raw = fs.readFileSync(p).toString('latin1');
      scanText(rel, (raw.match(/[\x20-\x7e]{6,}/g) || []).join('\n').replace(/[A-Za-z0-9+/=]{60,}/g, ''), true);
      if (/GPSLatitude|exif:|<x:xmpmeta|Author\s*\(/i.test(raw)) findings.push(`${rel}: image/video metadata present (strip it)`);
    } else findings.push(`${rel}: unknown file type (check by hand)`);
  }
}
walk(ROOT);
if (findings.length) {
  console.error(`PRIVACY SCAN FAILED: ${findings.length} finding(s)`);
  for (const f of [...new Set(findings)]) console.error('  ' + f);
  process.exit(1);
}
console.log(`Privacy scan passed (${deny.length} private words, ${secrets.length} secrets checked).`);
