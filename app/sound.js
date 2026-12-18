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
  if (!rule.sound.layers.some((l) => l.key === SE.track)) SE.track = rule.sound.layers[0].key;
  const xin = rule.inputs.find((i) => i.key === SE.x);
  const ax = axis(xin);
  const refresh = [];
  const update = () => refresh.forEach((f) => f());

  // ----- transport -----
  const meterMaster = h('span', { class: 'se-meter wide' }, h('i', {}));
  const transport = h('div', { class: 'se-transport' },
    h('button', { class: 'se-play', title: 'Play one (space)', onclick: () => fire(m, meters) }, icon('play')),
    h('button', { class: 'se-btn' + (SE.loop ? ' on' : ''), title: 'Keep playing, one every half second', onclick: () => { SE.loop = !SE.loop; loop(m, meters); render(); } }, 'Loop'),
    meterMaster);

  // ----- events list -----
  const events = h('div', { class: 'se-events' },
    h('div', { class: 'se-h' }, 'Events'),
    all.map((x) => h('button', { class: 'se-event' + (x === m ? ' on' : ''), onclick: () => { S.sound = x.id; render(); } },
      icon('sound'), h('span', {}, x.name), changed(x) && h('span', { class: 'se-dot', title: 'Changed, not saved' }))));

  // ----- parameter tabs -----
  const tabs = h('div', { class: 'se-tabs' },
    h('div', { class: 'se-tabrow' }, rule.inputs.map((i) => h('button', { class: 'se-tab' + (i.key === SE.x ? ' on' : ''), title: i.means, onclick: () => { SE.x = i.key; render(); } }, i.key))),
    h('div', { class: 'se-seg' },
      ['volume', 'pitch'].map((p) => h('button', { class: SE.prop === p ? 'on' : '', onclick: () => { SE.prop = p; render(); } }, p === 'volume' ? 'Volume' : 'Pitch'))));

  // ----- ruler -----
  const ruler = h('div', { class: 'se-ruler' }, ax.ticks.map((v) => {
    const t = h('span', {}, num(v));
    t.style.left = `${ax.to(v) * 100}%`;
    return t;
  }));

  // ----- tracks -----
  const meters = {};
  const tracks = rule.sound.layers.map((l) => {
    const curves = (l[SE.prop] ||= []);
    let curve = curves.find((c) => c.input === SE.x);
    const takes = takesOf(m, l.key);
    const gainOut = h('span', { class: 'se-db' });
    const meter = h('span', { class: 'se-meter' }, h('i', {}));
    meters[l.key] = meter;
    const lane = h('div', { class: 'se-lane' + (curve ? '' : ' flat'), title: curve ? 'Drag points. Double-click to add one, Alt-click to remove.' : `Double-click to automate ${SE.prop} by ${SE.x}` });
    const wave = h('canvas', { class: 'se-wave' });
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'se-curve');
    lane.append(wave, svg);
    if (!takes.length) lane.append(h('span', { class: 'se-empty' }, `Drop ${l.key} recordings`));

    const top = () => Math.max(SE.prop === 'pitch' ? 2 : 1, ...(curve ? curve.points.map((p) => p[1]) : [1]));
    function draw() {
      const W = lane.clientWidth;
      const H = lane.clientHeight;
      if (!W) return;
      drawWave(wave, takes, W, H);
      const yMax = top();
      const X = (v) => ax.to(v) * W;
      const Y = (v) => H - 6 - (v / yMax) * (H - 12);
      svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
      svg.replaceChildren();
      const pts = curve ? curve.points : [[xin.min, 1], [xin.max, 1]];
      const line = [[0, Y(pts[0][1])], ...pts.map(([x, y]) => [X(x), Y(y)]), [W, Y(pts[pts.length - 1][1])]];
      const NS = 'http://www.w3.org/2000/svg';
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
        c.setAttribute('r', 4.5);
        c.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          if (e.altKey && curve.points.length > 2) { curve.points.splice(k, 1); draw(); update(); markDirty(); return; }
          const r = lane.getBoundingClientRect();
          const move = (ev) => {
            const t = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width));
            let x = ax.from(t);
            const lo = curve.points[k - 1]?.[0] ?? xin.min;
            const hi = curve.points[k + 1]?.[0] ?? xin.max;
            x = Math.min(hi, Math.max(lo, x));
            const y = Math.max(0, ((r.bottom - 6 - ev.clientY) / (r.height - 12)) * yMax);
            p[0] = +x.toPrecision(3);
            p[1] = +Math.min(yMax, y).toFixed(2);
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
        const y = +SoundMix.at(curve.points, x).toFixed(2);
        curve.points.push([x, y]);
        curve.points.sort((a, b) => a[0] - b[0]);
      }
      draw();
      update();
      markDirty();
    });
    new ResizeObserver(draw).observe(lane);
    dropOn(lane, m, l.key);

    const head = h('div', { class: 'se-head' + (SE.track === l.key ? ' on' : ''), onclick: () => { SE.track = l.key; render(); } },
      h('div', { class: 'se-name' }, h('b', {}, l.key), h('span', {}, takes.length ? plural(takes.length, 'take', 'takes') : 'empty')),
      h('div', { class: 'se-ms' },
        h('button', { class: 'se-btn small' + (SE.muted.has(l.key) ? ' on' : ''), title: 'Mute', onclick: (e) => { e.stopPropagation(); toggle(SE.muted, l.key); render(); } }, 'M'),
        h('button', { class: 'se-btn small' + (SE.solo.has(l.key) ? ' on' : ''), title: 'Solo', onclick: (e) => { e.stopPropagation(); toggle(SE.solo, l.key); render(); } }, 'S'),
        gainOut, meter));
    refresh.push(() => {
      const r = SoundMix.mix(rule, inputs);
      const g = r.layers.find((y) => y.key === l.key);
      gainOut.textContent = r.audible && heard(l.key) ? `${dB(g.gain)} dB` : 'off';
      head.classList.toggle('quiet', !r.audible || g.gain < 0.005 || !heard(l.key));
    });
    return { head, lane };
  });

  // ----- cursor: the parameter's current value -----
  const cursor = h('div', { class: 'se-cursor' }, h('span', {}));
  const lanes = h('div', { class: 'se-lanes' }, ruler, tracks.map((t) => t.lane), cursor);
  const place = () => {
    cursor.style.left = `${ax.to(inputs[SE.x]) * 100}%`;
    cursor.firstChild.textContent = `${SE.x} ${num(inputs[SE.x])}`;
  };
  refresh.push(place);
  ruler.addEventListener('pointerdown', (e) => {
    const r = lanes.getBoundingClientRect();
    const set = (ev) => { inputs[SE.x] = ax.from(Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width))); update(); };
    set(e);
    const up = () => { window.removeEventListener('pointermove', set); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', set);
    window.addEventListener('pointerup', up);
  });

  const sheet = h('div', { class: 'se-sheet' },
    h('div', { class: 'se-heads' }, h('div', { class: 'se-rulerpad' }), tracks.map((t) => t.head)),
    lanes);

  // ----- game parameters -----
  const params = Object.entries(FROM).map(([from, label]) => {
    const rows = rule.inputs.filter((i) => i.from === from).map((i) => {
      const ax2 = axis(i);
      const out = h('span', { class: 'n' }, num(inputs[i.key]));
      const range = h('input', { type: 'range', min: 0, max: 1, step: 0.002, value: ax2.to(inputs[i.key]) });
      range.addEventListener('input', () => { inputs[i.key] = ax2.from(+range.value); update(); });
      refresh.push(() => { out.textContent = num(inputs[i.key]); if (document.activeElement !== range) range.value = ax2.to(inputs[i.key]); });
      return h('div', { class: 'se-param' + (i.key === SE.x ? ' on' : ''), title: i.means }, h('span', { class: 'k', onclick: () => { SE.x = i.key; render(); } }, i.key), range, out);
    });
    return h('div', { class: 'se-pgroup' }, h('div', { class: 'se-h' }, label), rows);
  });
  const air = h('div', { class: 'se-air' });
  refresh.push(() => {
    const r = SoundMix.mix(rule, inputs);
    air.replaceChildren(
      h('div', {}, h('span', {}, 'At the ear'), h('b', {}, `${r.earDb.toFixed(0)} dB`)),
      h('div', {}, h('span', {}, 'Heard above'), h('b', {}, `${r.floorDb.toFixed(0)} dB`)),
      h('div', {}, h('span', {}, 'Low-pass'), h('b', {}, `${(r.cutoffHz / 1000).toFixed(1)} kHz`)),
      h('div', {}, h('span', {}, 'Voice'), h('b', {}, r.audible ? 'plays' : 'culled')));
  });
  const side = h('div', { class: 'se-side' }, h('div', { class: 'se-h' }, 'Game parameters'), params, h('div', { class: 'se-h' }, 'Output'), air);

  // ----- deck: the selected track -----
  const sel = rule.sound.layers.find((l) => l.key === SE.track);
  const selTakes = takesOf(m, sel.key);
  const remove = (a) => () => { if (confirm(`Remove ${a.name}?`)) window.studio.detach(m.id, a.name).then(load); };
  const packs = S.cat.docs.find((d) => d.tags.includes('sound-packs'));
  const autos = [...(sel.volume || []).map((c) => `volume by ${c.input}`), ...(sel.pitch || []).map((c) => `pitch by ${c.input}`), ...(rule.sound.pitch || []).map((c) => `pitch by ${c.input} (event)`)];
  const deck = h('div', { class: 'se-deck' },
    h('div', { class: 'se-deck-col' },
      h('div', { class: 'se-h' }, `${sel.key} · multi instrument`),
      h('p', { class: 'se-means' }, sel.means, ' One take is picked at random on each hit.'),
      packs && h('a', { class: 'se-link', href: '#', onclick: (e) => { e.preventDefault(); go('doc', { doc: packs.id }); } }, 'Where to find recordings'),
      selTakes.length ? h('div', { class: 'sounds' }, selTakes.map((a) => soundRow(a, remove(a)))) : h('div', { class: 'se-drop' }, `Drop ${sel.key} recordings here, or name them ${sel.key}-1.wav, ${sel.key}-2.wav…`)),
    h('div', { class: 'se-deck-col narrow' },
      h('div', { class: 'se-h' }, 'Automation'),
      autos.length ? autos.map((a) => h('div', { class: 'se-auto' }, a)) : h('div', { class: 'se-auto none' }, 'None'),
      h('div', { class: 'se-h' }, 'Effects'),
      h('div', { class: 'se-auto' }, 'Low-pass by distance'),
      h('div', { class: 'se-auto' }, '−6 dB per doubled distance')));
  dropOn(deck, m, sel.key);

  const dirty = h('div', { class: 'se-save' + (changed(m) ? ' on' : '') },
    h('span', {}, 'Curves changed'),
    h('button', { class: 'btn small', onclick: () => { edits[m.id] = null; render(); } }, 'Revert'),
    h('button', { class: 'btn small primary', onclick: () => save(m) }, 'Save to sounds.json'));
  function markDirty() { dirty.classList.toggle('on', changed(m)); }

  update();
  return [
    topbar(h('div', { class: 'crumbs' }, h('span', {}, 'Sound'), icon('chevron-right'), h('span', { class: 'here' }, m.name)), dirty, transport),
    h('div', { class: 'se' }, events,
      h('div', { class: 'se-main' }, tabs, sheet, deck),
      side),
  ];
}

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
