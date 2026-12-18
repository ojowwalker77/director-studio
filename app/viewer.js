// See one picture alone, filling the window.
//   pinch or ⌘-scroll to zoom, drag or two-finger scroll to pan, double-click for fit / actual pixels,
//   ← → to step through the set, Esc or a click outside to close.

function viewPictures(list, start = 0) {
  let i = start;
  let z = 1;
  let x = 0;
  let y = 0;
  let fit = 1;
  const img = h('img', { alt: '', draggable: 'false' });
  const cap = h('div', { class: 'vcap' });
  const box = h('div', { class: 'viewer' }, img, cap);

  const place = () => {
    img.style.transform = `translate(${x}px, ${y}px) scale(${z})`;
    // Past real size, keep pixels square and crisp.
    img.classList.toggle('px', z * fit > 1.01);
  };
  const reset = () => {
    const W = box.clientWidth - 48;
    const H = box.clientHeight - 64;
    const w = img.naturalWidth || 1;
    const hh = img.naturalHeight || 1;
    fit = Math.min(W / w, H / hh);
    img.style.width = `${w * fit}px`;
    img.style.height = `${hh * fit}px`;
    z = 1;
    x = (box.clientWidth - w * fit) / 2;
    y = (box.clientHeight - hh * fit - 16) / 2;
    place();
  };
  const show = (n) => {
    i = (n + list.length) % list.length;
    img.src = list[i].url;
    cap.textContent = `${list.length > 1 ? `${i + 1} / ${list.length}  ·  ` : ''}${list[i].name || ''}`;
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
    else return;
    e.preventDefault();
  };

  img.addEventListener('load', reset);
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
    const r = box.getBoundingClientRect();
    if (Math.abs(z - 1) > 0.01) reset();
    else zoomAt(e.clientX - r.left, e.clientY - r.top, 1 / fit);
  });

  document.addEventListener('keydown', key, true);
  document.body.append(box);
  show(i);
}
