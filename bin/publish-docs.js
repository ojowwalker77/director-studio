#!/usr/bin/env node
// Puts research docs into the shared library, one row per doc, matched by
// slug: a doc already there is updated, and nothing else is removed.
//
// Each doc is a Markdown file that opens with a ---json block:
//   ---json
//   {"title": "...", "shelf": "...", "kind": "doc|arc|note", "date": "2026-12-18",
//    "summary": "...", "tags": ["..."], "source_url": "https://..."}
//   ---
//   The body, in Markdown.
// The file name (without .md) is the slug.
//
// It acts as you, through Studio's saved sign-in (or SUPABASE_SECRET_KEY).
//   node bin/publish-docs.js <folder> --project godbox [--dry-run]

const fs = require('fs');
const path = require('path');
const { agent } = require('../src/agent');

function read(file) {
  const raw = fs.readFileSync(file, 'utf8');
  const m = /^---json\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/.exec(raw);
  if (!m) throw new Error(`${path.basename(file)}: no ---json block at the top`);
  const meta = JSON.parse(m[1]);
  if (!meta.title) throw new Error(`${path.basename(file)}: no title`);
  const k = String(meta.kind || 'doc').toLowerCase();
  return {
    slug: path.basename(file, '.md'),
    title: meta.title,
    shelf: meta.shelf || '',
    kind: k.includes('arc') ? 'arc' : k === 'note' ? 'note' : 'doc',
    date: /^\d{4}-\d{2}-\d{2}$/.test(meta.date || '') ? meta.date : null,
    summary: meta.summary || '',
    tags: Array.isArray(meta.tags) ? meta.tags.map(String) : [],
    source_url: /^https:\/\//.test(meta.source_url || '') ? meta.source_url : null,
    body: m[2].trim(),
  };
}

(async () => {
  const args = process.argv.slice(2);
  const opt = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
  const dir = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
  const project = opt('project') || process.env.STUDIO_PROJECT;
  if (!dir || !project) {
    console.error('Usage: publish-docs.js <folder> --project <short-name> [--dry-run]');
    process.exit(1);
  }
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort();
  const docs = files.map((f) => read(path.join(dir, f)));
  for (const d of docs) console.log(`${d.kind.padEnd(4)} ${d.shelf} / ${d.title} (${Math.round(d.body.length / 1024)} KB)`);
  if (args.includes('--dry-run')) return console.log(`${docs.length} docs, nothing written.`);
  const { db } = await agent(project);
  for (let i = 0; i < docs.length; i += 10) {
    const { error } = await db.from('docs').upsert(docs.slice(i, i + 10).map((d) => ({ ...d, project })), { onConflict: 'project,slug' });
    if (error) throw new Error(error.message);
  }
  console.log(`${docs.length} docs in ${project}.`);
})().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
