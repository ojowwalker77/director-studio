// One picture alone, filling the window (Studio/screens/viewer).
//   pinch or ⌘-scroll to zoom, drag or two-finger scroll to pan, double-click for fit / actual pixels,
//   ← → to step through the set, B to flip between before and after, Esc to close.
// list: [{ url, name, tag? }]   opts.title: what the set shows, for the caption.

function viewPictures(list, start = 0, opts = {}) {
  if (!list.length) return;
  let i = Math.max(0, start);
  let z = 1;
  let x = 0;
  let y = 0;
  let fit = 1;
  const img = h('img', { alt: '', draggable: 'false' });
  const capTitle = h('b');
  const capSub = h('span');
  const level = h('span', { class: 'lvl' });
  const before = list.findIndex((p) => p.tag === 'Before');
  const after = list.findIndex((p) => p.tag === 'After');
  const pair = before >= 0 && after >= 0;
  const segB = h('button', { class: 'seg', onclick: () => show(before) }, 'Before');
  const segA = h('button', { class: 'seg', onclick: () => show(after) }, 'After');
  const strip = list.length > 1 ? h('div', { class: 'vstrip' }, list.map((p, n) => h('button', { title: p.name, onclick: () => show(n) }, h('img', { src: p.url, alt: '', draggable: 'false' })))) : null;
  const bar = h('div', { class: 'vbar drag' },
    h('div', { class: 'vcap' }, capTitle, capSub),
    h('div', { class: 'vtools' },
      pair && h('div', { class: 'vgroup' }, segB, segA),
      h('div', { class: 'vgroup' },
        ibtn('zoom-out', 'Zoom out', () => zoomAt(box.clientWidth / 2, box.clientHeight / 2, z / 1.5)),
        level,
        ibtn('zoom-in', 'Zoom in', () => zoomAt(box.clientWidth / 2, box.clientHeight / 2, z * 1.5)),
        ibtn('fit', 'Fit to the window (0)', () => reset())),
      ibtn('close', 'Close (Esc)', () => close(), 'vclose')));
  const box = h('div', { class: 'viewer' }, img, bar,
    list.length > 1 && ibtn('chevron-left', 'Previous (←)', () => show(i - 1), 'vstep prev'),
    list.length > 1 && ibtn('chevron-right', 'Next (→)', () => show(i + 1), 'vstep next'),
    strip);

  const place = () => {
    img.style.transform = `translate(${x}px, ${y}px) scale(${z})`;
    // Past real size, keep pixels square and crisp.
    img.classList.toggle('px', z * fit > 1.01);
    level.textContent = `${Math.round(z * fit * 100)}%`;
  };
  const reset = () => {
    const W = box.clientWidth - 48;
    const H = box.clientHeight - (strip ? 190 : 140);
    const w = img.naturalWidth || 1;
    const hh = img.naturalHeight || 1;
    fit = Math.min(W / w, H / hh);
    img.style.width = `${w * fit}px`;
    img.style.height = `${hh * fit}px`;
    z = 1;
    x = (box.clientWidth - w * fit) / 2;
    y = (box.clientHeight - hh * fit) / 2 + (strip ? -10 : 0);
    place();
  };
  const show = (n) => {
    i = (n + list.length) % list.length;
    img.src = list[i].url;
    capTitle.textContent = list[i].tag || list[i].name || '';
    capSub.textContent = [opts.title, list.length > 1 ? `${i + 1} of ${list.length}` : null].filter(Boolean).join('. ') || list[i].name || '';
    segB.classList.toggle('on', i === before);
    segA.classList.toggle('on', i === after);
    if (strip) [...strip.children].forEach((b, n) => b.classList.toggle('on', n === i));
  };
  const zoomAt = (cx, cy, nz) => {
    nz = Math.min(40 / fit, Math.max(0.2, nz));
    x = cx - ((cx - x) * nz) / z;
    y = cy - ((cy - y) * nz) / z;
    z = nz;
    place();
  };
  const close = () => {
    box.remove();
    document.removeEventListener('keydown', key, true);
  };
  const key = (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowRight') show(i + 1);
    else if (e.key === 'ArrowLeft') show(i - 1);
    else if (e.key === '0') reset();
    else if ((e.key === 'b' || e.key === 'B') && pair) show(i === before ? after : before);
    else return;
    e.preventDefault();
  };

  img.addEventListener('load', () => {
    // Flipping between a matched pair keeps the zoom, so the two can be compared.
    if (pair && (i === before || i === after) && img.dataset.seen) return;
    img.dataset.seen = '1';
    reset();
  });
  box.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = box.getBoundingClientRect();
    if (e.ctrlKey || e.metaKey) {
      // Pinch on a trackpad arrives as ctrl + wheel.
      zoomAt(e.clientX - r.left, e.clientY - r.top, z * Math.exp(-e.deltaY * 0.01));
    } else {
      x -= e.deltaX;
      y -= e.deltaY;
      place();
    }
  }, { passive: false });

  let drag = null;
  box.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button, .vbar, .vstrip')) return;
    drag = { sx: e.clientX, sy: e.clientY, ox: x, oy: y, moved: false, onImg: e.target === img };
    box.setPointerCapture(e.pointerId);
  });
  box.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.sx;
    const dy = e.clientY - drag.sy;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    if (drag.moved) {
      x = drag.ox + dx;
      y = drag.oy + dy;
      box.classList.add('moving');
      place();
    }
  });
  box.addEventListener('pointerup', () => {
    if (drag && !drag.moved && !drag.onImg) close();
    drag = null;
    box.classList.remove('moving');
  });
  box.addEventListener('dblclick', (e) => {
    if (e.target.closest('button, .vbar, .vstrip')) return;
    const r = box.getBoundingClientRect();
    if (Math.abs(z - 1) > 0.01) reset();
    else zoomAt(e.clientX - r.left, e.clientY - r.top, 1 / fit);
  });

  document.addEventListener('keydown', key, true);
  document.body.append(box);
  show(i);
}
