#!/usr/bin/env node
// Publish the models the game repos define to Supabase, so Studio shows them
// on any computer, with or without the game repos.
//
// Reads the card-game and world-engine clones (beside this repo, or
// STUDIO_CARD_GAME / STUDIO_WORLD_ENGINE) and prints one SQL script that
// upserts the project's repos, kinds and models and removes models the games
// no longer define. Run it after a game PR merges, then send the SQL with the
// Supabase MCP's execute_sql, or:
//
//   node bin/publish-models.js --project godbox --title Godbox > /tmp/models.sql
//   npx supabase db query --linked -f /tmp/models.sql

const { build, KINDS } = require('../src/catalog');
const source = require('../src/source');
const { config } = require('../src/config');

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const project = opt('project');
if (!project || !/^[a-z0-9-]+$/.test(project)) {
  console.error('Usage: publish-models.js --project <short-name> [--title <title>]');
  process.exit(1);
}
const title = opt('title') || project;

const cfg = config();
const cat = build({ ...cfg, libraryDir: '/nonexistent' });
if (cat.errors.length) {
  console.error(cat.errors.join('\n'));
  process.exit(1);
}

const REPOS = { 'Card game': 'card-game', World: 'world-engine' };
const repos = [
  { repo: 'card-game', label: 'Card game', url: 'https://github.com/ojowwalker77/card-game' },
  { repo: 'world-engine', label: 'World', url: 'https://github.com/ojowwalker77/world-engine' },
];
const kinds = KINDS.map((k, i) => ({ key: k.key, label: k.label, group: k.group, repo: REPOS[k.group] || null, position: i }));

const models = cat.models.map((m) => {
  let code = [];
  try {
    code = source.spans(m, cfg).map((s) => ({ rel: s.rel, label: s.label, start: s.start, end: s.end, text: s.text }));
  } catch {
    // A model with no lines of its own keeps an empty code list.
  }
  const props = { ...m.props };
  for (const k of Object.keys(props)) if (k.startsWith('has_')) delete props[k];
  return {
    id: m.id, kind: m.kind, key: m.key, name: m.name, text: m.text || '', risk: m.risk || '',
    props, prop_docs: m.propDocs || {}, links: m.links.map(({ rel, to }) => ({ rel, to })), source: m.source, code,
  };
});

// Dollar-quoted JSON: pick a tag the data doesn't contain.
const json = (v) => {
  const s = JSON.stringify(v);
  let tag = 'studio';
  while (s.includes(`$${tag}$`)) tag += '_';
  return `$${tag}$${s}$${tag}$::jsonb`;
};
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;
const P = lit(project);

process.stdout.write(`-- Published ${new Date().toISOString()}: ${models.length} models.
begin;

insert into public.projects (id, title) values (${P}, ${lit(title)})
  on conflict (id) do nothing;

insert into public.project_repos (project, repo, label, url)
select ${P}, r.repo, r.label, r.url from jsonb_to_recordset(${json(repos)}) as r(repo text, label text, url text)
on conflict (project, repo) do update set label = excluded.label, url = excluded.url;

insert into public.kinds (project, key, label, "group", repo, position)
select ${P}, k.key, k.label, k."group", k.repo, k.position
from jsonb_to_recordset(${json(kinds)}) as k(key text, label text, "group" text, repo text, position int)
on conflict (project, key) do update set label = excluded.label, "group" = excluded."group", repo = excluded.repo, position = excluded.position;

insert into public.models (project, id, kind, key, name, text, risk, props, prop_docs, links, source, code, updated_at)
select ${P}, m.id, m.kind, m.key, m.name, m.text, m.risk, m.props, m.prop_docs, m.links, m.source, m.code, now()
from jsonb_to_recordset(${json(models)})
  as m(id text, kind text, key text, name text, text text, risk text, props jsonb, prop_docs jsonb, links jsonb, source jsonb, code jsonb)
on conflict (project, id) do update set
  kind = excluded.kind, key = excluded.key, name = excluded.name, text = excluded.text, risk = excluded.risk,
  props = excluded.props, prop_docs = excluded.prop_docs, links = excluded.links, source = excluded.source,
  code = excluded.code, updated_at = now()
where (models.kind, models.name, models.text, models.risk, models.props, models.prop_docs, models.links, models.source, models.code)
  is distinct from (excluded.kind, excluded.name, excluded.text, excluded.risk, excluded.props, excluded.prop_docs, excluded.links, excluded.source, excluded.code);

delete from public.models
where project = ${P} and id not in (select x->>'id' from jsonb_array_elements(${json(models.map((m) => ({ id: m.id })))}) as x);

commit;
`);
