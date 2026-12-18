// The Sound place: an event editor in the way FMOD Studio and Wwise lay one out.
// An event (footstep) has one track per layer. Each track holds recordings (a random
// multi-instrument) and automation: curves that turn a game parameter (ground, walker, ear)
// into the track's volume or pitch. The parameter tabs choose which one runs along the
// x axis; the cursor is its current value. The numbers come from world-engine's rules
// (props.mix, from crates/we-sound/data/sounds.json) and mix.js mixes them the way the game
// does. Nothing here makes a sound of its own: with no recordings it stays silent.

const mixInputs = {}; // event id -> parameter values
const edits = {}; // event id -> edited copy of the rule's sound
const SE = { x: 'hard', prop: 'volume', track: null, muted: new Set(), solo: new Set(), loop: false };
const decoded = new Map(); // url -> AudioBuffer
const peaks = new Map(); // url -> Float32Array of peaks
let audio = null;
let loopTimer = null;

const FROM = { ground: 'Ground', walker: 'Walker', ear: 'Listener' };
const START = { hard: 0.9, loose: 0.2, grain_mm: 2, kg: 70, impact: 1, distance_m: 2, zoom: 0 };

const soundModels = () => S.cat.models.filter((m) => m.kind === 'sound' && m.props.mix);
function layerOf(m, name) {
  return m.props.mix.sound.layers.find((l) => SoundMix.inLayer(name, l.key));
}
const takesOf = (m, key) => m.assets.filter((a) => a.kind === 'sound' && SoundMix.inLayer(a.name, key));
const num = (v) => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2));
const dB = (g) => (g < 1e-4 ? '-∞' : (20 * Math.log10(g)).toFixed(1));

function ruleOf(m) {
  edits[m.id] ||= JSON.parse(JSON.stringify(m.props.mix.sound));
  return { air: m.props.mix.air, inputs: m.props.mix.inputs, sound: edits[m.id] };
}
function inputsOf(m) {
  return (mixInputs[m.id] ||= Object.fromEntries(m.props.mix.inputs.map((i) => [i.key, START[i.key] ?? i.min])));
}
const changed = (m) => !!edits[m.id] && JSON.stringify(edits[m.id]) !== JSON.stringify(m.props.mix.sound);

// Axis: wide ranges (distance, weight, grain size) read better on a log scale.
function axis(inp) {
  const log = inp.min > 0 && inp.max / inp.min >= 50;
  const f = log ? Math.log : (v) => v;
  const a = f(inp.min);
  const b = f(inp.max);
  return {
    to: (v) => (f(Math.min(inp.max, Math.max(inp.min, v))) - a) / (b - a),
    from: (t) => (log ? Math.exp(a + t * (b - a)) : a + t * (b - a)),
    ticks: log ? [1, 2, 5, 10, 20, 50, 100, 200, 500].filter((v) => v >= inp.min && v <= inp.max).concat(inp.min < 1 ? [0.1, 0.2, 0.5] : []).filter((v) => v >= inp.min)
      : Array.from({ length: 5 }, (_, i) => inp.min + ((inp.max - inp.min) * i) / 4),
  };
}

function soundScreen() {
  const all = soundModels();
  const m = all.find((x) => x.id === S.sound) || all[0];
  if (!m) return [topbar(h('div', { class: 'crumbs' }, h('span', { class: 'here' }, 'Sound'))), h('div', { class: 'scroll' }, h('div', { class: 'page narrow' }, h('div', { class: 'blank' }, 'No sounds yet.')))];
  S.sound = m.id;
  const rule = ruleOf(m);
  const inputs = inputsOf(m);
  if (!rule.inputs.some((i) => i.key === SE.x)) SE.x = rule.inputs[0].key;
  const xin = rule.inputs.find((i) => i.key === SE.x);
  const ax = axis(xin);
  const refresh = [];
  const update = () => refresh.forEach((f) => f());
  const meters = {};

  // The ear's reading, top right.
  const reading = h('span', { class: 'sd-reading' });
  refresh.push(() => {
    const r = SoundMix.mix(rule, inputs);
    reading.textContent = r.audible ? `${r.earDb.toFixed(0)} dB at the ear` : 'Too quiet to hear at this zoom';
    reading.classList.toggle('off', !r.audible);
  });

  // Ruler and cursor: the chosen parameter runs left to right; the cursor is its value now.
  const ruler = h('div', { class: 'sd-ruler' }, ax.ticks.map((v) => {
    const t = h('span', {}, num(v));
    t.style.left = `${ax.to(v) * 100}%`;
    return t;
  }));
  const cursor = h('div', { class: 'sd-cursor' }, h('span', {}));

  // One card per layer: its name, its takes as waveform, and its curve on top.
  const cards = rule.sound.layers.map((l) => {
    const curves = (l[SE.prop] ||= []);
    let curve = curves.find((c) => c.input === SE.x);
    const takes = takesOf(m, l.key);
    const open = SE.track === l.key;
    const level = h('span', { class: 'sd-level' });
    const meter = h('span', { class: 'sd-meter' }, h('i', {}));
    meters[l.key] = meter;
    const lane = h('div', { class: 'sd-lane' + (curve ? '' : ' flat') });
    const wave = h('canvas', {});
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const now = h('i', { class: 'now' });
    lane.append(wave, now, svg);
    refresh.push(() => { now.style.left = `${ax.to(inputs[SE.x]) * 100}%`; });
    lane.title = curve ? 'Drag a point. Double-click to add one, Alt-click to remove it.' : `Double-click to shape ${SE.prop} by ${SE.x}`;

    const top = () => Math.max(SE.prop === 'pitch' ? 2 : 1, ...(curve ? curve.points.map((p) => p[1]) : [1]));
    function draw() {
      const W = lane.clientWidth;
      const H = lane.clientHeight;
      if (!W) return;
      drawWave(wave, takes, W, H);
      const yMax = top();
      const X = (v) => ax.to(v) * W;
      const Y = (v) => H - 8 - (v / yMax) * (H - 16);
      const NS = 'http://www.w3.org/2000/svg';
      svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
      svg.replaceChildren();
      const pts = curve ? curve.points : [[xin.min, 1], [xin.max, 1]];
      const line = [[0, Y(pts[0][1])], ...pts.map(([x, y]) => [X(x), Y(y)]), [W, Y(pts[pts.length - 1][1])]];
      const fill = document.createElementNS(NS, 'path');
      fill.setAttribute('d', `M0,${H} ` + line.map(([x, y]) => `L${x},${y}`).join(' ') + ` L${W},${H} Z`);
      fill.setAttribute('class', 'fill');
      const path = document.createElementNS(NS, 'path');
      path.setAttribute('d', 'M' + line.map(([x, y]) => `${x},${y}`).join(' L'));
      path.setAttribute('class', 'line');
      svg.append(fill, path);
      if (!curve) return;
      curve.points.forEach((p, k) => {
        const c = document.createElementNS(NS, 'circle');
        c.setAttribute('cx', X(p[0]));
        c.setAttribute('cy', Y(p[1]));
        c.setAttribute('r', 4);
        c.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          if (e.altKey && curve.points.length > 2) { curve.points.splice(k, 1); draw(); update(); markDirty(); return; }
          const r = lane.getBoundingClientRect();
          const move = (ev) => {
            const lo = curve.points[k - 1]?.[0] ?? xin.min;
            const hi = curve.points[k + 1]?.[0] ?? xin.max;
            const x = Math.min(hi, Math.max(lo, ax.from(Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)))));
            const y = Math.min(yMax, Math.max(0, ((r.bottom - 8 - ev.clientY) / (r.height - 16)) * yMax));
            p[0] = +x.toPrecision(3);
            p[1] = +y.toFixed(2);
            draw();
            update();
          };
          const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); markDirty(); };
          window.addEventListener('pointermove', move);
          window.addEventListener('pointerup', up);
        });
        svg.append(c);
      });
    }
    lane.addEventListener('dblclick', (e) => {
      const r = lane.getBoundingClientRect();
      const x = +ax.from((e.clientX - r.left) / r.width).toPrecision(3);
      if (!curve) {
        curve = { input: SE.x, points: [[xin.min, 1], [xin.max, 1]] };
        curves.push(curve);
        lane.classList.remove('flat');
      } else {
        curve.points.push([x, +SoundMix.at(curve.points, x).toFixed(2)]);
        curve.points.sort((a, b) => a[0] - b[0]);
      }
      draw();
      update();
      markDirty();
    });
    new ResizeObserver(draw).observe(lane);

    const remove = (a) => () => { if (confirm(`Remove ${a.name}?`)) window.studio.detach(m.id, a.name).then(load); };
    const name = h('div', { class: 'sd-name', onclick: () => { SE.track = open ? null : l.key; render(); } },
      h('b', {}, humanize(l.key)),
      h('span', {}, takes.length ? plural(takes.length, 'take', 'takes') : 'No takes yet'),
      h('div', { class: 'sd-ms' },
        h('button', { class: SE.muted.has(l.key) ? 'on' : '', title: 'Mute', onclick: (e) => { e.stopPropagation(); toggle(SE.muted, l.key); render(); } }, 'M'),
        h('button', { class: SE.solo.has(l.key) ? 'on' : '', title: 'Solo', onclick: (e) => { e.stopPropagation(); toggle(SE.solo, l.key); render(); } }, 'S')));
    const card = h('div', { class: 'sd-card' + (open ? ' open' : '') },
      h('div', { class: 'sd-row' }, name, lane, h('div', { class: 'sd-out' }, level, meter)),
      open && h('div', { class: 'sd-takes' },
        h('p', {}, `${l.means} One take plays at random on each step.`),
        takes.length ? h('div', { class: 'sounds' }, takes.map((a) => soundRow(a, remove(a))))
          : h('div', { class: 'sd-drop' }, `Drop ${l.key} recordings here.`)));
    dropOn(card, m, l.key);
    refresh.push(() => {
      const r = SoundMix.mix(rule, inputs);
      const g = r.layers.find((y) => y.key === l.key);
      const on = r.audible && g.gain >= 0.005 && heard(l.key);
      level.textContent = on ? `${dB(g.gain)} dB` : '';
      card.classList.toggle('quiet', !on);
    });
    return card;
  });

  const sheet = h('div', { class: 'sd-sheet' }, h('div', { class: 'sd-axis' }, ruler, cursor), cards);
  const placeCursor = () => {
    cursor.style.left = `${ax.to(inputs[SE.x]) * 100}%`;
    cursor.firstChild.textContent = `${xin.key.replace(/_/g, ' ')} ${num(inputs[SE.x])}`;
  };
  refresh.push(placeCursor);
  ruler.addEventListener('pointerdown', (e) => {
    const r = ruler.getBoundingClientRect();
    const set = (ev) => { inputs[SE.x] = ax.from(Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width))); update(); };
    set(e);
    const up = () => { window.removeEventListener('pointermove', set); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', set);
    window.addEventListener('pointerup', up);
  });

  // The world, on a card at the right: every parameter the game hands the sound.
  const world = h('div', { class: 'sd-world' },
    Object.entries(FROM).map(([from, label]) => {
      const rows = rule.inputs.filter((i) => i.from === from).map((i) => {
        const a2 = axis(i);
        const out = h('span', { class: 'n' }, num(inputs[i.key]));
        const range = h('input', { type: 'range', min: 0, max: 1, step: 0.002, value: a2.to(inputs[i.key]) });
        range.addEventListener('input', () => { inputs[i.key] = a2.from(+range.value); update(); });
        refresh.push(() => { out.textContent = num(inputs[i.key]); if (document.activeElement !== range) range.value = a2.to(inputs[i.key]); });
        return h('label', { class: 'sd-param' + (i.key === SE.x ? ' on' : ''), title: i.means },
          h('span', { class: 'k' }, i.key.replace(/_/g, ' ')), range, out);
      });
      return [h('div', { class: 'sd-group' }, label), rows];
    }));

  // Floating toolbar, as on a board.
  const along = h('button', { class: 'sd-pick', title: 'Which value runs left to right', onclick: (e) => popMenu(e.currentTarget,
    rule.inputs.map((i) => h('button', { class: i.key === SE.x ? 'on' : '', onclick: () => { SE.x = i.key; render(); } }, i.key.replace(/_/g, ' ')))) },
  h('span', {}, 'By'), h('b', {}, xin.key.replace(/_/g, ' ')), icon('chevron-down'));
  const seg = h('div', { class: 'sd-seg' }, ['volume', 'pitch'].map((p) => h('button', { class: SE.prop === p ? 'on' : '', onclick: () => { SE.prop = p; render(); } }, p === 'volume' ? 'Volume' : 'Pitch')));
  const tools = h('div', { class: 'btools sd-tools' },
    ibtn('play', 'Play one step (space)', () => fire(m, meters)),
    h('button', { class: 'zoom' + (SE.loop ? ' on' : ''), title: 'Keep stepping', onclick: () => { SE.loop = !SE.loop; loop(m, meters); render(); } }, SE.loop ? 'Stop' : 'Loop'),
    h('span', { class: 'bsep' }), along, h('span', { class: 'bsep' }), seg);

  const dirty = h('div', { class: 'sd-save' + (changed(m) ? ' on' : '') },
    h('span', {}, 'Curves changed'),
    h('button', { class: 'btn quiet small', onclick: () => { edits[m.id] = null; render(); } }, 'Revert'),
    h('button', { class: 'btn small', onclick: () => save(m) }, 'Save'));
  function markDirty() { dirty.classList.toggle('on', changed(m)); }

  const packs = S.cat.docs.find((d) => d.tags.includes('sound-packs'));
  update();
  return [
    topbar(h('div', { class: 'crumbs' }, h('span', {}, 'Sound'), icon('chevron-right'), h('span', { class: 'here' }, m.name)),
      dirty, reading,
      ibtn('more', 'More', (e) => popMenu(e.currentTarget, [
        packs && h('button', { onclick: () => go('doc', { doc: packs.id }) }, 'Where to find recordings'),
        h('button', { onclick: () => select(m.id) }, 'Open its model page'),
      ]))),
    h('div', { class: 'sd' },
      h('div', { class: 'sd-scroll' },
        h('div', { class: 'sd-head' }, h('h1', {}, m.name), h('p', {}, m.text)),
        sheet),
      world, tools),
  ];
}

const humanize = (k) => k[0].toUpperCase() + k.slice(1).replace(/_/g, ' ');
const toggle = (set, k) => (set.has(k) ? set.delete(k) : set.add(k));
const heard = (k) => !SE.muted.has(k) && (!SE.solo.size || SE.solo.has(k));

function dropOn(el, m, key) {
  el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('over'); });
  el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove('over'); });
  el.addEventListener('drop', async (e) => {
    e.preventDefault();
    el.classList.remove('over');
    for (const f of e.dataTransfer.files) {
      const name = SoundMix.inLayer(f.name, key) ? f.name : `${key}-${f.name}`;
      try { await window.studio.attach(m.id, f, '', name); } catch (err) { alert(clean(err)); }
    }
    load();
  });
}

// Waveforms of a track's takes, side by side, faint behind the curve.
function drawWave(cv, takes, W, H) {
  const dpr = window.devicePixelRatio || 1;
  cv.width = W * dpr;
  cv.height = H * dpr;
  const g = cv.getContext('2d');
  g.scale(dpr, dpr);
  if (!takes.length) return;
  const w = W / takes.length;
  takes.forEach((a, k) => {
    const p = peaks.get(a.url);
    if (!p) { loadPeaks(a.url).then(() => drawWave(cv, takes, W, H)).catch(() => {}); return; }
    g.fillStyle = getComputedStyle(cv).color;
    const n = Math.floor(w);
    for (let x = 0; x < n - 4; x++) {
      const v = p[Math.floor((x / n) * p.length)];
      const hh = v * (H - 8);
      g.fillRect(k * w + x, H / 2 - hh / 2, 1, Math.max(1, hh));
    }
  });
}
async function loadPeaks(url) {
  audio ||= new AudioContext();
  const b = await buffer(url);
  const d = b.getChannelData(0);
  const out = new Float32Array(400);
  const step = Math.max(1, Math.floor(d.length / out.length));
  for (let i = 0; i < out.length; i++) {
    let mx = 0;
    for (let j = i * step; j < Math.min(d.length, (i + 1) * step); j++) mx = Math.max(mx, Math.abs(d[j]));
    out[i] = mx;
  }
  peaks.set(url, out);
}
async function buffer(url) {
  if (!decoded.has(url)) {
    const bytes = await (await fetch(url)).arrayBuffer();
    decoded.set(url, await audio.decodeAudioData(bytes));
  }
  return decoded.get(url);
}

// One hit: a random take from each track that is heard, at its volume and pitch, through the
// distance's low-pass. Meters follow each track while it plays.
async function fire(m, meters) {
  const rule = ruleOf(m);
  const r = SoundMix.mix(rule, inputsOf(m));
  if (!r.audible) return;
  audio ||= new AudioContext();
  const lp = audio.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = r.cutoffHz;
  const master = audio.createGain();
  master.gain.value = 0.8 / Math.max(1, r.layers.reduce((s, l) => s + l.gain, 0));
  lp.connect(master).connect(audio.destination);
  for (const l of r.layers) {
    if (l.gain < 0.005 || !heard(l.key)) continue;
    const takes = takesOf(m, l.key);
    if (!takes.length) continue;
    const take = takes[Math.floor(Math.random() * takes.length)];
    try {
      const src = audio.createBufferSource();
      src.buffer = await buffer(take.url);
      src.playbackRate.value = l.pitch;
      const g = audio.createGain();
      g.gain.value = l.gain;
      const an = audio.createAnalyser();
      an.fftSize = 512;
      src.connect(g).connect(an).connect(lp);
      src.start();
      watch(an, meters[l.key], src);
    } catch (err) {
      console.warn(`${take.name}: ${err}`);
    }
  }
}
function watch(an, meter, src) {
  if (!meter) return;
  const d = new Float32Array(an.fftSize);
  let on = true;
  src.addEventListener('ended', () => { on = false; meter.firstChild.style.width = '0'; });
  const tick = () => {
    if (!on) return;
    an.getFloatTimeDomainData(d);
    let pk = 0;
    for (const v of d) pk = Math.max(pk, Math.abs(v));
    meter.firstChild.style.width = `${Math.min(100, Math.max(0, (20 * Math.log10(pk + 1e-6) + 48) / 48 * 100))}%`;
    requestAnimationFrame(tick);
  };
  tick();
}
function loop(m, meters) {
  clearInterval(loopTimer);
  if (SE.loop) loopTimer = setInterval(() => (S.place === 'sound' ? fire(m, meters) : clearInterval(loopTimer)), 500);
}

// Writes the edited sound back into its entry in sounds.json, in the world-engine clone.
async function save(m) {
  try {
    const [span] = await window.studio.spans(m.id);
    if (!span) throw new Error('sounds.json not found on this computer');
    const indent = span.text.match(/^\s*/)[0];
    const body = JSON.stringify(edits[m.id], (k, v) => v, 2).split('\n').map((l, i) => (i ? indent + l : l)).join('\n');
    const keepComma = /,\s*$/.test(span.text);
    await window.studio.saveSpan(m.id, span.start, span.end, span.text, indent + body + (keepComma ? ',' : ''));
    alert('Saved to sounds.json. It reaches the game and other computers once the change is merged and published.');
  } catch (err) {
    alert(clean(err));
  }
}

document.addEventListener('keydown', (e) => {
  if (S.place !== 'sound' || e.code !== 'Space' || /INPUT|TEXTAREA/.test(document.activeElement?.tagName || '')) return;
  e.preventDefault();
  const m = soundModels().find((x) => x.id === S.sound);
  if (m) fire(m, {});
});
