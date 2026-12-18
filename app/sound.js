// A sound's mix on its model page: the recordings in each layer, the world's values that move
// them, and what each layer would play at right now. The numbers come from world-engine's rules
// (props.mix, from crates/we-sound/data/sounds.json) and are mixed in mix.js the way the engine
// mixes them. Nothing here makes a sound of its own: with no recordings it stays silent.

const mixInputs = {}; // model id -> input values, kept while Studio is open
const decoded = new Map(); // url -> AudioBuffer
let audio = null;

const FROM = { ground: 'Ground', walker: 'Walker', ear: 'Ear' };
const START = { hard: 0.9, loose: 0.2, grain_mm: 2, kg: 70, impact: 1, distance_m: 2, zoom: 0 };

function layerOf(m, name) {
  return m.props.mix.sound.layers.find((l) => SoundMix.inLayer(name, l.key));
}

function mixSection(m) {
  const rule = m.props.mix;
  const inputs = (mixInputs[m.id] ||= Object.fromEntries(rule.inputs.map((i) => [i.key, START[i.key] ?? i.min])));
  const sounds = m.assets.filter((a) => a.kind === 'sound');
  const takes = (key) => sounds.filter((a) => SoundMix.inLayer(a.name, key));
  const used = new Set(rule.sound.layers.flatMap((l) => [...(l.volume || []), ...(l.pitch || [])]).map((c) => c.input));
  for (const c of [...(rule.sound.loud || []), ...(rule.sound.pitch || [])]) used.add(c.input);
  used.add('distance_m').add('zoom');
  const num = (v) => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2));
  const remove = (a) => () => { if (confirm(`Remove ${a.name} from ${m.name}?`)) window.studio.detach(m.id, a.name).then(load); };

  // The world's values, one slider each.
  const sliders = rule.inputs.filter((i) => used.has(i.key)).map((i) => {
    const out = h('span', { class: 'n' }, num(inputs[i.key]));
    const range = h('input', { type: 'range', min: i.min, max: i.max, step: (i.max - i.min) / 200, value: inputs[i.key] });
    range.addEventListener('input', () => { inputs[i.key] = +range.value; out.textContent = num(+range.value); update(); });
    return { from: i.from, row: h('div', { class: 'prop' }, h('span', { class: 'k', title: i.means }, i.key), h('span', { class: 'v slide' }, range, out)) };
  });
  const groups = Object.entries(FROM).map(([from, label]) => {
    const rows = sliders.filter((s) => s.from === from).map((s) => s.row);
    return rows.length > 0 && h('div', { class: 'mix-group' }, h('div', { class: 'label' }, label), rows);
  });

  // The layers, each with what it would play at and the recordings named after it.
  const layers = rule.sound.layers.map((l) => {
    const bar = h('i', {});
    const now = h('span', { class: 'now' });
    const mine = takes(l.key);
    const el = h('div', { class: 'mix-layer' },
      h('div', { class: 'mix-layer-head' },
        h('b', { title: l.means }, l.key),
        h('span', { class: 'meter' }, bar),
        now),
      h('div', { class: 'mix-layer-means' }, l.means, ' ', h('span', { class: 'hint' }, mine.length ? plural(mine.length, 'recording', 'recordings') : `No recordings yet. Drop one here, or name it ${l.key}-1.wav.`)),
      mine.length > 0 && h('div', { class: 'sounds' }, mine.map((a) => soundRow(a, remove(a)))));
    el.addEventListener('dragover', (e) => { e.preventDefault(); e.stopPropagation(); el.classList.add('over'); });
    el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove('over'); });
    el.addEventListener('drop', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      el.classList.remove('over');
      for (const f of e.dataTransfer.files) {
        const name = SoundMix.inLayer(f.name, l.key) ? f.name : `${l.key}-${f.name}`;
        try { await window.studio.attach(m.id, f, '', name); } catch (err) { alert(clean(err)); }
      }
      load();
    });
    return { key: l.key, el, bar, now };
  });

  // The research doc on where to get recordings, tagged sound-packs.
  const packs = S.cat.docs.find((d) => d.tags.includes('sound-packs'));
  const air = h('p', { class: 'air' });
  const play = h('button', { class: 'btn quiet small', title: sounds.length ? 'Play one, mixed as shown' : 'No recordings yet', disabled: !sounds.length, onclick: () => playMix(m, SoundMix.mix(rule, inputs)) }, icon('play'), 'Play');

  function update() {
    const r = SoundMix.mix(rule, inputs);
    const top = Math.max(1e-9, ...r.layers.map((l) => l.gain));
    for (const x of layers) {
      const l = r.layers.find((y) => y.key === x.key);
      const off = l.gain < 0.005 || !r.audible;
      x.el.classList.toggle('off', off);
      x.bar.style.width = `${Math.round((100 * l.gain) / top)}%`;
      x.now.textContent = off ? 'silent' : `volume ${num(l.gain)} · pitch ${num(l.pitch)}×`;
    }
    air.textContent = r.audible
      ? `At the ear ${r.earDb.toFixed(0)} dB, above the ${r.floorDb.toFixed(0)} dB this zoom still hears. Highs cut above ${(r.cutoffHz / 1000).toFixed(1)} kHz.`
      : `At the ear ${r.earDb.toFixed(0)} dB, under the ${r.floorDb.toFixed(0)} dB this zoom still hears: dropped.`;
  }
  update();

  return h('div', { class: 'section mix' },
    h('div', { class: 'section-head' }, h('span', { class: 'label' }, 'Mix'), play),
    h('p', { class: 'mix-about' }, 'Recordings named after a layer play in it. Move the world’s values to see how the layers blend; the game mixes them the same way.',
      packs && [' ', h('a', { href: '#', onclick: (e) => { e.preventDefault(); go('doc', { doc: packs.id }); } }, 'Where to find recordings')]),
    groups,
    air,
    h('div', { class: 'mix-layers' }, layers.map((x) => x.el)));
}

async function buffer(url) {
  if (!decoded.has(url)) {
    const bytes = await (await fetch(url)).arrayBuffer();
    decoded.set(url, await audio.decodeAudioData(bytes));
  }
  return decoded.get(url);
}

// One hit: a random recording from each layer that is heard, at its volume and pitch, through
// the distance's low-pass.
async function playMix(m, r) {
  if (!r.audible) return;
  audio ||= new AudioContext();
  const lp = audio.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = r.cutoffHz;
  const master = audio.createGain();
  const sum = r.layers.reduce((s, l) => s + l.gain, 0);
  master.gain.value = 0.8 / Math.max(1, sum);
  lp.connect(master).connect(audio.destination);
  const at = audio.currentTime + 0.03;
  for (const l of r.layers) {
    if (l.gain < 0.005) continue;
    const takes = m.assets.filter((a) => a.kind === 'sound' && SoundMix.inLayer(a.name, l.key));
    if (!takes.length) continue;
    const take = takes[Math.floor(Math.random() * takes.length)];
    try {
      const src = audio.createBufferSource();
      src.buffer = await buffer(take.url);
      src.playbackRate.value = l.pitch;
      const g = audio.createGain();
      g.gain.value = l.gain;
      src.connect(g).connect(lp);
      src.start(Math.max(at, audio.currentTime));
    } catch (err) {
      console.warn(`${take.name}: ${err}`);
    }
  }
}

// The Sound place: every sound the game mixes, one tab each, with its Mix and recordings.
function soundScreen() {
  const all = S.cat.models.filter((m) => m.kind === 'sound' && m.props.mix);
  const m = all.find((x) => x.id === S.sound) || all[0];
  const tab = (x) => h('button', { class: 'tab' + (x === m ? ' on' : ''), onclick: () => { S.sound = x.id; render(); } }, x.name);
  return [
    topbar(h('div', { class: 'crumbs' }, h('span', { class: 'here' }, 'Sound'))),
    h('div', { class: 'scroll' }, h('div', { class: 'page narrow' },
      h('div', { class: 'page-head' }, h('h1', {}, 'Sound'),
        h('p', {}, 'The game plays your recordings, mixed by what the world is doing. Drop recordings on a layer below.')),
      all.length > 0 && h('div', { class: 'tabs' }, all.map(tab)),
      m ? [h('p', { class: 'mix-about' }, m.text), mixSection(m), notesSection(m)] : h('div', { class: 'blank' }, 'No sounds yet.'))),
  ];
}
