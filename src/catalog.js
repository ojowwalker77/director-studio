// Builds the catalog: every model the two games define, its props, its links,
// and which assets (image, sound, model, doc) are attached to it.

const fs = require('fs');
const path = require('path');
const ron = require('./ron');
const rust = require('./rust');

const KINDS = [
  { key: 'card', label: 'Cards', group: 'Card game' },
  { key: 'tag', label: 'Tags', group: 'Card game' },
  { key: 'number', label: 'World numbers', group: 'Card game' },
  { key: 'event', label: 'Events', group: 'Card game' },
  { key: 'action', label: 'Actions', group: 'Card game' },
  { key: 'rule', label: 'Rules', group: 'Card game' },
  { key: 'rock', label: 'Rocks', group: 'World' },
  { key: 'plant', label: 'Plants', group: 'World' },
  { key: 'water', label: 'Water', group: 'World' },
  { key: 'weather', label: 'Weather events', group: 'World' },
  { key: 'sound', label: 'Sounds', group: 'World' },
  { key: 'view', label: 'Views', group: 'World' },
];

const ASSETS = {
  image: ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'],
  sound: ['.mp3', '.wav', '.ogg', '.m4a', '.aif', '.aiff', '.flac'],
  model: ['.glb', '.gltf', '.blend', '.vox', '.obj', '.fbx'],
  doc: ['.md', '.txt', '.pdf', '.html'],
};

function assetKind(file) {
  const ext = path.extname(file).toLowerCase();
  return Object.keys(ASSETS).find((k) => ASSETS[k].includes(ext)) || null;
}

const humanize = (s) => {
  const t = s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_.]/g, ' ').toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
};

const slug = (key) => key.replace(/[^A-Za-z0-9._-]/g, '_');

function read(file) {
  return fs.readFileSync(file, 'utf8');
}

function cardGame(root) {
  const dir = path.join(root, 'crates/fate-cards/data');
  const setFile = path.join(dir, 'starter.ron');
  const keysFile = path.join(dir, 'world_keys.ron');
  const set = ron.parse(read(setFile));
  const keys = ron.parse(read(keysFile));
  const src = (f) => ({ repo: 'card-game', file: path.relative(root, f) });
  const models = [];

  const keyKinds = { numbers: 'number', events: 'event', actions: 'action', rules: 'rule' };
  for (const [list, kind] of Object.entries(keyKinds)) {
    for (const k of keys[list] || []) {
      const props = {};
      for (const p of ['base', 'min', 'max']) if (k[p] !== undefined) props[p] = k[p];
      models.push({ id: `${kind}:${k.key}`, kind, key: k.key, name: kind === 'number' ? k.key : humanize(k.key), text: k.means, props, links: [], source: src(keysFile) });
    }
  }

  const effectLink = (e) => {
    if (e.param) return { rel: e.$ === 'Add' ? `adds ${e.amount}` : e.$ === 'Mul' ? `× ${e.factor}` : 'clamps', to: `number:${e.param}` };
    if (e.$ === 'Law') return { rel: 'switches on', to: `rule:${e.rule}` };
    return null;
  };

  for (const c of set.cards || []) {
    const links = [];
    for (const e of c.effects || []) {
      if (e.$ === 'Trigger') {
        links.push({ rel: 'when', to: `event:${e.when}` });
        links.push({ rel: 'then', to: `action:${e.then}` });
      } else {
        const l = effectLink(e);
        if (l) links.push(l);
      }
    }
    for (const t of c.tags || []) links.push({ rel: 'tag', to: `tag:${t}` });
    models.push({
      id: `card:${c.id}`, kind: 'card', key: c.id, name: c.name, text: c.text, risk: c.risk || '',
      props: {
        rarity: c.rarity, scope: c.scope, duration: c.duration, edge: c.edge || 'Safe',
        unique: c.unique !== false, evolution_only: !!c.evolution_only,
      },
      links, source: src(setFile),
    });
  }

  const tags = new Map();
  for (const c of set.cards || []) for (const t of c.tags || []) tags.set(t, (tags.get(t) || 0) + 1);
  for (const b of set.tag_bonuses || []) {
    const links = (b.effects || []).map(effectLink).filter(Boolean);
    models.push({
      id: `tag:${b.tag}`, kind: 'tag', key: b.tag, name: b.tag,
      text: `Hold ${b.at} to switch on “${b.name}”.`,
      props: { bonus: b.name, at: b.at, cards: tags.get(b.tag) || 0 },
      links, source: src(setFile),
    });
    tags.delete(b.tag);
  }
  for (const [t, n] of tags) {
    models.push({ id: `tag:${t}`, kind: 'tag', key: t, name: t, text: 'No bonus yet.', props: { cards: n }, links: [], source: src(setFile) });
  }

  for (const ev of set.evolutions || []) {
    const into = models.find((m) => m.id === `card:${ev.into}`);
    for (const f of ev.from) {
      const from = models.find((m) => m.id === `card:${f}`);
      if (from) from.links.push({ rel: `evolves (with ${ev.from.filter((x) => x !== f).join(', ')})`, to: `card:${ev.into}` });
    }
    if (into) into.links.push({ rel: 'evolves when', to: `event:${ev.when}` });
  }
  return models;
}

// Each source file loads on its own, so one missing or reshaped file only
// hides its own kind.
function worldEngine(root, errors) {
  const models = [];
  const part = (label, fn) => {
    try {
      fn();
    } catch (e) {
      errors.push(`world-engine ${label}: ${e.code === 'ENOENT' ? `missing ${path.relative(root, e.path)}` : e.message}`);
    }
  };
  const src = (f) => ({ repo: 'world-engine', file: path.relative(root, f) });

  part('rocks', () => {
  const rockFile = path.join(root, 'crates/we-world/src/land/rock.rs');
  const rockSrc = read(rockFile);
  const rocks = rust.readEnum(rockSrc, 'Rock');
  const { props: rockProps, docs: rockDocs } = rust.readMethods(rockSrc, 'Rock', rocks.variants);
  for (const v of rocks.variants) {
    const props = {};
    for (const [p, vals] of Object.entries(rockProps)) if (p !== 'key' && vals[v.variant] !== undefined) props[p] = vals[v.variant];
    const key = rockProps.key?.[v.variant] ?? v.key;
    models.push({ id: `rock:${key}`, kind: 'rock', key, name: humanize(v.variant), text: v.doc, props, propDocs: rockDocs, links: [], source: src(rockFile) });
  }

  });

  part('plants', () => {
  const plantFile = path.join(root, 'crates/we-world/src/life/plants.rs');
  const plantSrc = read(plantFile);
  const kinds = rust.readEnum(plantSrc, 'Kind');
  const traits = rust.readTable(plantSrc, 'TRAITS');
  const traitDocs = rust.readFieldDocs(plantSrc, 'Traits');
  kinds.variants.forEach((v, i) => {
    const row = { ...(traits[i] || {}) };
    const key = row.name || v.key;
    delete row.name;
    models.push({ id: `plant:${key}`, kind: 'plant', key, name: humanize(v.variant), text: v.doc, props: row, propDocs: traitDocs, links: [], source: src(plantFile) });
  });

  });

  part('water', () => {
  const waterFile = path.join(root, 'crates/we-world/src/land/water.rs');
  for (const c of rust.readConsts(read(waterFile), 'kind')) {
    models.push({ id: `water:${c.key}`, kind: 'water', key: c.key, name: humanize(c.name.toLowerCase()), text: c.doc, props: {}, links: [], source: src(waterFile) });
  }
  // Snow lying on the ground is frozen water the weather keeps per cell.
  const weatherFile = path.join(root, 'crates/we-world/src/weather.rs');
  const ws = fs.existsSync(weatherFile) ? read(weatherFile) : '';
  const snow = /((?:\s*\/\/\/[^\n]*\n)+)\s*pub snow:/.exec(ws);
  if (snow) {
    const doc = snow[1].split('\n').map((l) => l.trim().replace(/^\/\/\/\s?/, '')).filter(Boolean).join(' ');
    models.push({ id: 'water:snow', kind: 'water', key: 'snow', name: 'Snow', text: doc, props: {}, links: [], source: src(weatherFile) });
  }
  });

  part('weather', () => {
  const weatherFile = path.join(root, 'crates/we-world/src/weather.rs');
  const we = rust.readEnum(read(weatherFile), 'WeatherEvent');
  for (const v of we.variants) {
    const props = {};
    if (v.fields.length) props.carries = v.fields.join(', ');
    models.push({ id: `weather:${v.key}`, kind: 'weather', key: v.key, name: humanize(v.variant), text: v.doc, props, links: [], source: src(weatherFile) });
  }
  });

  // Sounds: one model per sound in we-sound's rules (data/sounds.json). Recordings attach to it,
  // named after the layer they play in; the rule (layers, curves, air) rides along as props.mix
  // so Studio can mix them the way the engine will.
  part('sounds', () => {
  const soundFile = path.join(root, 'crates/we-sound/data/sounds.json');
  if (!fs.existsSync(soundFile)) return;
  const rules = JSON.parse(read(soundFile));
  for (const sound of rules.sounds) {
    const props = { layers: sound.layers.map((l) => l.key).join(', '), loud_db: sound.loud_db, mix: { air: rules.air, inputs: rules.inputs, sound } };
    const propDocs = { layers: 'Recordings named after a layer (hard-1.wav) play in it', loud_db: 'How loud it is 1 m away, dB' };
    models.push({ id: `sound:${sound.key}`, kind: 'sound', key: sound.key, name: humanize(sound.key), text: sound.means, props, propDocs, links: [], source: src(soundFile) });
  }
  });

  // Views: one model per Godot scene the world is drawn in (godot/<name>/<name>.tscn). How the
  // world looks as a whole (camera, light, grade) is added here. The text is the scene script's
  // opening comment.
  part('views', () => {
  const godot = path.join(root, 'godot');
  if (!fs.existsSync(godot)) return;
  for (const name of fs.readdirSync(godot).sort()) {
    const scene = path.join(godot, name, `${name}.tscn`);
    if (!fs.existsSync(scene)) continue;
    const script = path.join(godot, name, `${name}.gd`);
    let text = '';
    if (fs.existsSync(script)) {
      const lines = read(script).split('\n');
      const doc = [];
      for (const l of lines.slice(1)) {
        if (!l.startsWith('##')) break;
        const t = l.replace(/^##\s?/, '');
        if (!t.trim()) break;
        doc.push(t.trim());
      }
      text = doc.join(' ');
    }
    models.push({ id: `view:${name}`, kind: 'view', key: name, name: humanize(name), text, props: {}, links: [], source: src(fs.existsSync(script) ? script : scene) });
  }
  });
  return models;
}

function scanAssets(libraryDir, model) {
  const dir = path.join(libraryDir, model.kind, slug(model.key));
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => !f.startsWith('.')) : [];
  const assets = files.map((f) => ({ file: path.join(dir, f), name: f, kind: assetKind(f) })).filter((a) => a.kind);
  return { dir, assets };
}

function build({ cardGameDir, worldEngineDir, libraryDir }) {
  const errors = [];
  const models = [];
  for (const [label, dir, fn] of [['card-game', cardGameDir, cardGame], ['world-engine', worldEngineDir, worldEngine]]) {
    try {
      models.push(...fn(dir, errors));
    } catch (e) {
      errors.push(`${label}: ${e.code === 'ENOENT' ? `missing ${e.path}` : e.message}`);
    }
  }

  // Cross-game: a world-engine weather event that the card game names too.
  const ids = new Set(models.map((m) => m.id));
  for (const m of models) {
    if (m.kind === 'weather' && ids.has(`event:${m.key}`)) m.links.push({ rel: 'is the card event', to: `event:${m.key}` });
  }

  return decorate({ kinds: KINDS, models, errors, libraryDir });
}

// Adds what the director attached (files, requests, proposals in the local
// library), backlinks and the has_* props to a list of models, wherever the
// models came from: the game repos on disk or Supabase.
// Files and requests can be handed in (from Supabase) instead of read from the
// local library.
function decorate({ kinds, models, errors = [], libraryDir, assets: shared = null, requests: sharedRequests = null, proposals: sharedProposals = null }) {
  const reqFile = path.join(libraryDir, 'requests.json');
  const requests = sharedRequests || (fs.existsSync(reqFile) ? JSON.parse(read(reqFile)) : []);
  const propFile = path.join(libraryDir, 'proposals.json');
  const proposals = sharedProposals || (fs.existsSync(propFile) ? JSON.parse(read(propFile)) : []);
  const byId = new Map(models.map((m) => [m.id, m]));
  for (const m of models) {
    m.backlinks = [];
    m.requests = requests.filter((r) => r.model === m.id);
    m.proposals = proposals.filter((p) => p.model === m.id);
    const { dir, assets } = shared ? { dir: null, assets: shared.filter((a) => a.model === m.id) } : scanAssets(libraryDir, m);
    m.assetDir = dir;
    m.assets = assets;
    for (const k of Object.keys(ASSETS)) m.props[`has_${k}`] = assets.some((a) => a.kind === k);
  }
  for (const m of models) {
    for (const l of m.links) {
      const t = byId.get(l.to);
      if (t) t.backlinks.push({ rel: l.rel, from: m.id });
      else l.missing = true;
    }
  }

  // Card-game events the world does not raise yet.
  for (const m of models) {
    if (m.kind === 'event') m.props.raised_by_world = m.backlinks.some((b) => b.from.startsWith('weather:'));
  }

  return { kinds, assetKinds: Object.keys(ASSETS), models, requests, proposals, errors, builtAt: new Date().toISOString() };
}

module.exports = { build, decorate, assetKind, slug, humanize, KINDS, ASSETS };
