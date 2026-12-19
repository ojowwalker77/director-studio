// Sim reports: how the world-engine sim's numbers move from one version to the
// next. Each row of sim_runs is one balance report CI made on main. Every number
// gets a card that says, in words, what it measures, whether it sits inside the
// real-world range, and what changed since the version before; under that, a
// small chart across the versions, each dot labelled by the pull request that
// made it, with the real range shaded and named.

const SIM = { runs: null, err: null, at: null, loading: false };

async function loadSims() {
  SIM.loading = true;
  try {
    SIM.runs = (await window.studio.simRuns()).sort((a, b) => a.date.localeCompare(b.date));
    SIM.err = null;
  } catch (err) {
    SIM.err = clean(err);
  }
  SIM.loading = false;
  if (S.place === 'sims') render();
}

const simNum = (x) => (x == null ? '–' : Math.abs(x) >= 100 ? String(Math.round(x)) : String(+x.toPrecision(3)));
const short = (c) => String(c || '').slice(0, 7);
const runDay = (iso) => new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const setup = (r) => `${r.summary.seed}|${r.summary.land}|${r.summary.years}`;
// The pull request a run came from ("… (#72)" at the end of its subject), or its commit.
const runTag = (r) => { const m = /\(#(\d+)\)\s*$/.exec(r.subject || ''); return m ? `#${m[1]}` : short(r.commit); };
const runTitle = (r) => String(r.subject || '').replace(/\s*\(#\d+\)\s*$/, '');
const pretty = (k) => k.replace(/_/g, ' ');

// What each check measures and what a good number is, in plain words.
const CHECK_WORDS = {
  rain: 'Rain that fell in a year, as a share of the climate’s normal year. Near 100% is right.',
  drought: 'Share of days the land was in drought. Real rift country spends 5 to 30% of its days in drought.',
  lightning: 'Lightning strikes that reach the ground, per km² a year. Real savannas get up to about 40.',
  fire: 'Share of the land that burns each year. Real savannas burn between 1 and 40%.',
  'woody cover': 'Share of rain-fed ground under trees and bushes. Rain sets a ceiling: with this much rain, real savannas never pass the top of the band.',
  grass: 'Grass grown for each mm of rain, in grams per m². Real savannas grow 0.1 to 1.5.',
  'plant-eaters': 'Weight of plant-eating animals, against what this much rain feeds in real savannas (100% = the real average).',
  'animal budget': 'Animals the books can’t account for. Every animal that comes or is born must still be here, have left or have died. Anything but 0 is a bug.',
  'food budget': 'Months where animals ate more than was growing on the land. Anything but 0 is a bug.',
  'life settles': 'Warnings that a plant or animal is dying out, taking over or swinging wildly. A healthy world settles, so 0 is the goal.',
};

// Why a plant isn't on the land any more, where the reason isn't in the numbers.
const PLANT_WORDS = {
  grass: 'A cool-country stand-in. In #60 the rift floor got its own grasses and this one moved to the temperate belt. Not a die-off.',
  shrub: 'A cool-country stand-in. In #60 the rift floor got its own bushes and this one moved to the temperate belt. Not a die-off.',
  oak: 'Cool-country tree; it doesn’t grow on the rift floor.',
  willow: 'Cool-country tree; it doesn’t grow on the rift floor.',
  sodom_apple: 'Only takes bare, trampled ground. It waits on animals trampling the land, which the sim doesn’t do yet.',
  aloe: 'Spreads slowly on its roots; since the world opens settled (#69) it hasn’t spread far enough to show in 20 years.',
};

// Where a number sits against its range: 'in', 'high' or 'low'.
const side = (v, low, high) => (v == null || low == null ? 'in' : v > high + 1e-9 ? 'high' : v < low - 1e-9 ? 'low' : 'in');
const SIDE_WORD = { in: 'In range', high: 'Too high', low: 'Too low' };

// The change from the version before, in words.
function changeWords(values, i, runs, low, high) {
  const cur = values[i];
  let j = i - 1;
  while (j >= 0 && values[j] == null) j--;
  if (cur == null) return 'Not in this version.';
  if (j < 0) return 'First version with this number.';
  const prev = values[j];
  const tag = runTag(runs[j]);
  const same = Math.abs(cur - prev) < 1e-9 || Math.abs(cur - prev) <= 0.005 * Math.max(Math.abs(cur), Math.abs(prev));
  if (same) return low == null ? `Same as ${tag}.` : `Same as ${tag}, ${side(cur, low, high) === 'in' ? 'in range' : 'still out of range'}.`;
  const move = `${cur > prev ? 'Up' : 'Down'} from ${simNum(prev)} in ${tag}`;
  if (low == null) return `${move}.`;
  const was = side(prev, low, high), now = side(cur, low, high);
  if (was !== 'in' && now === 'in') return `${move}: it came back into range.`;
  if (was === 'in' && now !== 'in') return `${move}: it left the range, now ${now === 'high' ? 'above' : 'below'} it.`;
  if (now === 'in') return `${move}, still in range.`;
  if (low === high) return `${move}, still above ${simNum(low)} but ${Math.abs(cur - low) < Math.abs(prev - low) ? 'closer to it' : 'further from it'}.`;
  const closer = Math.abs(cur - (now === 'high' ? high : low)) < Math.abs(prev - (was === 'high' ? high : low));
  return `${move}, still ${now === 'high' ? 'above' : 'below'} the range but ${closer ? 'closer to it' : 'further from it'}.`;
}

// Tick values for an axis from lo to hi: round numbers, about `n` of them.
function ticks(lo, hi, n = 3) {
  const raw = (hi - lo) / n;
  const mag = 10 ** Math.floor(Math.log10(raw || 1));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || raw;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toPrecision(6));
  return out;
}
const niceTop = (v) => { const t = ticks(0, v, 4); const step = t[1] - t[0] || 1; return Math.ceil(v / step - 1e-9) * step; };

// One shared hover label for every chart.
let simTip;
function tipShow(ev, lines) {
  if (!simTip) { simTip = h('div', { class: 'sim-tip' }); document.body.append(simTip); }
  simTip.replaceChildren(...lines.map(([cls, text]) => h('div', { class: cls }, text)));
  simTip.style.display = 'block';
  const r = ev.currentTarget.getBoundingClientRect();
  const w = simTip.offsetWidth;
  simTip.style.left = `${Math.min(window.innerWidth - w - 8, Math.max(8, r.left + r.width / 2 - w / 2))}px`;
  simTip.style.top = `${r.top - simTip.offsetHeight - 6}px`;
}
const tipHide = () => { if (simTip) simTip.style.display = 'none'; };

const SVG = 'http://www.w3.org/2000/svg';
function s(tag, attrs, ...kids) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) el.setAttribute(k, v);
  for (const k of kids) if (k != null) el.append(k);
  return el;
}

// The chart part of a card. The plot is a box in percent; the line and band are
// SVG stretched to it, and dots and labels are HTML placed in it, so text and
// dots keep their shape at any width.
//   values[i]: the number in runs[i] (null where that run didn't have it)
//   lo, hi: the scale; values outside it sit on the edge with their number
//   low, high: the real range (or null)
function simPlot({ values, runs, lo, hi, low, high, unit, bad }) {
  const n = runs.length;
  const xp = (i) => (n === 1 ? 50 : (i / (n - 1)) * 100);
  const yp = (v) => (1 - (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * 100;
  const at = runs.findIndex((r) => r.commit === SIM.at);

  const svg = s('svg', { class: 'sim-svg', viewBox: '0 0 100 100', preserveAspectRatio: 'none' });
  const yLabels = [];
  if (low != null) {
    const top = yp(high), bot = yp(low);
    if (bot - top < 1.5) svg.append(s('line', { class: 'band-line', x1: 0, x2: 100, y1: (top + bot) / 2, y2: (top + bot) / 2 }));
    else svg.append(s('rect', { class: 'band', x: 0, y: top, width: 100, height: bot - top }));
  }
  // The axis names the band's edges; round ticks fill in where they don't crowd them.
  if (low != null) for (const t of low === high ? [low] : [low, high]) yLabels.push([t, yp(t), 'edge']);
  for (const t of ticks(lo, hi, 2)) {
    svg.append(s('line', { class: 'grid', x1: 0, x2: 100, y1: yp(t), y2: yp(t) }));
    if (!yLabels.some(([, y]) => Math.abs(y - yp(t)) < 16)) yLabels.push([t, yp(t)]);
  }
  if (at >= 0) svg.append(s('line', { class: 'at', x1: xp(at), x2: xp(at), y1: 0, y2: 100 }));
  let d = '';
  values.forEach((v, i) => { if (v == null) return; d += `${d && values[i - 1] != null ? 'L' : 'M'}${xp(i).toFixed(2)},${yp(v).toFixed(2)}`; });
  svg.append(s('path', { class: 'line', d }));

  const plot = h('div', { class: 'sim-plot' }, svg);
  values.forEach((v, i) => {
    if (v == null) return;
    const off = v > hi ? 'up' : v < lo ? 'down' : '';
    const dot = h('span', { class: `sim-dot${bad[i] ? ' bad' : ''}${i === at ? ' on' : ''}${off ? ` off ${off}` : ''}` });
    dot.style.left = `${xp(i)}%`;
    dot.style.top = `${yp(v)}%`;
    plot.append(dot);
    if (off && (i === 0 || !(values[i - 1] > hi || values[i - 1] < lo))) {
      const lab = h('span', { class: `off-label ${off}` }, `${off === 'up' ? '↑' : '↓'} ${simNum(v)}`);
      lab.style.left = `${xp(i)}%`;
      lab.style.top = off === 'up' ? '10%' : '90%';
      plot.append(lab);
    }
  });
  // Each version's column is the hover and click target, not the dot alone.
  runs.forEach((r, i) => {
    const w = n === 1 ? 100 : 100 / (n - 1);
    const hit = h('button', {
      class: 'sim-hit', 'aria-label': `${runTag(r)}: ${simNum(values[i])}`,
      onmouseenter: (e) => tipShow(e, [['v', values[i] == null ? 'not measured yet' : `${simNum(values[i])} ${unit || ''}`], ['t', `${runTag(r)} · ${runTitle(r)}`], ['d', runDay(r.date)]]),
      onfocus: (e) => tipShow(e, [['v', values[i] == null ? 'not measured yet' : `${simNum(values[i])} ${unit || ''}`], ['t', `${runTag(r)} · ${runTitle(r)}`]]),
      onmouseleave: tipHide, onblur: tipHide,
      onclick: () => { tipHide(); SIM.at = r.commit; render(); },
    });
    hit.style.left = `${Math.max(0, xp(i) - w / 2)}%`;
    hit.style.width = `${Math.min(xp(i) + w / 2, 100) - Math.max(0, xp(i) - w / 2)}%`;
    plot.append(hit);
  });

  const yaxis = h('div', { class: 'sim-y' }, yLabels.map(([t, y, cls]) => { const el = h('span', { class: cls }, simNum(t)); el.style.top = `${y}%`; return el; }));
  // Every version's PR under its dot, or every other one when they'd crowd.
  const every = n > 14 ? 3 : n > 8 ? 2 : 1;
  const xaxis = h('div', { class: 'sim-x' }, runs.map((r, i) => {
    if ((n - 1 - i) % every) return null;
    const el = h('span', { class: i === at ? 'on' : '' }, runTag(r));
    el.style.left = `${xp(i)}%`;
    return el;
  }));
  const key = low != null && h('div', { class: 'sim-key' }, h('span', { class: 'swatch' }),
    low === high ? ` the goal: ${simNum(low)} ${unit}` : ` real range: ${simNum(low)} to ${simNum(high)} ${unit}`);
  return [h('div', { class: 'sim-chart-box' }, yaxis, plot, xaxis), key];
}

// A card for one check against the real world.
function checkCard(name, runs, i) {
  const rows = runs.map((r) => r.summary.checks[name] || null);
  const latest = [...rows].reverse().find(Boolean);
  const { low, high, unit } = latest;
  const values = rows.map((c) => c?.value ?? null);
  const v = values[i];
  const status = rows[i]?.status;
  const where = side(v, low, high);
  const good = status === 'ok' || (status == null && where === 'in');
  const word = status === 'skip' ? 'Skipped' : low === high && where === 'in' ? 'At 0, good' : SIDE_WORD[where];

  // Scale: the real range plus room around it; numbers far outside sit on the
  // edge with their value written, so one wild version can't flatten the rest.
  const span = high - low;
  const seen = values.filter((x) => x != null);
  let lo, hi;
  if (span > 0) {
    lo = Math.max(Math.min(low, ...seen), low - span * 0.6);
    hi = Math.min(Math.max(high, ...seen), high + span * 0.6);
    if (low >= 0) lo = Math.max(0, lo);
    const pad = (hi - lo) * 0.06;
    lo = low >= 0 ? Math.max(0, lo - pad) : lo - pad;
    hi += pad;
  } else {
    lo = Math.min(low, ...seen);
    hi = Math.max(high + 1, niceTop(Math.max(...seen, 4)));
  }

  return h('div', { class: `sim-card${good ? '' : ' bad'}` },
    h('div', { class: 'sim-card-head' },
      h('span', { class: 'name' }, name),
      h('span', { class: `sim-status ${good ? 'ok' : 'bad'}` }, word, status === 'known' && h('span', { class: 'known' }, ' · known issue'))),
    h('div', { class: 'sim-value' }, h('b', {}, simNum(v)), h('span', {}, ` ${unit}`)),
    h('p', { class: 'sim-what' }, CHECK_WORDS[name] || `Measured in ${unit}.`),
    simPlot({ values, runs, lo, hi, low, high, unit, bad: rows.map((c) => c && ['known', 'fail'].includes(c.status)) }),
    h('p', { class: 'sim-change' }, changeWords(values, i, runs, low, high)));
}

// A small card for one plant or animal, on a scale shared by its whole group.
function kindCard(name, values, runs, i, top, unit, fmt) {
  return h('div', { class: 'sim-card small' },
    h('div', { class: 'sim-card-head' },
      h('span', { class: 'name' }, pretty(name)),
      h('span', { class: 'sim-value inline' }, h('b', {}, fmt(values[i])))),
    simPlot({ values, runs, lo: 0, hi: top, unit, bad: values.map(() => false) }),
    h('p', { class: 'sim-change' }, changeWords(values, i, runs)));
}

// Why a kind with nothing on the land now has nothing there.
function goneWhy(name, values, runs, none) {
  if (PLANT_WORDS[name]) return PLANT_WORDS[name];
  const peak = Math.max(...values.filter((v) => v != null));
  if (peak < none) return 'Hasn’t taken hold in any version.';
  let k = values.length - 1;
  while (k > 0 && (values[k - 1] == null || values[k - 1] < none)) k--;
  return `Fell to nothing in ${runTag(runs[k])} (${runTitle(runs[k])}); it had ${simNum(peak)} at most.`;
}

function simChanges(a, b) {
  const out = [];
  const moved = (x, y) => x != null && y != null && Math.abs(y - x) > 0.05 && Math.abs(y - x) > 0.02 * Math.max(Math.abs(x), Math.abs(y));
  for (const [group, label] of [['checks', 'Checks'], ['cover', 'Plants'], ['animals', 'Animals']]) {
    const was = a.summary[group] || {};
    const now = b.summary[group] || {};
    const val = (v) => (group === 'checks' ? v.value : v);
    const lines = [];
    for (const [k, v] of Object.entries(now)) {
      if (!(k in was)) continue;
      if (moved(val(was[k]), val(v))) lines.push(`${pretty(k)} ${simNum(val(was[k]))} → ${simNum(val(v))}`);
      if (group === 'checks') {
        const s0 = side(was[k].value, was[k].low, was[k].high), s1 = side(v.value, v.low, v.high);
        if (s0 !== s1) lines.push(`${k} now ${s1 === 'in' ? 'in range' : SIDE_WORD[s1].toLowerCase()}`);
      }
    }
    const added = Object.keys(now).filter((k) => !(k in was));
    const gone = Object.keys(was).filter((k) => !(k in now));
    if (lines.length) out.push([label, lines.join(', ')]);
    if (added.length) out.push([`New ${label.toLowerCase()}`, added.map(pretty).join(', ')]);
    if (gone.length) out.push([`${label} gone`, gone.map(pretty).join(', ')]);
  }
  if (a.summary.warnings !== b.summary.warnings) out.push(['Warnings', `${a.summary.warnings} → ${b.summary.warnings}`]);
  return out;
}

function simScreen() {
  const head = (p) => [topbar(null), h('div', { class: 'scroll' }, h('div', { class: 'page wide' }, h('div', { class: 'page-head' }, h('h1', {}, 'Sim reports'), p)))];
  if (SIM.err) return head(h('p', { class: 'err' }, SIM.err));
  if (!SIM.runs) { if (!SIM.loading) loadSims(); return head(h('p', {}, 'Loading…')); }
  if (!SIM.runs.length) return head(h('p', {}, 'No reports yet. CI adds one each time a change lands on main in world-engine.'));

  // Charts compare like with like: the latest run's seed, land and length.
  const last = SIM.runs[SIM.runs.length - 1];
  const runs = SIM.runs.filter((r) => setup(r) === setup(last));
  if (!runs.some((r) => r.commit === SIM.at)) SIM.at = last.commit;
  const sel = runs.findIndex((r) => r.commit === SIM.at);
  const run = runs[sel];
  const before = runs[sel - 1];
  const sm = last.summary;
  const repo = 'https://github.com/ojowwalker77/world-engine';
  const link = (href, text) => h('a', { href: '#', onclick: (e) => { e.preventDefault(); window.studio.link(href); } }, text);

  const names = (group) => [...new Set(runs.flatMap((r) => Object.keys(r.summary[group] || {})))];
  const series = (group, k) => runs.map((r) => r.summary[group]?.[k] ?? null);

  // Checks: the ones out of range first, so the eye lands on what needs work.
  const checkNames = names('checks');
  const isBad = (k) => { const c = run.summary.checks[k]; return c && ['known', 'fail'].includes(c.status); };
  const bad = checkNames.filter(isBad);
  const checks = [...bad, ...checkNames.filter((k) => !isBad(k))].map((k) => checkCard(k, runs, sel));
  const verdict = bad.length
    ? `${checkNames.length - bad.length} of ${checkNames.length} checks in range. Out of range: ${bad.map((k) => `${k} (${SIDE_WORD[side(run.summary.checks[k].value, run.summary.checks[k].low, run.summary.checks[k].high)].toLowerCase()})`).join(', ')}.`
    : `All ${checkNames.length} checks in range.`;

  // Plants and animals: kinds on the land now get a chart, on one scale for the
  // whole group so a small kind looks small; kinds with nothing there get a line
  // saying why.
  // `none`: below this a kind counts as absent (plants are reported to 0.1%, animals to 0.01).
  const group = (key, unit, fmt, none) => {
    const all = names(key).map((k) => [k, series(key, k)]);
    const here = all.filter(([, v]) => (v[sel] ?? 0) >= none).sort((a, b) => b[1][sel] - a[1][sel]);
    const gone = all.filter(([, v]) => (v[sel] ?? 0) < none && v.some((x) => x != null));
    const top = niceTop(Math.max(...here.flatMap(([, v]) => v.filter((x) => x != null)), 0.1));
    return { cards: here.map(([k, v]) => kindCard(k, v, runs, sel, top, unit, fmt)), gone: gone.map(([k, v]) => [k, v, none]), top };
  };
  const plants = group('cover', '% of the land', (v) => (v == null ? '–' : `${simNum(v)}%`), 0.05);
  const animals = group('animals', 'on the map at once, on average', (v) => simNum(v), 0.005);
  const goneList = (g, rows) => rows.length > 0 && h('div', { class: 'sim-gone' },
    h('h3', {}, g),
    h('dl', {}, rows.map(([k, v, none]) => [h('dt', {}, pretty(k)), h('dd', {}, goneWhy(k, v, runs, none))])));

  const moved = before ? simChanges(before, run) : [];

  return [topbar(null), h('div', { class: 'scroll' }, h('div', { class: 'page wide sims' },
    h('div', { class: 'page-head' }, h('h1', {}, 'Sim reports'),
      h('p', {}, `Each version of the sim runs the ${sm.land} (seed ${sm.seed}) for ${sm.years} years with nobody playing, and its numbers are checked against the real world.`)),

    h('section', { class: 'sim-how' },
      h('h2', { class: 'sim-h' }, 'How to read the cards'),
      h('ul', {},
        h('li', {}, 'Each dot is one version of the sim, labelled with the pull request that made it. In the order they landed, oldest on the left. Hover a dot for its title; click it to see that version.'),
        h('li', {}, h('span', { class: 'swatch' }), ' The shaded band is what the real world shows. Inside the band is good, whichever way the line moves; up or down on its own means nothing.'),
        h('li', {}, 'A grey dot is in range, an orange one is out of range. A number far outside is drawn on the chart’s edge with its value written beside it.'))),

    h('section', { class: 'sim-run' },
      h('div', { class: 'sim-run-head' },
        h('div', { class: 'sim-run-tag' }, sel === runs.length - 1 ? 'Newest version' : 'Version'),
        h('h2', {}, `${runTag(run)} · ${runTitle(run) || short(run.commit)}`),
        h('div', { class: 'sim-run-meta' }, `${runDay(run.date)} · `, link(`${repo}/commit/${run.commit}`, short(run.commit)),
          run.run_url && ' · ', run.run_url && link(run.run_url, 'CI run'))),
      h('p', { class: 'sim-verdict' }, verdict),
      before && h('h3', {}, `What moved since ${runTag(before)}`),
      before
        ? (moved.length ? h('dl', { class: 'sim-moved' }, moved.map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])) : h('p', { class: 'sim-same' }, 'Same numbers as the version before. This change didn’t touch the sim.'))
        : h('p', { class: 'sim-same' }, 'The first version kept.')),

    h('section', {}, h('h2', { class: 'sim-h' }, 'Checks against the real world'), h('div', { class: 'sim-grid two' }, checks)),

    h('section', {},
      h('h2', { class: 'sim-h' }, 'Plants'),
      h('p', { class: 'sim-sub' }, `Share of the land each plant covers in the run’s last year. There is no real range for single plants; watch for sudden swings. Every chart uses the same scale, 0 to ${simNum(plants.top)}%, so a small plant looks small.`),
      h('div', { class: 'sim-grid' }, plants.cards),
      goneList('Not on the land in this version', plants.gone)),

    h('section', {},
      h('h2', { class: 'sim-h' }, 'Animals'),
      h('p', { class: 'sim-sub' }, `How many of each animal are on the map at once, on average over the run. The map is small and herds come and go, so most are below 1. Same scale for all, 0 to ${simNum(animals.top)}.`),
      h('div', { class: 'sim-grid' }, animals.cards),
      goneList('Not on the map in this version', animals.gone)),

    h('section', {}, h('h2', { class: 'sim-h' }, 'Every version'),
      h('div', { class: 'sim-list' }, [...runs].reverse().map((r) => h('button', { class: 'sim-row' + (r.commit === SIM.at ? ' on' : ''), onclick: () => { SIM.at = r.commit; render(); $('#main .scroll')?.scrollTo(0, 0); } },
        h('span', { class: 'when' }, runDay(r.date)), h('span', { class: 'commit' }, runTag(r)), h('span', { class: 'subj' }, runTitle(r)))))),
  ))];
}
