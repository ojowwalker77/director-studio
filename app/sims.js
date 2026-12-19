// Sim reports: how the world-engine sim's numbers move from one version to the
// next. Each row of sim_runs is one balance report CI made on main. Every number
// gets a small chart across the runs, with the check's real range shaded behind
// it; pick a run (a point, or a row in the list) to see what moved since the run
// before.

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

// What moved between two runs. Small wobbles (under 2 %) are left out.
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
      if (moved(val(was[k]), val(v))) lines.push(`${k} ${simNum(val(was[k]))} → ${simNum(val(v))}`);
      if (group === 'checks' && was[k].status !== v.status) lines.push(`${k} now ${v.status === 'ok' ? 'in range' : v.status === 'known' ? 'a known failure' : v.status}`);
    }
    const added = Object.keys(now).filter((k) => !(k in was));
    const gone = Object.keys(was).filter((k) => !(k in now));
    if (lines.length) out.push([label, lines.join(', ')]);
    if (added.length) out.push([`New ${label.toLowerCase()}`, added.join(', ')]);
    if (gone.length) out.push([`${label} gone`, gone.join(', ')]);
  }
  if (a.summary.warnings !== b.summary.warnings) out.push(['Warnings', `${a.summary.warnings} → ${b.summary.warnings}`]);
  return out;
}

const SVG = 'http://www.w3.org/2000/svg';
function s(tag, attrs, ...kids) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) el.setAttribute(k, v);
  for (const k of kids) if (k != null) el.append(k);
  return el;
}

// One number across the runs: a line, a dot per run, the real range shaded.
// values[i] is null where that run didn't have the number yet.
function simChart({ title, unit, values, bad, low, high, runs }) {
  const W = 236, H = 84, P = 6;
  const have = values.filter((v) => v != null);
  let lo = Math.min(...have, low ?? Infinity);
  let hi = Math.max(...have, high ?? -Infinity);
  if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
  const pad = (hi - lo) * 0.08;
  lo -= pad; hi += pad;
  const x = (i) => (runs.length === 1 ? W / 2 : P + (i * (W - 2 * P)) / (runs.length - 1));
  const y = (v) => P + (1 - (v - lo) / (hi - lo)) * (H - 2 * P);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'sim-svg', preserveAspectRatio: 'none' });
  if (low != null && high != null) {
    const top = y(Math.min(high, hi)), bot = y(Math.max(low, lo));
    if (bot > top) svg.append(s('rect', { class: 'band', x: 0, y: top, width: W, height: bot - top }));
  }
  const at = runs.findIndex((r) => r.commit === SIM.at);
  if (at >= 0) svg.append(s('line', { class: 'at', x1: x(at), x2: x(at), y1: 0, y2: H }));
  let d = '';
  values.forEach((v, i) => { if (v == null) return; d += `${d && values[i - 1] != null ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`; });
  svg.append(s('path', { class: 'line', d }));
  values.forEach((v, i) => {
    if (v == null) return;
    const dot = s('circle', { class: 'dot' + (bad[i] ? ' bad' : '') + (i === at ? ' on' : ''), cx: x(i), cy: y(v), r: i === at ? 3.5 : 2.5 },
      s('title', {}, `${simNum(v)} ${unit || ''}\n${short(runs[i].commit)} · ${runs[i].subject}`));
    dot.addEventListener('click', () => { SIM.at = runs[i].commit; render(); });
    svg.append(dot);
  });
  const i = at >= 0 ? at : values.length - 1;
  const cur = values[i];
  const prev = values.slice(0, i).reverse().find((v) => v != null);
  const delta = cur != null && prev != null && cur !== prev ? `${cur > prev ? '+' : '−'}${simNum(Math.abs(cur - prev))}` : '';
  return h('div', { class: 'sim-chart' + (bad[i] ? ' bad' : '') },
    h('div', { class: 'sim-chart-head' }, h('span', { class: 'name', title: unit || '' }, title),
      h('span', { class: 'val' }, simNum(cur), delta && h('span', { class: 'delta' }, ` ${delta}`))),
    svg,
    low != null && h('div', { class: 'sim-range' }, `real range ${simNum(low)} to ${simNum(high)}${unit ? ` · ${unit}` : ''}`));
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

  const names = (group) => [...new Set(runs.flatMap((r) => Object.keys(r.summary[group] || {})))];
  const series = (group) => names(group).map((k) => runs.map((r) => {
    const v = r.summary[group]?.[k];
    return v == null ? null : typeof v === 'object' ? v.value : v;
  }));
  const checks = names('checks').map((k) => {
    const latest = [...runs].reverse().map((r) => r.summary.checks[k]).find(Boolean);
    return simChart({
      title: k, unit: latest.unit, low: latest.low, high: latest.high, runs,
      values: runs.map((r) => r.summary.checks[k]?.value ?? null),
      bad: runs.map((r) => ['known', 'fail'].includes(r.summary.checks[k]?.status)),
    });
  });
  const quiet = (vals) => vals.every((v) => v == null || Math.abs(v) < 0.05);
  const group = (key, unit) => names(key).map((k, i) => [k, series(key)[i]]).filter(([, v]) => !quiet(v))
    .map(([k, values]) => simChart({ title: k.replace(/_/g, ' '), unit, values, runs, bad: values.map(() => false) }));
  const counts = {};
  for (const c of Object.values(run.summary.checks)) counts[c.status] = (counts[c.status] || 0) + 1;
  const verdict = [['ok', 'in range'], ['known', 'known failures'], ['fail', 'new failures'], ['skip', 'skipped']]
    .filter(([k]) => counts[k]).map(([k, w]) => `${counts[k]} ${w}`).join(', ');
  const repo = 'https://github.com/ojowwalker77/world-engine';
  const moved = before ? simChanges(before, run) : [];

  return [topbar(null), h('div', { class: 'scroll' }, h('div', { class: 'page wide sims' },
    h('div', { class: 'page-head' }, h('h1', {}, 'Sim reports'),
      h('p', {}, `${plural(runs.length, 'run', 'runs')} of the ${sm.land}, seed ${sm.seed}, ${sm.years} years each, oldest on the left. Shaded: the real-world range. Click a dot to see that run.`)),

    h('section', { class: 'sim-run' },
      h('div', { class: 'sim-run-head' },
        h('h2', {}, run.subject || short(run.commit)),
        h('div', { class: 'sim-run-meta' }, `${runDay(run.date)} · `,
          h('a', { href: '#', onclick: (e) => { e.preventDefault(); window.studio.link(`${repo}/commit/${run.commit}`); } }, short(run.commit)),
          run.run_url && ' · ', run.run_url && h('a', { href: '#', onclick: (e) => { e.preventDefault(); window.studio.link(run.run_url); } }, 'CI run'),
          ` · ${verdict}; ${plural(run.summary.warnings, 'warning', 'warnings')}`)),
      before
        ? (moved.length ? h('dl', { class: 'sim-moved' }, moved.map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])) : h('p', { class: 'sim-same' }, 'Same numbers as the run before.'))
        : h('p', { class: 'sim-same' }, 'The first run kept.')),

    h('section', {}, h('h2', { class: 'sim-h' }, 'Checks against the real world'), h('div', { class: 'sim-grid' }, checks)),
    h('section', {}, h('h2', { class: 'sim-h' }, 'Plants', h('span', {}, ' % of the land, last year')), h('div', { class: 'sim-grid' }, group('cover', '% of the land'))),
    h('section', {}, h('h2', { class: 'sim-h' }, 'Animals', h('span', {}, ' on the land, mean')), h('div', { class: 'sim-grid' }, group('animals', 'on the land, mean'))),

    h('section', {}, h('h2', { class: 'sim-h' }, 'Every run'),
      h('div', { class: 'sim-list' }, [...runs].reverse().map((r) => h('button', { class: 'sim-row' + (r.commit === SIM.at ? ' on' : ''), onclick: () => { SIM.at = r.commit; render(); $('#main .scroll')?.scrollTo(0, 0); } },
        h('span', { class: 'when' }, runDay(r.date)), h('span', { class: 'commit' }, short(r.commit)), h('span', { class: 'subj' }, r.subject))))),
  ))];
}
