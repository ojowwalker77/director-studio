// The window: places and models in the sidebar, one screen on the right.
// Screens follow the designs in Studio/screens: a model's page, a board,
// Research, and Open requests in the same quiet page style. Agents add their
// work straight onto models; nothing waits for review.

const S = {
  place: 'model', // requests | model | board | research | sound | doc | art | sims
  art: null, // the model on show in One by one
  id: null, // the model on show
  doc: null,
  board: null,
  boards: [],
  open: new Set(), // model kinds unfolded in the sidebar, plus @board and @sound
  q: '',
  finding: false,
  cat: null,
};
// Approving a proposal (when Studio still had reviews) opened a request for
// agents to ship it. Those were the agents' business, not the director's notes.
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

// Icons are the SVGs from the design, tinted with the text colour.
const ICONS = new URL('../Studio/resources/assets/icons/', location.href).href;
const icon = (name, cls = '') => {
  const el = h('i', { class: `ic ${cls}`.trim() });
  el.style.setProperty('--ic', `url("${ICONS}${name}.svg")`);
  return el;
};
const ibtn = (name, title, onclick, cls = '') => h('button', { class: `ibtn ${cls}`.trim(), title, onclick }, icon(name));

const $ = (s) => document.querySelector(s);
const model = (id) => S.cat.models.find((m) => m.id === id);
const kindLabel = (k) => S.cat.kinds.find((x) => x.key === k)?.label || k;
const fmt = (v) => (typeof v === 'number' ? (Number.isInteger(v) ? String(v) : String(+v.toFixed(4))) : String(v));
const initials = (s) => (String(s || '?').replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('') || '?').toUpperCase();
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
const count = (n, one, many) => `${n <= 10 ? WORDS[n] : n} ${n === 1 ? one : many}`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function ago(iso) {
  if (!iso) return '';
  const t = new Date(iso);
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return plural(Math.round(s / 60), 'minute', 'minutes') + ' ago';
  const day = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(new Date()) - day(t)) / 86400000);
  if (days === 0) return plural(Math.round(s / 3600), 'hour', 'hours') + ' ago';
  if (days === 1) return 'Yesterday';
  if (days < 7) return t.toLocaleDateString([], { weekday: 'long' });
  return t.toLocaleDateString([], { day: 'numeric', month: 'long' });
}

function popMenu(anchor, items) {
  document.querySelector('.menu')?.remove();
  const r = anchor.getBoundingClientRect();
  const menu = h('div', { class: 'menu' }, items);
  document.body.append(menu);
  const w = menu.offsetWidth;
  const hgt = menu.offsetHeight;
  menu.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.left))}px`;
  menu.style.top = r.bottom + 4 + hgt > window.innerHeight ? `${r.top - hgt - 4}px` : `${r.bottom + 4}px`;
  const away = (e) => { if (!menu.contains(e.target)) { menu.remove(); document.removeEventListener('pointerdown', away, true); } };
  setTimeout(() => document.addEventListener('pointerdown', away, true));
  menu.addEventListener('click', (e) => { if (e.target.closest('button')) menu.remove(); });
}

// ---------- loading and signing in ----------

async function load() {
  let cat;
  try {
    cat = await window.studio.catalog();
  } catch (err) {
    return gate(h('p', { class: 'err' }, clean(err)), h('button', { class: 'btn', onclick: load }, 'Try again'));
  }
  if (cat.signedOut) return signInPage();
  if (cat.noProject) return gate(h('p', {}, `Signed in as ${cat.me.email}, but you are not in any project yet.`), h('button', { class: 'btn', onclick: () => window.studio.refresh().then(load) }, 'Check again'), ' ', h('button', { class: 'btn', onclick: signOut }, 'Sign out'));
  document.body.classList.remove('gated');
  const first = !S.cat;
  S.cat = cat;
  if (first) await loadBoards();
  if (!S.id || !model(S.id)) S.id = S.cat.models[0]?.id || null;
  if (S.id && S.place === 'model') S.open.add(model(S.id).kind);
  if (S.doc && !S.cat.docs.some((d) => d.id === S.doc)) { S.doc = null; if (S.place === 'doc') S.place = 'research'; }
  render();
}

function gate(...kids) {
  document.body.classList.add('gated');
  $('#gate').replaceChildren(h('div', { class: 'gate-in' }, h('div', { class: 'brand' }, 'Studio'), ...kids));
}

function signInPage(msg) {
  const email = h('input', { type: 'email', placeholder: 'Email', autocomplete: 'username', spellcheck: 'false' });
  const pass = h('input', { type: 'password', placeholder: 'Password', autocomplete: 'current-password' });
  const err = h('p', { class: 'err' }, msg || '');
  const go = h('button', { class: 'btn primary', type: 'submit' }, 'Sign in');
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

async function loadBoards() {
  try {
    S.boards = await window.studio.boards();
  } catch {
    S.boards = []; // signed out, or offline: the sidebar just shows none
  }
}

// ---------- going places ----------

function go(place, extra = {}) {
  if (S.place === 'board' && place !== 'board') loadBoards().then(nav);
  Object.assign(S, { place }, extra);
  if (place === 'board' || place === 'sound') S.open.add('@' + place);
  render();
  $('#main .scroll')?.scrollTo(0, 0);
}

function select(id) {
  const m = model(id);
  if (!m) return;
  S.open.add(m.kind);
  go('model', { id });
  $('#models .nav.on')?.scrollIntoView({ block: 'nearest' });
}

async function showBoard(id) {
  if (!id) {
    const b = await window.studio.newBoard('Board ' + (S.boards.length + 1));
    await loadBoards();
    id = b.id;
  }
  S.board = id;
  go('board');
}

function render() {
  nav();
  const main = $('#main');
  if (S.place === 'requests') return main.replaceChildren(...requests());
  if (S.place === 'research') return main.replaceChildren(...research());
  if (S.place === 'sound') return main.replaceChildren(...soundScreen());
  if (S.place === 'doc') return main.replaceChildren(...docPage());
  if (S.place === 'board') return main.replaceChildren(...boardScreen());
  if (S.place === 'art') return main.replaceChildren(...artScreen());
  if (S.place === 'sims') return main.replaceChildren(...simScreen());
  main.replaceChildren(...modelPage());
}

// ---------- sidebar ----------

// Hiding the sidebar redraws the screen, so its top bar gains the button that brings it back.
function sidebar(show) {
  document.body.classList.toggle('nonav', !show);
  render();
}

function nav() {
  const me = S.cat.me;
  $('#titlebar').replaceChildren(
    ibtn('sidebar', 'Hide the sidebar (⌘\\)', () => sidebar(false)),
    ibtn('search', 'Find a model (⌘K)', () => find(!S.finding), S.finding ? 'on' : ''),
  );

  const ship = shipping();
  const open = S.cat.requests.filter((r) => r.status === 'open' && !ship.has(r.id)).length;
  const place = (key, ic, label, n, onclick) => h('button', { class: 'nav' + (S.place === key || (key === 'research' && S.place === 'doc') ? ' on' : ''), onclick },
    icon(ic), h('span', { class: 'lab' }, label), h('span', { class: 'n' }, n || ''));
  const many = me.projects.length > 1;
  // Boards and Sound fold like a model group: chevron, count, plain rows beneath.
  const fold = (key, label, n, opening, rows) => {
    const open = S.open.has('@' + key);
    return [
      h('button', { class: 'nav group', onclick: () => { if (open) { S.open.delete('@' + key); nav(); } else { S.open.add('@' + key); opening(); } } },
        icon(open ? 'chevron-down' : 'chevron-right'), h('span', { class: 'lab' }, label), h('span', { class: 'n' }, n)),
      ...(open ? rows() : []),
    ];
  };
  const openBoard = () => (S.place === 'board' ? nav() : showBoard(S.board && S.boards.some((b) => b.id === S.board) ? S.board : S.boards[0]?.id));
  const boardRows = () => [
    ...S.boards.map((b) => h('button', { class: 'nav model' + (S.place === 'board' && S.board === b.id ? ' on' : ''), onclick: () => showBoard(b.id) }, h('span', { class: 'lab' }, b.name))),
    h('button', { class: 'nav model add', onclick: () => showBoard(null) }, icon('plus'), h('span', { class: 'lab' }, 'New board')),
  ];
  const sounds = soundModels();
  const soundRows = () => sounds.map((x) => h('button', { class: 'nav model' + (S.place === 'sound' && (S.sound || sounds[0]?.id) === x.id ? ' on' : ''), onclick: () => go('sound', { sound: x.id }) }, h('span', { class: 'lab' }, x.name)));
  $('#places').replaceChildren(
    h('button', { class: 'game', title: many ? 'Switch project' : me.project.title, onclick: many ? (e) => popMenu(e.currentTarget, me.projects.map((p) => h('button', { class: p.id === me.project.id ? 'on' : '', onclick: async () => { await window.studio.pickProject(p.id); S.id = null; load(); } }, p.title))) : null },
      h('span', { class: 'mark' }, (me.project.title || '?')[0].toUpperCase()), h('span', { class: 'name' }, me.project.title), many && icon('chevron-down')),
    place('requests', 'request', 'Open requests', open, () => go('requests')),
    place('art', 'image', 'One by one', artList().length, () => go('art')),
    ...fold('board', 'Boards', S.boards.length, openBoard, boardRows),
    ...fold('sound', 'Sound', sounds.length, () => (S.place === 'sound' ? nav() : go('sound')), soundRows),
    place('research', 'book', 'Research', '', () => go('research')),
    place('sims', 'check', 'Sim reports', '', () => { SIM.runs = null; go('sims'); }),
  );

  $('#find').replaceChildren(...(S.finding ? [h('div', { class: 'find' }, findInput())] : []));
  models();

  const role = { director: 'Director', contributor: 'Contributor', viewer: 'Viewer' }[me.project.role] || me.project.role || '';
  const name = me.project.name || me.email;
  $('#account').replaceChildren(
    h('div', { class: 'avatar' }, initials(name)),
    h('div', { class: 'who' }, h('b', { title: me.email }, name),
      S.cat.errors.length ? h('span', { class: 'err' }, S.cat.errors.length === 1 ? 'One thing could not be read' : 'Some things could not be read') : h('span', {}, role)),
    ibtn('settings', 'Settings', (e) => popMenu(e.currentTarget, settings())),
  );
}

function settings() {
  const me = S.cat.me;
  const t = new Date(S.cat.builtAt);
  return [
    h('div', { class: 'info' }, me.email),
    h('div', { class: 'info' }, `Read at ${t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`),
    ...S.cat.errors.map((e) => h('div', { class: 'info err' }, e)),
    h('hr'),
    h('button', { onclick: signOut }, 'Sign out'),
  ];
}

let findEl = null;
function findInput() {
  if (!findEl) {
    findEl = h('input', { type: 'search', placeholder: 'Find a model', spellcheck: 'false' });
    findEl.addEventListener('input', () => { S.q = findEl.value; models(); });
    findEl.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') find(false);
      if (e.key === 'Enter') { const m = matches()[0]; if (m) select(m.id); }
    });
  }
  return findEl;
}

function find(on) {
  S.finding = on;
  if (!on) { S.q = ''; if (findEl) findEl.value = ''; }
  nav();
  if (on) requestAnimationFrame(() => { findEl.focus(); findEl.select(); });
}

function matches() {
  const q = S.q.trim().toLowerCase();
  return q ? S.cat.models.filter((m) => `${m.name} ${m.key} ${m.text || ''}`.toLowerCase().includes(q)) : S.cat.models;
}

function models() {
  const q = S.q.trim();
  const ms = matches();
  const box = $('#models');
  box.replaceChildren();
  let group = null;
  let list = null;
  let any = false;
  for (const k of S.cat.kinds) {
    const mine = ms.filter((m) => m.kind === k.key);
    if (!mine.length) continue;
    any = true;
    if (k.group !== group || !list) {
      box.append(h('div', { class: 'models-head' }, (group = k.group) || 'Models'));
      box.append((list = h('div', { class: 'models' })));
    }
    const open = q || S.open.has(k.key);
    list.append(
      h('button', { class: 'nav group', onclick: () => { S.open.has(k.key) ? S.open.delete(k.key) : S.open.add(k.key); models(); } },
        icon(open ? 'chevron-down' : 'chevron-right'), h('span', { class: 'lab' }, k.label), h('span', { class: 'n' }, mine.length)),
      ...(open ? mine.map((m) => h('button', {
        class: 'nav model' + (S.place === 'model' && S.id === m.id ? ' on' : ''),
        'data-id': m.id,
        onclick: () => select(m.id),
      }, h('span', { class: 'lab' }, m.name))) : []));
  }
  if (!any) box.append(h('div', { class: 'models' }, h('div', { class: 'none' }, q ? 'Nothing found' : 'No models yet')));
}

// ---------- pages ----------

function topbar(left, ...right) {
  return h('header', { class: 'topbar drag' },
    document.body.classList.contains('nonav') && ibtn('sidebar', 'Show the sidebar (⌘\\)', () => sidebar(true)),
    left || h('span'), h('div', { class: 'end' }, right));
}

const isVideo = (n) => /\.(mp4|mov|webm|m4v)$/i.test(n);

// ---------- media ----------

const clock = (s) => (isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '');

function shot(f, { tag, solo, thumb, onopen, onremove } = {}) {
  const video = f.kind === 'video' || isVideo(f.name);
  const el = h('div', { class: 'shot' + (solo ? ' solo' : '') + (thumb ? ' thumb' : ''), title: f.note ? `${f.name}\n${f.note}` : f.name });
  if (video) {
    const v = h('video', { src: f.url, muted: true, loop: true, preload: 'metadata', playsinline: true });
    const time = h('span', {});
    v.addEventListener('loadedmetadata', () => { time.textContent = clock(v.duration); });
    v.addEventListener('click', () => { if (v.paused) { v.play(); el.classList.add('playing'); } else { v.pause(); el.classList.remove('playing'); } });
    el.append(v, h('span', { class: 'badge' }, icon('play'), time));
  } else {
    el.append(h('img', { src: f.url, alt: '', draggable: 'false', onclick: onopen }));
  }
  if (tag && !thumb) el.append(h('span', { class: 'tag' }, tag));
  if (onremove) el.append(ibtn('close', 'Remove', onremove, 'x'));
  return el;
}

let playing = null;
function soundRow(f, onremove) {
  const a = new Audio();
  a.preload = 'metadata';
  a.src = f.url;
  const len = h('span', { class: 'len' });
  a.addEventListener('loadedmetadata', () => { len.textContent = clock(a.duration); });
  const row = h('div', { class: 'sound' },
    h('button', { class: 'play', title: 'Play', onclick: () => {
      if (a.paused) { if (playing && playing !== a) playing.pause(); playing = a; a.play(); } else a.pause();
    } }, icon('play')),
    h('span', { class: 'nm', title: f.name }, f.name), len,
    onremove && ibtn('close', 'Remove', onremove, 'x'));
  a.addEventListener('play', () => row.classList.add('on'));
  a.addEventListener('pause', () => row.classList.remove('on'));
  a.addEventListener('ended', () => row.classList.remove('on'));
  return row;
}

function fileRow(f, onremove) {
  return h('div', { class: 'sound doc' },
    h('button', { class: 'play', title: 'Open', onclick: () => window.studio.open(f.file) }, icon('file-doc')),
    h('button', { class: 'nm', title: f.name, onclick: () => window.studio.open(f.file) }, f.name),
    onremove && ibtn('close', 'Remove', onremove, 'x'));
}

// ---------- a model's page ----------

function modelPage() {
  const m = S.id && model(S.id);
  if (!m) return [topbar(null), h('div', { class: 'scroll' }, h('div', { class: 'page narrow' }, h('div', { class: 'blank' }, 'Nothing here yet.')))];
  const docs = m.propDocs || {};
  const link = (id) => {
    const t = model(id);
    return t ? h('a', { href: '#', onclick: (e) => { e.preventDefault(); select(id); } }, t.name) : h('span', { class: 'missing', title: 'Not defined' }, id);
  };
  const grouped = (list, key) => {
    const by = new Map();
    for (const l of list) by.set(l.rel, [...(by.get(l.rel) || []), l[key]]);
    return [...by];
  };
  const row = (k, v, tip) => h('div', { class: 'prop' }, h('span', { class: 'k', title: tip || null }, k), h('span', { class: 'v' }, v));
  const props = [
    ...Object.entries(m.props).filter(([, v]) => typeof v !== 'object').map(([k, v]) => row(k, typeof v === 'boolean' ? (v ? 'Yes' : 'No') : fmt(v), docs[k])),
    ...grouped(m.links, 'to').map(([rel, ids]) => row(rel, ids.map((id, i) => [i ? ', ' : '', link(id)]))),
    ...grouped(m.backlinks, 'from').map(([rel, ids]) => row(`${rel} (from)`, ids.map((id, i) => [i ? ', ' : '', link(id)]), 'Models that point here')),
  ];

  return [
    topbar(h('div', { class: 'crumbs' }, h('span', {}, kindLabel(m.kind)), icon('chevron-right'), h('span', { class: 'here' }, m.name)),
      ibtn('more', 'More', (e) => popMenu(e.currentTarget, [
        h('button', { onclick: () => navigator.clipboard.writeText(m.id) }, 'Copy id ', h('span', { style: 'color:var(--ink-faint)' }, m.id)),
        m.source && h('button', { onclick: () => window.studio.source(m.source.repo, m.source.file) }, 'Open the source file'),
      ]))),
    h('div', { class: 'scroll' }, h('div', { class: 'page narrow' },
      h('div', { class: 'intro' },
        h('h1', {}, m.name),
        m.text && h('p', { class: 'desc' }, m.text),
        m.risk && h('p', { class: 'risk' }, m.risk)),
      props.length > 0 && h('div', { class: 'section' }, h('div', { class: 'label' }, 'Properties'), props),
      m.props.mix && h('div', { class: 'section' }, h('div', { class: 'section-head' }, h('span', { class: 'label' }, 'Mix'), h('button', { class: 'btn small', onclick: () => go('sound', { sound: m.id }) }, icon('sound'), 'Open in Sound'))),
      filesSection(m),
      m.source && codeSection(m),
      notesSection(m),
    )),
  ];
}

function filesSection(m) {
  const remove = (a) => () => { if (confirm(`Remove ${a.name} from ${m.name}?`)) window.studio.detach(m.id, a.name).then(load); };
  const pics = m.assets.filter((a) => a.kind === 'image' || isVideo(a.name));
  // A sound's recordings that belong to a layer show in its Mix instead.
  const sounds = m.assets.filter((a) => a.kind === 'sound' && !(m.props.mix && layerOf(m, a.name)));
  const others = m.assets.filter((a) => !pics.includes(a) && a.kind !== 'sound');
  const images = pics.filter((a) => a.kind === 'image' && !isVideo(a.name));
  const el = h('div', { class: 'files' },
    h('div', { class: 'section-head' }, h('span', { class: 'label' }, 'Pictures and sounds'),
      h('button', { class: 'btn quiet small', onclick: () => window.studio.pick(m.id).then(load) }, icon('attach'), 'Attach')),
    pics.length > 0 && h('div', { class: 'shots' }, pics.map((a) => shot(a, {
      onopen: () => viewPictures(images.map((x) => ({ url: x.url, name: x.name })), images.indexOf(a), { title: m.name }),
      onremove: remove(a),
    }))),
    sounds.length > 0 && h('div', { class: 'sounds' }, sounds.map((a) => soundRow(a, remove(a)))),
    others.length > 0 && h('div', { class: 'sounds' }, others.map((a) => fileRow(a, remove(a)))),
    !(pics.length + sounds.length + others.length) && h('div', { class: 'empty' }, 'Nothing attached. Drop a picture, a clip or a sound here.'));
  el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('over'); });
  el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove('over'); });
  el.addEventListener('drop', async (e) => {
    e.preventDefault();
    el.classList.remove('over');
    for (const f of e.dataTransfer.files) {
      try { await window.studio.attach(m.id, f); } catch (err) { alert(clean(err)); }
    }
    load();
  });
  return el;
}

function notesSection(m) {
  const ship = shipping();
  const rows = m.requests.filter((r) => !ship.has(r.id));
  const ta = h('textarea', { rows: 1, placeholder: rows.length ? 'Add a note…' : 'Write a note…' });
  const field = h('div', { class: 'notes-field' });
  const send = () => ta.value.trim() && window.studio.note(m.id, ta.value.trim()).then(load);
  ta.addEventListener('input', () => field.classList.toggle('has', !!ta.value.trim()));
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } });
  field.addEventListener('click', (e) => { if (e.target === field) ta.focus(); });
  field.append(
    ...rows.map((r) => h('div', { class: `note ${r.status}` },
      r.file ? `Use ${r.file.split('/').pop()} as its ${r.slot}` : r.note, r.file && r.note ? `: ${r.note}` : '',
      r.status === 'open'
        ? h('button', { class: 'drop', onclick: () => window.studio.drop(r.id).then(load) }, 'Drop')
        : h('span', { class: 'meta' }, r.status === 'done' ? `Done${r.resolved_by ? ` by ${r.resolved_by}` : ''}${r.how ? `: ${r.how}` : ''}` : `Dropped${r.how ? `: ${r.how}` : ''}`))),
    ta,
    h('div', { class: 'notes-bar' }, h('button', { class: 'btn small', title: '⌘↩', onclick: send }, 'Add note')));
  return h('div', { class: 'notes' }, h('div', { class: 'label' }, 'Notes'), field);
}

// ---------- one by one ----------

// Every model that has a picture, in sidebar order, each with its first picture only.
function artList() {
  const out = [];
  for (const k of S.cat.kinds) {
    for (const m of S.cat.models) {
      if (m.kind !== k.key) continue;
      const pic = m.assets.find((a) => a.kind === 'image' && !isVideo(a.name));
      if (pic) out.push({ m, pic });
    }
  }
  return out;
}

function artStep(d) {
  const list = artList();
  if (!list.length) return;
  const i = Math.max(0, list.findIndex((x) => x.m.id === S.art));
  S.art = list[(i + d + list.length) % list.length].m.id;
  render();
  $('#main .scroll')?.scrollTo(0, 0);
}

function artScreen() {
  const list = artList();
  if (!list.length) return [topbar(h('div', { class: 'crumbs' }, h('span', { class: 'here' }, 'One by one'))), h('div', { class: 'scroll' }, h('div', { class: 'page narrow' }, h('div', { class: 'blank' }, 'No model has a picture yet.')))];
  let i = list.findIndex((x) => x.m.id === S.art);
  if (i < 0) { i = 0; S.art = list[0].m.id; }
  const { m, pic } = list[i];
  const more = m.assets.filter((a) => a.kind === 'image' && !isVideo(a.name)).length - 1;
  return [
    topbar(h('div', { class: 'crumbs' }, h('span', {}, 'One by one'), icon('chevron-right'), h('span', {}, kindLabel(m.kind)), icon('chevron-right'), h('span', { class: 'here' }, m.name)),
      h('span', { class: 'art-count' }, `${i + 1} of ${list.length}`),
      ibtn('chevron-left', 'Previous (←)', () => artStep(-1)),
      ibtn('chevron-right', 'Next (→)', () => artStep(1))),
    h('div', { class: 'scroll' },
      h('div', { class: 'art-stage' },
        h('img', { src: pic.url, alt: '', draggable: 'false', title: 'Open full size', onclick: () => viewPictures([{ url: pic.url, name: pic.name }], 0, { title: m.name }) })),
      h('div', { class: 'page narrow art-page' },
        h('div', { class: 'intro' },
          h('h1', {}, m.name),
          pic.note && h('p', { class: 'desc' }, pic.note),
          h('p', { class: 'art-meta' }, more > 0 ? `First of ${more + 1} pictures. ` : '',
            h('a', { href: '#', onclick: (e) => { e.preventDefault(); select(m.id); } }, 'Open the model'))),
        notesSection(m))),
  ];
}

// ---------- open requests ----------

function requests() {
  const ship = shipping();
  const open = S.cat.requests.filter((r) => r.status === 'open' && !ship.has(r.id)).reverse();
  return [topbar(null), h('div', { class: 'scroll' }, h('div', { class: 'page' },
    h('div', { class: 'page-head' }, h('h1', {}, 'Open requests'),
      h('p', {}, open.length ? `${count(open.length, 'note is', 'notes are')} waiting for an agent to pick up.` : 'Every note has been picked up.')),
    open.length > 0 && h('div', { class: 'reqs' }, open.map((r) => {
      const m = model(r.model);
      return h('div', { class: 'req' },
        h('div', { class: 'top' },
          h('div', { class: 'crumbs' }, h('span', {}, m ? kindLabel(m.kind) : ''), m && icon('chevron-right'),
            h('a', { href: '#', class: 'here', onclick: (e) => { e.preventDefault(); select(r.model); } }, m ? m.name : r.model)),
          h('button', { class: 'btn quiet small', onclick: () => window.studio.drop(r.id).then(load) }, 'Drop')),
        h('div', { class: 'text' }, r.file ? `Use ${r.file.split('/').pop()} as its ${r.slot}` : r.note, r.file && r.note ? `: ${r.note}` : ''),
        h('div', { class: 'meta' }, [r.by, ago(r.opened)].filter(Boolean).join(', ')));
    })),
  ))];
}

// ---------- research ----------

const KIND = { arc: 'Learning arc', note: 'Notes', doc: 'Document' };
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return null; } };
const docDate = (d) => (d.date ? new Date(`${d.date}T12:00:00`).toLocaleDateString([], { month: 'long', year: 'numeric' }) : null);

function research() {
  const docs = S.cat.docs || [];
  const shelves = [...new Set(docs.map((d) => d.shelf))].sort();
  return [topbar(null), h('div', { class: 'scroll' }, h('div', { class: 'page wide' },
    h('div', { class: 'page-head' }, h('h1', {}, 'Research'),
      h('p', {}, docs.length ? `What the world is built on. ${plural(docs.length, 'document', 'documents')} on ${plural(shelves.length, 'shelf', 'shelves')}.` : 'No documents yet.')),
    shelves.map((s) => {
      const on = docs.filter((d) => d.shelf === s);
      return h('section', { class: 'shelf' },
        h('div', { class: 'shelf-head' }, h('h2', {}, s), h('span', {}, plural(on.length, 'document', 'documents'))),
        h('div', { class: 'shelf-row' }, on.map((d) => h('button', { class: 'cover', title: d.summary || d.title, onclick: () => go('doc', { doc: d.id }) },
          h('span', { class: 'kind' }, KIND[d.kind] || 'Document'),
          h('span', { class: 'title' }, d.title),
          h('span', { class: 'from' }, (d.source && host(d.source)) || docDate(d) || '')))),
        h('div', { class: 'shelf-ledge' }));
    }),
  ))];
}

function docPage() {
  const d = S.cat.docs.find((x) => x.id === S.doc);
  if (!d) return research();
  const meta = [KIND[d.kind] || null, docDate(d)].filter(Boolean).join(', ');
  return [
    topbar(h('div', { class: 'crumbs' }, h('a', { href: '#', onclick: (e) => { e.preventDefault(); go('research'); } }, 'Research'), icon('chevron-right'),
      h('span', {}, d.shelf), icon('chevron-right'), h('span', { class: 'here' }, d.title)),
    d.source && h('button', { class: 'btn quiet small', onclick: () => window.studio.link(d.source) }, icon('link'), 'Open the original')),
    h('div', { class: 'scroll' }, h('div', { class: 'page narrow' },
      h('div', { class: 'intro' }, meta && h('div', { class: 'doc-meta' }, meta), h('h1', {}, d.title), d.summary && h('p', { class: 'desc' }, d.summary)),
      h('article', { class: 'doc' }, window.md(d.body)))),
  ];
}

// ---------- boards ----------

function boardScreen() {
  const b = S.boards.find((x) => x.id === S.board);
  const name = h('input', { class: 'bname', spellcheck: 'false', value: b ? b.name : '', title: 'Rename the board' });
  name.addEventListener('change', () => renameBoard(name.value));
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter') name.blur(); });
  const canvas = boardEl();
  openBoard(S.board);
  return [
    h('header', { class: 'topbar ruled drag' },
      document.body.classList.contains('nonav') && ibtn('sidebar', 'Show the sidebar (⌘\\)', () => sidebar(true)),
      h('div', { class: 'crumbs' }, h('span', {}, 'Boards'), icon('chevron-right'), name),
      h('div', { class: 'end' }, ibtn('more', 'More', (e) => popMenu(e.currentTarget, [h('button', { onclick: () => showBoard(null) }, 'New board')])))),
    canvas,
  ];
}

// ---------- keys ----------

document.addEventListener('keydown', (e) => {
  if (!S.cat || document.querySelector('.viewer')) return;
  if ((e.metaKey || e.ctrlKey) && e.key === 'k') { e.preventDefault(); find(true); return; }
  if ((e.metaKey || e.ctrlKey) && e.key === '\\') { e.preventDefault(); sidebar(document.body.classList.contains('nonav')); return; }
  if (S.place === 'art' && !/INPUT|TEXTAREA/.test(e.target.tagName) && !e.target.isContentEditable && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
    e.preventDefault();
    artStep(e.key === 'ArrowRight' ? 1 : -1);
    return;
  }
  if (S.place !== 'model' || /INPUT|TEXTAREA/.test(e.target.tagName) || e.target.isContentEditable) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const ids = [...document.querySelectorAll('#models .nav.model')].map((b) => b.dataset.id);
    const i = ids.indexOf(S.id);
    if (i < 0) return;
    e.preventDefault();
    const n = ids[Math.max(0, Math.min(ids.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (n && n !== S.id) select(n);
  }
});
window.studio.onChange(load);
// A page waiting on someone else (no project yet, an error) looks again when the window comes back.
window.addEventListener('focus', () => { if (document.body.classList.contains('gated') && !document.querySelector('#gate form')) load(); });
// Once every script has run: sound.js and board.js load after this one.
window.addEventListener('DOMContentLoaded', load);
