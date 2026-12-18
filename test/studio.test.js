const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const ron = require('../src/ron');
const rust = require('../src/rust');
const { build } = require('../src/catalog');
const store = require('../src/store');

const FX = path.join(__dirname, 'fixtures');

// Lay the fixtures out the way the two game repos do.
function repos() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-'));
  const put = (rel, fx) => {
    fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
    fs.copyFileSync(path.join(FX, fx), path.join(tmp, rel));
  };
  put('card-game/crates/fate-cards/data/starter.ron', 'starter.ron');
  put('card-game/crates/fate-cards/data/world_keys.ron', 'world_keys.ron');
  put('world-engine/crates/we-world/src/land/rock.rs', 'rock.rs');
  put('world-engine/crates/we-world/src/life/plants.rs', 'plants.rs');
  put('world-engine/crates/we-world/src/life/herds.rs', 'herds.rs');
  put('world-engine/crates/we-world/src/weather.rs', 'weather.rs');
  put('world-engine/crates/we-world/src/land/water.rs', 'water.rs');
  put('world-engine/crates/we-sound/data/sounds.json', 'sounds.json');
  put('world-engine/godot/corner/corner.tscn', 'corner.tscn');
  put('world-engine/godot/corner/corner.gd', 'corner.gd');
  return {
    tmp,
    cfg: { cardGameDir: path.join(tmp, 'card-game'), worldEngineDir: path.join(tmp, 'world-engine'), libraryDir: path.join(tmp, 'library') },
  };
}

test('ron: structs, enums, tuples, options, comments', () => {
  const v = ron.parse(`// top
    (a: 1, b: "x\\"y", c: [Common, Add(param: "p", amount: -0.5)], d: (1, 2), e: Some(3), f: None, g: true,)`);
  assert.deepEqual(v, { a: 1, b: 'x"y', c: ['Common', { $: 'Add', param: 'p', amount: -0.5 }], d: [1, 2], e: 3, f: null, g: true });
});

test('rust: enum variants, match props, matches!, const table', () => {
  const rock = fs.readFileSync(path.join(FX, 'rock.rs'), 'utf8');
  const e = rust.readEnum(rock, 'Rock');
  assert.equal(e.variants.length, 7);
  assert.match(e.variants[3].doc, /caves/);
  const { props, docs } = rust.readMethods(rock, 'Rock', e.variants);
  assert.match(docs.aquifer, /Groundwater/);
  assert.equal(props.key.Granite, 'granite');
  assert.equal(props.erodibility.Shale, 2.2);
  assert.equal(props.aquifer.Sandstone, true);
  assert.equal(props.aquifer.Granite, false);

  const plants = fs.readFileSync(path.join(FX, 'plants.rs'), 'utf8');
  const rows = rust.readTable(plants, 'TRAITS');
  assert.equal(rows.length, 5);
  assert.equal(rows[3].name, 'oak');
  assert.equal(rows[3].layer, 'canopy');
  assert.match(rust.readFieldDocs(plants, 'Traits').roots_cm, /roots/);

  const we = rust.readEnum(fs.readFileSync(path.join(FX, 'weather.rs'), 'utf8'), 'WeatherEvent');
  assert.deepEqual(we.variants.find((v) => v.variant === 'Flood').fields, ['cells', 'rise_cm']);
});

test('catalog: every kind, links resolve, cross-game event link', () => {
  const { cfg } = repos();
  const c = build(cfg);
  assert.deepEqual(c.errors, []);
  for (const k of ['card', 'tag', 'number', 'event', 'action', 'rule', 'rock', 'plant', 'animal', 'water', 'weather']) {
    assert.ok(c.models.some((m) => m.kind === k), k);
  }
  const missing = c.models.flatMap((m) => m.links.filter((l) => l.missing));
  assert.deepEqual(missing, []);
  const ev = c.models.find((m) => m.id === 'event:lightning_strike');
  assert.equal(ev.props.raised_by_world, true);
  assert.ok(c.models.every((m) => 'has_sound' in m.props && 'has_image' in m.props));
});

test('store: attach opens a request, has_sound turns on, done closes it', () => {
  const { tmp, cfg } = repos();
  const wav = path.join(tmp, 'creak.wav');
  fs.writeFileSync(wav, 'RIFF');
  const r = store.attach(cfg.libraryDir, 'plant:oak', wav, { note: 'creaks in wind' });
  assert.equal(r.slot, 'sound');
  assert.equal(r.status, 'open');
  let oak = build(cfg).models.find((m) => m.id === 'plant:oak');
  assert.equal(oak.props.has_sound, true);
  assert.equal(oak.requests.length, 1);
  store.resolve(cfg.libraryDir, r.id, { how: 'wired in plants.rs' });
  oak = build(cfg).models.find((m) => m.id === 'plant:oak');
  assert.equal(oak.requests[0].status, 'done');
  assert.throws(() => store.attach(cfg.libraryDir, 'plant:oak', path.join(FX, 'rock.rs')), /Not an image/);
});

test('cli: show as JSON; requests need a project', () => {
  const { cfg } = repos();
  const env = { ...process.env, STUDIO_CARD_GAME: cfg.cardGameDir, STUDIO_WORLD_ENGINE: cfg.worldEngineDir, STUDIO_LIBRARY: cfg.libraryDir };
  const run = (...a) => execFileSync(process.execPath, [path.join(__dirname, '../bin/studio.js'), ...a, '--json'], { env, stdio: 'pipe' }).toString();
  assert.equal(JSON.parse(run('show', 'card:quiet_feet')).props.rarity, 'Common');
  assert.throws(() => run('todo'), /--project/);
});

test('catalog: a missing world file hides only its own kind', () => {
  const { cfg } = repos();
  fs.unlinkSync(path.join(cfg.worldEngineDir, 'crates/we-world/src/life/plants.rs'));
  const c = build(cfg);
  assert.equal(c.errors.length, 1);
  assert.match(c.errors[0], /plants: missing/);
  assert.ok(c.models.some((m) => m.kind === 'rock'));
  assert.ok(c.models.some((m) => m.kind === 'weather'));
  assert.ok(!c.models.some((m) => m.kind === 'plant'));
});

test('cli: adding work needs a project; reviews are gone', () => {
  const env = { ...process.env, SUPABASE_SECRET_KEY: '', STUDIO_PROJECT: '' };
  const run = (...a) => execFileSync(process.execPath, [path.join(__dirname, '../bin/studio.js'), ...a], { env, stdio: 'pipe' });
  assert.throws(() => run('add', 'plant:oak', 'x.png'), /--project/);
  assert.throws(() => run('propose', 'plant:oak', 'x.png'), /--project/);
  assert.throws(() => run('status', '--project', 'godbox'), /no reviews/);
  assert.match(String(run()), /studio add <id>/);
});

test('local boards (read by the one-time import): create, add media, save', () => {
  const boards = require('../src/boards');
  const { tmp, cfg } = repos();
  const b = boards.create(cfg.libraryDir, 'Mood: autumn');
  assert.equal(b.id, 'mood-autumn');
  const wav = path.join(tmp, 'wind.wav');
  fs.writeFileSync(wav, 'RIFF');
  const a = boards.addFile(cfg.libraryDir, b.id, wav);
  assert.deepEqual(a, { src: 'wind.wav', type: 'audio' });
  const img = boards.addBytes(cfg.libraryDir, b.id, 'pasted.png', [1, 2, 3]);
  assert.equal(boards.addBytes(cfg.libraryDir, b.id, 'pasted.png', [4]).src, 'pasted-2.png');
  assert.throws(() => boards.addFile(cfg.libraryDir, b.id, path.join(FX, 'rock.rs')), /Boards take/);
  b.items = [
    { id: 'a', type: 'audio', src: a.src, x: 0, y: 0, w: 300, h: 64 },
    { id: 'b', type: 'image', src: img.src, x: 10, y: 10, w: 200, h: 100 },
    { id: 'c', type: 'note', text: 'less green', x: 0, y: 0, w: 200, h: 40 },
    { id: 'd', type: 'stroke', points: [[0, 0], [5, 5]], width: 2 },
  ];
  boards.save(cfg.libraryDir, b.id, b);
  assert.equal(boards.list(cfg.libraryDir)[0].items, 4);
  assert.equal(boards.get(cfg.libraryDir, 'mood-autumn').items[2].text, 'less green');
});

test('source: the lines that define a model, and saving an edit to them', () => {
  const source = require('../src/source');
  const { cfg } = repos();
  const c = build(cfg);
  const get = (id) => c.models.find((m) => m.id === id);

  const card = source.spans(get('card:quiet_feet'), cfg);
  assert.equal(card.length, 1);
  assert.match(card[0].text, /^\s*\(\n\s*id: "quiet_feet",/);
  assert.match(card[0].text, /\),$/);

  // A one-line entry is just that line, not the list around it.
  const ev = source.spans(get('event:lightning_strike'), cfg);
  assert.equal(ev.length, 1);
  assert.equal(ev[0].start, ev[0].end);

  const rock = source.spans(get('rock:sandstone'), cfg);
  assert.match(rock[0].text, /\/\/\/.*\n\s*Sandstone,/);
  const talus = rock.find((s) => s.label === 'talus');
  assert.match(talus.text, /Rock::Sandstone => [\d.]+,/);

  const oak = source.spans(get('plant:oak'), cfg);
  assert.equal(oak.length, 2);
  assert.match(oak[1].text, /name: "oak"/);
  const zebra = get('animal:zebra');
  assert.equal(zebra.name, 'Zebra');
  assert.equal(zebra.props.drinks, true);
  assert.match(source.spans(zebra, cfg)[1].text, /name: "zebra"/);
  assert.match(source.spans(get('weather:lightning_strike'), cfg)[0].text, /LightningStrike \{/);

  // Save writes the new lines in place; a stale span is refused.
  const saved = source.save(talus, talus.text.replace(/=> [\d.]+/, '=> 9.9'));
  assert.equal(build(cfg).models.find((m) => m.id === 'rock:sandstone').props.talus, 9.9);
  assert.throws(() => source.save(talus, talus.text), /changed since you opened it/);
  const two = source.save(saved, saved.text + '\n// note');
  assert.equal(two.end, saved.end + 1);
});

const source = require('../src/source');
test('water: one model per kind of water, with its doc line and source', () => {
  const ks = rust.readConsts(fs.readFileSync(path.join(FX, 'water.rs'), 'utf8'), 'kind');
  assert.deepEqual(ks.map((k) => k.key), ['stream', 'seasonal', 'pond', 'salt', 'spring', 'marsh']);
  const { cfg } = repos();
  const c = build(cfg);
  const pond = c.models.find((m) => m.id === 'water:pond');
  assert.equal(pond.text, 'Standing water in a hollow.');
  assert.match(source.spans(pond, cfg)[0].text, /pub const POND/);
  const snow = c.models.find((m) => m.id === 'water:snow');
  assert.match(snow.text, /snow lying on the ground/);
  assert.match(source.spans(snow, cfg)[0].text, /pub snow:/);
});

test('cache: first sync takes everything, later ones only changes and tombstones', async () => {
  const { fileCache: createCache } = require('../src/file-cache');
  const os = require('os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cache-'));
  const data = {
    kinds: [{ project: 'g', key: 'rock', updated_at: '2026-01-01T00:00:00Z' }],
    models: [{ project: 'g', id: 'rock:a', updated_at: '2026-01-01T00:00:00Z' }, { project: 'g', id: 'rock:b', updated_at: '2026-01-01T00:00:00Z' }],
    files: [], requests: [], proposals: [], proposal_rounds: [], verdicts: [], docs: [], boards: [], board_items: [], tombstones: [],
  };
  const asked = [];
  const db = {
    from(t) {
      const f = { gt: null };
      const q = {
        select: () => q, eq: () => q, order: () => q,
        gt: (_c, v) => { f.gt = v; return q; },
        range: async (a, b) => {
          asked.push([t, f.gt]);
          const key = t === 'tombstones' ? 'at' : 'updated_at';
          const rows = data[t].filter((r) => !f.gt || r[key] > f.gt);
          return { data: rows.slice(a, b + 1), error: null };
        },
      };
      return q;
    },
  };
  const c = createCache({ db, dir });
  assert.equal(c.hasCopy('g'), false);
  await c.sync('g');
  assert.equal(c.rows('g').models.length, 2);
  assert.ok(asked.every(([, gt]) => gt === null));
  // b is deleted, c is new, while Studio was closed.
  data.models = data.models.filter((m) => m.id !== 'rock:b');
  data.models.push({ project: 'g', id: 'rock:c', updated_at: new Date(Date.now() + 1000).toISOString() });
  data.tombstones.push({ project: 'g', tbl: 'models', key: 'rock:b', at: new Date(Date.now() + 1000).toISOString() });
  asked.length = 0;
  await c.sync('g');
  assert.ok(asked.every(([, gt]) => gt !== null));
  assert.deepEqual(c.rows('g').models.map((m) => m.id).sort(), ['rock:a', 'rock:c']);
  // Live: a new request, then its tombstone.
  c.apply('g', 'requests', { new: { project: 'g', number: 7, note: 'x' } });
  assert.equal(c.rows('g').requests.length, 1);
  c.apply('g', 'tombstones', { new: { project: 'g', tbl: 'requests', key: '7' } });
  assert.equal(c.rows('g').requests.length, 0);
  // Saved to disk and read back by a fresh cache.
  await new Promise((r) => setTimeout(r, 700));
  const again = createCache({ db, dir });
  assert.equal(again.hasCopy('g'), true);
  assert.deepEqual(again.rows('g').models.map((m) => m.id).sort(), ['rock:a', 'rock:c']);
  // A copy saved before a table existed starts over with a full sync.
  const f = path.join(dir, 'g.json');
  const saved = JSON.parse(fs.readFileSync(f, 'utf8'));
  saved.tables = 'kinds,models';
  fs.writeFileSync(f, JSON.stringify(saved));
  assert.equal(createCache({ db, dir }).hasCopy('g'), false);
});

test('boards in the cloud: a save writes only what changed', async () => {
  const { connect } = require('../src/cloud');
  const os = require('os');
  const c = connect({ supabaseUrl: 'https://example.supabase.co', supabaseKey: 'sb_publishable_x', storage: require('../src/session').fileStorage(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 's-')), 's.json')) });
  const calls = [];
  c.db.from = (t) => {
    const q = { op: null, arg: null };
    const chain = {
      update: (v) => { q.op = 'update'; q.arg = v; return chain; },
      upsert: (v) => { q.op = 'upsert'; q.arg = v; return chain; },
      delete: () => { q.op = 'delete'; return chain; },
      eq: () => chain,
      in: (_c, v) => { q.arg = v; return chain; },
      select: () => chain,
      single: () => chain,
      then: (res) => { calls.push([t, q.op, q.arg]); res({ data: Array.isArray(q.arg) ? q.arg : { ...q.arg }, error: null }); },
    };
    return chain;
  };
  const rows = {
    boards: [{ id: 'b1', project: 'g', name: 'Mood', view: { x: 0, y: 0, zoom: 1 }, updated_at: '1' }],
    board_items: [
      { id: 'i1', board: 'b1', project: 'g', type: 'note', x: 1, y: 2, w: 240, h: 40, z: 0, data: { text: 'hi' } },
      { id: 'i2', board: 'b1', project: 'g', type: 'stroke', x: 0, y: 0, w: null, h: null, z: 1, data: { points: [[0, 0]], width: 2 } },
    ],
  };
  const b = c.boardGet(rows, 'b1');
  assert.deepEqual(b.items[0], { text: 'hi', id: 'i1', type: 'note', x: 1, y: 2, w: 240, h: 40 });
  assert.equal(c.boardList(rows)[0].items, 2);
  // Nothing changed: nothing written.
  await c.boardSave('g', rows, 'b1', b);
  assert.equal(calls.length, 0);
  // Move the note, drop the stroke, add a picture.
  b.items[0].x = 50;
  b.items.splice(1, 1, { id: 'i3', type: 'image', src: 'a.png', x: 0, y: 0, w: 320, h: 200 });
  const out = await c.boardSave('g', rows, 'b1', b);
  assert.deepEqual(calls.map(([t, op]) => `${t} ${op}`), ['board_items upsert', 'board_items delete']);
  assert.deepEqual(calls[0][2].map((r) => r.id), ['i1', 'i3']);
  assert.deepEqual(calls[0][2][1].data, { src: 'a.png' });
  assert.deepEqual(out.gone, ['i2']);
});

test('sound mix: same rules as the engine, recordings by layer name', () => {
  const fs = require('fs');
  const path = require('path');
  const { mix, inLayer } = require('../app/mix');
  const file = path.join(__dirname, 'fixtures', 'sounds.json');
  const rules = JSON.parse(fs.readFileSync(file, 'utf8'));
  const rule = { air: rules.air, inputs: rules.inputs, sound: rules.sounds[0] };
  const gain = (i, key) => mix(rule, i).layers.find((l) => l.key === key).gain;
  const rock = { hard: 0.95, loose: 0.1, grain_mm: 4, mud: 0, snow: 0, water: 0, stems: 0 };
  assert.ok(Math.abs(20 * Math.log10(gain({ ...rock, distance_m: 2 }, 'hard') / gain({ ...rock, distance_m: 32 }, 'hard')) - 24) < 0.1);
  assert.equal(gain(rock, 'mud'), 0);
  assert.ok(mix(rule, { distance_m: 10, zoom: 0 }).audible);
  assert.ok(!mix(rule, { distance_m: 10, zoom: 1 }).audible);
  assert.ok(mix(rule, { kg: 500 }).layers[0].pitch < 1);
  assert.ok(inLayer('hard-2.wav', 'hard') && inLayer('Hard.wav', 'hard') && !inLayer('hardwood.wav', 'hard'));
  assert.ok(!inLayer('snowy.wav', 'snow') && inLayer('snow 3.wav', 'snow'));
  const { cfg } = repos();
  const step = build(cfg).models.find((m) => m.id === 'sound:footstep');
  assert.equal(step.props.mix.sound.layers[0].key, 'hard');
  assert.ok(source.spans(step, cfg)[0].text.includes('"footstep"'));
});

test('views: one model per Godot scene, text from its script', () => {
  const { cfg } = repos();
  const v = build(cfg).models.find((m) => m.id === 'view:corner');
  assert.ok(v);
  assert.equal(v.kind, 'view');
  assert.match(v.text, /look target/);
  assert.equal(v.source.file, 'godot/corner/corner.gd');
});

test('web: shape uses the address it is given, decorate needs no files', () => {
  const { connect } = require('../src/cloud');
  const { decorate } = require('../src/decorate');
  const c = connect({ supabaseUrl: 'https://example.supabase.co', supabaseKey: 'sb_publishable_x', storage: { getItem: () => null, setItem() {}, removeItem() {} } });
  const T = '2026-01-01';
  const rows = {
    kinds: [{ key: 'rock', label: 'Rocks', group: 'World', repo: 'world-engine', position: 0 }],
    models: [{ id: 'rock:a', kind: 'rock', key: 'a', name: 'A', text: '', props: {}, links: [{ rel: 'x', to: 'rock:b' }] }],
    files: [{ id: 'f', model: 'rock:a', slot: 'image', path: 'g/models/rock/a/s.png', name: 's.png', created_at: T }],
    requests: [], proposals: [], proposal_rounds: [], verdicts: [], docs: [], boards: [], board_items: [],
  };
  const s = c.shape(rows, (p) => `https://signed/${p}`);
  assert.equal(s.assets[0].url, 'https://signed/g/models/rock/a/s.png');
  const cat = decorate({ kinds: s.kinds, models: s.models, assets: s.assets, requests: s.requests, proposals: s.proposals });
  assert.equal(cat.models[0].props.has_image, true);
  assert.equal(cat.models[0].assets.length, 1);
  assert.equal(cat.models[0].links[0].missing, true);
});

test('web: the browser build bundles without Node modules', () => {
  execFileSync(process.execPath, [path.join(__dirname, '..', 'bin', 'build-web.js')], { stdio: 'pipe' });
  const dist = path.join(__dirname, '..', 'dist');
  const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
  assert.match(html, /<script src="studio.js"><\/script>/);
  assert.doesNotMatch(html, /%SUPABASE/);
  assert.ok(fs.existsSync(path.join(dist, 'Studio/resources/assets/icons')));
  assert.ok(fs.statSync(path.join(dist, 'studio.js')).size > 10000);
});
