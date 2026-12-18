// The window: kinds on the left, models in the middle, one model on the right.

const SLOTS = ['image', 'sound', 'model', 'doc'];
const S = { cat: null, kind: 'card', id: null, q: '', missing: null };

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) el.append(k instanceof Node ? k : String(k));
  return el;
}

const $ = (s) => document.querySelector(s);
const model = (id) => S.cat.models.find((m) => m.id === id);
const kindLabel = (k) => S.cat.kinds.find((x) => x.key === k)?.label || k;
const fmt = (v) => (typeof v === 'number' ? (Number.isInteger(v) ? String(v) : String(+v.toFixed(4))) : String(v));

async function load() {
  S.cat = await window.studio.catalog();
  if (!S.id || !model(S.id)) S.id = S.cat.models.find((m) => m.kind === S.kind)?.id || null;
  render();
}

function render() {
  rail();
  list();
  detail();
}

function rail() {
  const box = $('#kinds');
  box.replaceChildren();
  let group = null;
  for (const k of S.cat.kinds) {
    if (k.group !== group) box.append(h('div', { class: 'group' }, (group = k.group)));
    const n = S.cat.models.filter((m) => m.kind === k.key).length;
    box.append(h('button', { class: 'kind' + (k.key === S.kind && !S.q ? ' on' : ''), onclick: () => pickKind(k.key) }, h('span', {}, k.label), h('span', { class: 'n' }, n)));
  }

  const cov = $('#cover');
  cov.replaceChildren(h('div', { class: 'group', style: 'padding:0 0 6px' }, 'Assets, all models'));
  const total = S.cat.models.length;
  for (const s of SLOTS) {
    const n = S.cat.models.filter((m) => m.props[`has_${s}`]).length;
    cov.append(h('button', { class: 'cov' + (S.missing === s ? ' on' : ''), title: `Show models without a ${s}`, onclick: () => { S.missing = S.missing === s ? null : s; list(); rail(); } },
      h('span', {}, s), h('span', { class: 'bar' }, h('i', { style: `width:${total ? (100 * n) / total : 0}%` })), h('span', { class: 'n' }, `${n}/${total}`)));
  }

  const open = S.cat.requests.filter((r) => r.status === 'open').length;
  $('#todo').replaceChildren(open ? h('span', {}, h('b', {}, open), open === 1 ? ' request open for agents' : ' requests open for agents') : h('span', { class: 'no' }, 'No open requests'));

  const t = new Date(S.cat.builtAt);
  $('#sync').replaceChildren(
    h('div', {}, `Read ${t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`),
    ...S.cat.errors.map((e) => h('div', { class: 'err' }, e)),
  );
}

function pickKind(k) {
  S.kind = k;
  S.q = '';
  $('#q').value = '';
  S.id = S.cat.models.find((m) => m.kind === k)?.id || null;
  render();
}

function visible() {
  const q = S.q.trim().toLowerCase();
  let ms = q
    ? S.cat.models.filter((m) => `${m.name} ${m.key} ${m.text}`.toLowerCase().includes(q))
    : S.cat.models.filter((m) => m.kind === S.kind);
  if (S.missing) ms = ms.filter((m) => !m.props[`has_${S.missing}`]);
  return ms;
}

function dots(m) {
  const open = new Set(m.requests.filter((r) => r.status === 'open').map((r) => r.slot));
  return h('span', { class: 'dots', title: SLOTS.map((s) => `${s}: ${m.props[`has_${s}`] ? 'yes' : 'no'}`).join('  ') },
    SLOTS.map((s) => h('i', { class: (m.props[`has_${s}`] ? 'y' : '') + (open.has(s) ? ' req' : '') })));
}

function list() {
  const ms = visible();
  $('#filters').replaceChildren(
    S.missing ? h('span', {}, `${ms.length} without a ${S.missing} · `, h('button', { onclick: () => { S.missing = null; list(); rail(); } }, 'show all')) : S.q ? `${ms.length} found` : '',
  );
  const ol = $('#models');
  ol.replaceChildren(...ms.map((m) => h('li', { class: m.id === S.id ? 'on' : '', 'data-id': m.id, onclick: () => select(m.id) },
    h('span', { class: 'nm' }, m.name, h('span', { class: 'sub' }, S.q ? `${kindLabel(m.kind)} · ${m.key}` : m.kind === 'card' ? m.props.rarity : m.text)),
    dots(m))));
}

function select(id) {
  const m = model(id);
  if (!m) return;
  S.id = id;
  if (!S.q && m.kind !== S.kind) { S.kind = m.kind; rail(); }
  list();
  detail();
  $('#models li.on')?.scrollIntoView({ block: 'nearest' });
  $('#detail').scrollTop = 0;
}

function detail() {
  const box = $('#detail');
  const m = S.id && model(S.id);
  if (!m) return box.replaceChildren(h('div', { class: 'blank' }, 'Nothing here yet.'));

  const docs = m.propDocs || {};
  const props = Object.entries(m.props);
  const linkRow = (rel, id, missing) => {
    const t = model(id);
    return h('li', {}, h('span', { class: 'rel' }, rel),
      t ? h('a', { href: '#', onclick: (e) => { e.preventDefault(); select(id); } }, t.name, h('span', { class: 'k' }, id))
        : h('span', { class: 'missing' }, `${id} (not defined)`));
  };

  box.replaceChildren(h('div', { class: 'wrap' },
    h('div', { class: 'kicker' }, kindLabel(m.kind).replace(/s$/, ''), m.kind === 'card' ? ` · ${m.props.rarity}` : ''),
    h('h1', {}, m.name),
    h('div', { class: 'key' }, m.id),
    m.text && h('p', { class: 'text' }, m.text),
    m.risk && h('p', { class: 'risk' }, m.risk),

    h('h2', {}, 'Assets'),
    h('div', { class: 'slots' }, SLOTS.map((s) => slot(m, s))),

    h('h2', {}, 'Asks'),
    asks(m),

    h('h2', {}, 'Props'),
    h('dl', { class: 'props' }, props.map(([k, v]) => [
      h('dt', { title: docs[k] || null }, k),
      h('dd', { class: typeof v === 'boolean' ? (v ? 'yes' : 'no') : '' }, typeof v === 'boolean' ? (v ? 'yes' : 'no') : fmt(v)),
    ])),

    (m.links.length > 0) && [h('h2', {}, 'Links'), h('ul', { class: 'links' }, m.links.map((l) => linkRow(l.rel, l.to)))],
    (m.backlinks.length > 0) && [h('h2', {}, 'Used by'), h('ul', { class: 'links' }, m.backlinks.map((l) => linkRow(l.rel, l.from)))],

    h('div', { class: 'src' }, h('a', { href: '#', onclick: (e) => { e.preventDefault(); window.studio.source(m.source.repo, m.source.file); } }, `${m.source.repo}/${m.source.file}`)),
  ));
}

function slot(m, s) {
  const assets = m.assets.filter((a) => a.kind === s);
  const el = h('div', { class: 'slot' + (assets.length ? ' full' : '') },
    h('div', { class: 'lab' }, h('span', {}, s), h('button', { class: 'add', title: `Attach a ${s}`, onclick: () => window.studio.pick(m.id).then(load) }, '+')),
    assets.length ? assets.map((a) => asset(m, a)) : h('div', { class: 'empty' }, 'Drop a file'),
  );
  el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('over'); });
  el.addEventListener('dragleave', () => el.classList.remove('over'));
  el.addEventListener('drop', async (e) => {
    e.preventDefault();
    el.classList.remove('over');
    for (const f of e.dataTransfer.files) {
      try { await window.studio.attach(m.id, f); } catch (err) { alert(err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); }
    }
    load();
  });
  return el;
}

function asset(m, a) {
  const tools = h('div', { class: 'fn' }, h('span', { title: a.name }, a.name),
    h('button', { onclick: () => window.studio.open(a.file) }, 'open'),
    h('button', { onclick: () => { if (confirm(`Remove ${a.name} from ${m.name}?`)) window.studio.detach(m.id, a.name).then(load); } }, 'remove'));
  if (a.kind === 'image') return h('div', { class: 'asset' }, h('img', { src: a.url, alt: '', ondblclick: () => window.studio.open(a.file) }), tools);
  if (a.kind === 'sound') return h('div', { class: 'asset' }, h('audio', { src: a.url, controls: true, preload: 'metadata' }), tools);
  if (a.kind === 'doc' && /\.(md|txt)$/i.test(a.name)) {
    const pre = h('pre', {});
    window.studio.text(a.file).then((t) => (pre.textContent = t.slice(0, 600)));
    return h('div', { class: 'asset' }, pre, tools);
  }
  return h('div', { class: 'asset' }, tools);
}

function asks(m) {
  const rows = [...m.requests].reverse();
  const ta = h('textarea', { placeholder: `Ask for something on ${m.name}…`, onkeydown: (e) => {
    if (e.key === 'Enter' && !e.shiftKey && ta.value.trim()) { e.preventDefault(); window.studio.note(m.id, ta.value.trim()).then(load); }
  } });
  return h('div', {},
    rows.length ? h('ul', { class: 'asks' }, rows.map((r) => h('li', {},
      h('span', { class: 'st ' + r.status }, r.status),
      h('span', {}, r.file ? `Use ${r.file.split('/').pop()} as its ${r.slot}` : r.note, r.file && r.note ? ` — ${r.note}` : '',
        r.how ? h('span', { class: 'how' }, `${r.resolved_by || ''}: ${r.how}`) : null),
      r.status === 'open' ? h('button', { onclick: () => window.studio.drop(r.id).then(load) }, 'drop') : h('span', {}),
    ))) : h('div', { class: 'no' }, 'Nothing asked yet. Files you attach and notes you write here become requests agents can pick up.'),
    h('div', { class: 'ask' }, ta),
  );
}

$('#q').addEventListener('input', (e) => { S.q = e.target.value; rail(); list(); });
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 'k') { e.preventDefault(); $('#q').focus(); $('#q').select(); }
  if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT') return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const ms = visible();
    const i = ms.findIndex((m) => m.id === S.id);
    const n = ms[Math.max(0, Math.min(ms.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (n) select(n.id);
  }
});
window.studio.onChange(load);
load();
