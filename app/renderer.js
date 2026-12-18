// The window: kinds on the left, models in the middle, one model on the right.

const SLOTS = ['image', 'sound', 'model', 'doc'];
const S = { boards: [], board: null, cat: null, kind: 'card', id: null, q: '', missing: null, review: false, lib: null, doc: null };
const pending = (m) => m.proposals.filter((p) => p.status === 'pending');
// Approving a proposal opens a request for agents to ship it. That one is the
// agents' business: the director sees it on the proposal, not as a note.
const shipping = () => new Set(S.cat.proposals.map((p) => p.request).filter(Boolean));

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
  let cat;
  try {
    cat = await window.studio.catalog();
  } catch (err) {
    return gate(h('p', { class: 'err' }, clean(err)), h('button', { class: 'b', onclick: load }, 'Try again'));
  }
  if (cat.signedOut) return signInPage();
  if (cat.noProject) return gate(h('p', {}, `Signed in as ${cat.me.email}, but you are not in any project yet.`), h('button', { class: 'b', onclick: () => window.studio.refresh().then(load) }, 'Check again'), ' ', h('button', { class: 'b', onclick: signOut }, 'Sign out'));
  document.body.classList.remove('gated');
  if (!S.cat) loadBoards();
  S.cat = cat;
  if (!S.cat.kinds.some((k) => k.key === S.kind)) S.kind = S.cat.kinds[0]?.key || null;
  if (!S.id || !model(S.id)) S.id = S.cat.models.find((m) => m.kind === S.kind)?.id || null;
  if (S.lib && !S.cat.docs.some((d) => d.shelf === S.lib)) S.lib = null;
  render();
}

// A quiet page in the middle of the window, for signing in and the like.
function gate(...kids) {
  document.body.classList.add('gated');
  const g = $('#gate');
  g.replaceChildren(h('div', { class: 'gate-in' }, h('div', { class: 'brand' }, 'Studio'), ...kids));
}

function signInPage(msg) {
  const email = h('input', { type: 'email', placeholder: 'Email', autocomplete: 'username', spellcheck: 'false' });
  const pass = h('input', { type: 'password', placeholder: 'Password', autocomplete: 'current-password' });
  const err = h('p', { class: 'err' }, msg || '');
  const go = h('button', { class: 'b ok', type: 'submit' }, 'Sign in');
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    go.disabled = true;
    err.textContent = '';
    try {
      await window.studio.signIn(email.value.trim(), pass.value);
      await load();
    } catch (x) {
      err.textContent = clean(x);
    } finally {
      go.disabled = false;
    }
  } }, email, pass, go, err);
  gate(form);
  email.focus();
}

async function signOut() {
  await window.studio.signOut();
  S.cat = null;
  signInPage();
}

function render() {
  rail();
  if (S.lib) return library();
  list();
  detail();
}

async function loadBoards() {
  try {
    S.boards = await window.studio.boards();
  } catch {
    S.boards = []; // signed out, or offline: the rail just shows none
  }
  boardsRail();
}

function boardsRail() {
  const box = $('#boards');
  box.replaceChildren(h('div', { class: 'group' }, 'Boards'),
    ...S.boards.map((b) => h('button', { class: 'kind' + (S.board === b.id ? ' on' : ''), onclick: () => showBoard(b.id) }, h('span', {}, b.name), h('span', { class: 'n' }, b.items || ''))),
    h('button', { class: 'kind newb', onclick: async () => { const b = await window.studio.newBoard('Board ' + (S.boards.length + 1)); await loadBoards(); showBoard(b.id); } }, h('span', {}, '+ New board')));
}

function showBoard(id) {
  S.board = id;
  document.body.classList.add('boarding');
  openBoard(id);
  rail();
}

function leaveBoard() {
  if (!S.board) return;
  S.board = null;
  document.body.classList.remove('boarding');
  loadBoards();
}

function rail() {
  boardsRail();
  researchRail();
  const box = $('#kinds');
  box.replaceChildren();
  let group = null;
  for (const k of S.cat.kinds) {
    if (k.group !== group) box.append(h('div', { class: 'group' }, (group = k.group)));
    const n = S.cat.models.filter((m) => m.kind === k.key).length;
    box.append(h('button', { class: 'kind' + (k.key === S.kind && !S.q && !S.review && !S.board && !S.lib ? ' on' : ''), onclick: () => { S.review = false; S.lib = null; leaveBoard(); pickKind(k.key); } }, h('span', {}, k.label), h('span', { class: 'n' }, n)));
  }

  const cov = $('#cover');
  cov.replaceChildren(h('div', { class: 'group', style: 'padding:0 0 6px' }, 'Assets, all models'));
  const total = S.cat.models.length;
  for (const s of SLOTS) {
    const n = S.cat.models.filter((m) => m.props[`has_${s}`]).length;
    cov.append(h('button', { class: 'cov' + (S.missing === s ? ' on' : ''), title: `Show models without a ${s}`, onclick: () => { leaveBoard(); S.lib = null; S.missing = S.missing === s ? null : s; render(); } },
      h('span', {}, s), h('span', { class: 'bar' }, h('i', { style: `width:${total ? (100 * n) / total : 0}%` })), h('span', { class: 'n' }, `${n}/${total}`)));
  }

  const waiting = S.cat.proposals.filter((p) => p.status === 'pending').length;
  const ship = shipping();
  const open = S.cat.requests.filter((r) => r.status === 'open' && !ship.has(r.id)).length;
  $('#todo').replaceChildren(
    h('button', { class: 'kind review' + (S.review ? ' on' : ''), disabled: !waiting && !S.review, onclick: () => { leaveBoard(); S.lib = null; S.review = !S.review; const first = visible()[0]; if (first) S.id = first.id; render(); } },
      waiting ? [h('span', {}, 'To review'), h('span', { class: 'chip' }, waiting)] : h('span', { class: 'no' }, 'No proposals waiting')),
    h('div', { class: 'reqs' }, open ? [h('span', {}, 'Open requests'), h('span', { class: 'n' }, open)] : h('span', { class: 'no' }, 'No open requests')));

  const t = new Date(S.cat.builtAt);
  const me = S.cat.me;
  const projects = me.projects.length > 1
    ? h('select', { class: 'proj', onchange: async (e) => { await window.studio.pickProject(e.target.value); S.id = null; load(); } },
      me.projects.map((p) => h('option', { value: p.id, selected: p.id === me.project.id }, p.title)))
    : h('div', {}, me.project.title);
  $('#sync').replaceChildren(
    projects,
    h('div', {}, me.email, ' · ', h('button', { class: 'link', onclick: signOut }, 'sign out')),
    h('div', {}, `Read ${t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`),
    ...S.cat.errors.map((e) => h('div', { class: 'err' }, e)),
  );
}

// Research: the docs and learning arcs, by shelf. Reading only.
function researchRail() {
  const box = $('#research');
  const docs = S.cat?.docs || [];
  if (!docs.length) return box.replaceChildren();
  const shelves = [...new Set(docs.map((d) => d.shelf))].sort();
  box.replaceChildren(h('div', { class: 'group' }, 'Research'),
    ...shelves.map((s) => h('button', { class: 'kind' + (S.lib === s && !S.board ? ' on' : ''), onclick: () => pickShelf(s) },
      h('span', {}, s), h('span', { class: 'n' }, docs.filter((d) => d.shelf === s).length))));
}

function pickShelf(s) {
  leaveBoard();
  S.review = false;
  S.missing = null;
  S.lib = s;
  S.q = '';
  $('#q').value = '';
  S.doc = shelfDocs()[0]?.id || null;
  render();
}

function shelfDocs() {
  const q = S.q.trim().toLowerCase();
  const docs = S.cat.docs;
  if (!q) return docs.filter((d) => d.shelf === S.lib);
  return docs.filter((d) => `${d.title} ${d.summary} ${d.tags.join(' ')} ${d.body}`.toLowerCase().includes(q));
}

function openDoc(id) {
  S.doc = id;
  library();
  $('#models li.on')?.scrollIntoView({ block: 'nearest' });
  $('#detail').scrollTop = 0;
}

function library() {
  const ds = shelfDocs();
  if (!ds.some((d) => d.id === S.doc)) S.doc = ds[0]?.id || null;
  $('#filters').replaceChildren(S.q ? `${ds.length} found in research` : '');
  $('#models').replaceChildren(...ds.map((d) => h('li', { class: d.id === S.doc ? 'on' : '', onclick: () => openDoc(d.id) },
    h('span', { class: 'nm' }, d.title, h('span', { class: 'sub' }, S.q ? d.shelf : d.summary)))));

  const box = $('#detail');
  const d = S.cat.docs.find((x) => x.id === S.doc);
  if (!d) return box.replaceChildren(h('div', { class: 'blank' }, 'Nothing here yet.'));
  box.dataset.id = `doc:${d.id}`;
  const when = d.date ? new Date(`${d.date}T12:00:00`).toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' }) : null;
  box.replaceChildren(h('header', { class: 'topbar' }, h('span', { class: 'crumb' }, 'Research'), h('span', { class: 'sep' }, '/'), h('span', {}, d.shelf)),
    h('div', { class: 'wrap' },
      h('div', { class: 'kicker' }, [d.kind === 'arc' ? 'Learning arc' : null, when].filter(Boolean).join(' · ')),
      h('h1', {}, d.title),
      d.summary && h('p', { class: 'text' }, d.summary),
      d.source && h('div', { class: 'src' }, h('a', { href: '#', onclick: (e) => { e.preventDefault(); window.studio.link(d.source); } }, 'Open the original')),
      h('article', { class: 'doc' }, window.md(d.body))));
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
  let ms = S.review
    ? S.cat.models.filter((m) => pending(m).length)
    : q
    ? S.cat.models.filter((m) => `${m.name} ${m.key} ${m.text}`.toLowerCase().includes(q))
    : S.cat.models.filter((m) => m.kind === S.kind);
  if (S.missing) ms = ms.filter((m) => !m.props[`has_${S.missing}`]);
  return ms;
}

function dots(m) {
  const open = new Set(m.requests.filter((r) => r.status === 'open' && !shipping().has(r.id)).map((r) => r.slot));
  return h('span', { class: 'dots', title: SLOTS.map((s) => `${s}: ${m.props[`has_${s}`] ? 'yes' : 'no'}`).join('  ') },
    SLOTS.map((s) => h('i', { class: (m.props[`has_${s}`] ? 'y' : '') + (open.has(s) ? ' req' : '') })),
    pending(m).length ? h('i', { class: 'prop', title: 'A proposal is waiting for you' }) : null);
}

function list() {
  const ms = visible();
  $('#filters').replaceChildren(
    S.review ? h('span', {}, `${ms.length} waiting for your eye · `, h('button', { onclick: () => { S.review = false; render(); } }, 'back')) : S.missing ? h('span', {}, `${ms.length} without a ${S.missing} · `, h('button', { onclick: () => { S.missing = null; list(); rail(); } }, 'show all')) : S.q ? `${ms.length} found` : '',
  );
  const ol = $('#models');
  ol.replaceChildren(...ms.map((m) => h('li', { class: m.id === S.id ? 'on' : '', 'data-id': m.id, onclick: () => select(m.id) },
    h('span', { class: 'nm' }, m.name, h('span', { class: 'sub' }, S.review ? `${kindLabel(m.kind)} · ${pending(m).map((p) => p.slot).join(', ')}` : S.q ? `${kindLabel(m.kind)} · ${m.key}` : m.kind === 'card' ? m.props.rarity : m.text)),
    dots(m))));
}

function select(id) {
  const m = model(id);
  if (!m) return;
  S.id = id;
  if (!S.q && !S.review && m.kind !== S.kind) { S.kind = m.kind; rail(); }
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

  if (box.dataset.id !== m.id) { box.dataset.id = m.id; requestAnimationFrame(() => { box.scrollTop = 0; }); }
  box.replaceChildren(h('header', { class: 'topbar' }, h('span', { class: 'crumb' }, kindLabel(m.kind)), h('span', { class: 'sep' }, '/'), h('span', {}, m.name)),
    h('div', { class: 'wrap' },
    h('div', { class: 'kicker' }, kindLabel(m.kind).replace(/s$/, ''), m.kind === 'card' ? ` · ${m.props.rarity}` : ''),
    h('h1', {}, m.name),
    h('div', { class: 'key' }, m.id),
    m.text && h('p', { class: 'text' }, m.text),
    m.risk && h('p', { class: 'risk' }, m.risk),

    m.proposals.length > 0 && proposed(m),

    h('h2', {}, 'Assets'),
    h('div', { class: 'slots' }, SLOTS.map((s) => slot(m, s))),

    h('h2', {}, 'Notes'),
    asks(m),

    h('h2', {}, 'Props'),
    h('dl', { class: 'props' }, props.map(([k, v]) => [
      h('dt', { title: docs[k] || null }, h('span', {}, k)),
      h('dd', { class: typeof v === 'boolean' ? (v ? 'yes' : 'no') : '' }, typeof v === 'boolean' ? (v ? 'yes' : 'no') : fmt(v)),
    ])),

    (m.links.length > 0) && [h('h2', {}, 'Links'), h('ul', { class: 'links' }, m.links.map((l) => linkRow(l.rel, l.to)))],
    (m.backlinks.length > 0) && [h('h2', {}, 'Used by'), h('ul', { class: 'links' }, m.backlinks.map((l) => linkRow(l.rel, l.from)))],

    codeSection(m),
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
  if (a.kind === 'image') return h('div', { class: 'asset' }, h('img', { src: a.url, alt: '', class: 'zoomable', onclick: () => viewPictures([a]) }), tools);
  if (a.kind === 'sound') return h('div', { class: 'asset' }, h('audio', { src: a.url, controls: true, preload: 'metadata' }), tools);
  if (a.kind === 'doc' && /\.(md|txt)$/i.test(a.name)) {
    const pre = h('pre', {});
    window.studio.text(a.file).then((t) => (pre.textContent = t.slice(0, 600)));
    return h('div', { class: 'asset' }, pre, tools);
  }
  return h('div', { class: 'asset' }, tools);
}

const isVideo = (n) => /\.(mp4|mov|webm|m4v)$/i.test(n);

function media(f, i, all) {
  const pics = all.filter((x) => x.kind === 'image');
  if (f.kind === 'image') return h('img', { src: f.url, alt: '', title: f.name, class: 'zoomable', onclick: () => viewPictures(pics, pics.indexOf(f)) });
  if (isVideo(f.name)) return h('video', { src: f.url, controls: true, loop: true, muted: true, preload: 'metadata' });
  if (f.kind === 'sound') return h('div', { class: 'aud' }, h('audio', { src: f.url, controls: true, preload: 'metadata' }), h('span', {}, f.name));
  return h('button', { class: 'fileb', onclick: () => window.studio.open(f.file) }, f.name);
}

function proposed(m) {
  const live = m.proposals.filter((p) => p.status === 'pending' || p.status === 'changes');
  const past = m.proposals.filter((p) => p.status === 'approved' || p.status === 'rejected');
  return h('div', {},
    live.length > 0 && [h('h2', {}, 'Proposed'), ...[...live].reverse().map((p) => proposal(m, p))],
    past.length > 0 && h('div', { class: 'past' }, [...past].reverse().map((p) => {
      const v = p.verdicts[p.verdicts.length - 1];
      const req = p.request && m.requests.find((r) => r.id === p.request);
      const ship = !req ? '' : req.status === 'open' ? ' · in the game soon' : req.status === 'done' ? ' · in the game' : ` · ${req.status}`;
      return h('div', {}, h('span', { class: 'st ' + p.status }, p.status), ` ${p.id} · ${p.slot} · round ${p.rounds.length}${p.status === 'approved' ? ship : ''}`, v?.note ? ` · “${v.note}”` : '');
    })),
  );
}

function proposal(m, p) {
  const r = p.rounds[p.rounds.length - 1];
  const verdicts = p.verdicts;
  const ta = h('textarea', { placeholder: 'Your note: what to keep, what to change…' });
  const say = (status) => {
    const note = ta.value.trim();
    if (status === 'changes' && !note) { ta.focus(); ta.placeholder = 'Say what to change first…'; return; }
    // Show the verdict now; the write to the shared project follows behind.
    p.status = status;
    p.verdicts.push({ status, note, round: p.rounds.length, at: new Date().toISOString() });
    if (S.review) { const next = visible()[0]; S.id = next ? next.id : S.id; }
    render();
    window.studio.decide(p.id, status, note).then(load, (e) => { alert(e.message); load(); });
  };
  return h('div', { class: 'proposal' },
    h('div', { class: 'phead' },
      h('span', {}, h('b', {}, p.slot), ` · ${p.id} · round ${p.rounds.length} · from ${p.by}`),
      p.status === 'changes' ? h('span', { class: 'st changes' }, 'waiting for a new round') : null),
    r.note && h('p', { class: 'pnote' }, r.note),
    r.change && h('div', { class: 'change' }, 'Change: ', /^https:\/\//.test(r.change) ? h('a', { href: '#', onclick: (e) => { e.preventDefault(); window.studio.link(r.change); } }, r.change) : r.change),
    h('div', { class: 'media' + (r.mediaInfo.length === 1 ? ' one' : '') }, r.mediaInfo.map(media)),
    verdicts.length > 0 && h('div', { class: 'history' }, verdicts.map((v) => h('div', {}, `Round ${v.round}: you said ${v.status === 'changes' ? 'change' : v.status}`, v.note ? ` — “${v.note}”` : ''))),
    p.status === 'pending' && h('div', { class: 'verdict' }, ta,
      h('div', { class: 'btns' },
        h('button', { class: 'b ok', onclick: () => say('approved') }, 'Approve'),
        h('button', { class: 'b', onclick: () => say('changes') }, 'Ask for changes'),
        h('button', { class: 'b quiet', onclick: () => say('rejected') }, 'Reject'))),
  );
}

function asks(m) {
  const ship = shipping();
  const rows = m.requests.filter((r) => !ship.has(r.id)).reverse();
  const send = () => ta.value.trim() && window.studio.note(m.id, ta.value.trim()).then(load);
  const ta = h('textarea', { rows: 1, placeholder: 'Write a note…', oninput: () => ta.parentNode.classList.toggle('has', !!ta.value.trim()), onkeydown: (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); }
  } });
  return h('div', {},
    rows.length ? h('ul', { class: 'asks' }, rows.map((r) => h('li', {},
      h('span', { class: 'st ' + r.status }, r.status),
      h('span', {}, r.file ? `Use ${r.file.split('/').pop()} as its ${r.slot}` : r.note, r.file && r.note ? ` — ${r.note}` : '',
        r.how ? h('span', { class: 'how' }, `${r.resolved_by || ''}: ${r.how}`) : null),
      r.status === 'open' ? h('button', { onclick: () => window.studio.drop(r.id).then(load) }, 'drop') : h('span', {}),
    ))) : null,
    h('div', { class: 'ask' }, ta, h('button', { class: 'b add-note', title: '⌘↩', onclick: send }, 'Add note')),
  );
}

$('#q').addEventListener('input', (e) => { S.q = e.target.value; rail(); if (S.lib) library(); else list(); });
document.addEventListener('keydown', (e) => {
  if (S.board) return;
  if ((e.metaKey || e.ctrlKey) && e.key === 'k') { e.preventDefault(); $('#q').focus(); $('#q').select(); }
  if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT') return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const step = (xs, cur) => xs[Math.max(0, Math.min(xs.length - 1, xs.findIndex((x) => x.id === cur) + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (S.lib) { const d = step(shelfDocs(), S.doc); if (d) openDoc(d.id); return; }
    const n = step(visible(), S.id);
    if (n) select(n.id);
  }
});
window.studio.onChange(load);
// A page waiting on someone else (no project yet, an error) looks again when the window comes back.
window.addEventListener('focus', () => { if (document.body.classList.contains('gated') && !document.querySelector('#gate form')) load(); });
load();
