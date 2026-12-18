// A board: free space to paste, drop, write and sketch on.
//
//   paste or drop  images, video files, sounds (text pastes as a note)
//   double-click   write a note
//   P / V          pen / select;  drag empty space to pan, pinch or ⌘-scroll to zoom
//   ⌫              remove what is selected;  ⌘Z undo

const B = { id: null, board: null, base: '', urls: {}, tool: 'select', sel: null, past: [], el: null, layer: null, svg: null, saveTimer: null };

// Items are rows in the shared project, keyed by UUID.
const uid = () => {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64;
  b[8] = (b[8] & 63) | 128;
  const x = [...b].map((v) => v.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
};

function boardEl() {
  if (B.el) return B.el;
  const tool = (t, ic, title) => h('button', { class: 'ibtn', 'data-tool': t, title, onclick: () => setTool(t) }, icon(ic));
  const pickImage = h('input', { type: 'file', accept: 'image/*,video/*,audio/*', multiple: true, hidden: true, onchange: (e) => { const c = center(); addFiles([...e.target.files], { x: c.x - 160, y: c.y - 100 }); e.target.value = ''; } });
  const tools = h('div', { class: 'btools' },
    tool('select', 'cursor', 'Select and move (V)'),
    tool('hand', 'hand', 'Move the board (H)'),
    tool('pen', 'pen', 'Draw (P)'),
    h('button', { class: 'ibtn', title: 'Add a note (N, or double-click the board)', onclick: () => { const c = center(); addNote(c.x - 100, c.y - 20); } }, icon('note')),
    h('button', { class: 'ibtn', title: 'Add text (T)', onclick: () => { const c = center(); addNote(c.x - 100, c.y - 20, '', true); } }, icon('text-tool')),
    h('button', { class: 'ibtn', title: 'Add pictures, clips or sounds', onclick: () => pickImage.click() }, icon('image')),
    pickImage,
    h('span', { class: 'bsep' }),
    h('button', { class: 'zoom', title: 'Back to 100%', onclick: () => zoomTo(1) }, '100%'),
  );
  B.layer = h('div', { class: 'layer' });
  B.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  B.svg.setAttribute('class', 'ink');
  B.layer.append(B.svg);
  const hint = h('div', { class: 'bhint' }, 'Paste or drop pictures, clips and sounds. Double-click to write. P to draw.');
  B.el = h('section', { id: 'board' }, B.layer, tools, hint);
  wire();
  return B.el;
}

const onBoard = () => typeof S !== 'undefined' && S.place === 'board' && !document.querySelector('.viewer');

function zoomTo(z) {
  const r = B.el.getBoundingClientRect();
  const v = B.board.view;
  const mx = r.width / 2;
  const my = r.height / 2;
  v.x = mx - ((mx - v.x) * z) / v.zoom;
  v.y = my - ((my - v.y) * z) / v.zoom;
  v.zoom = z;
  applyView();
  queueSave();
}

function renameBoard(name) {
  if (!B.board) return;
  mutate(() => (B.board.name = name.trim() || 'Board'));
  const b = S.boards.find((x) => x.id === B.id);
  if (b) b.name = B.board.name;
  nav();
}

async function openBoard(id) {
  boardEl();
  if (B.id === id && B.board) return draw();
  // Save what's pending on the board we leave, and if boards are clicked
  // quickly, show only the last one asked for.
  if (B.saveTimer) { clearTimeout(B.saveTimer); B.saveTimer = null; window.studio.saveBoard(B.id, B.board); }
  const ask = (B.asking = id);
  const b = await window.studio.board(id);
  if (B.asking !== ask) return;
  B.id = id;
  B.base = b.base;
  B.urls = b.urls || {};
  delete b.base;
  delete b.urls;
  B.board = b;
  B.board.view = B.board.view || { x: 0, y: 0, zoom: 1 };
  // Links pasted before players existed turn into players now.
  for (const it of B.board.items) {
    const e = it.type === 'note' && embedOf((it.text || '').trim());
    if (e) Object.assign(it, { type: 'embed', provider: e.provider, embed: e.embed, url: it.text.trim(), w: 480, h: 298 });
  }
  B.sel = null;
  B.past = [];
  setTool('select');
  draw();
}

// ---------- state ----------

function mutate(fn) {
  B.past.push(JSON.stringify(B.board.items));
  if (B.past.length > 200) B.past.shift();
  fn();
  draw();
  queueSave();
}

function queueSave() {
  clearTimeout(B.saveTimer);
  B.saveTimer = setTimeout(() => { B.saveTimer = null; window.studio.saveBoard(B.id, B.board); }, 400);
}

function undo() {
  if (!B.past.length) return;
  B.board.items = JSON.parse(B.past.pop());
  B.sel = null;
  draw();
  queueSave();
}

const item = (id) => B.board.items.find((i) => i.id === id);

// ---------- space ----------

function toBoard(cx, cy) {
  const r = B.el.getBoundingClientRect();
  const v = B.board.view;
  return { x: (cx - r.left - v.x) / v.zoom, y: (cy - r.top - v.y) / v.zoom };
}

function center() {
  const r = B.el.getBoundingClientRect();
  return toBoard(r.left + r.width / 2, r.top + r.height / 2);
}

function applyView() {
  const v = B.board.view;
  B.layer.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.zoom})`;
  const z = B.el.querySelector('.zoom');
  if (z) z.textContent = `${Math.round(v.zoom * 100)}%`;
}

function setTool(t) {
  B.tool = t;
  B.el.classList.toggle('pen', t === 'pen');
  B.el.classList.toggle('hand', t === 'hand');
  for (const b of B.el.querySelectorAll('.tool[data-tool]')) b.classList.toggle('on', b.dataset.tool === t);
}

// ---------- drawing the board ----------

function draw() {
  applyView();
  for (const el of [...B.layer.querySelectorAll('.it')]) if (!item(el.dataset.id)) el.remove();
  B.svg.replaceChildren();
  for (const it of B.board.items) {
    if (it.type === 'stroke') {
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('d', pathOf(it.points));
      p.setAttribute('stroke-width', it.width || 2);
      p.dataset.id = it.id;
      if (B.sel === it.id) p.classList.add('sel');
      B.svg.append(p);
      continue;
    }
    let el = B.layer.querySelector(`.it[data-id="${it.id}"]`);
    if (!el) {
      el = build(it);
      B.layer.append(el);
    }
    Object.assign(el.style, { left: `${it.x}px`, top: `${it.y}px`, width: `${it.w}px`, height: it.type === 'note' ? 'auto' : `${it.h}px` });
    el.classList.toggle('sel', B.sel === it.id);
  }
  B.el.querySelector('.bhint').style.display = B.board.items.length ? 'none' : '';
}

function pathOf(pts) {
  if (!pts.length) return '';
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[i + 1];
    d += ` Q${x1} ${y1} ${(x1 + x2) / 2} ${(y1 + y2) / 2}`;
  }
  if (pts.length > 1) d += ` L${pts[pts.length - 1][0]} ${pts[pts.length - 1][1]}`;
  return d;
}

function build(it) {
  const el = h('div', { class: `it ${it.type}`, 'data-id': it.id });
  const src = it.src ? mediaUrl(it.src) : '';
  if (it.type === 'image') el.append(h('img', { src, alt: '', draggable: 'false' }), h('div', { class: 'fname' }, it.src));
  if (it.type === 'video') el.append(h('video', { src, controls: true, loop: true, preload: 'metadata' }), h('div', { class: 'fname' }, it.src));
  if (it.type === 'audio') el.append(soundRow({ url: src, name: it.src }));
  if (it.type === 'note' && it.bare) el.classList.add('bare');
  if (it.type === 'embed') {
    // The bar is the handle: the player itself takes every click.
    el.append(
      h('div', { class: 'ebar' }, h('span', {}, it.provider), h('a', { href: '#', title: it.url, onclick: (e) => { e.preventDefault(); window.studio.link(it.url); } }, 'open')),
      h('iframe', { src: it.embed, allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen', allowfullscreen: true, referrerpolicy: 'strict-origin-when-cross-origin' }),
    );
  }
  if (it.type === 'note') {
    const t = h('div', { class: 'ntext', contenteditable: 'plaintext-only', spellcheck: 'false' });
    t.textContent = it.text || '';
    t.addEventListener('input', () => { it.text = t.textContent; queueSave(); });
    t.addEventListener('blur', () => { if (!t.textContent.trim()) mutate(() => (B.board.items = B.board.items.filter((x) => x.id !== it.id))); });
    el.append(t);
  }
  if (it.type !== 'audio') el.append(h('div', { class: 'grip' }));
  return el;
}

// ---------- adding ----------

function place(type, src, at) {
  const it = { id: uid(), type, src, x: at.x, y: at.y, w: 320, h: 200 };
  if (type === 'audio') Object.assign(it, { w: 280, h: 44 });
  mutate(() => B.board.items.push(it));
  B.sel = it.id;
  // Fit the box to the picture once its real size is known.
  const el = B.layer.querySelector(`.it[data-id="${it.id}"]`);
  const media = el && el.querySelector('img, video');
  if (media) {
    const fit = (w, h) => {
      if (!w || !h) return;
      const s = Math.min(1, 420 / w);
      it.w = Math.round(w * s);
      it.h = Math.round(h * s);
      draw();
      queueSave();
    };
    if (media.tagName === 'IMG') media.addEventListener('load', () => fit(media.naturalWidth, media.naturalHeight), { once: true });
    else media.addEventListener('loadedmetadata', () => fit(media.videoWidth, media.videoHeight), { once: true });
  }
  draw();
}

// A pasted YouTube or Vimeo link becomes a player on the board.
function embedOf(text) {
  if (/\s/.test(text)) return null;
  let u;
  try { u = new URL(text); } catch { return null; }
  const host = u.hostname.replace(/^www\.|^m\./, '');
  let id = null;
  if (host === 'youtu.be') id = u.pathname.slice(1);
  else if (host === 'youtube.com' || host === 'music.youtube.com') {
    id = u.searchParams.get('v') || (u.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{6,})/) || [])[1];
  }
  if (id && /^[\w-]{6,}$/.test(id)) {
    const t = parseInt(u.searchParams.get('t') || u.searchParams.get('start') || '0', 10);
    return { provider: 'YouTube', embed: `https://www.youtube-nocookie.com/embed/${id}${t ? `?start=${t}` : ''}` };
  }
  const vimeo = host === 'vimeo.com' && u.pathname.match(/^\/(\d+)/);
  if (vimeo) return { provider: 'Vimeo', embed: `https://player.vimeo.com/video/${vimeo[1]}` };
  return null;
}

function addEmbed(e, url, at) {
  const it = { id: uid(), type: 'embed', provider: e.provider, embed: e.embed, url, x: at.x, y: at.y, w: 480, h: 298 };
  mutate(() => B.board.items.push(it));
  B.sel = it.id;
  draw();
}

function addNote(x, y, text = '', bare = false) {
  const it = { id: uid(), type: 'note', text, x, y, w: bare ? 280 : 200, h: 40, ...(bare ? { bare: true } : {}) };
  mutate(() => B.board.items.push(it));
  B.sel = it.id;
  draw();
  const t = B.layer.querySelector(`.it[data-id="${it.id}"] .ntext`);
  if (t && !text) t.focus();
}

// Where a board's stored file loads from: a signed address, or the board's folder.
const mediaUrl = (src) => B.urls[src] || B.base + encodeURIComponent(src);

async function addFiles(files, at) {
  let i = 0;
  for (const f of files) {
    try {
      const r = await window.studio.boardFile(B.id, f);
      if (r.url) B.urls[r.src] = r.url;
      place(r.type, r.src, { x: at.x + i * 28, y: at.y + i * 28 });
      i++;
    } catch (e) {
      alert(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
    }
  }
}

// ---------- input ----------

function wire() {
  const el = B.el;
  let drag = null;

  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    const v = B.board.view;
    if (e.ctrlKey || e.metaKey) {
      const r = el.getBoundingClientRect();
      const mx = e.clientX - r.left;
      const my = e.clientY - r.top;
      const z = Math.min(4, Math.max(0.15, v.zoom * Math.exp(-e.deltaY * 0.01)));
      v.x = mx - ((mx - v.x) * z) / v.zoom;
      v.y = my - ((my - v.y) * z) / v.zoom;
      v.zoom = z;
    } else {
      v.x -= e.deltaX;
      v.y -= e.deltaY;
    }
    applyView();
    queueSave();
  }, { passive: false });

  el.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.btools') || e.button === 2) return;
    const p = toBoard(e.clientX, e.clientY);
    const itEl = e.target.closest('.it');
    const strokeEl = e.target.closest('svg path');

    if (B.tool === 'hand') {
      drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: B.board.view.x, oy: B.board.view.y };
      el.classList.add('panning');
    } else if (B.tool === 'pen' && !itEl?.matches('.note') ) {
      const s = { id: uid(), type: 'stroke', points: [[p.x, p.y]], width: 2 / Math.max(B.board.view.zoom, 0.5) };
      mutate(() => B.board.items.push(s));
      drag = { kind: 'pen', s };
    } else if (itEl || strokeEl) {
      const id = (itEl || strokeEl).dataset.id;
      const it = item(id);
      B.sel = id;
      if (e.target.closest('.ntext') && document.activeElement === e.target.closest('.ntext')) { draw(); return; }
      if ((e.target.matches('video, audio') || e.target.closest('.sound .play')) && !e.altKey) { draw(); return; }
      B.past.push(JSON.stringify(B.board.items));
      const grip = e.target.classList.contains('grip');
      drag = { kind: grip ? 'size' : 'move', it, sx: p.x, sy: p.y, ox: it.x, oy: it.y, ow: it.w, oh: it.h, pts: it.points && it.points.map((q) => [...q]), moved: false };
      draw();
    } else {
      B.sel = null;
      if (document.activeElement && document.activeElement.isContentEditable) document.activeElement.blur();
      drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: B.board.view.x, oy: B.board.view.y };
      el.classList.add('panning');
      draw();
    }
    el.classList.add('dragging');
    el.setPointerCapture(e.pointerId);
  });

  el.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const p = toBoard(e.clientX, e.clientY);
    if (drag.kind === 'pan') {
      B.board.view.x = drag.ox + e.clientX - drag.sx;
      B.board.view.y = drag.oy + e.clientY - drag.sy;
      applyView();
    } else if (drag.kind === 'pen') {
      drag.s.points.push([Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10]);
      draw();
    } else if (drag.kind === 'move') {
      const dx = p.x - drag.sx;
      const dy = p.y - drag.sy;
      if (Math.abs(dx) + Math.abs(dy) > 2) drag.moved = true;
      if (drag.it.type === 'stroke') drag.it.points = drag.pts.map(([x, y]) => [x + dx, y + dy]);
      else Object.assign(drag.it, { x: drag.ox + dx, y: drag.oy + dy });
      draw();
    } else if (drag.kind === 'size') {
      const w = Math.max(60, drag.ow + p.x - drag.sx);
      const keep = drag.it.type === 'image' || drag.it.type === 'video' || drag.it.type === 'embed';
      drag.it.w = w;
      drag.it.h = keep ? Math.round((w * drag.oh) / drag.ow) : Math.max(30, drag.oh + p.y - drag.sy);
      draw();
    }
  });

  const end = () => {
    if (!drag) return;
    if ((drag.kind === 'move' || drag.kind === 'size') && !drag.moved && drag.kind === 'move') B.past.pop();
    if (drag.kind === 'pen' && drag.s.points.length < 2) B.board.items = B.board.items.filter((i) => i !== drag.s);
    drag = null;
    el.classList.remove('panning', 'dragging');
    draw();
    queueSave();
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);

  el.addEventListener('dblclick', (e) => {
    const pic = e.target.closest('.it.image');
    if (pic) {
      const pics = B.board.items.filter((i) => i.type === 'image').map((i) => ({ url: mediaUrl(i.src), name: i.src, id: i.id }));
      return viewPictures(pics, Math.max(0, pics.findIndex((p) => p.id === pic.dataset.id)));
    }
    if (e.target.closest('.it, .btools')) return;
    const p = toBoard(e.clientX, e.clientY);
    addNote(p.x, p.y - 12);
  });

  el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('over'); });
  el.addEventListener('dragleave', (e) => { if (e.target === el) el.classList.remove('over'); });
  el.addEventListener('drop', (e) => {
    e.preventDefault();
    el.classList.remove('over');
    addFiles([...e.dataTransfer.files], toBoard(e.clientX, e.clientY));
  });

  document.addEventListener('paste', async (e) => {
    if (!onBoard()) return;
    if (document.activeElement && (document.activeElement.isContentEditable || document.activeElement.tagName === 'INPUT')) return;
    e.preventDefault();
    const c = center();
    const files = [...e.clipboardData.files];
    // A copied file from Finder has a path; a copied picture is bytes only.
    const withPath = [];
    for (const f of files) {
      if (window.studio.hasPath(f)) withPath.push(f);
      else if (f.type.startsWith('image/')) {
        const ext = f.type.split('/')[1].replace('jpeg', 'jpg').replace('svg+xml', 'svg');
        const r = await window.studio.boardBytes(B.id, `pasted.${ext}`, new Uint8Array(await f.arrayBuffer()));
        if (r.url) B.urls[r.src] = r.url;
        place(r.type, r.src, { x: c.x - 160, y: c.y - 100 });
      }
    }
    if (withPath.length) return addFiles(withPath, { x: c.x - 160, y: c.y - 100 });
    if (!files.length) {
      const text = e.clipboardData.getData('text/plain').trim();
      const embed = embedOf(text);
      if (embed) addEmbed(embed, text, { x: c.x - 240, y: c.y - 150 });
      else if (text) addNote(c.x - 120, c.y - 20, text);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (!onBoard()) return;
    const typing = document.activeElement && (document.activeElement.isContentEditable || /INPUT|TEXTAREA/.test(document.activeElement.tagName));
    if ((e.metaKey || e.ctrlKey) && e.key === 'z' && !typing) { e.preventDefault(); undo(); return; }
    if (typing) { if (e.key === 'Escape') document.activeElement.blur(); return; }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'p') setTool('pen');
    if (e.key === 'h') setTool('hand');
    if (e.key === 'n' || e.key === 't') { const c = center(); e.preventDefault(); addNote(c.x - 100, c.y - 20, '', e.key === 't'); }
    if (e.key === 'v' || e.key === 'Escape') setTool('select');
    if ((e.key === 'Backspace' || e.key === 'Delete') && B.sel) {
      const id = B.sel;
      B.sel = null;
      mutate(() => (B.board.items = B.board.items.filter((i) => i.id !== id)));
    }
  });
}
